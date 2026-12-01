"""Event-driven Linux desktop compiler and local Unix socket."""
import base64
import collections
import hashlib
import json
import os
import re
import resource
import socket
import subprocess
import time
from itertools import islice
from pathlib import Path

import gi

gi.require_version('Atspi', '2.0')
from gi.repository import Atspi, GLib

EVENTS = (
    'focus', 'window:create', 'window:close', 'window:activate', 'window:deactivate',
    'object:state-changed', 'object:property-change', 'object:text-changed',
    'object:children-changed', 'object:visible-data-changed', 'object:selection-changed',
)
WINDOW_ROLES = {'frame', 'window', 'dialog', 'alert', 'file chooser'}
MENU_ROLES = {'menu', 'menu item', 'check menu item', 'radio menu item'}
SELECTION_ROLES = {'list item', 'table cell', 'tree item', 'page tab', 'icon'}
STATES = (
    'showing', 'visible', 'focused', 'active', 'checked', 'selected', 'expanded',
    'editable', 'enabled', 'defunct', 'expandable',
)
LIMIT = 600
VERIFY_MS = 950


def compact(text, size=260):
    return ' '.join(str(text or '').split())[:size]


def optional(call, fallback=None):
    try:
        return call()
    except GLib.Error:
        return fallback


def text_is(obj, value):
    text = obj.get_text_iface()
    return (text is not None and optional(text.get_character_count) == len(value)
            and (not value or optional(lambda: Atspi.Text.get_text(text, 0, len(value))) == value))


def elapsed(then):
    return round((time.monotonic() - then) * 1000, 3)


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:24]


def state(obj, name):
    states = optional(obj.get_state_set)
    return states is not None and states.contains(getattr(Atspi.StateType, name.upper()))


def children(obj):
    for index in range(min(LIMIT, max(0, optional(obj.get_child_count, 0)))):
        child = optional(lambda: obj.get_child_at_index(index))
        if child is not None:
            yield child


def role(obj):
    return optional(obj.get_role_name, '')


def window_for(obj):
    while obj is not None:
        if role(obj) in WINDOW_ROLES:
            return obj
        obj = optional(obj.get_parent)
    return None


def focused_window():
    windows = [window for app in children(Atspi.get_desktop(0)) for window in children(app)
               if role(window) in WINDOW_ROLES and state(window, 'showing')]
    return next((window for window in windows if state(window, 'active') or state(window, 'focused')),
                windows[0] if len(windows) == 1 else None)


def describe(obj, number, parent):
    states = optional(obj.get_state_set)
    flags = [name for name in STATES if states is not None and states.contains(getattr(Atspi.StateType, name.upper()))]
    kind = role(obj)
    interfaces = set(optional(obj.get_interfaces, []))
    name = compact(optional(obj.get_name))
    if not name and kind != 'password text':
        relations = optional(obj.get_relation_set, [])
        labels = [relation.get_target(0) for relation in relations
                  if relation.get_relation_type() == Atspi.RelationType.LABELLED_BY
                  and relation.get_n_targets()]
        name = compact(optional(labels[0].get_name)) if labels and labels[0] is not None else ''
    data = {'id': number, 'parent': parent, 'role': kind, 'name': name, 'states': flags}
    if 'Action' in interfaces:
        action = obj.get_action_iface()
        data['actions'] = [optional(lambda: action.get_action_name(i), '')
                           for i in range(min(12, optional(action.get_n_actions, 0)))]
    if kind == 'password text':
        return data
    if 'Value' in interfaces:
        data['value'] = optional(obj.get_value_iface().get_current_value)
    if 'Text' in interfaces and ('showing' in flags or 'focused' in flags):
        text = obj.get_text_iface()
        count = optional(text.get_character_count, 0)
        data['text'] = compact(optional(lambda: Atspi.Text.get_text(text, 0, min(count, 360))), 360) if count > 0 else ''
    ops = []
    names = {name.casefold() for name in data.get('actions', [])}
    if 'Action' in interfaces or kind in SELECTION_ROLES:
        ops.append('click')
    if 'EditableText' in interfaces:
        ops.append('fill')
    if 'Value' in interfaces:
        ops.append('set')
    if kind in ('check box', 'toggle button', 'check menu item'):
        ops.append('check')
    if kind in SELECTION_ROLES or kind in ('radio button', 'radio menu item'):
        ops.append('choose')
    if 'expandable' in flags and names.intersection({'expand', 'collapse', 'toggle', 'expand or contract', 'show menu'}):
        ops.append('collapse' if 'expanded' in flags else 'expand')
    data['ops'] = ops
    return data


class Observer:
    def __init__(self):
        self.window = None
        self.xid = 0
        self.window_id = 0
        self.rendered = None
        self.app = ''
        self.pid = None
        self.title = ''
        self.nodes = {}
        self.objects = {}
        self.numbers = {}
        self.parents = {}
        self.child_ids = {}
        self.next_id = 1
        self.revision = 0
        self.history = collections.deque(maxlen=160)
        self.reads = collections.deque(maxlen=400)
        self.latencies = collections.deque(maxlen=1200)
        self.dirty = {}
        self.pending = 0
        self.window_dirty = False
        self.started = time.monotonic()
        self.busy = False
        self.operations = collections.deque()
        Atspi.init()
        Atspi.set_timeout(400, 1000)
        self.listener = Atspi.EventListener.new(self.event)
        for event in EVENTS:
            if not self.listener.register(event):
                raise RuntimeError('AT-SPI subscription failed for ' + event)
        self.x11 = subprocess.Popen(['xprop', '-root', '-spy', '_NET_ACTIVE_WINDOW'],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        GLib.io_add_watch(self.x11.stdout.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, self.x11_focus)
        self.replace(focused_window(), self.active_xid())

    def active_xid(self):
        try:
            return int(subprocess.check_output(['xdotool', 'getactivewindow'], timeout=1, stderr=subprocess.DEVNULL))
        except (subprocess.SubprocessError, OSError, ValueError):
            return 0

    def x11_focus(self, _, condition):
        chunk = os.read(self.x11.stdout.fileno(), 4096)
        if not chunk or condition & GLib.IO_HUP:
            return GLib.SOURCE_REMOVE
        values = re.findall(rb'0x[0-9a-fA-F]+', chunk)
        if values:
            xid = int(values[-1], 16)
            if xid != self.xid:
                # X11 announces the change before some toolkits update their AT-SPI state.
                GLib.timeout_add(50, self.reconcile, xid)
        return GLib.SOURCE_CONTINUE

    def reconcile(self, xid):
        if xid != self.xid and xid == self.active_xid():
            active = focused_window()
            if active is not None and not state(active, 'active') and not state(active, 'focused'):
                active = None
            self.replace(active, xid)
        return GLib.SOURCE_REMOVE

    def x11_info(self, *args):
        try:
            return subprocess.check_output(['xdotool', *args, str(self.xid)], timeout=1,
                                           stderr=subprocess.DEVNULL, text=True).strip()
        except (subprocess.SubprocessError, OSError):
            return ''

    def walk(self, root, parent=None, replaced=None):
        queue = collections.deque([(root, parent, 0, 0)])
        visited = set()
        while queue and len(self.nodes) < LIMIT:
            obj, parent, depth, position = queue.popleft()
            key = obj
            if key in visited or depth > 42 or state(obj, 'defunct'):
                continue
            visited.add(key)
            number = self.numbers.get(key)
            if number in self.nodes:
                continue
            row = describe(obj, number, parent)
            if number is None and replaced and depth:
                signature = (parent, position, row['role'], row['name'])
                old_number, old_obj = replaced.get(signature, (None, None))
                if old_number is not None and old_number not in self.nodes and state(old_obj, 'defunct'):
                    number = old_number
                    self.numbers.pop(old_obj, None)
            if number is None:
                number = self.next_id
                self.next_id += 1
            self.numbers[key] = number
            row['id'] = number
            self.objects[number] = obj
            self.parents[number] = parent
            self.nodes[number] = row
            if parent is not None:
                self.child_ids[parent].append(number)
            self.child_ids[number] = []
            flags = self.nodes[number]['states']
            if depth == 0 or 'showing' in flags or 'focused' in flags:
                slots = LIMIT - len(self.nodes) - len(queue)
                queue.extend((child, number, depth + 1, index)
                             for index, child in enumerate(islice(children(obj), max(0, slots))))
        return self.numbers.get(root)

    def drop(self, number):
        for child in self.child_ids.pop(number, []):
            self.drop(child)
        self.nodes.pop(number, None)
        self.objects.pop(number, None)
        self.parents.pop(number, None)

    def prune_numbers(self):
        if len(self.numbers) > 8 * LIMIT:
            recent = dict(list(self.numbers.items())[-4 * LIMIT:])
            recent.update((obj, number) for number, obj in self.objects.items())
            self.numbers = recent

    def replace(self, window, xid):
        then = time.monotonic()
        self.window = window
        self.xid = xid
        self.window_id += 1
        self.nodes.clear()
        self.objects.clear()
        self.parents.clear()
        self.child_ids.clear()
        self.app = ''
        self.pid = None
        self.title = ''
        if window is not None:
            app = optional(window.get_application)
            self.app = compact(optional(app.get_name)) if app is not None else ''
            self.pid = optional(window.get_process_id)
            self.title = compact(optional(window.get_name))
            self.walk(window)
            self.reads.append({'window': self.title, 'app': self.app,
                               'ms': elapsed(then), 'nodes': len(self.nodes)})
        elif xid:
            self.title = compact(self.x11_info('getwindowname'))
            pid = self.x11_info('getwindowpid')
            self.pid = int(pid) if pid.isdecimal() else None
            if self.pid:
                try:
                    self.app = compact(Path(f'/proc/{self.pid}/comm').read_text())
                except OSError:
                    pass
        self.publish(self.nodes, [], reset=True)
        self.prune_numbers()

    def publish(self, changed, removed, reset=False):
        if not (changed or removed or reset):
            return False
        self.revision += 1
        self.rendered = None
        self.history.append({'revision': self.revision, 'window': self.window_id, 'reset': reset,
                             'upsert': list(changed.values()), 'remove': removed})
        return True

    def event(self, event, *_):
        source = event.source
        kind = event.type
        if source is None:
            return
        then = time.monotonic()
        if kind.startswith('window:') or kind.startswith('focus') or (
                kind == 'object:state-changed:focused' and event.detail1):
            self.window_dirty = True
        key = source
        number = self.numbers.get(key)
        if number in self.nodes or self.window_dirty:
            structural = kind.startswith(('object:children-changed', 'object:visible-data-changed',
                                          'object:property-change:accessible-parent'))
            prior = self.dirty.get(key)
            self.dirty[key] = (source, structural or bool(prior and prior[1]), prior[2] if prior else then, kind)
            if not self.pending:
                self.pending = GLib.timeout_add(8, self.flush)

    def flush(self):
        self.pending = 0
        dirty, self.dirty = self.dirty, {}
        check_window, self.window_dirty = self.window_dirty, False
        if not dirty:
            return GLib.SOURCE_REMOVE
        before = self.revision
        if check_window:
            active = next((window_for(obj) for obj, _, _, kind in reversed(list(dirty.values()))
                           if kind == 'window:activate' and state(obj, 'showing')), None)
            if active is None:
                active = focused_window()
            if active is not None and (active == self.window or state(active, 'active') or state(active, 'focused')):
                if active != self.window:
                    self.replace(active, self.active_xid())
            elif self.window is not None:
                self.replace(None, self.active_xid())
        if self.revision == before:
            removed = []
            changed = {}
            for key, (obj, structural, _, _) in dirty.items():
                number = self.numbers.get(key)
                if number not in self.nodes:
                    continue
                previous = self.nodes[number]
                updated = describe(obj, number, self.parents[number])
                was_showing = 'showing' in previous['states']
                is_showing = 'showing' in updated['states']
                if structural or was_showing != is_showing:
                    old = {}
                    replacements = {}
                    pending = [number]
                    while pending:
                        item = pending.pop()
                        old[item] = self.nodes[item]
                        for index, child in enumerate(self.child_ids[item]):
                            node = self.nodes[child]
                            replacements[(item, index, node['role'], node['name'])] = child, self.objects[child]
                            pending.append(child)
                    parent = self.parents[number]
                    position = None
                    if parent is not None:
                        position = self.child_ids[parent].index(number)
                        self.child_ids[parent].remove(number)
                    self.drop(number)
                    self.walk(obj, parent, replacements)
                    if position is not None and number in self.nodes:
                        self.child_ids[parent].insert(position, self.child_ids[parent].pop())
                    lost = old.keys() - self.nodes.keys()
                    for item in lost:
                        changed.pop(item, None)
                    removed.extend(sorted(lost))
                    pending = [number] if number in self.nodes else []
                    while pending:
                        item = pending.pop()
                        if self.nodes[item] != old.get(item):
                            changed[item] = self.nodes[item]
                        pending.extend(self.child_ids[item])
                elif previous != updated:
                    self.nodes[number] = updated
                    changed[number] = updated
                if obj == self.window:
                    self.title = updated['name']
            self.publish(changed, removed)
            self.prune_numbers()
        if self.revision != before:
            self.latencies.extend(elapsed(start) for _, _, start, _ in dirty.values())
        return GLib.SOURCE_REMOVE

    def render(self, row):
        flags = row['states']
        named = row['name']
        value = row.get('value', row.get('text', ''))
        parent = self.nodes.get(row['parent'], {})
        hidden_menu = row['role'] in MENU_ROLES and 'showing' not in flags and 'visible' in flags
        if row['parent'] is not None and not hidden_menu and 'showing' not in flags and 'focused' not in flags:
            return None
        if not (named or value != '' or row.get('actions') or 'focused' in flags or 'editable' in flags):
            return None
        qualifiers = ' '.join(flag for flag in flags if flag in ('focused', 'checked', 'selected', 'expanded'))
        if hidden_menu and parent.get('name'):
            qualifiers = f"closed under {parent['id']} {parent['name']}"
        elif row['role'] in MENU_ROLES and parent.get('role') in MENU_ROLES and parent.get('name'):
            qualifiers = f"under {parent['id']} {parent['name']} " + qualifiers
        ops = row.get('ops', []) if 'enabled' in flags and row['role'] != 'password text' else []
        group = '' if named or not ops else compact(parent.get('name'), 80)
        return ' '.join(str(part) for part in (row['id'], row['role'], named or ('(unlabeled)' if ops else ''),
                        '= ' + str(value) if value not in (named, '') else '', '[' + qualifiers + ']' if qualifiers else '',
                        '(' + ', '.join(ops) + ')' if ops else '', 'in ' + group if group else '') if part != '')

    def snapshot(self, request):
        start = time.monotonic()
        xid = self.active_xid()
        if xid != self.xid:
            self.reconcile(xid)
        cursor = request.get('since')
        limit = request.get('limit', 100)
        if not isinstance(limit, int) or not 1 <= limit <= LIMIT:
            raise ValueError('limit must be between 1 and 600')
        if not self.nodes and self.xid:
            title = compact(self.x11_info('getwindowname'))
            if title and title != self.title:
                self.title = title
                self.publish({}, [], reset=True)
        result = {'source': 'atspi', 'revision': self.revision, 'window': self.window_id,
                  'app': self.app, 'title': self.title, 'pid': self.pid, 'nodes': len(self.nodes)}
        if (not request.get('focus') and isinstance(cursor, int)
                and self.history[0]['revision'] - 1 <= cursor <= self.revision):
            diffs = [entry for entry in self.history if entry['revision'] > cursor]
            if not any(entry['reset'] for entry in diffs) and sum(len(item['upsert']) for item in diffs) <= LIMIT:
                result['diff'] = [{**diff, 'lines': [self.render(row) for row in diff['upsert']]} for diff in diffs]
        if 'diff' not in result:
            if self.rendered is None:
                rendered = []
                rows = []
                pending = [next(iter(self.nodes))] if self.nodes else []
                while pending:
                    number = pending.pop()
                    row = self.nodes[number]
                    rows.append([row['role'], row['name'], row.get('value'), row.get('text'), row['states']])
                    line = self.render(row)
                    if line:
                        rendered.append(line)
                    pending.extend(reversed(self.child_ids[number]))
                rendered.sort(key=lambda line: (' [closed under ' in line, '[focused]' not in line))
                self.rendered = rendered, fingerprint(rows)
            rendered, result['stateFingerprint'] = self.rendered
            focus = compact(request.get('focus')).casefold()
            if focus:
                rendered = [line for line in rendered if focus in line.casefold()]
            result['view'] = '\n'.join(rendered[:limit])
            result['omitted'] = max(0, len(rendered) - limit)
        root = next(iter(self.nodes.values()), {})
        result['windowFingerprint'] = fingerprint([self.app, root.get('role'), self.title])
        result['observeMs'] = elapsed(start)
        return result

    def matches(self, expect):
        if 'title' in expect and compact(expect['title']).casefold() not in self.title.casefold():
            return False
        if set(expect) <= {'title'}:
            return bool(expect)
        candidates = [self.nodes.get(expect['id'], {})] if 'id' in expect else self.nodes.values()
        return any(('showing' in row.get('states', []) or 'focused' in row.get('states', []))
                   and row.get('role') != 'password text'
                   and all(key in ('title', 'id') or (item in row.get('states', []) if key == 'state'
                           else row.get(key) == item if key == 'value'
                           else str(item).casefold() in row.get(key, '').casefold())
                           for key, item in expect.items()) for row in candidates)

    def confirm(self, request):
        current = self.snapshot({'limit': 1})
        if request.get('window') != current['window'] or not self.xid:
            return {'status': 'unknown', 'reason': 'The active window changed.', 'window': current['window']}
        for expect in request['expect']:
            if not self.matches(expect):
                label = f"Control {expect['id']}" if 'id' in expect else 'The current tree'
                return {'status': 'unknown', 'reason': label + ' does not show the claimed text, value or state.'}
        return {'status': 'done', 'window': self.window_id, 'revision': self.revision}

    def metrics(self):
        usage = resource.getrusage(resource.RUSAGE_SELF)
        status = Path('/proc/self/status').read_text().splitlines()
        rss = int(next(line for line in status if line.startswith('VmRSS:')).split()[1])
        return {'fullReads': list(self.reads), 'eventToViewMs': list(self.latencies),
                'cpuMs': round(1000 * (usage.ru_utime + usage.ru_stime), 3), 'rssKiB': rss,
                'peakRssKiB': usage.ru_maxrss, 'uptimeMs': elapsed(self.started)}

    def action(self, request, send):
        self.operations.append((request, send))
        if not self.busy:
            self.start_action()

    def start_action(self):
        if not self.operations:
            self.busy = False
            return
        self.busy = True
        request, send = self.operations.popleft()
        start = time.monotonic()

        def done(result):
            send({'actMs': elapsed(start), **result})
            GLib.idle_add(self.start_action)

        try:
            window = self.window_id
            if not self.xid or request.get('window') != window:
                raise ValueError('Refresh the focused window before acting.')
            if self.xid != self.active_xid():
                raise ValueError('Window focus changed. Refresh before acting.')
            if 'revision' in request and request['revision'] != self.revision:
                raise ValueError('The window changed after the visual control was located.')
            number = request.get('id')
            if number is not None and (type(number) is not int or number < 1):
                raise ValueError('Provide a numbered control.')
            obj = self.objects.get(number)
            before = self.nodes.get(number)
            op = request.get('op')
            expect = request.get('expect', {})
            if (not isinstance(expect, dict) or set(expect) - {'id', 'name', 'text', 'value', 'state', 'title'}
                    or ('id' in expect and type(expect['id']) is not int)):
                raise ValueError('Invalid tree expectation.')
            if number is not None and (obj is None or state(obj, 'defunct')):
                raise ValueError(f'Control {number} is unavailable in window {window}.')
            if obj is not None and not state(obj, 'showing'):
                parent = self.nodes.get(before['parent'], {})
                detail = f" Open {parent['id']} {parent['name']} first." if parent.get('role') in MENU_ROLES else ''
                raise ValueError(f'Control {number} is hidden.' + detail)
            if op in ('fill', 'set', 'check', 'choose', 'expand', 'collapse') and obj is None or (
                    op == 'click' and obj is None and 'at' not in request):
                raise ValueError('Select a numbered control.')
            if before and before['role'] == 'password text':
                raise ValueError('Password fields are unavailable.')
            value = request.get('value')
            if op == 'fill' and (not isinstance(value, str) or len(value) > 16000):
                raise ValueError('Provide text up to 16000 characters.')
            if op == 'set' and (type(value) not in (int, float) or not -1e12 <= value <= 1e12):
                raise ValueError('Provide a finite numeric value.')
            if op == 'fill' and obj is not None and text_is(obj, value):
                return done({'verified': True, 'method': 'atspi-text', 'already': True, 'revision': self.revision})
            if op == 'set' and before is not None and before.get('value') == value:
                return done({'verified': True, 'method': 'atspi-value', 'already': True, 'revision': self.revision})
            state_name = {'check': 'checked', 'choose': 'selected', 'expand': 'expanded', 'collapse': 'expanded'}.get(op)
            if op == 'check' and value is not None and not isinstance(value, bool):
                raise ValueError('Pass true or false to check a numbered checkbox.')
            desired = (not state(obj, state_name) if value is None else value) if op == 'check' else op != 'collapse'
            if state_name and state(obj, state_name) == desired:
                return done({'verified': True, 'dispatched': False, 'method': 'atspi-state', 'already': True,
                             'window': window, 'revision': self.revision})

            matched_before = self.matches(expect)
            revision = self.revision
            method = self.dispatch(op, obj, request)
            end = start + VERIFY_MS / 1000

            def verify():
                updated = self.nodes.get(number)
                if obj is not None and updated is not None and self.window_id == window and not state(obj, 'defunct'):
                    # Some toolkits omit value or editable-text events.
                    if op in ('fill', 'set') or (updated == before and not expect):
                        fresh = describe(obj, number, before['parent'])
                        if fresh != updated:
                            self.nodes[number] = fresh
                            self.publish({number: fresh}, [])
                            updated = fresh
                if expect:
                    verified = self.matches(expect) and not matched_before
                elif op == 'fill':
                    verified = updated is not None and self.window_id == window and text_is(obj, value)
                elif op == 'set':
                    verified = updated is not None and updated.get('value') == value
                elif state_name:
                    current = self.objects.get(number)
                    verified = (self.window_id == window and current is not None and not state(current, 'defunct')
                                and state(current, state_name) == desired)
                else:
                    verified = (self.window_id != window or (updated != before and
                        (updated is None or before is not None and
                         [updated.get(k) for k in ('name', 'text', 'value', 'states')] !=
                         [before.get(k) for k in ('name', 'text', 'value', 'states')])))
                if verified or time.monotonic() >= end:
                    done({'verified': verified, 'dispatched': True, 'method': method, 'revision': self.revision,
                          'changed': self.revision != revision, 'window': self.window_id})
                    return GLib.SOURCE_REMOVE
                return GLib.SOURCE_CONTINUE

            GLib.timeout_add(14, verify)
        except (GLib.Error, OSError, ValueError, subprocess.SubprocessError) as error:
            done({'error': compact(error, 550), 'verified': False})

    def dispatch(self, op, obj, request):
        value = request.get('value')
        interfaces = set(optional(obj.get_interfaces, [])) if obj is not None else set()
        if op == 'choose':
            parent = optional(obj.get_parent)
            selection = optional(parent.get_selection_iface) if parent is not None else None
            index = optional(obj.get_index_in_parent, -1)
            if selection is not None and index >= 0 and optional(lambda: selection.select_child(index)):
                return 'atspi-selection'
        if op in ('click', 'check', 'choose', 'expand', 'collapse') and 'Action' in interfaces:
            action = obj.get_action_iface()
            names = [optional(lambda: action.get_action_name(i), '') for i in range(optional(action.get_n_actions, 0))]
            native_ops = {
                'click': ('click', 'press', 'activate', 'toggle', 'open'),
                'check': ('toggle', 'click', 'press', 'activate'),
                'choose': ('select', 'click', 'press', 'activate'),
                'expand': ('expand', 'show menu', 'expand or contract', 'toggle'),
                'collapse': ('collapse', 'expand or contract', 'toggle'),
            }
            live = native_ops[op]
            if op == 'click' and role(obj) == 'menu':
                live += ('expand', 'show menu')
            index = next((i for name in live for i, candidate in enumerate(names) if name == candidate.casefold()), None)
            if index is None and op == 'click' and len(names) == 1 and names[0].casefold() not in ('collapse', 'expand', 'show menu'):
                index = 0
            if index is not None and optional(lambda: action.do_action(index)):
                return 'atspi-action'
        if op == 'click' and obj is not None and role(obj) in SELECTION_ROLES:
            parent = optional(obj.get_parent)
            selection = optional(parent.get_selection_iface) if parent is not None else None
            index = optional(obj.get_index_in_parent, -1)
            if selection is not None and index >= 0 and optional(lambda: selection.select_child(index)):
                return 'atspi-selection'
        if op == 'drag':
            if obj is not None:
                raise ValueError('Drag takes two screenshot coordinates.')
            x, y = self.inside(request.get('at'))
            target_x, target_y = self.inside(request.get('to'))
            xdotool('mousemove', str(x), str(y), 'mousedown', '1', 'sleep', '0.08',
                    'mousemove', str(target_x), str(target_y), 'sleep', '0.08', 'mouseup', '1')
            return 'coordinate-drag'
        if (op == 'fill' and 'EditableText' in interfaces
                and optional(lambda: obj.get_editable_text_iface().set_text_contents(value))):
            return 'atspi-text'
        if op == 'set':
            if 'Value' in interfaces and obj.get_value_iface().set_current_value(value):
                return 'atspi-value'
            raise ValueError('This control does not accept a numeric value through AT-SPI.')
        focused = obj is None or (op != 'click' and 'Component' in interfaces
                                  and optional(obj.get_component_iface().grab_focus))
        if op in ('click', 'fill', 'key', 'type'):
            if focused and (obj is not None or op in ('key', 'type')):
                if op == 'fill':
                    xdotool('key', 'ctrl+a')
                    xdotool('type', '--clearmodifiers', '--', value)
                elif op in ('click', 'key'):
                    key = request.get('key', 'Return')
                    if not isinstance(key, str) or not key or len(key) > 80 or not all(
                            char.isascii() and (char.isalnum() or char in '+_') for char in key):
                        raise ValueError('Provide one X11 key or chord.')
                    xdotool('key', '--clearmodifiers', key)
                else:
                    if not isinstance(value, str) or len(value) > 16000:
                        raise ValueError('Provide text up to 16000 characters.')
                    xdotool('type', '--clearmodifiers', '--', value)
                return 'keyboard'
            if op == 'click':
                point = request.get('at')
                if obj is not None and 'Component' in interfaces:
                    box = obj.get_component_iface().get_extents(Atspi.CoordType.SCREEN)
                    if box.width <= 0 or box.height <= 0:
                        raise ValueError('The numbered control has no visible bounds.')
                    point = {'x': box.x + box.width // 2, 'y': box.y + box.height // 2}
                x, y = self.inside(point)
                xdotool('mousemove', str(x), str(y), 'click', '1')
                return 'coordinate'
        raise ValueError('The selected action is unavailable.')

    def bounds(self):
        output = subprocess.check_output(['xwininfo', '-id', str(self.xid)], timeout=1, text=True,
                                         env={**os.environ, 'LC_ALL': 'C'}, stderr=subprocess.DEVNULL)
        fields = re.search(r'Absolute upper-left X:\s*(-?\d+)\s+Absolute upper-left Y:\s*(-?\d+)', output)
        width = re.search(r'^\s*Width:\s*(\d+)', output, re.M)
        height = re.search(r'^\s*Height:\s*(\d+)', output, re.M)
        if not fields or not width or not height:
            raise ValueError('The focused window has no visible bounds.')
        x, y = map(int, fields.groups())
        width, height = int(width[1]), int(height[1])
        return max(0, x), max(0, y), min(1280, x + width), min(800, y + height)

    def inside(self, point, bounds=None):
        if not isinstance(point, dict):
            raise ValueError('Provide a point inside the focused window.')
        x, y = point.get('x'), point.get('y')
        left, top, right, bottom = bounds or self.bounds()
        if type(x) is not int or type(y) is not int or not (left <= x < right and top <= y < bottom):
            raise ValueError('Point is outside the focused window.')
        return x, y

    def screenshot(self, request, crop=False):
        if request.get('window') != self.window_id or not self.xid or self.xid != self.active_xid():
            raise ValueError('Refresh the focused window before taking a screenshot.')
        bounds = self.bounds()
        left, top, right, bottom = bounds
        region = request.get('region', {'x': left, 'y': top, 'width': right - left, 'height': bottom - top})
        x, y = self.inside(region, bounds)
        width, height = region.get('width'), region.get('height')
        max_width, max_height = (480, 360) if crop else (1280, 800)
        if type(width) is not int or type(height) is not int or not 1 <= width <= max_width or not 1 <= height <= max_height:
            raise ValueError(f'Image bounds must fit inside {max_width} by {max_height} pixels.')
        self.inside({'x': x + width - 1, 'y': y + height - 1}, bounds)
        kind = 'png' if crop else 'jpeg'
        image = subprocess.check_output(['import', '-window', 'root', '-crop',
                                         f'{width}x{height}+{x}+{y}', '-quality', '82', kind + ':-'], timeout=8)
        if self.xid != self.active_xid():
            raise ValueError('Window focus changed during capture.')
        return {'image': base64.b64encode(image).decode(), 'mimeType': 'image/' + kind,
                'x': x, 'y': y, 'width': width, 'height': height, 'window': self.window_id}

    def request(self, request, send):
        try:
            op = request.get('method')
            if op == 'observe':
                send(self.snapshot(request))
            elif op == 'metrics':
                send(self.metrics())
            elif op == 'confirm':
                send(self.confirm(request))
            elif op in ('crop', 'screenshot'):
                send(self.screenshot(request, crop=op == 'crop'))
            elif op == 'act':
                self.action(request, send)
            else:
                send({'error': 'Unknown desktop method.'})
        except (GLib.Error, OSError, ValueError, subprocess.SubprocessError) as error:
            send({'error': compact(error, 550)})


def xdotool(*args):
    subprocess.run(['xdotool', *args], check=True, timeout=4, capture_output=True)


def listen(observer, name):
    listener = socket.socket(socket.AF_UNIX)
    listener.bind(name)
    listener.listen(12)
    peers = set()

    def accept(*_):
        peer, _ = listener.accept()
        peers.add(peer)
        incoming = bytearray()

        def close():
            peers.discard(peer)
            peer.close()

        def read(_, condition):
            if condition & (GLib.IO_HUP | GLib.IO_ERR):
                close()
                return GLib.SOURCE_REMOVE
            try:
                chunk = peer.recv(65536)
                if not chunk:
                    close()
                    return GLib.SOURCE_REMOVE
                incoming.extend(chunk)
                if len(incoming) > 128 * 1024:
                    close()
                    return GLib.SOURCE_REMOVE
                while b'\n' in incoming:
                    line, _, remainder = incoming.partition(b'\n')
                    incoming[:] = remainder
                    request = json.loads(line)
                    if not isinstance(request, dict):
                        raise ValueError('Provide a request object.')
                    request_id = request.get('requestId')

                    def send(result, request_id=request_id):
                        if peer in peers:
                            try:
                                peer.sendall(json.dumps({'requestId': request_id, **result}).encode() + b'\n')
                            except OSError:
                                pass

                    observer.request(request, send)
            except (ValueError, OSError):
                close()
                return GLib.SOURCE_REMOVE
            return GLib.SOURCE_CONTINUE

        GLib.io_add_watch(peer.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, read)
        return GLib.SOURCE_CONTINUE

    GLib.io_add_watch(listener.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN, accept)
    GLib.MainLoop().run()


if __name__ == '__main__':
    name = os.environ['HOPPER_DESKTOP_SOCKET']
    os.umask(0o077)
    listen(Observer(), name)

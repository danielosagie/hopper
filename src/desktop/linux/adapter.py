"""Expose B3's Observer through the shared desktop transport."""
import json
import os
import subprocess
import sys

if 'DBUS_SESSION_BUS_ADDRESS' not in os.environ:
    with open('/run/desktop/bus', encoding='utf-8') as bus:
        os.environ['DBUS_SESSION_BUS_ADDRESS'] = bus.read().strip()
observer_directory = sys.argv[1] if len(sys.argv) > 1 else '/opt/hopper/bench/desktop'
sys.path.insert(0, observer_directory)
from observer import Atspi, GLib, Observer, optional, state

ROLES = {
    'push button': 'button', 'toggle button': 'button', 'check box': 'checkbox',
    'radio button': 'radio', 'menu item': 'menuitem', 'check menu item': 'menuitem',
    'radio menu item': 'menuitem', 'text': 'text', 'entry': 'edit', 'password text': 'edit',
    'list item': 'option', 'tree item': 'treeitem', 'page tab': 'tab', 'frame': 'window',
    'scroll bar': 'scrollbar', 'scroll pane': 'scrollpane', 'tool bar': 'toolbar',
    'menu bar': 'menubar', 'status bar': 'status', 'drawing area': 'canvas', 'filler': 'pane',
}


class Adapter:
    def __init__(self):
        self.observer = Observer()
        self.details = {}

    def describe(self, token):
        obs = self.observer
        info = obs.nodes[token]
        saved = self.details.get(token)
        if saved is None or saved[0] is not info:
            saved = info, self.read(token, info)
            self.details[token] = saved
        row = saved[1]
        if row['offscreen'] or row['password']:
            return row
        return {**row, 'children': [self.describe(child) for child in obs.child_ids[token]]}

    def read(self, token, info):
        obs = self.observer
        states = info['states']
        native_role = info['role']
        role = ROLES.get(native_role, native_role)
        if 'editable' in states and role == 'text':
            role = 'edit'
        row = {'token': token, 'role': role, 'name': info['name'], 'states': [
            name for name in ('focused', 'checked', 'selected', 'expanded') if name in states
        ], 'offscreen': info['parent'] is not None and 'showing' not in states and 'focused' not in states,
            'password': native_role == 'password text', 'disabled': 'enabled' not in states}
        if row['offscreen'] or row['password']:
            return row
        obj = obs.objects[token]
        interfaces = optional(obj.get_interfaces, [])
        if hasattr(obj, 'get_accessible_id'):
            row['automationId'] = optional(obj.get_accessible_id, '')
        actions = []
        if info.get('actions') or role in ('button', 'menuitem'):
            actions.append('click')
        if native_role in ('toggle button', 'check box', 'check menu item'):
            actions.append('check')
        if native_role in ('radio button', 'list item', 'table cell', 'tree item', 'page tab'):
            actions.append('choose')
        if 'EditableText' in interfaces:
            actions.append('fill')
        if 'Value' in interfaces:
            actions.append('set')
        names = {name.casefold() for name in info.get('actions', [])}
        desired = 'collapse' if 'expanded' in states else 'expand'
        if names.intersection({desired, 'toggle', 'expand or contract'}) and hasattr(Atspi.StateType, 'EXPANDABLE') and state(obj, 'expandable'):
            actions.append(desired)
        if role == 'scrollbar' and 'Value' in interfaces:
            actions.append('scroll')
        if 'value' in info or 'text' in info:
            row['value'] = info.get('value', info.get('text'))
        row['actions'] = actions
        if role == 'canvas' or not info['name'] and actions and role != 'edit':
            component = obj.get_component_iface()
            extents = optional(lambda: component.get_extents(Atspi.CoordType.SCREEN)) if component else None
            row['bounds'] = {key: getattr(extents, key) for key in ('x', 'y', 'width', 'height')} if extents else None
        return row

    def observe(self):
        obs = self.observer
        if not obs.xid or obs.xid != obs.active_xid():
            raise ValueError('Focus a window in the benchmark container.')
        self.details = {token: row for token, row in self.details.items() if token in obs.nodes}
        left, top, right, bottom = obs.bounds()
        bounds = {'x': left, 'y': top, 'width': right - left, 'height': bottom - top}
        roots = [token for token, parent in obs.parents.items() if parent is None]
        tree = [self.describe(token) for token in roots] or [
            {'token': 'canvas', 'role': 'canvas', 'name': obs.title, 'bounds': bounds}
        ]
        return {'source': 'atspi', 'window': str(obs.window_id), 'revision': obs.revision,
                'title': obs.title, 'app': obs.app, 'tree': tree, 'bounds': bounds}

    def action(self, request, send):
        obs = self.observer
        token = request.pop('token', None)
        expectation = request.pop('expect', None)
        op = request['op']
        if op in ('choose', 'check'):
            if token not in obs.nodes:
                raise ValueError('Select a numbered control.')
            flag = 'checked' if op == 'check' else 'selected'
            desired = request.get('value')
            current = flag in obs.nodes[token]['states']
            if op == 'choose' and current or op == 'check' and isinstance(desired, bool) and desired == current:
                return send({'verified': True, 'dispatched': False, 'method': 'atspi-state',
                             'proof': {'state': obs.nodes[token]['states']}, 'window': str(obs.window_id)})
            request['op'] = 'click'
            if expectation is None and (op == 'choose' or desired is True or desired is None and not current):
                expectation = {'token': token, 'state': flag}
        elif op == 'press':
            request['op'] = 'key'
            key = request.get('key', '')
            request['key'] = {'enter': 'Return', 'return': 'Return', 'esc': 'Escape'}.get(key.lower(), key)
        elif op == 'scroll':
            if token not in obs.objects:
                raise ValueError('Choose a numbered scrollbar.')
            iface = obs.objects[token].get_value_iface()
            if iface is None:
                raise ValueError('This control does not expose a scroll value.')
            offset = (iface.get_maximum_value() - iface.get_minimum_value()) / 10
            target = iface.get_current_value() + (offset if request.get('dy', 1) > 0 else -offset)
            request['op'] = 'set'
            request['value'] = min(iface.get_maximum_value(), max(iface.get_minimum_value(), target))
        elif op in ('expand', 'collapse'):
            if obs.xid != obs.active_xid() or token not in obs.objects or 'showing' not in obs.nodes[token]['states']:
                raise ValueError('Refresh the focused expander.')
            obj = obs.objects[token]
            names = obs.nodes[token].get('actions', [])
            index = next((i for i, name in enumerate(names) if name.casefold() == op), None)
            if index is None:
                index = next((i for i, name in enumerate(names) if name.casefold() in ('toggle', 'expand or contract')), None)
            if index is None or not optional(lambda: obj.get_action_iface().do_action(index)):
                raise ValueError('The expander did not accept the action.')

            def read_back():
                flag = state(obj, 'expanded')
                send({'verified': flag == (op == 'expand'), 'dispatched': True, 'fallback': False,
                      'method': 'atspi-action', 'proof': {'expanded': flag}, 'window': str(obs.window_id)})
                return GLib.SOURCE_REMOVE

            GLib.timeout_add(35, read_back)
            return None
        if token is not None:
            request['id'] = token
        if expectation is not None:
            request['expect'] = {**expectation, 'id': expectation['token']}
            del request['expect']['token']

        def complete(result):
            proof_node = (expectation or {}).get('token', token)
            if result.get('verified') and proof_node in obs.nodes:
                row = obs.nodes[proof_node]
                result['proof'] = {key: row[key] for key in ('value', 'text', 'states') if key in row}
                if op == 'check' and request.get('value') is False:
                    result['verified'] = 'checked' not in row['states']
            result['fallback'] = result.get('method') in ('keyboard', 'coordinate')
            if 'window' in result:
                result['window'] = str(result['window'])
            send(result)

        obs.action(request, complete)

    def call(self, request, send):
        obs = self.observer
        method = request['method']
        if method == 'observe':
            return send(self.observe())
        if method == 'metrics':
            return send(obs.metrics())
        if method not in ('screenshot', 'act'):
            raise ValueError('Unknown desktop method.')
        window = request.get('window')
        if window is None and method == 'screenshot':
            window = str(obs.window_id)
        if window != str(obs.window_id):
            raise ValueError('Refresh the desktop view.')
        request['window'] = obs.window_id
        if method == 'act':
            return self.action(request, send)
        cropped = request.get('region') is not None
        if not cropped:
            request.pop('region', None)
        result = obs.screenshot(request, crop=cropped)
        result['window'] = str(result['window'])
        return send(result)


def main():
    adapter = Adapter()
    loop = GLib.MainLoop()
    pending = bytearray()

    def receive(fd, flags):
        chunk = os.read(fd, 65536)
        if not chunk:
            loop.quit()
            return GLib.SOURCE_REMOVE
        pending.extend(chunk)
        if len(pending) > 128 * 1024:
            loop.quit()
            return GLib.SOURCE_REMOVE
        while b'\n' in pending:
            line, _, rest = pending.partition(b'\n')
            pending[:] = rest
            request = json.loads(line)

            def send(result, rid=request['requestId']):
                print(json.dumps({'requestId': rid, **result}), flush=True)

            try:
                adapter.call(request, send)
            except (KeyError, ValueError, GLib.Error, OSError, subprocess.SubprocessError) as error:
                send({'error': str(error)})
        return GLib.SOURCE_CONTINUE

    GLib.io_add_watch(sys.stdin.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, receive)
    try:
        loop.run()
    finally:
        adapter.observer.x11.terminate()


if __name__ == '__main__':
    main()

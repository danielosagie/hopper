"""Native GTK tasks inside the disposable B3 Xvfb session."""
import ctypes as C
import hashlib
import json
import math
import os
import sys
import time

import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gdk, GLib, Gtk

kind, raw_seed = sys.argv[1:3]
seed = int(raw_seed)
x11 = C.CDLL("libX11.so.6")
xtest = C.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = C.c_void_p
x11.XOpenDisplay.argtypes = [C.c_char_p]
x11.XFlush.argtypes = [C.c_void_p]
x11.XStringToKeysym.argtypes = [C.c_char_p]
x11.XStringToKeysym.restype = C.c_ulong
x11.XKeysymToKeycode.argtypes = [C.c_void_p, C.c_ulong]
x11.XKeysymToKeycode.restype = C.c_uint
xtest.XTestFakeMotionEvent.argtypes = [C.c_void_p, C.c_int, C.c_int, C.c_int, C.c_ulong]
xtest.XTestFakeButtonEvent.argtypes = [C.c_void_p, C.c_uint, C.c_int, C.c_ulong]
xtest.XTestFakeKeyEvent.argtypes = [C.c_void_p, C.c_uint, C.c_int, C.c_ulong]
display = x11.XOpenDisplay(None)
assert display

window = Gtk.Window(title="Hopper motion task")
window.set_default_size(700, 480)
window.connect("destroy", Gtk.main_quit)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, margin=22)
window.add(box)
rows = []
marks = []
watches = {}
events = []
answers = []
revision = 0
last_change = 0
previous = None
animations = 0
passed = False
pressed = False


def now():
    return time.monotonic() * 1000


def mark(event, name):
    marks.append({"event": event, "name": name, "at": now()})


def register(widget, label, role):
    rows.append((widget, label, role))
    widget.get_accessible().set_name(label)
    return widget


def text(value, parent=box):
    widget = Gtk.Label(label=value, xalign=0)
    register(widget, value, "text")
    parent.pack_start(widget, False, False, 0)
    return widget


def button(value, parent=box):
    widget = Gtk.Button(label=value, halign=Gtk.Align.START)
    register(widget, value, "button")
    parent.pack_start(widget, False, False, 0)
    return widget


def status(value):
    message.set_text(value)


def finish(name, value):
    global passed
    passed = True
    mark("acted", name)
    status(value)


def delayed(ms, callback):
    GLib.timeout_add(ms, lambda: (callback(), False)[1])


def origin():
    return window.get_window().get_origin()[-2:]


def visible_rows():
    ox, oy = origin()
    result = []
    for widget, initial, role in rows:
        if not widget.get_mapped():
            continue
        coord = widget.translate_coordinates(window, 0, 0)
        width, height = widget.get_allocated_width(), widget.get_allocated_height()
        if coord is None or width <= 1 or height <= 1:
            continue
        x, y = coord
        label = widget.get_text() if isinstance(widget, Gtk.Label) else initial
        result.append({
            "label": label, "role": role, "x": int(ox + x + width / 2), "y": int(oy + y + height / 2),
            "disabled": not widget.get_sensitive(),
        })
    return result


def sample():
    global revision, last_change, previous
    controls = visible_rows()
    if controls != previous:
        previous = controls
        revision += 1
        last_change = now()
    for watch in watches.values():
        target = watch["target"].casefold()
        found = " ".join(row["label"] for row in controls if target in row["label"].casefold())[:260]
        old = watch["last"]
        event = watch["event"]
        if (event == "appears" and found and found != old) or (event == "disappears" and old and not found):
            events.append({"event": event, "target": watch["target"], "text": found or old, "at": now()})
            del events[:-40]
        watch["last"] = found
    return controls


def match(target):
    target = target.casefold()
    controls = sample()
    exact = [row for row in controls if row["label"].casefold() == target]
    return exact or [row for row in controls if target in row["label"].casefold()]


def evaluate(rule):
    matching = match(rule["target"])
    row = matching[0] if len(matching) == 1 else None
    count = len(matching)
    state = rule["state"]
    present = {
        "enabled": bool(row and not row["disabled"]),
        "visible": bool(row),
        "text": bool(count),
        "hidden": not count,
        "count": count >= rule.get("min", 0),
    }
    return {"pass": present[state], "count": count,
            "point": {"x": row["x"], "y": row["y"]} if row else None,
            "text": row["label"] if row else None}


def pointer(at):
    x, y = int(at["x"]), int(at["y"])
    ox, oy = origin()
    if not (ox <= x < ox + window.get_allocated_width() and oy <= y < oy + window.get_allocated_height()):
        raise ValueError("Pointer is outside the task window.")
    xtest.XTestFakeMotionEvent(display, -1, x, y, 0)


def mouse(number, state):
    xtest.XTestFakeButtonEvent(display, number, state, 0)
    x11.XFlush(display)


def capture():
    image = Gdk.pixbuf_get_from_window(window.get_window(), 0, 0, window.get_allocated_width(),
                                        window.get_allocated_height())
    return hashlib.sha256(image.get_pixels()).hexdigest()


message = text("")
heading = text({
    "dev-gtk-toast": "Draft editor",
    "dev-gtk-hover": "Report actions",
    "dev-gtk-drag": "File sorter",
    "dev-gtk-confirm": "Transfer station",
    "dev-gtk-loading": "Record index",
}[kind])
box.reorder_child(heading, 0)
if kind == "dev-gtk-toast":
    begin = button("Save draft")
    code = "REF-" + str(1000 + seed % 9000)
    notice = text("Saved. Reference " + code)
    notice.set_no_show_all(True)
    def save(_):
        begin.set_sensitive(False)
        notice.show()
        mark("visible", "Reference")
        def expire():
            notice.hide()
            mark("closed", "Reference")
        delayed(900 + seed % 150, expire)
    begin.connect("clicked", save)
elif kind == "dev-gtk-hover":
    begin = button("More actions")
    menu = button("Export text")
    menu.set_no_show_all(True)
    def reveal(*_):
        if not menu.get_visible():
            menu.show()
            mark("visible", "Export text")
            def expire():
                if menu.get_visible():
                    menu.hide()
                    mark("closed", "Export text")
            delayed(1350 + seed % 300, expire)
    begin.add_events(Gdk.EventMask.ENTER_NOTIFY_MASK)
    begin.connect("enter-notify-event", reveal)
    def export(_):
        finish("Export text", "Text exported")
        menu.hide()
        mark("closed", "Export text")
    menu.connect("clicked", export)
elif kind == "dev-gtk-drag":
    desk = Gtk.Fixed()
    box.pack_start(desk, True, True, 0)
    source = register(Gtk.EventBox(), "Source", "tile")
    destination = register(Gtk.EventBox(), "Drop zone", "target")
    for widget, title, x, y in [(source, "Source", 60, 75), (destination, "Drop zone", 440, 190 + seed % 80)]:
        widget.set_size_request(140, 72)
        style = Gtk.CssProvider()
        style.load_from_data(b"eventbox {background:#9dbdff;border:1px solid #223963}")
        widget.get_style_context().add_provider(style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        widget.add(Gtk.Label(label=title))
        desk.put(widget, x, y)
    def begin_drag(widget, event):
        global pressed
        pressed = True
        mark("visible", "Drop zone")
    def drop(widget, event):
        global pressed
        if not pressed:
            return
        pressed = False
        target = match("Drop zone")[0]
        if abs(event.x_root - target["x"]) <= 70 and abs(event.y_root - target["y"]) <= 36:
            finish("Drop zone", "File moved")
    source.connect("button-press-event", begin_drag)
    source.connect("button-release-event", drop)
elif kind == "dev-gtk-confirm":
    begin = button("Start transfer")
    approve = button("Approve transfer")
    approve.set_no_show_all(True)
    def start_transfer(_):
        begin.set_sensitive(False)
        def open_confirmation():
            approve.show()
            mark("visible", "Approve transfer")
            def expire():
                if approve.get_visible():
                    approve.hide()
                    mark("closed", "Approve transfer")
                    status("Transfer expired")
            delayed(2000, expire)
        delayed(160 + seed % 100, open_confirmation)
    def approve_transfer(_):
        finish("Approve transfer", "Transfer approved")
        approve.hide()
        mark("closed", "Approve transfer")
    begin.connect("clicked", start_transfer)
    approve.connect("clicked", approve_transfer)
else:
    begin = button("Load records")
    revealer = Gtk.Revealer(transition_type=Gtk.RevealerTransitionType.SLIDE_DOWN, transition_duration=270)
    box.pack_start(revealer, False, False, 0)
    list_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
    revealer.add(list_box)
    orchid = button("Orchid", list_box)
    orchid.set_sensitive(False)
    button("Poppy", list_box)
    def load(_):
        begin.set_sensitive(False)
        status("Loading records")
        def reveal():
            global animations
            animations = 1
            revealer.set_reveal_child(True)
            def ready():
                global animations
                animations = 0
                orchid.set_sensitive(True)
                mark("visible", "Orchid")
                status("Records loaded")
            delayed(270, ready)
        delayed(420 + seed % 170, reveal)
    begin.connect("clicked", load)
    orchid.connect("clicked", lambda _: finish("Orchid", "Opened Orchid"))


def respond(request, result=None, error=None):
    print(json.dumps({"id": request["id"], "result": result, "error": error}), flush=True)


def handle(request):
    method = request["method"]
    args = request.get("args") or {}
    if method in ("frame", "condition"):
        def tick(widget, clock):
            value = evaluate(args) if method == "condition" else clock.get_frame_time() / 1000
            respond(request, value)
            return False
        window.add_tick_callback(tick)
        return
    if method == "observe":
        controls = sample()
        value = {"text": "\n".join(row["label"] for row in controls), "controls": controls}
    elif method == "point":
        seen = evaluate({"state": "enabled", "target": args})
        value = seen["point"] if seen["pass"] else None
    elif method == "watch":
        watches[(args["event"], args["target"])] = {**args, "last": ""}
        value = None
    elif method == "drain":
        value = events.copy()
        events.clear()
    elif method == "beginAction":
        global last_change
        sample()
        last_change = now()
        value = None
    elif method == "mutations":
        sample()
        value = {"count": revision, "quietMs": now() - last_change}
    elif method == "pixels":
        value = capture()
    elif method == "animations":
        value = animations
    elif method == "pending" or method == "start":
        value = 0
    elif method == "answer":
        answers.append(args)
        value = None
    elif method == "check":
        ok = any(code in answer for answer in answers) if kind == "dev-gtk-toast" else passed
        value = {"success": ok, "marks": marks}
    elif method == "input":
        op = args["op"]
        if args.get("target"):
            pointer(args["target"])
            x11.XFlush(display)
        if op == "click":
            mouse(1, 1)
            mouse(1, 0)
        elif op == "press":
            keys = {"ArrowUp": "Up", "ArrowDown": "Down", "ArrowLeft": "Left", "ArrowRight": "Right",
                    "Enter": "Return", "Space": "space", "PageUp": "Prior", "PageDown": "Next"}
            codepoint = x11.XStringToKeysym(keys.get(args["key"], args["key"]).encode())
            keycode = x11.XKeysymToKeycode(display, codepoint)
            for state in [1, 0]:
                xtest.XTestFakeKeyEvent(display, keycode, state, 0)
            x11.XFlush(display)
        elif op == "scroll":
            key = 5 if args["dy"] > 0 else 4
            for _ in range(min(28, math.ceil(abs(args["dy"]) / 50))):
                mouse(key, 1)
                mouse(key, 0)
        elif op == "drag":
            start, end = args["target"], args["to"]
            pointer(end)
            pointer(start)
            mouse(1, 1)
            progress = 0
            def drag_next():
                nonlocal progress
                progress += 1
                fraction = progress / 10
                pointer({axis: start[axis] + (end[axis] - start[axis]) * fraction for axis in ["x", "y"]})
                x11.XFlush(display)
                if progress < 10:
                    return True
                mouse(1, 0)
                respond(request)
                return False
            GLib.timeout_add(16 if args.get("paced") else 4, drag_next)
            return
        value = None
    else:
        raise ValueError("Unknown desktop method.")
    respond(request, value)


def receive(fd, condition):
    line = sys.stdin.readline()
    if not line:
        Gtk.main_quit()
        return False
    request = json.loads(line)
    try:
        handle(request)
    except Exception as error:
        respond(request, error=str(error))
    return True


window.show_all()
delayed(100, lambda: print(json.dumps({"ready": True}), flush=True))
GLib.io_add_watch(sys.stdin, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, receive)
GLib.timeout_add(16, lambda: (sample(), True)[1])
Gtk.main()

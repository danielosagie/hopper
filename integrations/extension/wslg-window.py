"""Find the WSLg X11 window owned by the scratch browser and click only inside it."""

import ctypes as c
import sys
import time

x = c.CDLL("libX11.so.6")
t = c.CDLL("libXtst.so.6")
XID = c.c_ulong
D = c.c_void_p


def bind(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.argtypes = args
    fn.restype = result
    return fn


p = c.POINTER
display = bind(x, "XOpenDisplay", D, c.c_char_p)(None)
assert display, "Cannot open the WSLg X11 display"
root = bind(x, "XDefaultRootWindow", XID, D)(display)
query_tree = bind(x, "XQueryTree", c.c_int, D, XID, p(XID), p(XID), p(p(XID)), p(c.c_uint))
atom = bind(x, "XInternAtom", XID, D, c.c_char_p, c.c_int)(display, b"_NET_WM_PID", 0)
get_property = bind(x, "XGetWindowProperty", c.c_int, D, XID, XID, c.c_long,
                    c.c_long, c.c_int, XID, p(XID), p(c.c_int), p(XID), p(XID), p(D))
free = bind(x, "XFree", c.c_int, D)


def children(window):
    root_id, parent, count, ids = XID(), XID(), c.c_uint(), p(XID)()
    if not query_tree(display, window, c.byref(root_id), c.byref(parent), c.byref(ids), c.byref(count)):
        return []
    result = list(ids[:count.value]) if ids else []
    if ids:
        free(ids)
    return result


def pid(window):
    kind, fmt, count, remaining, data = XID(), c.c_int(), XID(), XID(), D()
    get_property(display, window, atom, 0, 1, 0, 0, c.byref(kind), c.byref(fmt), c.byref(count),
                 c.byref(remaining), c.byref(data))
    if not data:
        return None
    try:
        return c.cast(data, p(XID))[0] if fmt.value == 32 and count.value else None
    finally:
        free(data)


def size(window):
    root_id, left, top = XID(), c.c_int(), c.c_int()
    w, h, border, depth = (c.c_uint() for _ in range(4))
    geometry = bind(x, "XGetGeometry", c.c_int, D, XID, p(XID), p(c.c_int), p(c.c_int),
                    p(c.c_uint), p(c.c_uint), p(c.c_uint), p(c.c_uint))
    assert geometry(display, window, c.byref(root_id), c.byref(left), c.byref(top), c.byref(w),
                    c.byref(h), c.byref(border), c.byref(depth))
    return w.value, h.value


def find(window, owner):
    if pid(window) == owner and all(value >= 300 for value in size(window)):
        return window
    for child in children(window):
        result = find(child, owner)
        if result:
            return result
    return None


command, owner, *args = sys.argv[1:]
window = find(root, int(owner))
assert window, "Cannot find the scratch Chromium window"
width, height = size(window)
if command == "find":
    print(window, width, height)
else:
    if command == "click-color":
        red, green, blue = map(int, args)
        offset = max(0, width - 320)
        scan_width, scan_height = width - offset - 4, 56
        get_image = bind(x, "XGetImage", D, D, XID, c.c_int, c.c_int, c.c_uint, c.c_uint, XID, c.c_int)
        pixel = bind(x, "XGetPixel", XID, D, c.c_int, c.c_int)
        image = get_image(display, window, offset, 36, scan_width, scan_height, XID(-1), 2)
        assert image, "Cannot read the scratch Chromium toolbar"
        color = (red << 16) | (green << 8) | blue
        points = [(i, j) for j in range(scan_height) for i in range(scan_width)
                  if pixel(image, i, j) & 0xffffff == color]
        bind(x, "XDestroyImage", c.c_int, D)(image)
        assert 30 <= len(points) <= 340, f"Cannot identify the Hopper icon from {len(points)} pixels"
        left = offset + round(sum(i for i, _ in points) / len(points))
        top = 36 + round(sum(j for _, j in points) / len(points))
        expected = window
    else:
        assert command == "click"
        expected, left, top = map(int, args)
    assert window == expected and 0 <= left < width and 0 <= top < height
    x_root, y_root, child = c.c_int(), c.c_int(), XID()
    translate = bind(x, "XTranslateCoordinates", c.c_int, D, XID, XID, c.c_int,
                     c.c_int, p(c.c_int), p(c.c_int), p(XID))
    assert translate(display, window, root, left, top, c.byref(x_root), c.byref(y_root), c.byref(child))
    bind(x, "XRaiseWindow", c.c_int, D, XID)(display, window)
    bind(x, "XSetInputFocus", c.c_int, D, XID, c.c_int, XID)(display, window, 1, 0)
    motion = bind(t, "XTestFakeMotionEvent", c.c_int, D, c.c_int, c.c_int, c.c_int, XID)
    sync = bind(x, "XSync", c.c_int, D, c.c_int)
    assert motion(display, -1, x_root.value, y_root.value, 0)
    sync(display, 0)
    query_pointer = bind(x, "XQueryPointer", c.c_int, D, XID, p(XID), p(XID),
                         p(c.c_int), p(c.c_int), p(c.c_int), p(c.c_int), p(c.c_uint))
    root_return, pointer_child, mask = XID(), XID(), c.c_uint()
    rx, ry, wx, wy = (c.c_int() for _ in range(4))
    assert query_pointer(display, root, c.byref(root_return), c.byref(pointer_child),
                         c.byref(rx), c.byref(ry), c.byref(wx), c.byref(wy), c.byref(mask))
    if not child.value or pointer_child.value != child.value:
        raise RuntimeError(f"Pointer check failed at {x_root.value}, {y_root.value}, "
                           f"pointer at {rx.value}, {ry.value}, window {window}, "
                           f"expected {child.value}, actual {pointer_child.value}")
    button = bind(t, "XTestFakeButtonEvent", c.c_int, D, c.c_uint, c.c_int, XID)
    stamp = time.monotonic_ns()
    assert button(display, 1, 1, 0) and button(display, 1, 0, 0)
    sync(display, 0)
    print(stamp / 1_000_000)

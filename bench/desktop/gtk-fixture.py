"""Small GTK fixture used to measure the observer independently of model tasks."""
import os
import time
from pathlib import Path
import gi

gi.require_version('Gtk', '3.0')
from gi.repository import Gtk, GLib

os.environ.setdefault('NO_AT_BRIDGE', '0')
window = Gtk.Window(title='Hopper desktop fixture')
window.set_default_size(400, 270)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
window.add(box)
entry = Gtk.Entry()
entry.get_accessible().set_name('Fixture entry')
box.pack_start(entry, False, False, 0)
slider = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 100, 1)
slider.get_accessible().set_name('Fixture level')
box.pack_start(slider, False, False, 0)
toggle = Gtk.CheckButton(label='Fixture checkbox')
box.pack_start(toggle, False, False, 0)
label = Gtk.Label(label='Closed')
box.pack_start(label, False, False, 0)
button = Gtk.Button(label='Create dialog')
box.pack_start(button, False, False, 0)


def on_click(_):
    dialog = Gtk.Dialog(title='Hopper fixture dialog', transient_for=window)
    dialog.add_button('Close dialog', Gtk.ResponseType.CLOSE)
    dialog.connect('response', lambda target, *_: target.destroy())
    dialog.show_all()
    dialog.present()


def toggle_label():
    label.set_text('Pulse ' + str(time.monotonic_ns()))
    return True


button.connect('clicked', on_click)
window.connect('destroy', Gtk.main_quit)
window.show_all()
window.present()
if Path('/tmp/hopper-fixture-pulse').exists():
    GLib.timeout_add(120, toggle_label)
Gtk.main()

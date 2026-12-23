#!/usr/bin/env python3
"""可多選的選圖視窗。把選到的路徑以 JSON 陣列印出來，取消則印出 []。"""
import json
import os
import sys

import gi
gi.require_version("Gtk", "3.0")
gi.require_version("GdkPixbuf", "2.0")
from gi.repository import GdkPixbuf, GLib, Gtk  # noqa: E402

PREVIEW = 260


def update_preview(dialog, image):
    path = dialog.get_preview_filename()
    try:
        if not path or not os.path.isfile(path):
            raise ValueError
        pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, PREVIEW, PREVIEW, True)
        image.set_from_pixbuf(pixbuf.apply_embedded_orientation())
        dialog.set_preview_widget_active(True)
    except (GLib.Error, ValueError):
        dialog.set_preview_widget_active(False)


def create_dialog(title, start=""):
    dialog = Gtk.FileChooserDialog(title=title, action=Gtk.FileChooserAction.OPEN)
    dialog.add_buttons("取消", Gtk.ResponseType.CANCEL, "選擇", Gtk.ResponseType.ACCEPT)
    dialog.set_default_response(Gtk.ResponseType.ACCEPT)
    dialog.set_select_multiple(True)
    dialog.set_local_only(True)
    dialog.set_icon_name("image-x-generic")
    dialog.set_keep_above(True)     # 由桌面組件開啟，避免被其他視窗蓋住

    images = Gtk.FileFilter()
    images.set_name("圖片")
    images.add_mime_type("image/*")
    dialog.add_filter(images)

    preview = Gtk.Image()
    preview.set_size_request(PREVIEW + 20, -1)
    dialog.set_preview_widget(preview)
    dialog.set_use_preview_label(False)
    dialog.connect("update-preview", update_preview, preview)

    hint = Gtk.Label(label="按住 Ctrl 點選多張，或按住 Shift 選取連續的圖片，Ctrl+A 全選")
    dialog.set_extra_widget(hint)

    folder = start if os.path.isdir(start) else os.path.dirname(start)
    if not os.path.isdir(folder):
        folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) or os.path.expanduser("~")
    dialog.set_current_folder(folder)
    return dialog


def main():
    title, start = (sys.argv[1:] + ["", ""])[:2]
    dialog = create_dialog(title or "選擇圖片", start)
    accepted = dialog.run() == Gtk.ResponseType.ACCEPT
    paths = [p for p in dialog.get_filenames() if os.path.isfile(p)] if accepted else []
    print(json.dumps(paths))


if __name__ == "__main__":
    main()

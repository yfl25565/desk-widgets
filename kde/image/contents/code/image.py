#!/usr/bin/env python3
"""把圖片和資料夾展開成清單，並量出每張圖轉正後的寬高。只讀檔頭，不解碼整張圖。

image.py list <路徑>...   印出 JSON：[{"path": ..., "w": ..., "h": ...}, ...]
資料夾裡的圖依檔名排序（數字照大小）；量不到大小的檔案略過。
"""
import json
import os
import re
import struct
import sys
import urllib.parse

EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".avif", ".heic", ".tif", ".tiff", ".svg"}


def expand(path):
    path = path.strip().strip("'\"")
    if path.startswith("file://"):
        path = urllib.parse.unquote(path[7:])
    return os.path.expanduser(path)


def natural(name):
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", name)]


def exif_sideways(data):
    """JPEG 的 EXIF 是否標示要轉 90 度（方向 5 到 8）"""
    at = data.find(b"Exif\0\0")
    if at < 0:
        return False
    tiff = at + 6
    try:
        order = "<" if data[tiff:tiff + 2] == b"II" else ">"
        ifd = tiff + struct.unpack(order + "I", data[tiff + 4:tiff + 8])[0]
        count = struct.unpack(order + "H", data[ifd:ifd + 2])[0]
        for i in range(count):
            tag = ifd + 2 + i * 12
            if struct.unpack(order + "H", data[tag:tag + 2])[0] == 0x0112:
                return struct.unpack(order + "H", data[tag + 8:tag + 10])[0] >= 5
    except struct.error:
        pass
    return False


def jpeg_size(data):
    at = 2
    while at + 9 < len(data):
        if data[at] != 0xFF:
            at += 1
            continue
        marker = data[at + 1]
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            at += 2
            continue
        length = struct.unpack(">H", data[at + 2:at + 4])[0]
        # SOF0–SOF15，除了 DHT、JPG、DAC
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            h, w = struct.unpack(">HH", data[at + 5:at + 9])
            return w, h
        at += 2 + length
    return None


def size_of(path):
    try:
        with open(path, "rb") as f:
            data = f.read(262144)
    except OSError:
        return None
    try:
        if data[:2] == b"\xff\xd8":
            size = jpeg_size(data)
            if size and exif_sideways(data):
                size = size[::-1]
            return size
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", data[16:24])
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", data[6:10])
        if data[:2] == b"BM":
            w, h = struct.unpack("<ii", data[18:26])
            return w, abs(h)
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            kind = data[12:16]
            if kind == b"VP8 ":
                w, h = struct.unpack("<HH", data[26:30])
                return w & 0x3FFF, h & 0x3FFF
            if kind == b"VP8L":
                bits = struct.unpack("<I", data[21:25])[0]
                return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
            if kind == b"VP8X":
                return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
    except struct.error:
        return None
    return None


def files_in(path):
    if os.path.isdir(path):
        names = sorted((n for n in os.listdir(path) if not n.startswith(".")
                        and os.path.splitext(n)[1].lower() in EXTENSIONS), key=natural)
        return [os.path.join(path, n) for n in names if os.path.isfile(os.path.join(path, n))]
    return [path] if os.path.isfile(path) else []


def main():
    found = []
    for entry in sys.argv[2:]:
        for path in files_in(expand(entry)):
            size = size_of(path)
            if size and size[0] > 0 and size[1] > 0:
                found.append({"path": path, "w": size[0], "h": size[1]})
    print(json.dumps(found, ensure_ascii=False))


if __name__ == "__main__":
    main()

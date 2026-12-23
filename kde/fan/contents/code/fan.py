#!/usr/bin/env python3
"""讀 ThinkPad 風扇的轉速、檔位和 CPU 溫度，印出一行 JSON。只讀，不會改任何東西。
切換檔位要 root，由 /usr/local/libexec/desk-fan（setup.sh 裝的）透過 pkexec 做。"""
import json
import os
import re

FAN = "/proc/acpi/ibm/fan"


def read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return ""


def cpu_temperature():
    """coretemp 的 Package，沒有的話用第一個"""
    found = None
    for entry in sorted(os.listdir("/sys/class/hwmon")):
        path = f"/sys/class/hwmon/{entry}"
        if read(f"{path}/name").strip() != "coretemp":
            continue
        for i in range(1, 10):
            if not os.path.exists(f"{path}/temp{i}_input"):
                continue
            package = read(f"{path}/temp{i}_label").startswith("Package")
            if not found or package:
                found = f"{path}/temp{i}_input"
            if package:
                break
    try:
        return int(read(found)) / 1000 if found else None
    except ValueError:
        return None


def main():
    text = read(FAN)
    field = lambda name: (re.search(rf"^{name}:\s*(.+)$", text, re.M) or [None, ""])[1].strip()
    fan = None
    if text:
        fan = {"speed": int(field("speed") or 0) if field("speed").isdigit() else 0, "level": field("level"),
               "control": bool(re.search(r"^commands:", text, re.M))}
    print(json.dumps({"fan": fan, "temp": cpu_temperature(),
                      "helper": os.path.exists("/usr/local/libexec/desk-fan")}))


if __name__ == "__main__":
    main()

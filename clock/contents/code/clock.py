#!/usr/bin/env python3
"""桌面時鐘的小幫手。QML 不能讀寫檔案，也不知道別的時區，所以交給它。

clock.py zones 時區...      各時區現在和 UTC 差幾秒，JSON：{"Asia/Tokyo": 32400, ...}
clock.py events             事項檔的內容（JSON），沒有檔案時是 {}
clock.py save <JSON>        把 JSON（網址編碼過）寫進事項檔
"""
import datetime
import json
import os
import sys
import urllib.parse
import zoneinfo

EVENTS = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "desk-clock", "events.json")


def main():
    command, args = sys.argv[1], sys.argv[2:]
    if command == "zones":
        now = datetime.datetime.now(datetime.timezone.utc)
        offsets = {}
        for name in args:
            try:
                offsets[name] = int(now.astimezone(zoneinfo.ZoneInfo(name)).utcoffset().total_seconds())
            except (zoneinfo.ZoneInfoNotFoundError, ValueError):
                pass
        print(json.dumps(offsets))
    elif command == "events":
        try:
            with open(EVENTS, encoding="utf-8") as f:
                print(f.read())
        except FileNotFoundError:
            print("{}")
    elif command == "save":
        data = json.loads(urllib.parse.unquote(args[0]))
        os.makedirs(os.path.dirname(EVENTS), mode=0o700, exist_ok=True)
        # 先寫到暫存檔再換掉，寫到一半當掉也不會弄壞原本的
        temp = EVENTS + ".tmp"
        with open(temp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(temp, EVENTS)


if __name__ == "__main__":
    main()

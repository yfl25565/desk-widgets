#!/usr/bin/env python3
"""持續統計吃最多資源的程式，每隔幾秒輸出一行 JSON，直到被結束。

用法：procs.py <間隔秒數>
同一個程式的多個行程（例如瀏覽器的分頁）會加在一起。只讀 /proc。
"""
import json
import os
import re
import sys
import time

TOP = 5
PAGE = os.sysconf("SC_PAGE_SIZE")
# 這些只是用來執行別的程式，要顯示它執行的是什麼
RUNNERS = re.compile(r"(python|node|perl|ruby|bash|dash|sh|gjs|cjs|java)[\d.]*$")


def name_of(pid, comm):
    try:
        name = os.path.basename(os.readlink(f"/proc/{pid}/exe")).removesuffix(" (deleted)")
    except OSError:     # 別的使用者的行程讀不到
        return comm
    if not RUNNERS.match(name):
        return name
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            args = f.read().decode(errors="replace").split("\0")[1:]
    except OSError:
        return comm
    script = next((a for a in args if a and not a.startswith("-")), None)
    # python -c '...' 之類的沒有檔名
    return os.path.basename(script)[:40] if script and "\n" not in script and " " not in script else comm


def total_ticks():
    with open("/proc/stat") as f:
        return sum(int(n) for n in f.readline().split()[1:9])


def sample(names):
    """{(pid, 啟動時間): (名稱, CPU 時間, 記憶體)}"""
    found = {}
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open(f"/proc/{pid}/stat") as f:
                head, tail = f.read().rsplit(")", 1)
            with open(f"/proc/{pid}/statm") as f:
                _, resident, shared = map(int, f.read().split()[:3])
        except (OSError, ValueError):       # 剛好結束了
            continue
        fields = tail.split()
        comm = head.split("(", 1)[1]
        key = (pid, fields[19])
        # comm 一起記，行程換成執行別的程式時名稱才會更新
        if names.get(key, (None,))[0] != comm:
            names[key] = (comm, name_of(pid, comm))
        # 扣掉共用的部分，同一個程式的多個行程加起來才不會重複計算
        found[key] = (names[key][1], int(fields[11]) + int(fields[12]), (resident - shared) * PAGE)
    for key in names.keys() - found.keys():
        del names[key]
    return found


def top(group, total):
    """一樣多的時候，看 total 誰比較多"""
    ranked = sorted(group.items(), key=lambda item: (-item[1], -total[item[0]]))[:TOP]
    return [{"name": name, "value": value} for name, value in ranked]


def main():
    interval = max(1.0, float(sys.argv[1]))
    names = {}
    before, ticks = sample(names), total_ticks()
    wait = 0.2      # 第一次快一點出來
    while True:
        time.sleep(wait)
        wait = interval
        now, now_ticks = sample(names), total_ticks()
        cpu, memory, total = {}, {}, {}
        for key, (name, used, size) in now.items():
            old = before.get(key)
            cpu[name] = cpu.get(name, 0) + (used - old[1] if old else 0)
            memory[name] = memory.get(name, 0) + size
            total[name] = total.get(name, 0) + used
        elapsed = max(1, now_ticks - ticks)
        cpu = {name: used / elapsed * 100 for name, used in cpu.items()}
        print(json.dumps({"cpu": top(cpu, total), "memory": top(memory, total)}, ensure_ascii=False), flush=True)
        before, ticks = now, now_ticks


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        os._exit(0)

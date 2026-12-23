#!/usr/bin/env python3
"""系統狀態的讀數。QML 不能讀檔，所以每隔幾秒執行一次，印出一行 JSON。

system.py sample           CPU、記憶體、網路的累計值，溫度、頻率、電池、磁碟（只讀 /proc 和 /sys）
system.py procs <代號>      最吃 CPU 和記憶體的程式。CPU 要和上一次比，上一次的數字存在
                           $XDG_RUNTIME_DIR/desk-system-kde/（登出就清掉）
system.py history <小時>    系統電源服務（UPower）記下的電量 [[時間, %], ...]
"""
import json
import os
import re
import subprocess
import sys

TOP = 5
PAGE = os.sysconf("SC_PAGE_SIZE")
# 這些只是用來執行別的程式，要顯示它執行的是什麼
RUNNERS = re.compile(r"(python|node|perl|ruby|bash|dash|sh|gjs|cjs|java)[\d.]*$")
SENSOR_NAMES = {"coretemp": "CPU", "k10temp": "CPU", "zenpower": "CPU", "acpitz": "主機板（ACPI）", "nvme": "SSD",
                "thinkpad": "ThinkPad 控制器", "amdgpu": "顯示卡", "nouveau": "顯示卡", "radeon": "顯示卡"}
# CPU 溫度：由最準的感測器開始找
CPU_SENSORS = [("coretemp", r"^Package"), ("k10temp", r"^T(die|ctl)"), ("zenpower", r"^T(die|ctl)"),
               ("thinkpad", r"^CPU"), ("cpu_thermal", "."), ("acpitz", ".")]


def read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def listdir(path):
    try:
        return os.listdir(path)
    except OSError:
        return []


def number(text):
    try:
        return float(text)
    except ValueError:
        return 0.0


def natural(text):
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", text)]


def temperatures():
    """[[名稱, °C], ...]，CPU 排前面；和 CPU 溫度"""
    found, chips = [], {}
    for entry in listdir("/sys/class/hwmon"):
        path = f"/sys/class/hwmon/{entry}"
        device = read(f"{path}/name").strip()
        chips.setdefault(device, path)
        group = SENSOR_NAMES.get(device, device)
        if device.startswith("pch_"):
            group = "晶片組"
        elif device.startswith("iwlwifi"):
            group = "Wi-Fi 網卡"
        for name in listdir(path):
            match = re.match(r"^temp(\d+)_input$", name)
            if not match:
                continue
            celsius = number(read(f"{path}/{name}")) / 1000
            if celsius <= 0:
                continue        # 讀不到或沒有接的
            label = read(f"{path}/temp{match[1]}_label").strip()
            label = re.sub(r"^Package id \d+$|^Composite$|^Tctl$", "整體", label)
            label = re.sub(r"^Core (\d+)$", r"核心 \1", label)
            label = re.sub(r"^Sensor (\d+)$", r"感測器 \1", label)
            if label == group:
                label = ""
            key = (0 if group == "CPU" else 1, group, 0 if label == "整體" else 1, natural(label))
            found.append((key, f"{group} · {label}" if label else group, celsius))
    found.sort(key=lambda item: item[0])

    heat = None
    for chip, pattern in CPU_SENSORS:
        path = chips.get(chip)
        if not path:
            continue
        files = sorted(name for name in listdir(path) if re.match(r"^temp\d+_input$", name))
        match = next((name for name in files if re.search(pattern, read(f"{path}/{name.replace('input', 'label')}").strip())), None)
        file = match or (files[0] if files else None)
        if file and number(read(f"{path}/{file}")) > 0:
            heat = number(read(f"{path}/{file}")) / 1000
            break
    return [[name, celsius] for _, name, celsius in found], heat


def link_info(name):
    wireless = os.path.exists(f"/sys/class/net/{name}/wireless")
    physical = os.path.exists(f"/sys/class/net/{name}/device")
    if wireless:
        label = f"Wi-Fi（{name}）"
    elif physical:
        label = f"有線網路（{name}）"
    elif re.match(r"^(tailscale|wg|tun|tap|ppp|zt)", name):
        label = f"VPN（{name}）"
    elif re.match(r"^(docker|br-|virbr|veth|vmnet|vboxnet)", name):
        label = f"虛擬網路（{name}）"
    else:
        label = name
    state = read(f"/sys/class/net/{name}/operstate").strip()
    state = "已連線" if state == "up" else "未連線" if state == "down" else "使用中"
    return {"label": label, "physical": physical, "order": 0 if wireless else 1 if physical else 2, "state": state}


def clocks():
    """平均 GHz。核心很多時平均挑 8 個"""
    root = "/sys/devices/system/cpu"
    files = [f"{root}/{name}/cpufreq/scaling_cur_freq" for name in sorted(
        (n for n in listdir(root) if re.match(r"^cpu\d+$", n)), key=lambda n: int(n[3:]))]
    files = [path for path in files if number(read(path)) > 0]
    step = max(1, len(files) / 8)
    picked = [path for i, path in enumerate(files) if i == 0 or int(i / step) != int((i - 1) / step)]
    values = [number(read(path)) / 1e6 for path in picked]
    values = [ghz for ghz in values if ghz > 0]
    return sum(values) / len(values) if values else None


def battery():
    """電腦本身的電池加總，不含滑鼠之類的周邊"""
    total = {"now": 0.0, "full": 0.0, "design": 0.0, "watts": 0.0}
    status, limit, names = "", 100, []
    root = "/sys/class/power_supply"
    for name in sorted(listdir(root)):
        path = f"{root}/{name}"
        if read(f"{path}/type").strip() != "Battery" or read(f"{path}/scope").strip() == "Device":
            continue
        names.append(name)
        values = dict(re.findall(r"^POWER_SUPPLY_(\w+)=(.*)$", read(f"{path}/uevent"), re.M))
        get = lambda key: abs(number(values.get(key, "0")))
        # 有的電池回報能量（µWh），有的回報電量（µAh），後者乘上電壓就一樣了
        energy = bool(get("ENERGY_FULL"))
        volts = 1 if energy else get("VOLTAGE_NOW") / 1e6
        unit = "ENERGY" if energy else "CHARGE"
        total["now"] += get(f"{unit}_NOW") * volts / 1e6
        total["full"] += get(f"{unit}_FULL") * volts / 1e6
        total["design"] += get(f"{unit}_FULL_DESIGN") * volts / 1e6
        total["watts"] += get("POWER_NOW" if energy else "CURRENT_NOW") * volts / 1e6
        state = values.get("STATUS", "")
        if not status or state in ("Charging", "Discharging"):
            status = state
        limit = int(number(read(f"{path}/charge_control_end_threshold"))) or 100
    if not total["full"]:
        return None
    return dict(total, status=status, limit=limit, names=names)


def sample():
    cpu = [int(n) for n in read("/proc/stat").split("\n", 1)[0].split()[1:9]]
    memory = {key: int(value) * 1024 for key, value in re.findall(r"^(\w+):\s+(\d+)", read("/proc/meminfo"), re.M)}
    links = {}
    for line in read("/proc/net/dev").split("\n")[2:]:
        if ":" not in line:
            continue
        name, rest = line.split(":", 1)
        name = name.strip()
        if name == "lo":
            continue
        fields = rest.split()
        links[name] = dict(link_info(name), received=int(fields[0]), sent=int(fields[8]))
    sensors, heat = temperatures()
    disk = os.statvfs("/")
    return {
        "cpu": [sum(cpu), sum(cpu) - cpu[3] - cpu[4]],     # 總時間、扣掉閒置和等硬碟的時間
        "total": memory.get("MemTotal", 1),
        "available": memory.get("MemAvailable", 0),
        "swap": memory.get("SwapTotal", 0) - memory.get("SwapFree", 0),
        "links": links,
        "heat": heat,
        "sensors": sensors[:12],
        "ghz": clocks(),
        "uptime": number(read("/proc/uptime").split()[0]) if read("/proc/uptime") else 0,
        "battery": battery(),
        # 和 df 一樣，保留給系統的空間不算可用
        "disk": {"size": disk.f_blocks * disk.f_frsize, "free": disk.f_bavail * disk.f_frsize,
                 "used": (disk.f_blocks - disk.f_bfree) * disk.f_frsize},
    }


def name_of(pid, comm):
    try:
        name = os.path.basename(os.readlink(f"/proc/{pid}/exe")).removesuffix(" (deleted)")
    except OSError:     # 別的使用者的行程讀不到
        return comm
    if not RUNNERS.match(name):
        return name
    args = read(f"/proc/{pid}/cmdline").split("\0")[1:]
    script = next((a for a in args if a and not a.startswith("-")), None)
    # python -c '...' 之類的沒有檔名
    return os.path.basename(script)[:40] if script and "\n" not in script and " " not in script else comm


def procs(caller):
    state_dir = os.path.join(os.environ.get("XDG_RUNTIME_DIR") or "/tmp", "desk-system-kde")
    os.makedirs(state_dir, mode=0o700, exist_ok=True)
    state_file = os.path.join(state_dir, re.sub(r"\W", "_", caller) + ".json")
    try:
        with open(state_file) as f:
            before = json.load(f)
    except (OSError, ValueError):
        before = {"ticks": 0, "times": {}}
    ticks = sum(int(n) for n in read("/proc/stat").split("\n", 1)[0].split()[1:9])
    me = str(os.getpid())
    times, cpu, memory, total = {}, {}, {}, {}
    for pid in filter(str.isdigit, listdir("/proc")):
        if pid == me:
            continue
        stat, statm = read(f"/proc/{pid}/stat"), read(f"/proc/{pid}/statm")
        if ")" not in stat or not statm:
            continue        # 剛好結束了
        head, tail = stat.rsplit(")", 1)
        fields = tail.split()
        _, resident, shared = map(int, statm.split()[:3])
        name = name_of(pid, head.split("(", 1)[1])
        used = int(fields[11]) + int(fields[12])
        key = f"{pid}:{fields[19]}"     # 行程編號加啟動時間，編號被重複使用時才分得出來
        times[key] = used
        old = before["times"].get(key)
        cpu[name] = cpu.get(name, 0) + (used - old if old is not None else 0)
        # 扣掉共用的部分，同一個程式的多個行程加起來才不會重複計算
        memory[name] = memory.get(name, 0) + (resident - shared) * PAGE
        total[name] = total.get(name, 0) + used
    tmp = state_file + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"ticks": ticks, "times": times}, f)
    os.replace(tmp, state_file)
    if not before["ticks"]:
        return None     # 第一次，還沒有可以比的
    elapsed = max(1, ticks - before["ticks"])

    def top(group):
        ranked = sorted(group.items(), key=lambda item: (-item[1], -total[item[0]]))[:TOP]
        return [{"name": name, "value": value} for name, value in ranked]
    return {"cpu": top({name: used / elapsed * 100 for name, used in cpu.items()}), "memory": top(memory)}


def history(hours):
    """UPower 每顆電池分開記，只有一顆電池時才用"""
    info = battery()
    if not info or len(info["names"]) != 1:
        return []
    device = "/org/freedesktop/UPower/devices/battery_" + re.sub(r"\W", "_", info["names"][0])
    try:
        out = subprocess.run(["gdbus", "call", "--system", "--dest", "org.freedesktop.UPower", "--object-path", device,
                              "--method", "org.freedesktop.UPower.Device.GetHistory", "charge", str(int(hours * 3600)), "300"],
                             capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    # ([(uint32 1766480000, 85.0, uint32 2), ...],)；狀態 0 是服務剛啟動、還沒讀到電量時記的
    points = [(int(t), float(p)) for t, p, s in re.findall(r"\((?:uint32 )?(\d+), ([\d.]+), (?:uint32 )?(\d+)\)", out)
              if int(s) and float(p)]
    return sorted(points)


def main():
    command = sys.argv[1]
    if command == "sample":
        result = sample()
    elif command == "procs":
        result = procs(sys.argv[2])
    elif command == "history":
        result = history(float(sys.argv[2]))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()

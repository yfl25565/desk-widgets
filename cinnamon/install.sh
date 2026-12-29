#!/bin/bash
# 安裝 Cinnamon 桌面組件。
#   ./install.sh                  全部安裝（已經裝過的會更新，設定保留）
#   ./install.sh clock weather    只裝這幾個
#   ./install.sh --remove [名稱]   移除全部或這幾個（設定也會一起刪掉）
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
shared="$here/../shared"
ALL=(clock system weather note image fan claude-usage)

# life-goal 已經併進時鐘，留在這裡只是為了能移除以前裝的
# 名稱 → uuid 和第一次安裝時放在桌面的哪裡
declare -A UUID=([clock]=desk-clock@local [system]=desk-system@local [weather]=desk-weather@local [note]=desk-note@local
    [image]=desk-image@local [fan]=desk-fan@local [claude-usage]=claude-usage@local [life-goal]=life-goal@local)
declare -A POS=([clock]=925:25 [system]=325:350 [weather]=25:350 [note]=1240:470
    [image]=1560:470 [fan]=1550:500 [claude-usage]=1580:470 [life-goal]=625:650)
# 共用的檔案，安裝時複製進組件裡
declare -A EXTRA=([system]=procs.py [claude-usage]=usage.py)

remove=false
if [ "${1:-}" = --remove ]; then
    remove=true
    shift
fi
widgets=("$@")
[ ${#widgets[@]} -eq 0 ] && widgets=("${ALL[@]}")
if ! $remove && [[ " ${widgets[*]} " == *" life-goal "* ]]; then
    echo "人生目標已經併進時鐘，請改裝 clock" >&2
    exit 1
fi
for name in "${widgets[@]}"; do
    if [ -z "${UUID[$name]:-}" ]; then
        echo "沒有這個組件：$name（可以用：${ALL[*]}）" >&2
        exit 1
    fi
done

set_enabled() {
    python3 - "$uuid" "$1" "$pos" <<'PY'
import sys
from gi.repository import Gio
uuid, action, pos = sys.argv[1:]
s = Gio.Settings.new("org.cinnamon")
items = list(s.get_strv("enabled-desklets"))
mine = [i for i in items if i.startswith(uuid + ":")]
if action == "add" and not mine:
    n = s.get_int("next-desklet-id")
    s.set_int("next-desklet-id", n + 1)
    s.set_strv("enabled-desklets", items + [f"{uuid}:{n}:{pos}"])
elif action == "remove" and mine:
    s.set_strv("enabled-desklets", [i for i in items if i not in mine])
Gio.Settings.sync()
PY
}

# Cinnamon 升級設定時，會把剛好等於上下限的值（例如圓角 0）重設成預設值，所以更新後要還原
settings() {
    python3 - "$uuid" "$1" "$2" <<'PY'
import glob, hashlib, json, os, subprocess, sys, time
uuid, action, backup = sys.argv[1:]
folder = os.path.expanduser("~/.config/cinnamon/spices/" + uuid)
if action == "save":
    files = {p: json.load(open(p)) for p in glob.glob(folder + "/*.json")}
    json.dump(files, open(backup, "w"))
    sys.exit()
schema = os.path.expanduser(f"~/.local/share/cinnamon/desklets/{uuid}/settings-schema.json")
checksum = hashlib.md5(open(schema, "rb").read()).hexdigest()
deadline = time.time() + 15


def load_upgraded(path):
    """等 Cinnamon 把設定檔升級成新版再讀；重新載入有時要好幾秒。"""
    while True:
        try:
            data = json.load(open(path))
            if data.get("__md5__") == checksum or time.time() > deadline:
                return data
        except ValueError:      # 正在寫入
            if time.time() > deadline:
                raise
        time.sleep(0.2)


for path, old in json.load(open(backup)).items():
    if not os.path.exists(path):
        continue
    new, changed = load_upgraded(path), False
    for key, item in old.items():
        if not isinstance(item, dict) or "value" not in item or key not in new:
            continue
        if new[key].get("type") == item.get("type") and new[key].get("value") != item["value"]:
            new[key]["value"], changed = item["value"], True
    if changed:
        json.dump(new, open(path, "w"), ensure_ascii=False, indent=4)
        instance = os.path.basename(path)[:-len(".json")]
        subprocess.run(["gdbus", "call", "--session", "-d", "org.Cinnamon", "-o", "/org/Cinnamon",
                        "-m", "org.Cinnamon.updateSetting", uuid, instance, "", ""], stdout=subprocess.DEVNULL)
PY
}

# 重新載入時 Cinnamon 用的是它記得的位置，拖曳過的組件會跳回拖之前的地方，所以照清單放回去
place() {
    gdbus call --session -d org.Cinnamon -o /org/Cinnamon -m org.Cinnamon.Eval "
        for (const item of global.settings.get_strv('enabled-desklets')) {
            const [uuid, id, x, y] = item.split(':');
            const found = uuid === '$uuid' && imports.ui.deskletManager.definitions.find(d => d.uuid === uuid && String(d.desklet_id) === id);
            if (!found || !found.desklet) continue;
            [found.x, found.y] = [Number(x), Number(y)];
            found.desklet.actor.set_position(found.x, found.y);
        }
        imports.ui.main.layoutManager.updateChrome();" >/dev/null 2>&1 || true
}

# Cinnamon 偶爾會卸下舊版後就停住，組件從桌面消失也不報錯，所以要等到它通知載入完成，沒有就再試。
# 不能一直去問組件在不在：還沒載入時，詢問會在 Cinnamon 裡出錯，可能打斷正在進行的載入
reload() {
    python3 - "$uuid" <<'PY' || { echo "Cinnamon 沒有載入新版，請按 Alt+F2 輸入 r 重新啟動 Cinnamon" >&2; exit 1; }
import sys
from gi.repository import Gio, GLib
uuid, name, path = sys.argv[1], "org.Cinnamon", "/org/Cinnamon"
bus, loop, done = Gio.bus_get_sync(Gio.BusType.SESSION), GLib.MainLoop(), []


def on_added(*args):
    success, added = args[5].unpack()
    if added == uuid:
        done.append(success)
        loop.quit()


bus.signal_subscribe(name, name, "XletAddedComplete", path, None, Gio.DBusSignalFlags.NONE, on_added)
for _ in range(3):
    bus.call_sync(name, path, name, "ReloadXlet", GLib.Variant("(ss)", (uuid, "DESKLET")),
                  None, Gio.DBusCallFlags.NONE, -1, None)
    timer = GLib.timeout_add_seconds(8, loop.quit)
    loop.run()
    if done:
        sys.exit(0 if done[-1] else 1)
sys.exit(1)
PY
}


remove_one() {
    if ! [ -d "$dest" ]; then
        echo "$name 本來就沒裝"
        return
    fi
    set_enabled remove
    rm -rf "$dest" "$HOME/.config/cinnamon/spices/$uuid"
    case $name in
        note) echo "已移除 note，便條內容保留在 ~/.local/share/desk-note" ;;
        life-goal) echo "已移除 life-goal，目標內容保留在 ~/.local/share/life-goal" ;;
        claude-usage) rm -rf "$HOME/.cache/claude-usage-desklet"; echo "已移除 claude-usage" ;;
        *) echo "已移除 $name" ;;
    esac
}

install_one() {
    local src="$here/$name/$uuid" backup
    backup="$(mktemp)"
    settings save "$backup"
    mkdir -p "$dest"
    cp "$src"/* "$dest/"
    [ -z "${EXTRA[$name]:-}" ] || cp "$shared/${EXTRA[$name]}" "$dest/"
    if gsettings get org.cinnamon enabled-desklets | grep -q "'$uuid:"; then
        # 已經在桌面上：重新載入新版
        reload
        place
        settings restore "$backup"
        echo "已更新 $name"
    else
        # 加進清單後 Cinnamon 會自己載入
        set_enabled add
        echo "已安裝 $name，可以拖曳"
    fi
    rm -f "$backup"
}

for name in "${widgets[@]}"; do
    uuid=${UUID[$name]}
    pos=${POS[$name]}
    dest="$HOME/.local/share/cinnamon/desklets/$uuid"
    if $remove; then remove_one; else install_one; fi
done

if ! $remove && [[ " ${widgets[*]} " == *" clock "* ]] && [ -d "$HOME/.local/share/cinnamon/desklets/life-goal@local" ]; then
    echo
    echo "人生目標已經併進時鐘（點一下時鐘 →「人生目標」），原本的目標和分類會自動接著用。舊的卡片可以移除："
    echo "  $here/install.sh --remove life-goal"
fi

if ! $remove && [[ " ${widgets[*]} " == *" fan "* ]]; then
    echo
    echo "風扇組件第一次用之前，要先開啟風扇控制（只需要一次）："
    echo "  sudo $(cd "$shared" && pwd)/fan/setup.sh"
fi

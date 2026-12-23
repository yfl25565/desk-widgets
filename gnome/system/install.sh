#!/bin/bash
# ./install.sh           安裝或更新
# ./install.sh --remove  移除（設定也會一起刪掉）
set -euo pipefail
uuid=desk-system@yfl25565.github.io
schema=org.gnome.shell.extensions.desk-system
dest="$HOME/.local/share/gnome-shell/extensions/$uuid"
src="$(cd "$(dirname "$0")" && pwd)/$uuid"
shared="$(cd "$(dirname "$0")/../../shared" && pwd)"

if [ "${1:-}" = --remove ]; then
    gnome-extensions disable "$uuid" 2>/dev/null || true
    rm -rf "$dest"
    gsettings --schemadir "$src/schemas" reset-recursively "$schema" 2>/dev/null || true
    echo "已移除"
    exit
fi

command -v gnome-shell >/dev/null || { echo "這台電腦沒有 GNOME Shell" >&2; exit 1; }
version=$(gnome-shell --version | grep -oE '[0-9]+' | head -1)
if [ "$version" -lt 50 ]; then
    echo "需要 GNOME 50 以上，這台是 GNOME $version" >&2
    exit 1
fi

known=false
gnome-extensions info "$uuid" >/dev/null 2>&1 && known=true
mkdir -p "$dest/schemas"
cp "$src"/*.js "$src"/metadata.json "$shared/procs.py" "$dest/"
cp "$src"/schemas/*.xml "$dest/schemas/"
glib-compile-schemas "$dest/schemas"

# 加進 GNOME 的啟用清單，下次登入就會自己載入
python3 - "$uuid" <<'PY'
import sys
from gi.repository import Gio
uuid = sys.argv[1]
s = Gio.Settings.new("org.gnome.shell")
enabled = list(s.get_strv("enabled-extensions"))
if uuid not in enabled:
    s.set_strv("enabled-extensions", enabled + [uuid])
s.set_strv("disabled-extensions", [u for u in s.get_strv("disabled-extensions") if u != uuid])
if s.get_boolean("disable-user-extensions"):
    print("注意：擴充功能目前整個被關掉了，要在「擴充功能」程式裡打開。")
Gio.Settings.sync()
PY

if $known; then
    echo "已更新。登出再登入後才會換成新版。"
else
    echo "已安裝。登出再登入後，卡片會出現在桌面左上角，可以拖曳。"
fi

#!/bin/bash
# 安裝 KDE Plasma 6 桌面組件。
#   ./install.sh                  全部安裝（已經裝過的會更新，設定保留）
#   ./install.sh clock weather    只裝這幾個
#   ./install.sh --remove [名稱]   移除全部或這幾個（設定也會一起刪掉）
set -euo pipefail

cd "$(dirname "$0")"
shared="$(cd ../shared && pwd)"
ALL=(clock system weather note image fan claude-usage life-goal)

remove=false
if [ "${1:-}" = "--remove" ]; then
    remove=true
    shift
fi
widgets=("$@")
[ ${#widgets[@]} -eq 0 ] && widgets=("${ALL[@]}")

if ! command -v kpackagetool6 >/dev/null; then
    echo "找不到 kpackagetool6，這需要 KDE Plasma 6" >&2
    exit 1
fi

installed() {
    [ -d "${XDG_DATA_HOME:-$HOME/.local/share}/plasma/plasmoids/$1" ]
}

id_of() {
    python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["KPlugin"]["Id"])' "$1/metadata.json"
}

for name in "${widgets[@]}"; do
    if [ ! -f "$name/metadata.json" ]; then
        echo "沒有這個組件：$name（可以用：${ALL[*]}）" >&2
        exit 1
    fi
done

changed=false
for name in "${widgets[@]}"; do
    id=$(id_of "$name")
    if $remove; then
        if installed "$id"; then
            kpackagetool6 --type Plasma/Applet --remove "$id" >/dev/null
            echo "已移除 $name"
            changed=true
        else
            echo "$name 本來就沒裝"
        fi
        continue
    fi

    # 共用的檔案放進每個組件裡再安裝
    tmp=$(mktemp -d)
    cp -r "$name" "$tmp/$id"
    cp common/* "$tmp/$id/contents/ui/"
    if [ "$name" = claude-usage ]; then mkdir -p "$tmp/$id/contents/code"; cp "$shared/usage.py" "$tmp/$id/contents/code/"; fi
    if installed "$id"; then
        kpackagetool6 --type Plasma/Applet --upgrade "$tmp/$id" >/dev/null
        echo "已更新 $name"
    else
        kpackagetool6 --type Plasma/Applet --install "$tmp/$id" >/dev/null
        echo "已安裝 $name"
    fi
    rm -rf "$tmp"
    changed=true
done

$remove || [ "$changed" = false ] || cat <<'EOF'

在桌面上按右鍵 →「進入編輯模式」→「新增或管理小工具」，搜尋組件名稱後拖到桌面。
已經放在桌面上的組件要重新載入 Plasma 才會換成新版：
  systemctl --user restart plasma-plasmashell
EOF

for name in "${widgets[@]}"; do
    if ! $remove && [ "$name" = fan ]; then
        echo
        echo "風扇組件第一次用之前，要先開啟風扇控制（只需要一次）："
        echo "  sudo $shared/fan/setup.sh"
    fi
done

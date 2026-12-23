#!/bin/bash
# 依目前的桌面安裝對應版本的組件，參數照樣傳下去：
#   ./install.sh                  全部安裝或更新
#   ./install.sh clock weather    只裝這幾個（Cinnamon、KDE）
#   ./install.sh --remove [名稱]   移除
# Windows 版請到 Releases 下載安裝程式
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${XDG_CURRENT_DESKTOP:-}" in
    *Cinnamon*) exec "$here/cinnamon/install.sh" "$@" ;;
    *KDE*) exec "$here/kde/install.sh" "$@" ;;
    *GNOME*)
        if [ $# -gt 0 ] && [ "$1" != --remove ]; then
            echo "GNOME 版目前只有系統狀態，直接執行 ./install.sh 就好" >&2
            exit 1
        fi
        exec "$here/gnome/system/install.sh" "$@" ;;
    *)
        echo "認不出目前的桌面（${XDG_CURRENT_DESKTOP:-未知}），請直接執行 cinnamon/、kde/ 或 gnome/system/ 裡的 install.sh" >&2
        exit 1 ;;
esac

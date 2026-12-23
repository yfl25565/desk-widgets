#!/bin/bash
# 開啟 ThinkPad 的風扇控制，只要做一次：
#   sudo ./setup.sh           開啟
#   sudo ./setup.sh --remove  關閉並還原
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
helper=/usr/local/libexec/desk-fan
policy=/usr/share/polkit-1/actions/local.desk-fan.policy
option=/etc/modprobe.d/desk-fan.conf

if [ "$(id -u)" -ne 0 ]; then
    echo "請用 sudo 執行：sudo $0 ${1:-}" >&2
    exit 1
fi

# 重新載入驅動，讓 fan_control 的設定生效；驅動正在使用中時要重新開機
reload() {
    if modprobe -r thinkpad_acpi 2>/dev/null && modprobe thinkpad_acpi; then
        echo "已重新載入 thinkpad_acpi"
    else
        echo "驅動正在使用中，重新開機後才會生效"
    fi
}

if [ "${1:-}" = --remove ]; then
    [ -w /proc/acpi/ibm/fan ] && grep -q '^commands:' /proc/acpi/ibm/fan && echo "level auto" > /proc/acpi/ibm/fan || true
    rm -f "$helper" "$policy" "$option"
    reload
    echo "已關閉風扇控制，風扇回到自動"
    exit
fi

if [ ! -e /proc/acpi/ibm/fan ]; then
    echo "這台電腦沒有 ThinkPad 的風扇介面（/proc/acpi/ibm/fan），無法使用" >&2
    exit 1
fi

install -D -m 755 -o root -g root "$here/system/desk-fan" "$helper"
install -D -m 644 -o root -g root "$here/system/local.desk-fan.policy" "$policy"
echo "options thinkpad_acpi fan_control=1" > "$option"
chmod 644 "$option"
if grep -q '^commands:' /proc/acpi/ibm/fan; then
    echo "風扇控制已經是開啟的"
else
    reload
fi
echo "完成"

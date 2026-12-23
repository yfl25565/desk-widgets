# 風扇檔位桌面組件

在 Cinnamon 桌面上顯示 ThinkPad 的風扇轉速和 CPU 溫度，點一下就能切換風扇檔位。

## 功能

- 風扇轉速（RPM）、CPU 溫度、目前的檔位
- 檔位：自動、1–7、全速。不提供 0（關閉風扇）
- 手動檔位時，CPU 超過設定的溫度（預設 85°C）會自動改回自動
- 組件當掉或登出時，風扇會在兩分鐘內自己改回自動（用韌體的看門狗）

## 需求

- 有 `/proc/acpi/ibm/fan` 的 ThinkPad（在 X1 Carbon 5th 上開發）
- Linux Mint 的 Cinnamon 桌面（在 Mint 22.3、Cinnamon 6.6、X11 上開發和使用）

## 安裝

其他組件和 KDE、GNOME、Windows 版見 [desk-widgets](../../README.md)，`./install.sh` 不加名稱會裝全部。

```bash
git clone https://github.com/yfl25565/desk-widgets.git
cd desk-widgets
./install.sh fan
sudo shared/fan/setup.sh
```

`install.sh` 把組件放上桌面。`setup.sh` 只要執行一次，它會：

- 在 `/etc/modprobe.d/desk-fan.conf` 開啟 `thinkpad_acpi` 的 `fan_control=1`，然後重新載入驅動；驅動正在使用中時要重新開機
- 安裝 `/usr/local/libexec/desk-fan`，只接受 `auto`、`1`–`7`、`full-speed`
- 安裝 polkit 規則，讓正在使用這台電腦的人不用輸入密碼就能執行上面那支程式

移除：

```bash
sudo shared/fan/setup.sh --remove
./install.sh --remove fan
```

## 注意

手動調低檔位時電腦可能變熱。韌體的自動模式最了解這台電腦的散熱，平常建議用自動。

這是個人作品，和 Lenovo 無關。

## 授權

[MIT](../../LICENSE)

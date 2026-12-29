# 桌面組件

固定在桌面上的深色小卡片：時鐘、系統狀態、天氣、便條、圖片、風扇、Claude 用量、人生目標。原本做給 Linux Mint 的 Cinnamon，後來也移植到其他桌面。

| 組件 | Cinnamon | KDE Plasma 6 | GNOME | Windows |
|---|:-:|:-:|:-:|:-:|
| 時鐘 | [✓](cinnamon/clock) | [✓](kde) | | |
| 系統狀態 | [✓](cinnamon/system) | [✓](kde) | [✓](gnome/system) | [✓](windows/system) |
| 天氣 | [✓](cinnamon/weather) | [✓](kde) | | |
| 便條 | [✓](cinnamon/note) | [✓](kde) | | |
| 圖片 | [✓](cinnamon/image) | [✓](kde) | | |
| 風扇（ThinkPad） | [✓](cinnamon/fan) | [✓](kde) | | |
| Claude 用量 | [✓](cinnamon/claude-usage) | [✓](kde) | | |
| 人生目標 | [✓](cinnamon/clock)（在時鐘裡） | [✓](kde) | | |

點 ✓ 看那個版本的說明。Claude 用量是個人作品，不是 Anthropic 的官方產品。

## 安裝

Linux 上的三種桌面都用同一個指令，它會依目前的桌面裝對應的版本：

```bash
git clone https://github.com/yfl25565/desk-widgets.git
cd desk-widgets
./install.sh
```

- 只裝其中幾個（Cinnamon、KDE）：`./install.sh clock weather`，名稱是 `clock` `system` `weather` `note` `image` `fan` `claude-usage`，KDE 還有 `life-goal`
- 更新：`git pull` 後再執行一次，設定會保留
- 移除：`./install.sh --remove`，或 `./install.sh --remove fan` 只移除一個
- 風扇第一次用之前，要先開啟風扇控制（只需要一次）：`sudo shared/fan/setup.sh`

需要的桌面版本：

- **Cinnamon**：在 Linux Mint 22.3、Cinnamon 6.6、X11 上開發和使用
- **KDE**：Plasma 6；裝好後在桌面右鍵 →「進入編輯模式」→「新增或管理小工具」把它們拖到桌面
- **GNOME**：GNOME 50 以上，裝好後登出再登入
- **Windows**：到 [Releases](https://github.com/yfl25565/desk-widgets/releases?q=windows) 下載 `DeskSystemSetup.exe`

## 資料夾

```
install.sh   依目前的桌面安裝
cinnamon/    Cinnamon 桌面小程式，每個組件一個資料夾
kde/         Plasma 6 小工具
gnome/       GNOME Shell 擴充功能
windows/     Windows 程式（C#、WPF）
shared/      各版本共用的檔案，安裝時複製進組件裡
```

這些原本是分開的 repo，搬過來時保留了各自的提交紀錄。

## 授權

[MIT](LICENSE)

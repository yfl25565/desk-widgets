# KDE 桌面組件

KDE Plasma 6 的深色桌面組件，從我的 Cinnamon 桌面小工具移植過來，一個 repo 裡有 8 個：

| 組件 | 名稱 | 內容 |
|---|---|---|
| `clock` | 時鐘 | 時間和日期。點一下展開：農曆、節氣、節日、可以翻頁的月曆、每天的事項、今年過了多少、世界時間 |
| `system` | 系統狀態 | CPU、記憶體、溫度、網路、電量、磁碟。點一下展開：圖表、電量變化、最吃資源的程式、所有感測器和網路連線 |
| `weather` | 天氣 | 現在的天氣和 5 天預報。點一下展開：24 小時溫度和降雨機率、7 天預報（點某一天看那天）、日出日落、月相 |
| `note` | 便條 | 點一下直接寫，停下來 1 秒自動存，太長可以捲 |
| `image` | 圖片 | 輪播圖片或資料夾，空的地方用模糊背景補滿，可以設定點一下放大看 |
| `fan` | 風扇 | ThinkPad 的風扇轉速，切換自動、1–7 段、全速；溫度太高會自動切回自動 |
| `claude-usage` | Claude 用量 | Claude 的 5 小時和每週額度、重置倒數，以及這台電腦上 Claude Code 最近 7 天的 token。個人作品，不是 Anthropic 的官方產品 |
| `life-goal` | 人生目標 | 依輕重分級的心智圖。點兩下展開，直接在上面新增、修改、標記完成，分類也能改名和新增 |

## 需要

- KDE Plasma 6（`kpackagetool6`）
- `python3`（時鐘、系統狀態、圖片、風扇、Claude 用量會用到，只用標準函式庫）
- 天氣需要網路，資料來自 [Open-Meteo](https://open-meteo.com/)

## 安裝

```bash
git clone https://github.com/yfl25565/desk-widgets-kde.git
cd desk-widgets-kde
./install.sh
```

只裝其中幾個：

```bash
./install.sh clock weather note
```

裝好後在桌面上按右鍵 →「進入編輯模式」→「新增或管理小工具」，搜尋組件名稱後拖到桌面。在組件上按右鍵可以打開設定。

更新時 `git pull` 後再執行一次 `./install.sh`，設定會保留。已經放在桌面上的組件，重新載入 Plasma 後才會換成新版：

```bash
systemctl --user restart plasma-plasmashell
```

移除全部或其中幾個（設定也會一起刪掉）：

```bash
./install.sh --remove
./install.sh --remove fan
```

### 風扇

切換風扇需要 root 權限，第一次用之前要開啟 ThinkPad 的風扇控制（只需要一次）：

```bash
sudo fan/setup/setup.sh
```

它會裝一個只能設定風扇等級的小程式 `/usr/local/libexec/desk-fan` 和對應的 polkit 規則，並開啟 `thinkpad_acpi` 的 `fan_control`。切換時會跳出密碼視窗。不想用了：

```bash
sudo fan/setup/setup.sh --remove
```

## 各組件的說明

- **展開**：時鐘、系統狀態、天氣、Claude 用量點一下展開，人生目標點兩下；展開後是 Plasma 的彈出視窗，點外面就收起來
- **時鐘**：事項存在 `~/.local/share/desk-clock/events.json`，和 Cinnamon 版的時鐘共用
- **天氣**：預設用電腦時區的城市，可以在設定裡填城市名稱或經緯度；勾選自動定位時，會把 IP 送到 get.geojs.io 查位置
- **便條**：內容存在 Plasma 的組件設定裡，移除組件時會一起刪掉
- **圖片**：在設定裡加入圖片或資料夾；右鍵選單有「上一張」「下一張」
- **Claude 用量**：讀取 Claude Code 登入後存在 `~/.claude/.credentials.json` 的資料，只送到 api.anthropic.com 查額度，不會修改它；token 是從 `~/.claude/projects` 裡的對話紀錄算的。右鍵選單有「立即更新」
- **人生目標**：內容存在 Plasma 的組件設定裡。第一次用時，如果有 Cinnamon 版的內容（`~/.local/share/life-goal`）會自動接著用

## 授權

[MIT](LICENSE)

# Claude 用量桌面組件

在 Cinnamon 桌面上顯示 Claude 訂閱額度，以及這台電腦上 Claude Code 的 token 用量。

## 功能

- 5 小時和每週額度的百分比、重置倒數，70% 變黃色、90% 變紅色提醒
- 最近 7 天的 token 長條圖
- 點一下放大成詳細頁：重置時間、照目前速度的預估（會用完的話，大約什麼時候用完）、7 天總計、模型和專案／對話排行
- 單日頁：每小時分布、最忙時段、模型和專案／對話排行
- 換頁時元件會各自移動、變形

## 操作

| 在哪裡 | 動作 | 結果 |
|---|---|---|
| 小卡片的某一天 | 點一下 | 顯示那天的數字 |
| 小卡片的某一天 | 連點兩下 | 放大看那天 |
| 小卡片的其他地方 | 點一下 | 放大看整體 |
| 整體頁的某一天 | 點一下 | 換到那天 |
| 整體頁的其他地方 | 點一下 | 縮回 |
| 單日頁 | 按 ← 或 → | 換到前一天或後一天 |
| 單日頁 | 連點兩下或按 ✕ | 回到原本那一頁 |

## 安裝

其他組件和 KDE、GNOME、Windows 版見 [desk-widgets](../../README.md)，`./install.sh` 不加名稱會裝全部。

需要 Linux Mint 的 Cinnamon 桌面（在 Mint 22.3、Cinnamon 6.6、X11 上開發和使用）。

```bash
git clone https://github.com/yfl25565/desk-widgets.git
cd desk-widgets
./install.sh claude-usage
```

更新時 `git pull` 後再執行一次 `./install.sh claude-usage`，設定會保留。

移除（設定也會一起刪掉）：

```bash
./install.sh --remove claude-usage
```

裝好後可以直接拖曳。在組件上按右鍵可以打開設定。

需要先安裝 Claude Code 並登入訂閱帳號。

## 設定

更新間隔、登入過期時是否自動執行 `claude` 更新登入、是否顯示 token 統計、大小、背景不透明度。

## 資料來源

- **額度**：`https://api.anthropic.com/api/oauth/usage`。這是 Claude Code 自己用的端點，沒有公開文件，格式隨時可能改變。
- **token**：本機的 `~/.claude/projects/**/*.jsonl`，只包含這台電腦上的 Claude Code。總數是輸入（含寫入快取）加輸出，快取讀取另外列出。

登入憑證從 `~/.claude/.credentials.json` 讀取，只讀不寫，只會送到 `api.anthropic.com`，不會出現在輸出或快取裡。

這是個人作品，不是 Anthropic 的官方產品。

## 授權

[MIT](../../LICENSE)

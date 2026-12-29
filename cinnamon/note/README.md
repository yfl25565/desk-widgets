# 桌面便條

固定在 Cinnamon 桌面上的深色便條，點一下就能直接輸入。

## 功能

- 點便條開始輸入，點旁邊空白處結束
- 內容超出便條高度時，用滑鼠滾輪或觸控板捲動，右邊會出現細的捲動條；輸入時會自動捲到游標的位置
- 自動存檔，內容放在 `~/.local/share/desk-note`
- 可以同時放很多張，各自有自己的內容和設定
- 編輯時會獨佔鍵盤和滑鼠；閒置 2 分鐘會自動結束，才不會擋住螢幕鎖定

## 安裝

其他組件和 KDE、GNOME、Windows 版見 [desk-widgets](../../README.md)，`./install.sh` 不加名稱會裝全部。

需要 Linux Mint 的 Cinnamon 桌面（在 Mint 22.3、Cinnamon 6.6、X11 上開發和使用）。

```bash
git clone https://github.com/yfl25565/desk-widgets.git
cd desk-widgets
./install.sh note
```

更新時 `git pull` 後再執行一次 `./install.sh note`，設定會保留。

移除（設定也會一起刪掉）：

```bash
./install.sh --remove note
```

裝好後可以直接拖曳。在組件上按右鍵可以打開設定。

移除時便條內容會留在 `~/.local/share/desk-note`。

要再放一張：系統設定 → 桌面小程式，選「桌面便條」再加入一次。

## 設定

字體大小、寬度、高度（整個組件的大小，包含內距和外框）、背景不透明度。

## 授權

[MIT](../../LICENSE)

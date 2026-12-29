const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Pango = imports.gi.Pango;
const St = imports.gi.St;
const Main = imports.ui.main;

// 人生目標：放大頁右邊依輕重分級的心智圖。每個目標可以設一個時間點，會標在日曆上。
// host 是時鐘組件，提供設定、拖曳和重畫日曆

const DATA_DIR = GLib.get_user_data_dir() + "/life-goal";
const PATH = DATA_DIR + "/goals.json";      // 所有時鐘共用
const SAVE_DELAY = 1;       // 停止輸入幾秒後存檔
const IDLE_STOP = 120;      // 編輯時會獨佔鍵盤滑鼠，閒置太久就結束，才不會擋住螢幕鎖定
const INK = "#efefef";
const FAINT = "#9c9c9c";
const BORDER = "#383838";
const ACCENT = "#338ced";   // 編輯中的外框
const LATE = "#fbb315";     // 過了時間點還沒完成
const BAR = 4;              // 捲動條的寬度
const SCROLL_LINES = 3;     // 滾輪一格捲幾行
const GAP = 30;             // 欄與欄之間留給連線的寬度
const ROW_GAP = 6;          // 同一級的目標之間
const GROUP_GAP = 14;       // 等級和等級之間
const NODE_X = 8;           // 節點的內距
const NODE_Y = 4;
const DOT = 10;             // 目標左邊切換等級的小圓點
const MIN_GOAL_WIDTH = 120;
const INDENT = 22;          // 子目標往右縮多少
const FALLBACK_LEVEL = { name: "一般", color: FAINT };
const DEFAULT_TITLE = "人生目標";     // 中間那格，可以點進去改
const NEW_LEVEL = "新分類";
const COLORS = ["#e5534b", "#e0823d", "#d4a72c", "#57ab5a", "#39c5cf", "#539bf5", "#986ee2", "#e275ad", "#909dab"];
const STAGGER = 220;
const WEEKDAYS = "日一二三四五六";

var Goals = class {
    constructor(host) {
        this.host = host;
        this._editing = null;       // 正在編輯的目標、等級或中間那格
        this._picked = false;       // 只是選取、還沒開始改字：按鍵用來新增、刪除和移動
        this._typedOver = false;    // 選取後直接打字蓋掉了原本的字
        this._original = "";        // 開始編輯前的字
        this._undo = [];            // 刪掉的目標，Ctrl+Z 放回來
        this._saveTimer = this._idleTimer = this._capturedId = 0;
        this._goalNodes = new Map();
        this._title = { text: DEFAULT_TITLE, isTitle: true };
        this._goals = [];
        this._offset = this._contentHeight = 0;
        this._edges = [];
        this._levelCache = this._levels();
        this.load();
    }

    // ---- 給日曆用的 ----

    // 某一天的目標，照時刻排，沒設時刻的在前面
    on(key) {
        return this._goals.filter(goal => goal.date === key && goal.text.trim())
            .sort((a, b) => (a.time || "").localeCompare(b.time || ""));
    }

    color(goal) {
        return this._levelCache[this._levelIndex(goal)].color;
    }

    // 最近一個還沒到、還沒完成的目標
    next() {
        const now = Date.now();
        return this._goals.filter(goal => goal.date && !goal.done && goal.text.trim() && this._due(goal) >= now)
            .sort((a, b) => this._due(a) - this._due(b))[0] || null;
    }

    // 還沒完成的目標，照心智圖上的順序
    pending() {
        return this._levelCache.flatMap(level => this._tree(level)).map(row => row.goal).filter(goal => !goal.done && goal.text.trim());
    }

    // 小卡片用的短說明：過了 3 天、今天 18:00、明天、5 天後
    shortWhen(goal) {
        const [year, month, day] = goal.date.split("-").map(Number), now = new Date();
        const diff = Math.round((new Date(year, month - 1, day) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
        if (diff < 0) return `過了 ${-diff} 天`;
        return diff > 1 ? `${diff} 天後` : (diff ? "明天" : "今天") + (goal.time ? " " + goal.time : "");
    }

    toggle(goal) {
        this._toggleDone(goal);
    }

    // time 是 "HH:MM" 或 null（整天）；date 是 null 時拿掉時間點
    setWhen(goal, date, time) {
        goal.date = date || null;
        goal.time = date && time || null;
        this._changed();
    }

    // 在某一天新增一個目標並直接輸入
    addOn(date) {
        this._addGoal(this._levelCache[0].name, date);
    }

    // 到期的時刻（毫秒）。沒設時刻的算到那天結束
    _due(goal) {
        const [year, month, day] = goal.date.split("-").map(Number);
        const [hour, minute] = goal.time ? goal.time.split(":").map(Number) : [24, 0];
        return new Date(year, month - 1, day, hour, minute).getTime();
    }

    isLate(goal) {
        return !!goal.date && !goal.done && this._due(goal) < Date.now();
    }

    // 1月15日（四）14:30 · 17 天後
    whenText(goal) {
        const [year, month, day] = goal.date.split("-").map(Number);
        const date = new Date(year, month - 1, day), now = new Date();
        const text = (year === now.getFullYear() ? "" : `${year}年`) + `${month}月${day}日（${WEEKDAYS[date.getDay()]}）` + (goal.time || "");
        if (goal.done) return text;
        const diff = Math.round((date - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
        const when = diff === 0 ? (this.isLate(goal) ? "今天，已經過了" : "今天") : diff === 1 ? "明天" : diff > 0 ? `${diff} 天後` : `過了 ${-diff} 天`;
        return `${text} · ${when}`;
    }

    has(goal) {
        return this._goals.includes(goal);
    }

    get editing() {
        return !!this._editing;
    }

    // ---- 等級 ----

    // 設定裡的等級，名稱空白的略過，一個都沒有時用預設的一級
    _levels() {
        const levels = (this.host.goalLevels || [])
            .map(level => ({
                name: String(level.name || "").trim(),
                color: /^#[0-9a-f]{6}$/i.test(level.color || "") ? level.color : FAINT,
            }))
            .filter(level => level.name);
        return levels.length ? levels : [FALLBACK_LEVEL];
    }

    _levelIndex(goal, levels = this._levelCache) {
        const index = levels.findIndex(level => level.name === goal.level);
        return index < 0 ? levels.length - 1 : index;
    }

    // 等級被刪掉的目標歸到最後一級，不丟資料；子目標跟著上層的等級
    _fixLevels() {
        const levels = this._levelCache;
        let changed = false;
        for (const goal of this._goals) {
            const root = this._chain(goal).pop();
            if (root !== goal) goal.level = root.level;
        }
        for (const goal of this._goals) {
            const name = levels[this._levelIndex(goal)].name;
            if (goal.level !== name) {
                goal.level = name;
                changed = true;
            }
        }
        return changed;
    }

    onLevelsChanged() {
        const old = this._levelCache, levels = this._levels();
        // 等級數量沒變卻找不到名稱，就是改名了：照位置對回去
        if (old.length === levels.length) {
            for (const goal of this._goals) {
                const index = old.findIndex(level => level.name === goal.level);
                if (index >= 0 && !levels.some(level => level.name === goal.level))
                    goal.level = levels[index].name;
            }
        }
        this._levelCache = levels;
        this._fixLevels();
        this._changed();
    }

    // 新增一個分類，接著直接改名。after 是要接在哪個等級後面，沒有就放最後
    _addLevel(after = null) {
        this.stopEditing();
        const used = new Set(this._levelCache.map(level => level.name));
        let name = NEW_LEVEL;
        for (let i = 2; used.has(name); i++) name = `${NEW_LEVEL} ${i}`;
        const colors = new Set(this._levelCache.map(level => level.color));
        const color = COLORS.find(item => !colors.has(item)) || COLORS[this._levelCache.length % COLORS.length];
        this.host.goalLevels = (this.host.goalLevels || []).map(level => Object.assign({}, level));
        const levels = this.host.goalLevels.slice();
        const position = after ? levels.findIndex(level => String(level.name || "").trim() === after) + 1 : 0;
        levels.splice(position || levels.length, 0, { name, color });
        this.host.goalLevels = levels;
        this.onLevelsChanged();
        const item = [...this._goalNodes.keys()].find(key => key.isLevel && key.text === name);
        if (!item) return;
        this.startEditing(item, null);
        this._goalNodes.get(item).entry.clutter_text.set_selection(0, -1);     // 直接打字就換掉預設名稱
    }

    // 中間那格和等級名稱的文字框樣式：看起來和一般文字一樣
    _plainEntryStyle(extra, item) {
        return `font-size: ${this.host.goalFont}px; color: ${INK}; caret-color: ${INK};` +
            `selection-background-color: ${this._selectionColor(item)}; selected-color: ${INK}; min-height: 0; min-width: ${this.host.goalFont}px;` +
            "border: none; border-radius: 0; margin: 0; background-color: transparent; background-gradient-direction: none; box-shadow: none;" + extra;
    }

    // 只是選取時文字其實是全選的，但不畫出來，只看得到外框
    _selectionColor(item) {
        return this._picked && item === this._editing ? "transparent" : "#1757ac";
    }

    // 等級改名：寫回設定，目標跟著搬到新名稱。和別的等級同名就不改；
    // 名稱清空時，這一級沒有目標就刪掉它（至少留一級），有目標就不改
    _renameLevel(index, name) {
        const old = this._levelCache[index];
        if (!old || name === old.name) return;
        const levels = (this.host.goalLevels || []).map(level => Object.assign({}, level));
        const position = levels.findIndex(level => String(level.name || "").trim() === old.name);
        if (!name) {
            if (position < 0 || this._levelCache.length < 2 || this._goals.some(goal => goal.level === old.name)) return;
            levels.splice(position, 1);
            this.host.goalLevels = levels;
            this.onLevelsChanged();
            return;
        }
        if (this._levelCache.some(level => level.name === name)) return;
        const entry = levels[position];
        if (entry) entry.name = name;
        else levels.push({ name, color: old.color });     // 設定裡沒有等級時用的是預設那一級
        for (const goal of this._goals) if (goal.level === old.name) goal.level = name;
        this.host.goalLevels = levels;       // 綁定的設定會跟著存起來
        this.onLevelsChanged();
    }

    // 目標和中間那格共用的文字框：平常不接收滑鼠，點了才開始編輯
    _entry(goal, singleLine) {
        const entry = new St.Entry({ track_hover: false, can_focus: true, hint_text: singleLine ? "" : "寫下目標" });
        const text = entry.clutter_text;
        text.single_line_mode = singleLine;
        text.activatable = true;        // Enter 結束編輯
        if (!singleLine) {
            text.line_wrap = true;
            text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        }
        text.set_text(goal.text);
        text.connect("text-changed", () => this._onTextChanged());
        text.connect("activate", () => this._later(() => this._pick(this._commit())));   // 結束後留著選取，再按 Enter 就新增下一個
        text.connect("key-press-event", (actor, event) => {
            this._restartIdleTimer();
            // 選字途中的按鍵留給輸入法
            if (Main.inputMethod && Main.inputMethod._preeditStr) return Clutter.EVENT_PROPAGATE;
            const action = this._keyAction(event.get_key_symbol(), event.get_state());
            if (!action) return Clutter.EVENT_PROPAGATE;
            // 會重建節點，等這個按鍵處理完再做
            this._later(() => { if (this._editing) action(); });
            return Clutter.EVENT_STOP;
        });
        for (const item of [entry, text]) item.reactive = false;
        text.editable = text.selectable = text.cursor_visible = false;
        return entry;
    }

    // ---- 鍵盤，和 XMind 一樣 ----

    // 這個鍵要做什麼，沒有就交給文字框。Enter 結束改字由文字框的 activate 處理
    _keyAction(key, state) {
        const shift = !!(state & Clutter.ModifierType.SHIFT_MASK), ctrl = !!(state & Clutter.ModifierType.CONTROL_MASK);
        switch (key) {
            case Clutter.KEY_Insert:
            case Clutter.KEY_KP_Insert:
                // Ctrl+Insert、Shift+Insert 是複製、貼上
                return ctrl || shift ? null : () => this._addChild(this._commit());
            case Clutter.KEY_Tab:
                return ctrl ? null : () => this._addChild(this._commit());
            case Clutter.KEY_Escape:
                return () => {
                    if (!this._typedOver) return this.stopEditing();
                    // 選取時不小心打到字，按 Esc 還原
                    this._goalNodes.get(this._editing).entry.clutter_text.set_text(this._original);
                    this._pick(this._commit());
                };
        }
        if (!this._picked) return null;
        switch (key) {
            case Clutter.KEY_Return:
            case Clutter.KEY_KP_Enter:
            case Clutter.KEY_ISO_Enter:
                return () => this._addSibling(this._commit(), shift);
            case Clutter.KEY_F2:
            case Clutter.KEY_space:
                return ctrl ? null : () => this.startEditing(this._editing, null);
            case Clutter.KEY_Delete:
            case Clutter.KEY_KP_Delete:
            case Clutter.KEY_BackSpace:
                return () => this._deletePicked();
            case Clutter.KEY_z:
            case Clutter.KEY_Z:
                return ctrl ? () => this._undoDelete() : null;
            case Clutter.KEY_Up: return () => this._pick(this._step(-1));
            case Clutter.KEY_Down: return () => this._pick(this._step(1));
            case Clutter.KEY_Left: return () => this._pick(this._outer(this._editing));
            case Clutter.KEY_Right: return () => this._pick(this._inner(this._editing));
            // 這些會移動看不見的游標，不處理
            case Clutter.KEY_Home:
            case Clutter.KEY_End:
            case Clutter.KEY_Page_Up:
            case Clutter.KEY_Page_Down:
                return () => {};
        }
        return null;
    }

    // 選取一個節點：直接打字會換掉整段文字
    _pick(item) {
        if (item) this.startEditing(item, null, true);
    }

    // 結束編輯，傳回還在的節點；剛清空被刪掉的話是旁邊的節點
    _commit() {
        const item = this._editing, near = this._near(item);
        this.stopEditing();
        return this._find(item) || this._find(near);
    }

    // 等級的節點每次重畫都會換新的，照順序找回來
    _find(item) {
        if (!item) return null;
        if (item.isLevel) return this._levelItem(Math.min(item.index, this._levelCache.length - 1));
        return this._goalNodes.has(item) ? item : null;
    }

    _levelItem(index) {
        return [...this._goalNodes.keys()].find(item => item.isLevel && item.index === index) || null;
    }

    // 目標被刪掉後改選誰：前一個、後一個，都沒有就選上一層
    _near(item) {
        if (!item || item.isTitle || item.isLevel) return item;
        const siblings = [...this._goalNodes.keys()].filter(other => this._outerKey(other) === this._outerKey(item));
        const index = siblings.indexOf(item);
        return siblings[index - 1] || siblings[index + 1] || this._outer(item);
    }

    _outerKey(item) {
        return item.isTitle ? "" : item.isLevel ? "title" : item.parent || "level " + item.level;
    }

    _outer(item) {
        if (item.isTitle) return null;
        if (item.isLevel) return this._title;
        return this._parentOf(item) || this._levelItem(this._levelIndex(item));
    }

    _inner(item) {
        const key = item.isTitle ? "title" : item.isLevel ? "level " + this._levelCache[item.index].name : item.id;
        return [...this._goalNodes.keys()].find(other => this._outerKey(other) === key) || null;
    }

    // 上下移動：等級只在等級之間，目標照畫面上的順序
    _step(direction) {
        const item = this._editing;
        const column = [...this._goalNodes.keys()].filter(other => !!other.isLevel === !!item.isLevel && !!other.isTitle === !!item.isTitle);
        return column[column.indexOf(item) + direction] || null;
    }

    _addSibling(item, before) {
        if (!item) return;
        if (item.isTitle) this._addLevel();
        else if (item.isLevel) this._addLevel(this._levelCache[item.index].name);
        else this._addGoal(item.level, null, item.parent, item, before);
    }

    _addChild(item) {
        if (!item) return;
        if (item.isTitle) this._addLevel();
        else if (item.isLevel) this._addGoal(this._levelCache[item.index].name);
        else this._addGoal(item.level, null, item.id);
    }

    // 刪掉選取的目標和底下的子目標；等級要空的才能刪，中間那格不能刪
    _deletePicked() {
        const item = this._editing, near = this._near(item);
        if (item.isTitle) return;
        this.stopEditing();
        if (item.isLevel) this._renameLevel(item.index, "");
        else {
            this._remove(item);
            this._changed();
        }
        this._pick(this._find(near));
    }

    _remove(goal) {
        const removed = this._goals.filter(item => this._chain(item).includes(goal));
        if (goal.text.trim()) this._undo.push({ removed, index: this._goals.indexOf(goal) });
        this._goals = this._goals.filter(item => !removed.includes(item));
    }

    _undoDelete() {
        const last = this._undo.pop();
        if (!last) return;
        this.stopEditing();
        this._goals.splice(last.index, 0, ...last.removed);
        this._fixLevels();
        this._changed();
        this._pick(this._find(last.removed.find(goal => !last.removed.some(other => other.id === goal.parent))));
    }

    // ---- 子目標 ----

    _parentOf(goal) {
        return goal.parent && this._goals.find(other => other.id === goal.parent) || null;
    }

    // 自己、上層、再上層……
    _chain(goal) {
        const chain = [];
        for (let item = goal; item && !chain.includes(item); item = this._parentOf(item)) chain.push(item);
        return chain;
    }

    // 一個等級裡要顯示的目標，子目標緊接在上層後面。隱藏已完成時，底下還有沒完成的就留著
    _tree(level) {
        const rows = [], visible = goal => !(this.host.goalHideDone && goal.done) || children(goal).some(visible);
        const children = goal => this._goals.filter(item => item.parent === goal.id);
        const walk = (goal, depth) => {
            if (!visible(goal)) return;
            rows.push({ goal, depth });
            for (const child of children(goal)) walk(child, depth + 1);
        };
        for (const goal of this._goals) if (goal.level === level.name && !this._parentOf(goal)) walk(goal, 0);
        return rows;
    }

    _goalStyle(goal) {
        const editing = goal === this._editing || goal === this.host._picking;
        return `font-size: ${this.host.goalFont}px; spacing: 6px; padding: ${NODE_Y}px ${NODE_X}px; border-radius: 8px;` +
            `border: 1px solid ${editing ? ACCENT : BORDER}; background-color: rgba(255, 255, 255, 0.04);`;
    }

    _entryStyle(goal, width) {
        return `font-size: ${this.host.goalFont}px; color: ${goal.done ? FAINT : INK}; caret-color: ${INK};` +
            (goal.done ? "text-decoration: line-through;" : "") +
            `selection-background-color: ${this._selectionColor(goal)}; selected-color: ${INK};` +
            `min-height: 0; width: ${width}px;` +
            "border: none; border-radius: 0; padding: 0; margin: 0;" +
            "background-color: transparent; background-gradient-direction: none; box-shadow: none;";
    }

    // 內容改了：存檔、重畫心智圖和日曆
    _changed() {
        this._queueSave();
        this._render();
        this.host._goalsChanged();
    }

    // ---- 畫面 ----

    // 建立心智圖。放大頁每次重建時呼叫，舊的已經跟著放大頁刪掉了
    build(width, height) {
        this._width = width;
        this._height = height;
        this._offset = 0;
        this._goalNodes.clear();
        // 連線畫在底下，節點疊在上面，位置都由 _layout 算
        this._map = new St.Widget({ layout_manager: new Clutter.FixedLayout() });
        this._lines = this.host._tag(new St.DrawingArea(), "box", null);
        this._lines._delay = STAGGER / 2;
        this._lines.connect("repaint", area => this._drawLines(area));
        this._map.add_actor(this._lines);
        // 自己捲：外框固定高度、裁掉超出的部分，內容往上移。St.ScrollView 在這版 Cinnamon 會把內容壓扁
        this._clip = new St.Widget({ layout_manager: new Clutter.FixedLayout(), clip_to_allocation: true });
        this._clip.add_actor(this._map);
        this._clip.set_size(width, height);
        // 捲動條疊在右邊，不佔寬度
        const page = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        page.add_actor(this._clip);
        this._bar = new St.Widget({ x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.START,
            visible: false, opacity: 90, style: `width: ${BAR}px; border-radius: ${BAR / 2}px; background-color: ${INK};` });
        page.add_actor(this._bar);
        page.connect("destroy", () => {
            if (this._page !== page) return;
            this._page = this._map = this._clip = null;
            this._goalNodes.clear();
        });
        this._page = page;
        this._render();
        return page;
    }

    // 放上畫面後才量得到大小
    relayout() {
        this._layout();
    }

    // 放大頁變高時跟著變
    resize(height) {
        if (!this._map || height === this._height) return;
        this._height = height;
        this._clip.set_size(this._width, height);
        this._layout();
    }

    // 某個位置是不是在心智圖上，包含空白處
    contains(x, y) {
        if (!this._clip) return false;
        const [left, top] = this._clip.get_transformed_position(), [w, h] = this._clip.get_transformed_size();
        return x >= left && x < left + w && y >= top && y < top + h;
    }

    restyle() {
        for (const node of this._goalNodes.values()) node.restyle();
    }

    _pageHeight() {
        return this._height;
    }

    _render() {
        this.stopEditing();
        if (!this._map) return;
        for (const child of this._map.get_children())
            if (child !== this._lines) child.destroy();
        this._goalNodes.clear();
        const font = `font-size: ${this.host.goalFont}px;`, tag = this.host._tag.bind(this.host);

        this._center = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        const ring = tag(new St.Widget({ x_expand: true, y_expand: true }), "box", null);
        this._center.add_actor(ring);
        const title = tag(this._entry(this._title, true), "text", null);
        this._center.add_actor(title);
        this._map.add_actor(this._center);
        const restyle = () => {
            title.style = this._plainEntryStyle(`font-weight: bold; padding: ${NODE_Y + 3}px ${NODE_X + 5}px;`, this._title);
            ring.style = `border-radius: 999px; border: 1px solid ${this._editing === this._title ? ACCENT : "#5a5a5a"};` +
                "background-color: rgba(255, 255, 255, 0.08);";
        };
        restyle();
        this._goalNodes.set(this._title, { goal: this._title, actor: this._center, entry: title, restyle });

        this._groups = this._levelCache.map((level, index) => {
            // 等級名稱點一下可以改，改好會存回設定裡的等級
            const actor = new St.Widget({ layout_manager: new Clutter.BinLayout() });
            const frame = tag(new St.Widget({ x_expand: true, y_expand: true }), "box", null);
            actor.add_actor(frame);
            const content = new St.BoxLayout({ style: font + `spacing: 6px; padding: ${NODE_Y + 1}px ${NODE_X + 1}px;` });
            actor.add_actor(content);
            const item = { text: level.name, isLevel: true, index };
            const name = tag(this._entry(item, true), "text", null);
            name.y_align = Clutter.ActorAlign.CENTER;
            content.add_actor(name);
            const restyle = () => {
                name.style = this._plainEntryStyle("padding: 0;", item);
                frame.style = `border-radius: 8px; border: 1px solid ${this._editing === item ? ACCENT : level.color};` +
                    `background-color: ${rgba(level.color, 0.16)};`;
            };
            restyle();
            this._goalNodes.set(item, { goal: item, actor, entry: name, restyle });
            const add = this._press(new St.Label({ text: "＋" }), `color: ${level.color}; font-weight: bold; padding: 0 2px;`, () => this._addGoal(level.name));
            add.y_align = Clutter.ActorAlign.CENTER;
            content.add_actor(add);
            this._map.add_actor(actor);
            const goals = this._tree(level).map(({ goal, depth }) => Object.assign(this._goalNode(goal, level, depth), { depth }));
            for (const node of goals) node.parent = node.depth ? this._goalNodes.get(this._parentOf(node.goal)) : null;
            return { level, actor, goals };
        });
        // 最下面加分類的按鈕
        this._addLevelButton = tag(this._press(new St.Label({ text: "＋ 分類" }),
            font + `color: ${FAINT}; padding: ${NODE_Y}px ${NODE_X}px; border-radius: 8px; border: 1px dashed #4a4a4a;`, () => this._addLevel()), "box", null);
        this._map.add_actor(this._addLevelButton);
        this._layout();
    }

    _press(child, style, callback) {
        const button = new St.Button({ child, style, reactive: true, can_focus: false });
        button.connect("clicked", () => this._later(callback));     // 動作會重建節點，等按鈕處理完點擊再做
        return button;
    }

    // 圓點、文字（下面一行是時間點）、日曆按鈕、勾勾
    _goalNode(goal, level, depth) {
        const actor = this.host._tag(new St.BoxLayout({ style: this._goalStyle(goal) }), "text", "goal " + goal.id, true);    // 和小卡片上的同一個目標對應
        // 子目標跟著上層的等級，圓點小一點，不能按
        const dot = depth ? new St.Widget({ style: `width: 6px; height: 6px; border-radius: 3px; background-color: ${level.color}; margin: ${Math.round(this.host.goalFont * 0.7 - 3)}px 2px 0;` }) : this._press(new St.Widget({ width: DOT, height: DOT, style: `border-radius: ${DOT / 2}px; background-color: ${level.color};` }),
            `padding: 0; border: none; margin-top: ${Math.round(this.host.goalFont * 0.7 - DOT / 2)}px;`, () => this._cycleLevel(goal));
        const top = { y_fill: false, y_align: St.Align.START };     // 對齊第一行
        actor.add(dot, top);

        const body = new St.BoxLayout({ vertical: true });
        const entry = this._entry(goal, false);
        body.add_actor(entry);
        const size = Math.max(9, Math.round(this.host.goalFont * 0.8)), pick = () => this.host._openPicker(goal);
        let when = null;
        if (goal.date) {
            when = this._press(new St.Label({ text: this.whenText(goal) }),
                `padding: 1px 0; font-size: ${size}px; color: ${this.isLate(goal) ? LATE : FAINT};`, pick);
            when.child.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            when.x_align = St.Align.START;      // St.Button 的 x_align 是對齊內容用的
            body.add_actor(when);
        }
        actor.add_actor(body);

        const icon = new St.Icon({ icon_name: "x-office-calendar-symbolic", icon_type: St.IconType.SYMBOLIC, icon_size: this.host.goalFont });
        const calendar = this._press(icon, `padding: 2px 2px 0; color: ${goal.date ? level.color : "#5a5a5a"};`, pick);
        const check = this._press(new St.Label({ text: "✓" }), `padding: 0 2px; font-weight: bold; color: ${goal.done ? level.color : "#5a5a5a"};`, () => this._toggleDone(goal));
        for (const button of [calendar, check]) actor.add(button, top);
        this._map.add_actor(actor);
        const node = { goal, actor, entry, when, calendar, check, restyle: () => {
            actor.style = this._goalStyle(goal);
            if (node.textW) entry.style = this._entryStyle(goal, node.textW);
        } };
        this._goalNodes.set(goal, node);
        return node;
    }

    // 點到哪個可以編輯的節點，沒有是 null
    nodeAt(x, y) {
        if (!this.contains(x, y)) return null;    // 捲出去的看不見，不算
        for (const node of this._goalNodes.values()) {
            const [left, top] = node.actor.get_transformed_position();
            const [w, h] = node.actor.get_transformed_size();
            if (x >= left && x < left + w && y >= top && y < top + h) return node.goal;
        }
        return null;
    }

    click(goal, coords) {
        if (goal !== this._editing || this._picked) this.startEditing(goal, coords);
    }

    // 算出每個節點的位置：中心在左，等級在第二欄，目標在第三欄
    _layout() {
        // 還沒放上桌面時量不到大小，放上去後由 relayout 再排
        if (!this._map || !this._map.get_stage()) return;
        const width = this._width, page = this._pageHeight();
        const natural = actor => actor.get_preferred_size().slice(2);
        const [centerW, centerH] = natural(this._center);
        const levelW = Math.max(...this._groups.map(group => natural(group.actor)[0]));
        const goalX = centerW + GAP + levelW + GAP;
        const goalW = Math.max(MIN_GOAL_WIDTH, width - goalX);

        // 目標的高度要看文字換行
        for (const group of this._groups) {
            for (const node of group.goals) {
                node.actor.style = this._goalStyle(node.goal);
                node.x = goalX + Math.min(node.depth * INDENT, Math.max(0, goalW - MIN_GOAL_WIDTH));
                const nodeW = goalX + goalW - node.x;
                const textW = node.textW = nodeW - 2 * (NODE_X + 1) - 18 - DOT - natural(node.check)[0] - natural(node.calendar)[0];
                node.entry.style = this._entryStyle(node.goal, textW);
                if (node.when) node.when.child.style = `max-width: ${textW}px;`;
                node.height = Math.max(this.host.goalFont + 2, node.entry.get_preferred_height(textW)[1]) +
                    (node.when ? natural(node.when)[1] : 0) + 2 * (NODE_Y + 1);
                node.actor.set_size(nodeW, node.height);
            }
        }

        const [addW, addH] = natural(this._addLevelButton);
        let y = 0;
        for (const group of this._groups) {
            const levelH = natural(group.actor)[1];
            const goalsH = group.goals.reduce((sum, node) => sum + node.height, 0) + ROW_GAP * Math.max(0, group.goals.length - 1);
            group.top = y;
            group.height = Math.max(levelH, goalsH);
            group.levelY = y + (group.height - levelH) / 2;
            group.levelH = levelH;
            let goalY = y + (group.height - goalsH) / 2;
            for (const node of group.goals) {
                node.y = goalY;
                goalY += node.height + ROW_GAP;
            }
            y += group.height + GROUP_GAP;
        }
        const groupsH = Math.round(y - GROUP_GAP), total = groupsH + GROUP_GAP + addH;
        const top = Math.max(0, Math.round((page - total) / 2));   // 內容少時放在中間

        this._addLevelButton.set_position(centerW + GAP, top + groupsH + GROUP_GAP);
        const centerY = Math.round(top + (groupsH - centerH) / 2);
        this._center.set_position(0, centerY);
        this._edges = [];
        const from = [centerW, centerY + centerH / 2];
        for (const group of this._groups) {
            const levelY = Math.round(top + group.levelY);
            group.actor.set_position(centerW + GAP, levelY);
            const mid = levelY + group.levelH / 2;
            const right = centerW + GAP + natural(group.actor)[0];
            this._edges.push({ from, to: [centerW + GAP, mid], color: group.level.color, alpha: 0.8 });
            for (const node of group.goals) {
                const goalY = Math.round(top + node.y);
                node.actor.set_position(node.x, goalY);
                const parent = node.parent, middle = goalY + node.height / 2;
                this._edges.push({
                    // 子目標從上層的圓點下面拉線過來
                    from: parent ? [parent.x + NODE_X + 1 + DOT / 2, Math.round(top + parent.y) + parent.height] : [right, mid],
                    to: [node.x, middle], elbow: !!parent,
                    color: group.level.color, alpha: node.goal.done ? 0.3 : 0.7,
                });
            }
        }

        this._contentHeight = Math.max(total, page);
        this._map.set_size(width, this._contentHeight);
        this._lines.set_size(width, this._contentHeight);
        this._lines.queue_repaint();
        this._scrollTo(this._offset);
    }

    // 平滑的貝茲曲線，顏色跟等級
    _drawLines(area) {
        const cr = area.get_context();
        cr.setLineWidth(2);
        for (const { from: [x1, y1], to: [x2, y2], color, alpha, elbow } of this._edges) {
            const [r, g, b] = rgb(color);
            const bend = (x2 - x1) / 2;
            cr.setSourceRGBA(r / 255, g / 255, b / 255, alpha);
            cr.moveTo(x1, y1);
            if (elbow) {
                const round = Math.max(0, Math.min(6, x2 - x1));
                cr.lineTo(x1, y2 - round);
                cr.curveTo(x1, y2, x1, y2, x1 + round, y2);
                cr.lineTo(Math.max(x2, x1 + round), y2);
            } else cr.curveTo(x1 + bend, y1, x2 - bend, y2, x2, y2);
            cr.stroke();
        }
        cr.$dispose();
    }

    _later(callback) {
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    // parent 是上層的 id；beside 是要排在哪個目標旁邊，沒有就放最後
    _addGoal(level, date = null, parent = null, beside = null, before = false) {
        this.stopEditing();
        const goal = { id: GLib.uuid_string_random(), text: "", level, done: false, date, time: null, parent };
        const index = beside ? this._goals.indexOf(beside) : -1;
        this._goals.splice(index < 0 ? this._goals.length : index + (before ? 0 : 1), 0, goal);
        this._render();
        this.startEditing(goal, null);
    }

    // 子目標跟著換
    _cycleLevel(goal) {
        this.stopEditing();
        if (!this._goals.includes(goal)) return;    // 剛清空被刪掉了
        const levels = this._levelCache;
        goal.level = levels[(this._levelIndex(goal) + 1) % levels.length].name;
        this._fixLevels();
        this._changed();
    }

    _toggleDone(goal) {
        this.stopEditing();
        if (!this._goals.includes(goal)) return;
        goal.done = !goal.done;
        this._changed();
    }

    // 最多可以捲多少
    _range() {
        return Math.max(0, this._contentHeight - this._pageHeight());
    }

    onScroll(event) {
        if (this._range() <= 0) return Clutter.EVENT_PROPAGATE;
        const line = this.host.goalFont * 1.4;
        let delta = 0;
        switch (event.get_scroll_direction()) {
            case Clutter.ScrollDirection.UP: delta = -SCROLL_LINES * line; break;
            case Clutter.ScrollDirection.DOWN: delta = SCROLL_LINES * line; break;
            case Clutter.ScrollDirection.SMOOTH: delta = event.get_scroll_delta()[1] * SCROLL_LINES * line; break;
            default: return Clutter.EVENT_PROPAGATE;
        }
        this._scrollTo(this._offset + delta);
        if (this._editing) this._restartIdleTimer();
        return Clutter.EVENT_STOP;
    }

    _scrollTo(offset) {
        this._offset = Math.round(Math.max(0, Math.min(this._range(), offset)));
        this._map.translation_y = -this._offset;
        this._updateBar();
    }

    // 內容超出高度才出現；滑鼠移上來時明顯一點
    _updateBar() {
        const range = this._range(), track = this._pageHeight();
        this._bar.visible = this._clip.clip_to_allocation = range > 0;    // 放得下就不裁，展開時節點才能從外面移進來
        if (range <= 0) return;
        const height = Math.max(20, Math.round(track * track / (track + range)));
        this._bar.height = height;
        this._bar.translation_y = Math.round((track - height) * this._offset / range);
    }

    showBar(strong) {
        this._bar.remove_all_transitions();
        this._bar.save_easing_state();
        this._bar.set_easing_duration(200);
        this._bar.opacity = strong ? 200 : 90;
        this._bar.restore_easing_state();
    }

    // picked 是只選取，不改字
    startEditing(goal, coords, picked = false) {
        this.stopEditing();
        this.host._stopEditing(true);   // 日曆那邊正在寫事項的話先存起來
        goal = this._find(goal);        // 結束上一個編輯時可能重畫過
        const node = this._goalNodes.get(goal);
        if (!node || !Main.pushModal(this.host.actor)) return;
        this._editing = goal;
        this._picked = picked;
        this._typedOver = false;
        this._original = goal.text;
        this.host._draggable.inhibit = true;     // 拖曳要用來選取文字
        const text = node.entry.clutter_text;
        // 選取時不接滑鼠，點一下才會進到 click 開始改字
        for (const actor of [node.entry, text]) actor.reactive = !picked;
        text.editable = text.selectable = true;
        text.cursor_visible = !picked;
        node.restyle();
        this._capturedId = global.stage.connect("captured-event", (s, e) => this._onCaptured(e));
        text.grab_key_focus();
        // 游標放在點的位置，新目標放在最後
        let position = -1;
        if (coords) {
            const [ok, x, y] = text.transform_stage_point(...coords);
            if (ok) position = text.coords_to_position(x, y);
        }
        text.set_cursor_position(position);
        text.set_selection_bound(position);
        if (picked) text.set_selection(0, -1);      // 直接打字就換掉整段，輸入法也能用
        this._scrollToNode(node);
        this._restartIdleTimer();
    }

    // 結束編輯；內容清空就刪掉這個目標
    stopEditing() {
        const goal = this._editing;
        if (!goal) return;
        this._editing = null;
        this._picked = this._typedOver = false;
        this._clearTimer("_idleTimer");
        global.stage.disconnect(this._capturedId);
        this._capturedId = 0;
        Main.popModal(this.host.actor);
        this.host._draggable.inhibit = global.settings.get_boolean("lock-desklets");
        const node = this._goalNodes.get(goal);
        const value = node ? node.entry.clutter_text.get_text().replace(/\s+/g, " ").trim() : goal.text;
        if (goal.isTitle) goal.text = value || DEFAULT_TITLE;      // 清空就回到預設的字
        else if (goal.isLevel) this._renameLevel(goal.index, value);
        else if (value) goal.text = value;
        else {
            goal.text = this._original;
            // 清空就刪掉；底下還有子目標的話不刪，恢復原本的字
            if (!this._goals.some(item => item.parent === goal.id)) this._remove(goal);
        }
        this._save();
        this._render();
        this.host._goalsChanged();
    }

    _onCaptured(event) {
        const type = event.type();
        if (type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.BUTTON_RELEASE)
            return Clutter.EVENT_PROPAGATE;
        this._restartIdleTimer();
        const [x, y] = event.get_coords();
        const [left, top] = this.host.actor.get_transformed_position();
        const [w, h] = this.host.actor.get_transformed_size();
        if (x >= left && x < left + w && y >= top && y < top + h)
            // 編輯時不開右鍵選單，它會和這裡搶輸入
            return event.get_button() === 3 ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        if (type === Clutter.EventType.BUTTON_PRESS) this.stopEditing();
        return Clutter.EVENT_STOP;
    }

    _scrollToNode(node) {
        const top = node.actor.y, bottom = top + node.actor.height, page = this._pageHeight();
        if (top < this._offset) this._scrollTo(top);
        else if (bottom > this._offset + page) this._scrollTo(bottom - page);
    }

    _onTextChanged() {
        if (!this._editing) return;
        const node = this._goalNodes.get(this._editing), text = node.entry.clutter_text;
        if (this._picked && text.get_text() !== this._original) {
            // 選取後直接打字，開始編輯
            this._picked = false;
            this._typedOver = true;
            for (const actor of [node.entry, text]) actor.reactive = true;
            text.cursor_visible = true;
            node.restyle();
        }
        this._editing.text = node.entry.clutter_text.get_text().replace(/\s+/g, " ");
        // 換行後高度會變，重新排版
        this._layout();
        this._scrollToNode(node);
        this._queueSave();
    }

    _queueSave() {
        this._clearTimer("_saveTimer");
        this._saveTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, SAVE_DELAY, () => {
            this._saveTimer = 0;
            this._save();
            return GLib.SOURCE_REMOVE;
        });
    }

    _restartIdleTimer() {
        if (!this._editing) return;
        this._clearTimer("_idleTimer");
        this._idleTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, IDLE_STOP, () => {
            this._idleTimer = 0;
            this.stopEditing();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearTimer(name) {
        if (this[name]) GLib.source_remove(this[name]);
        this[name] = 0;
    }

    // ---- 存檔 ----

    load() {
        this._broken = false;
        if (this._saveTimer) this._save();
        try {
            const data = GLib.file_test(PATH, GLib.FileTest.EXISTS) ? this._read(PATH) : this._import();
            if (!data) return;
            this._saved = data.saved || "";
            this._title.text = typeof data.title === "string" && data.title.trim() || DEFAULT_TITLE;
            this._goals = data.goals.filter(goal => goal && typeof goal.text === "string").map(goal => {
                const date = /^\d{4}-\d{2}-\d{2}$/.test(goal.date || "") ? goal.date : null;
                return {
                    id: String(goal.id || GLib.uuid_string_random()),
                    text: goal.text,
                    level: String(goal.level || ""),
                    done: !!goal.done,
                    date,
                    parent: typeof goal.parent === "string" ? goal.parent : null,
                    time: date && /^\d{2}:\d{2}$/.test(goal.time || "") ? goal.time : null,
                };
            });
            // 上層不見了或繞成一圈的，當成最上層
            for (const goal of this._goals) {
                if (!this._parentOf(goal) || this._parentOf(this._chain(goal).pop())) goal.parent = null;
            }
            this._undo = [];
            // 等級跟著目標存，別的時鐘改過的話這裡也要換成新的
            if (Array.isArray(data.levels) && data.levels.length && JSON.stringify(data.levels) !== JSON.stringify(this._levels()))
                this.host.goalLevels = data.levels;
            this._levelCache = this._levels();
            this._fixLevels();
            if (!data.saved) this._save();      // 剛從舊組件搬過來
        } catch (e) {
            global.logError(e);
            this._broken = true;        // 讀不到就不存，不要蓋掉原本的內容
        }
    }

    _read(path) {
        const saved = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
        return Object.assign(JSON.parse(saved), { saved });
    }

    // 第一次用：接著用以前獨立的「人生目標」組件的內容和設定。只讀，不動舊檔
    _import() {
        const dir = GLib.file_test(DATA_DIR, GLib.FileTest.IS_DIR) ? GLib.Dir.open(DATA_DIR, 0) : null;
        const ids = [];
        for (let name = dir && dir.read_name(); name; name = dir.read_name()) {
            const match = /^goals-(\d+)\.json$/.exec(name);
            if (match) ids.push(Number(match[1]));
        }
        if (!ids.length) return null;
        const id = Math.max(...ids), data = this._read(`${DATA_DIR}/goals-${id}.json`);
        delete data.saved;
        const path = `${GLib.get_user_config_dir()}/cinnamon/spices/life-goal@local/${id}.json`;
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            const old = this._read(path), value = key => old[key] && old[key].value;
            if (Array.isArray(value("levels"))) data.levels = value("levels");
            if (value("font-size")) this.host.goalFont = value("font-size");
            if (value("height")) this.host.goalHeight = value("height");
            if (value("hide-done") !== undefined) this.host.goalHideDone = value("hide-done");
        }
        return data;
    }

    _save() {
        this._clearTimer("_saveTimer");
        if (this._broken) {
            Main.notify("人生目標", "目標檔讀不到，這次的改動沒有存。");
            return;
        }
        // 還沒寫字的新目標不存
        const goals = this._goals.filter(goal => goal.text.trim()).map(({ id, text, level, done, date, time, parent }) =>
            Object.assign({ id, text: text.trim(), level, done }, date ? { date } : {}, time ? { time } : {}, parent ? { parent } : {}));
        const data = JSON.stringify({ title: this._title.text, levels: this._levelCache, goals }, null, 2);
        if (data === this._saved) return;
        try {
            GLib.mkdir_with_parents(DATA_DIR, 0o700);
            GLib.file_set_contents(PATH, data);
            this._saved = data;
        } catch (e) {
            global.logError(e);
            Main.notify("人生目標", "存檔失敗：" + e.message);
        }
    }

    // 組件移除或重新載入
    destroy() {
        this.stopEditing();
        if (this._saveTimer) this._save();
        this._clearTimer("_idleTimer");
    }
};

function rgb(hex) {
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

function rgba(hex, alpha) {
    return `rgba(${rgb(hex).join(", ")}, ${alpha})`;
}

module.exports = { Goals };

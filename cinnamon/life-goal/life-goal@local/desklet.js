const Clutter = imports.gi.Clutter;
const Meta = imports.gi.Meta;
const GLib = imports.gi.GLib;
const Graphene = imports.gi.Graphene;
const Pango = imports.gi.Pango;
const St = imports.gi.St;
const Desklet = imports.ui.desklet;
const DeskletManager = imports.ui.deskletManager;
const Main = imports.ui.main;
const Settings = imports.ui.settings;

const DATA_DIR = GLib.get_user_data_dir() + "/life-goal";
const SAVE_DELAY = 1;       // 停止輸入幾秒後存檔
const IDLE_STOP = 120;      // 編輯時會獨佔鍵盤滑鼠，閒置太久就結束，才不會擋住螢幕鎖定
const PADDING = 14;
const GRID = 10;            // 組件高度進位到這個的倍數，方便排版
const INK = "#efefef";
const FAINT = "#9c9c9c";
const BORDER = "#383838";
const ACCENT = "#338ced";   // 編輯中的外框
const BAR = 4;              // 捲動條的寬度
const SCROLL_LINES = 3;     // 滾輪一格捲幾行
const GAP = 30;             // 欄與欄之間留給連線的寬度
const ROW_GAP = 6;          // 同一級的目標之間
const GROUP_GAP = 14;       // 等級和等級之間
const NODE_X = 8;           // 節點的內距
const NODE_Y = 4;
const DOT = 10;             // 目標左邊切換等級的小圓點
const MIN_GOAL_WIDTH = 120;
const FALLBACK_LEVEL = { name: "一般", color: FAINT };
const DEFAULT_TITLE = "人生目標";     // 中間那格，可以點進去改
const NEW_LEVEL = "新分類";
// 新分類依序用的顏色，和設定裡可以選的一樣
const COLORS = ["#e5534b", "#e0823d", "#d4a72c", "#57ab5a", "#39c5cf", "#539bf5", "#986ee2", "#e275ad", "#909dab"];
const SMALL_WIDTH = 170;    // 縮小時小卡片的總寬度（字體 14px 時）
const SMALL_PADDING = 10;
const MOVE = 450;           // 元件移動的動畫長度（毫秒），和其他組件一樣
const STAGGER = 220;        // 依序出現的元件，最後一個比第一個晚多久（毫秒）

class LifeGoal extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._editing = null;       // 正在編輯的目標
        this._expanded = false;     // 平常是小卡片，點一下才展開成心智圖
        this._moving = null;        // 展開、縮小動畫的時間軸
        this._home = null;          // 展開時為了不超出螢幕移過去的話，原本的位置
        this._saveTimer = 0;
        this._idleTimer = 0;
        this._capturedId = 0;
        this._goalNodes = new Map();    // 目標（和中間那格）→ 節點
        this._title = { text: DEFAULT_TITLE, isTitle: true };
        this._lastClick = null;     // 判斷點兩下用
        this._path = `${DATA_DIR}/goals-${deskletId}.json`;
        this._goals = this._load();

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        this.settings.bind("levels", "levels", () => this._onLevelsChanged());
        for (const [key, prop] of [["hide-done", "hideDone"], ["font-size", "fontSize"], ["width", "mapWidth"]])
            this.settings.bind(key, prop, () => this._render());
        for (const [key, prop] of [["height", "mapHeight"], ["opacity", "opacity"]])
            this.settings.bind(key, prop, () => this._applyStyle());

        this._levelCache = this._levels();
        if (this._fixLevels()) this._queueSave();

        this.setHeader("人生目標");
        this._build();
        this._render();
    }

    // 設定裡的等級，名稱空白的略過，一個都沒有時用預設的一級
    _levels() {
        const levels = (this.levels || [])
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

    // 等級被刪掉的目標歸到最後一級，不丟資料
    _fixLevels() {
        const levels = this._levelCache;
        let changed = false;
        for (const goal of this._goals) {
            const name = levels[this._levelIndex(goal)].name;
            if (goal.level !== name) {
                goal.level = name;
                changed = true;
            }
        }
        return changed;
    }

    _onLevelsChanged() {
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
        this._queueSave();
        this._render();
    }

    _build() {
        this._offset = 0;
        this._contentHeight = 0;
        this._edges = [];

        // 連線畫在底下，節點疊在上面，位置都由 _layout 算
        this._map = new St.Widget({ layout_manager: new Clutter.FixedLayout() });
        this._lines = this._tag(new St.DrawingArea(), "box", null);
        this._lines._delay = STAGGER / 2;
        this._lines.connect("repaint", area => this._drawLines(area));
        this._map.add_actor(this._lines);

        // 自己捲：外框固定高度、裁掉超出的部分，內容往上移。St.ScrollView 在這版 Cinnamon 會把內容壓扁
        this._clip = new St.Widget({ layout_manager: new Clutter.FixedLayout(), clip_to_allocation: true });
        this._clip.add_actor(this._map);

        // 捲動條疊在右邊，不佔寬度
        const layer = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        layer.add_actor(this._clip);
        this._bar = new St.Widget({ x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.START, visible: false, opacity: 90 });
        layer.add_actor(this._bar);

        this._box = new St.BoxLayout({ vertical: true, visible: false });       // 放大頁
        this._box.add_actor(layer);

        // 和其他組件一樣分三層：底色、小卡片、放大頁。底色在動畫中從小卡片的大小長成放大頁的大小
        // 小卡片：每個等級完成了幾個。背景另外一層，動畫時才能單獨淡出淡入
        this._smallCard = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        this._smallBg = this._tag(new St.Widget({ x_expand: true, y_expand: true }), "box", null);
        this._smallBody = new St.BoxLayout({ vertical: true });
        this._smallCard.add_actor(this._smallBg);
        this._smallCard.add_actor(this._smallBody);
        this._backdrop = new St.Widget({ visible: false });
        // BinLayout 不算隱藏的層，縮小時整個組件就只有小卡片的大小
        this._stack = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        for (const layer of [this._backdrop, this._smallCard, this._box]) {
            layer.x_align = layer.y_align = Clutter.ActorAlign.START;
            layer.x_expand = layer.y_expand = true;      // BinLayout 要有 expand 才照對齊方式放，不然會置中
            this._stack.add_actor(layer);
        }
        this.setContent(this._stack);

        // 滾輪和觸控板在整個組件上都能捲，沒在編輯時也可以
        this.actor.connect("scroll-event", (actor, event) => this._onScroll(event));
        this.actor.connect("enter-event", () => this._showBar(true));
        this.actor.connect("leave-event", () => this._showBar(false));
    }

    // 重建所有節點
    _render() {
        if (!this._box) return;
        this._stopEditing();
        for (const child of this._map.get_children())
            if (child !== this._lines) child.destroy();
        this._goalNodes.clear();
        const font = `font-size: ${this.fontSize}px;`;

        // 圓框和文字分開，動畫時圓框淡入，文字從小卡片的標題移過來。文字點一下可以改
        this._center = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        const ring = this._tag(new St.Widget({ x_expand: true, y_expand: true }), "box", null);
        this._center.add_actor(ring);
        const title = this._tag(this._entry(this._title, true), "text", "center");
        title.style = this._plainEntryStyle(`font-weight: bold; padding: ${NODE_Y + 3}px ${NODE_X + 5}px;`);
        this._center.add_actor(title);
        this._map.add_actor(this._center);
        const restyle = () => {
            ring.style = `border-radius: 999px; border: 1px solid ${this._editing === this._title ? ACCENT : "#5a5a5a"};` +
                "background-color: rgba(255, 255, 255, 0.08);";
        };
        restyle();
        this._goalNodes.set(this._title, { goal: this._title, actor: this._center, entry: title, restyle });

        this._groups = this._levelCache.map((level, index) => {
            // 外框和文字分開，動畫時外框淡入，等級名稱從小卡片那一行移過來
            // 等級名稱點一下可以改，改好會存回設定裡的等級
            const actor = new St.Widget({ layout_manager: new Clutter.BinLayout() });
            const frame = this._tag(new St.Widget({ x_expand: true, y_expand: true }), "box", null);
            actor.add_actor(frame);
            const content = new St.BoxLayout({ style: font + `spacing: 6px; padding: ${NODE_Y + 1}px ${NODE_X + 1}px;` });
            actor.add_actor(content);
            const item = { text: level.name, isLevel: true, index };
            const name = this._tag(this._entry(item, true), "text", `level:${index}`);
            name.style = this._plainEntryStyle("padding: 0;");
            name.y_align = Clutter.ActorAlign.CENTER;
            content.add_actor(name);
            const restyle = () => {
                frame.style = `border-radius: 8px; border: 1px solid ${this._editing === item ? ACCENT : level.color};` +
                    `background-color: ${rgba(level.color, 0.16)};`;
            };
            restyle();
            this._goalNodes.set(item, { goal: item, actor, entry: name, restyle });
            const add = new St.Button({
                label: "＋", reactive: true, can_focus: false, y_align: Clutter.ActorAlign.CENTER,
                style: `color: ${level.color}; font-weight: bold; padding: 0 2px;`,
            });
            add.connect("clicked", () => this._later(() => this._addGoal(level.name)));
            content.add_actor(add);
            this._map.add_actor(actor);
            const goals = this._goals.filter(goal => goal.level === level.name && !(this.hideDone && goal.done));
            return { level, actor, goals: goals.map(goal => this._goalNode(goal, level)) };
        });
        // 最下面加分類的按鈕
        this._addLevelButton = this._tag(new St.Button({
            label: "＋ 分類", reactive: true, can_focus: false,
            style: font + `color: ${FAINT}; padding: ${NODE_Y}px ${NODE_X}px; border-radius: 8px; border: 1px dashed #4a4a4a;`,
        }), "box", null);
        this._addLevelButton.connect("clicked", () => this._later(() => this._addLevel()));
        this._map.add_actor(this._addLevelButton);
        this._layout();
        this._fillSmall();
    }

    // 新增一個分類，接著直接改名
    _addLevel() {
        this._stopEditing();
        const used = new Set(this._levelCache.map(level => level.name));
        let name = NEW_LEVEL;
        for (let i = 2; used.has(name); i++) name = `${NEW_LEVEL} ${i}`;
        const colors = new Set(this._levelCache.map(level => level.color));
        const color = COLORS.find(item => !colors.has(item)) || COLORS[this._levelCache.length % COLORS.length];
        this.levels = (this.levels || []).map(level => Object.assign({}, level)).concat([{ name, color }]);
        this._onLevelsChanged();
        const item = [...this._goalNodes.keys()].find(key => key.isLevel && key.text === name);
        if (!item) return;
        this._startEditing(item, null);
        this._goalNodes.get(item).entry.clutter_text.set_selection(0, -1);     // 直接打字就換掉預設名稱
    }

    // 小卡片要塞得進桌面的小空位，字比心智圖小一點
    _fillSmall() {
        this._smallBody.destroy_all_children();
        const title = Math.round(this.fontSize * 0.93), font = Math.round(this.fontSize * 0.86), gap = 2;
        this._smallBody.add_actor(this._tag(new St.Label({
            text: this._title.text, style: `font-size: ${title}px; font-weight: bold; color: ${INK}; padding-bottom: ${gap}px;`,
        }), "text", "center"));
        this._levelCache.forEach((level, index) => {
            const goals = this._goals.filter(goal => goal.level === level.name && goal.text.trim());
            const done = goals.filter(goal => goal.done).length;
            const row = new St.BoxLayout({ style: `spacing: 6px; padding-top: ${gap}px;` });
            row.add_actor(this._tag(new St.Widget({
                width: DOT - 2, height: DOT - 2, y_align: Clutter.ActorAlign.CENTER,
                style: `border-radius: ${DOT / 2 - 1}px; background-color: ${level.color};`,
            }), "box", null));
            row.add_actor(this._tag(new St.Label({ text: level.name, x_expand: true, style: `font-size: ${font}px; color: ${INK};` }), "text", `level:${index}`));
            row.add_actor(new St.Label({
                text: goals.length ? `${done} / ${goals.length}` : "—",
                style: `font-size: ${font}px; color: ${FAINT};`,
            }));
            this._smallBody.add_actor(row);
        });
    }

    _goalNode(goal, level) {
        const actor = this._tag(new St.BoxLayout({ style: this._goalStyle(goal) }), "box", null);

        const dot = new St.Button({
            reactive: true, can_focus: false, y_align: Clutter.ActorAlign.START,
            style: `padding: 0; border: none; margin-top: ${Math.round(this.fontSize * 0.7 - DOT / 2)}px;`,
            // 按鈕本身會被主題撐高，圓點畫在裡面的小方塊上
            child: new St.Widget({
                width: DOT, height: DOT,
                style: `border-radius: ${DOT / 2}px; background-color: ${level.color};`,
            }),
        });
        dot.connect("clicked", () => this._later(() => this._cycleLevel(goal)));
        actor.add_actor(dot);

        const entry = this._entry(goal, false);
        actor.add_actor(entry);

        const check = new St.Button({
            label: "✓", reactive: true, can_focus: false, y_align: Clutter.ActorAlign.START,
            style: `padding: 0 2px; font-weight: bold; color: ${goal.done ? level.color : "#5a5a5a"};`,
        });
        check.connect("clicked", () => this._later(() => this._toggleDone(goal)));
        actor.add_actor(check);

        this._map.add_actor(actor);
        const node = { goal, actor, entry, dot, check, color: level.color, restyle: () => { actor.style = this._goalStyle(goal); } };
        this._goalNodes.set(goal, node);
        return node;
    }

    // 中間那格和等級名稱的文字框樣式：看起來和一般文字一樣
    _plainEntryStyle(extra) {
        return `font-size: ${this.fontSize}px; color: ${INK}; caret-color: ${INK};` +
            `selection-background-color: #1757ac; selected-color: ${INK}; min-height: 0; min-width: ${this.fontSize}px;` +
            "border: none; border-radius: 0; margin: 0; background-color: transparent; background-gradient-direction: none; box-shadow: none;" + extra;
    }

    // 等級改名：寫回設定，目標跟著搬到新名稱。和別的等級同名就不改；
    // 名稱清空時，這一級沒有目標就刪掉它（至少留一級），有目標就不改
    _renameLevel(index, name) {
        const old = this._levelCache[index];
        if (!old || name === old.name) return;
        const levels = (this.levels || []).map(level => Object.assign({}, level));
        const position = levels.findIndex(level => String(level.name || "").trim() === old.name);
        if (!name) {
            if (position < 0 || this._levelCache.length < 2 || this._goals.some(goal => goal.level === old.name)) return;
            levels.splice(position, 1);
            this.levels = levels;
            this._onLevelsChanged();
            return;
        }
        if (this._levelCache.some(level => level.name === name)) return;
        const entry = levels[position];
        if (entry) entry.name = name;
        else levels.push({ name, color: old.color });     // 設定裡沒有等級時用的是預設那一級
        for (const goal of this._goals) if (goal.level === old.name) goal.level = name;
        this.levels = levels;       // 綁定的設定會跟著存起來
        this._onLevelsChanged();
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
        text.connect("activate", () => this._later(() => this._stopEditing()));
        text.connect("key-press-event", (actor, event) => {
            this._restartIdleTimer();
            // 選字途中的 Esc 留給輸入法
            const composing = Main.inputMethod && Main.inputMethod._preeditStr;
            if (event.get_key_symbol() !== Clutter.KEY_Escape || composing)
                return Clutter.EVENT_PROPAGATE;
            // 結束時會重建節點，等這個按鍵處理完再做
            this._later(() => this._stopEditing());
            return Clutter.EVENT_STOP;
        });
        for (const item of [entry, text]) item.reactive = false;
        text.editable = text.selectable = text.cursor_visible = false;
        return entry;
    }

    _goalStyle(goal) {
        const editing = goal === this._editing;
        return `font-size: ${this.fontSize}px; spacing: 6px; padding: ${NODE_Y}px ${NODE_X}px; border-radius: 8px;` +
            `border: 1px solid ${editing ? ACCENT : BORDER}; background-color: rgba(255, 255, 255, 0.04);`;
    }

    _entryStyle(goal, width) {
        return `font-size: ${this.fontSize}px; color: ${goal.done ? FAINT : INK}; caret-color: ${INK};` +
            (goal.done ? "text-decoration: line-through;" : "") +
            `selection-background-color: #1757ac; selected-color: ${INK};` +
            `min-height: 0; width: ${width}px;` +
            "border: none; border-radius: 0; padding: 0; margin: 0;" +
            "background-color: transparent; background-gradient-direction: none; box-shadow: none;";
    }

    // 算出每個節點的位置：中心在左，等級在第二欄，目標在第三欄
    _layout() {
        // 還沒放上桌面時量不到大小，放上去後 on_desklet_added_to_desktop 會再排
        if (!this._center || !this._map.get_stage()) return;
        const width = this.mapWidth, page = this._pageHeight();
        const natural = actor => actor.get_preferred_size().slice(2);
        const [centerW, centerH] = natural(this._center);
        const levelW = Math.max(...this._groups.map(group => natural(group.actor)[0]));
        const goalX = centerW + GAP + levelW + GAP;
        const goalW = Math.max(MIN_GOAL_WIDTH, width - goalX);

        // 目標的高度要看文字換行
        for (const group of this._groups) {
            for (const node of group.goals) {
                node.actor.style = this._goalStyle(node.goal);
                const textW = goalW - 2 * (NODE_X + 1) - 12 - DOT - natural(node.check)[0];
                node.entry.style = this._entryStyle(node.goal, textW);
                node.height = Math.max(this.fontSize + 2, node.entry.get_preferred_height(textW)[1]) + 2 * (NODE_Y + 1);
                node.actor.set_size(goalW, node.height);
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
                node.actor.set_position(goalX, goalY);
                this._edges.push({
                    from: [right, mid], to: [goalX, goalY + node.height / 2],
                    color: group.level.color, alpha: node.goal.done ? 0.3 : 0.7,
                });
            }
        }

        this._contentHeight = Math.max(total, page);
        this._map.set_size(width, this._contentHeight);
        this._lines.set_size(width, this._contentHeight);
        this._lines.queue_repaint();
        this._applyStyle();
    }

    // 平滑的貝茲曲線，顏色跟等級
    _drawLines(area) {
        const cr = area.get_context();
        cr.setLineWidth(2);
        for (const { from: [x1, y1], to: [x2, y2], color, alpha } of this._edges) {
            const [r, g, b] = rgb(color);
            const bend = (x2 - x1) / 2;
            cr.setSourceRGBA(r / 255, g / 255, b / 255, alpha);
            cr.moveTo(x1, y1);
            cr.curveTo(x1 + bend, y1, x2 - bend, y2, x2, y2);
            cr.stroke();
        }
        cr.$dispose();
    }

    // 按鈕的動作會重建節點，等按鈕處理完點擊再做
    _later(callback) {
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _addGoal(level) {
        this._stopEditing();
        const goal = { id: GLib.uuid_string_random(), text: "", level, done: false };
        this._goals.push(goal);
        this._render();
        this._startEditing(goal, null);
    }

    _cycleLevel(goal) {
        this._stopEditing();
        if (!this._goals.includes(goal)) return;    // 剛清空被刪掉了
        const levels = this._levelCache;
        goal.level = levels[(this._levelIndex(goal) + 1) % levels.length].name;
        this._queueSave();
        this._render();
    }

    _toggleDone(goal) {
        this._stopEditing();
        if (!this._goals.includes(goal)) return;
        goal.done = !goal.done;
        this._queueSave();
        this._render();
    }

    // 最多可以捲多少
    _range() {
        return Math.max(0, this._contentHeight - this._pageHeight());
    }

    _onScroll(event) {
        if (!this._expanded || this._moving || this._range() <= 0) return Clutter.EVENT_PROPAGATE;
        const line = this.fontSize * 1.4;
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
        this._bar.visible = range > 0;
        if (range <= 0) return;
        const height = Math.max(20, Math.round(track * track / (track + range)));
        this._bar.height = height;
        this._bar.translation_y = Math.round((track - height) * this._offset / range);
    }

    _showBar(strong) {
        this._bar.remove_all_transitions();
        this._bar.save_easing_state();
        this._bar.set_easing_duration(200);
        this._bar.opacity = strong ? 200 : 90;
        this._bar.restore_easing_state();
    }

    _applyStyle() {
        if (!this._box) return;
        // 放大頁自己透明，背景畫在底色那一層
        this._box.style = `width: ${this.mapWidth}px; padding: ${PADDING}px; border: 1px solid transparent;`;
        // 小卡片可以半透明，放大後和其他組件一樣不透明，才看得清楚
        this._backdrop.style = `border-radius: 12px; border: 1px solid ${this._editing ? ACCENT : BORDER}; background-color: rgb(25, 25, 25);`;
        this._backdrop.set_size(...this._box.get_preferred_size().slice(2));
        this._styleSmall();
        // FixedLayout 不會自己撐開，要直接設大小
        this._clip.set_size(this.mapWidth, this._pageHeight());
        this._bar.style = `width: ${BAR}px; border-radius: ${BAR / 2}px; background-color: ${INK};`;
        this._scrollTo(this._offset);
    }

    _styleSmall() {
        const inner = Math.round(SMALL_WIDTH * this.fontSize / 14) - 2 * (SMALL_PADDING + 1);
        this._smallBody.style = `width: ${inner}px; padding: ${SMALL_PADDING + 1}px;`;
        this._smallBg.style = `border-radius: 12px; border: 1px solid ${BORDER}; background-color: rgba(25, 25, 25, ${this.opacity});`;
    }

    // 可見區的高度，讓加上內距和外框後的總高是 GRID 的倍數
    _pageHeight() {
        const around = 2 * (PADDING + 1);
        return Math.ceil((this.mapHeight + around) / GRID) * GRID - around;
    }

    on_desklet_added_to_desktop() {
        // Cinnamon 重新載入後不會馬上接收點擊，要主動請它更新
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            DeskletManager.mouseTrackEnabled = -1;
            DeskletManager.checkMouseTracking();
            // 放上桌面前量不到套用樣式後的大小，現在重排一次
            this._layout();
            return GLib.SOURCE_REMOVE;
        });
    }

    // 小卡片點一下展開。展開後：點目標開始編輯，編輯中點別處結束編輯，沒在編輯時點空白處縮回小卡片
    // 小卡片點兩下展開。展開後：點目標或中間那格開始編輯，編輯中點別處結束編輯，沒在編輯時點兩下空白處縮回
    on_desklet_clicked(event) {
        if (event.get_button() !== 1 || this._moving) return;
        const double = this._isDoubleClick(event);
        if (!this._expanded) {
            if (double) this._expand();
            return;
        }
        const [x, y] = event.get_coords();
        for (const node of this._goalNodes.values()) {
            const [left, top] = node.actor.get_transformed_position();
            const [w, h] = node.actor.get_transformed_size();
            if (x >= left && x < left + w && y >= top && y < top + h) {
                if (node.goal !== this._editing) this._startEditing(node.goal, [x, y]);
                return;
            }
        }
        if (this._editing) this._stopEditing();
        else if (double) this._collapse();
    }

    // 和系統設定的連點間隔、距離一樣
    _isDoubleClick(event) {
        const settings = Clutter.Settings.get_default(), time = event.get_time(), [x, y] = event.get_coords();
        const last = this._lastClick;
        const double = !!last && time - last.time <= settings.double_click_time &&
            Math.hypot(x - last.x, y - last.y) <= settings.double_click_distance;
        this._lastClick = double ? null : { time, x, y };
        return double;
    }

    // ---- 展開和縮小 ----

    _workArea() {
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        return global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index);
    }

    _expand() {
        const [smallW, smallH] = this._smallCard.get_size();
        this._expanded = true;
        this._box.show();       // 要先顯示，內容的大小才量得準
        this._scrollTo(0);
        this._layout();
        const [, , largeW, largeH] = this._box.get_preferred_size();
        this._zoom = largeW / smallW;
        this._short = smallH * this._zoom / largeH;     // 放大頁比小卡片的比例高，底色的高度從小卡片的開始長
        // 放大後超出螢幕的話先移進來，縮回時再放回原位
        const area = this._workArea(), from = [this.actor.x, this.actor.y];
        const to = [Math.max(area.x, Math.min(from[0], area.x + area.width - Math.round(largeW))),
            Math.max(area.y, Math.min(from[1], area.y + area.height - Math.round(largeH)))];
        this._home = to[0] !== from[0] || to[1] !== from[1] ? { from, to } : null;
        this.actor.set_position(...to);
        this.actor.get_parent().set_child_above_sibling(this.actor, null);
        const scale = 1 / this._zoom;
        this._animate(this._smallCard, this._box, [scale, from[0] - to[0], from[1] - to[1]], [1, 0, 0], () => this._smallCard.hide());
    }

    _collapse() {
        this._smallCard.show();
        const home = this._home && this.actor.x === this._home.to[0] && this.actor.y === this._home.to[1] ? this._home.from : [this.actor.x, this.actor.y];
        const scale = 1 / this._zoom;
        this._animate(this._box, this._smallCard, [1, 0, 0], [scale, home[0] - this.actor.x, home[1] - this.actor.y], () => {
            this._expanded = false;
            this._box.hide();
            this._backdrop.hide();
            this.actor.set_position(...home);
            this._home = null;
        });
    }

    // from 和 to 是整張卡片的 [縮放, 水平位移, 垂直位移]，相對於放大後的大小和位置
    _animate(oldPage, newPage, from, to, done) {
        const actor = this.actor, opening = newPage === this._box;
        // 小卡片跟著放大，這樣一開始和縮回的最後都和原本的畫面完全重疊
        this._smallCard.set_scale(this._zoom, this._zoom);
        this._moving = new Clutter.Timeline({ duration: Main.animations_enabled ? MOVE + STAGGER + 20 : 1 });
        // 小卡片可以半透明，放大後不行，所以墊一層會淡入淡出的底色
        this._backdrop.show();
        this._backdrop.set({ opacity: opening ? 0 : 255, scale_y: opening ? this._short : 1 });
        this._ease(this._backdrop, { opacity: opening ? 255 : 0, scale_y: opening ? 1 : this._short });
        this._move(oldPage, newPage);
        const card = ([scale, x, y]) => ({ scale_x: scale, scale_y: scale, translation_x: x, translation_y: y });
        actor.remove_all_transitions();
        actor.set(card(from));
        this._ease(actor, card(to));
        this._moving.connect("completed", () => {
            this._stopMotion();
            this._smallCard.set_scale(1, 1);
            this._backdrop.remove_all_transitions();
            this._backdrop.set({ scale_y: 1, opacity: 255 });
            actor.remove_all_transitions();
            actor.set(card([1, 0, 0]));
            done();
            Main.layoutManager.updateChrome();      // 可點擊的範圍要跟著更新
        });
        // 和 Cinnamon 內建的動畫一樣，播放期間請它持續更新畫面
        Meta.disable_unredirect_for_display(global.display);
        global.begin_work();
        this._moving.start();
    }

    _stopMotion() {
        if (!this._moving) return;
        this._moving.stop();
        this._moving = null;
        Meta.enable_unredirect_for_display(global.display);
        global.end_work();
    }

    _ease(actor, props, delay = 0, duration = MOVE, mode = Clutter.AnimationMode.EASE_IN_OUT_CUBIC) {
        actor.save_easing_state();
        actor.set_easing_duration(Main.animations_enabled ? duration : 0);
        actor.set_easing_delay(delay);
        actor.set_easing_mode(mode);
        actor.set(props);
        actor.restore_easing_state();
    }

    // 標記兩頁之間相對應的元件：key 相同的會從舊位置移到新位置，沒有 key 的淡入淡出。
    // kind：text 文字、box 方塊
    _tag(actor, kind, key) {
        actor._motion = { kind, key };
        return actor;
    }

    // 頁面上所有會動的元件，和它們現在的位置（以 _stack 為準）
    _parts(page) {
        const parts = [];
        const walk = actor => {
            if (!actor.visible) return;
            const isText = actor instanceof St.Label;
            if (!actor._motion && !isText) {
                actor.get_children().forEach(walk);
                return;
            }
            const { kind, key } = actor._motion || { kind: "text", key: null };
            const { x1, y1, x2, y2 } = actor.get_allocation_box(), width = x2 - x1, height = y2 - y1;
            if (!width || !height) return;
            const corner = (x, y) => actor.apply_relative_transform_to_point(this._stack, new Graphene.Point3D({ x, y, z: 0 }));
            const a = corner(0, 0), b = corner(width, height);
            const part = { actor, kind, key, width, height, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
            if (kind === "text") part.font = actor.get_theme_node().get_font().get_size() * part.h / height;
            parts.push(part);
        };
        walk(page);
        return parts;
    }

    // 讓新頁的元件從舊頁相對應的位置出發，其他的由上往下依序淡入
    _move(oldPage, newPage) {
        this._stack.get_allocation_box();       // 先排好版才有位置
        const before = this._parts(oldPage), after = this._parts(newPage);
        const byKey = {}, matched = new Set();
        for (const part of before) if (part.key) byKey[part.key] = part;
        const bottom = Math.max(1, ...after.map(part => part.y + part.h));
        const rest = { translation_x: 0, translation_y: 0, scale_x: 1, scale_y: 1 };

        for (const part of after) {
            const { actor, kind } = part, unit = part.h / part.height;      // 小卡片本身有放大，位移要換算
            const from = byKey[part.key];
            const wave = actor._delay !== undefined ? actor._delay : STAGGER * Math.min(1, Math.max(0, part.y) / bottom);
            actor.remove_all_transitions();
            if (from) {
                matched.add(from);
                actor.opacity = 255;
                if (kind === "text") {
                    // 文字以字級算比例，以左邊和垂直中心對齊
                    const scale = from.font / part.font;
                    actor.set({
                        scale_x: scale, scale_y: scale,
                        translation_x: (from.x - part.x) / unit,
                        translation_y: (from.y + from.h / 2 - part.y - part.h * scale / 2) / unit,
                    });
                } else {
                    actor.set({
                        scale_x: from.w / part.w, scale_y: from.h / part.h,
                        translation_x: (from.x - part.x) / unit, translation_y: (from.y - part.y) / unit,
                    });
                }
                this._ease(actor, rest);
            } else {
                actor.set({ ...rest, translation_y: 30 / unit, opacity: 0 });
                this._ease(actor, { ...rest, opacity: 255 }, wave, MOVE, Clutter.AnimationMode.EASE_OUT_CUBIC);
            }
        }
        for (const part of before) {
            part.actor.remove_all_transitions();
            if (matched.has(part)) part.actor.opacity = 0;
            else this._ease(part.actor, { opacity: 0 }, 0, MOVE / 2);
        }
    }

    _startEditing(goal, coords) {
        this._stopEditing();
        const node = this._goalNodes.get(goal);
        if (!node || !Main.pushModal(this.actor)) return;
        this._editing = goal;
        this._draggable.inhibit = true;     // 拖曳要用來選取文字
        const text = node.entry.clutter_text;
        for (const actor of [node.entry, text]) actor.reactive = true;
        text.editable = text.selectable = text.cursor_visible = true;
        node.restyle();
        this._applyStyle();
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
        this._scrollToNode(node);
        this._restartIdleTimer();
    }

    // 結束編輯；內容清空就刪掉這個目標
    _stopEditing() {
        const goal = this._editing;
        if (!goal) return;
        this._editing = null;
        this._clearTimer("_idleTimer");
        global.stage.disconnect(this._capturedId);
        this._capturedId = 0;
        Main.popModal(this.actor);
        this._draggable.inhibit = global.settings.get_boolean("lock-desklets");
        const node = this._goalNodes.get(goal);
        const value = node ? node.entry.clutter_text.get_text().replace(/\s+/g, " ").trim() : goal.text;
        if (goal.isTitle) goal.text = value || DEFAULT_TITLE;      // 清空就回到預設的字
        else if (goal.isLevel) this._renameLevel(goal.index, value);
        else if (value) goal.text = value;
        else this._goals = this._goals.filter(item => item !== goal);
        this._save();
        this._render();
    }

    _onCaptured(event) {
        const type = event.type();
        if (type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.BUTTON_RELEASE)
            return Clutter.EVENT_PROPAGATE;
        this._restartIdleTimer();
        const [x, y] = event.get_coords();
        const [left, top] = this.actor.get_transformed_position();
        const [w, h] = this.actor.get_transformed_size();
        if (x >= left && x < left + w && y >= top && y < top + h)
            // 編輯時不開右鍵選單，它會和這裡搶輸入
            return event.get_button() === 3 ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        if (type === Clutter.EventType.BUTTON_PRESS) this._stopEditing();
        return Clutter.EVENT_STOP;
    }

    _scrollToNode(node) {
        const top = node.actor.y, bottom = top + node.actor.height, page = this._pageHeight();
        if (top < this._offset) this._scrollTo(top);
        else if (bottom > this._offset + page) this._scrollTo(bottom - page);
    }

    _onTextChanged() {
        if (!this._editing) return;
        const node = this._goalNodes.get(this._editing);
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
            this._stopEditing();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearTimer(name) {
        if (this[name]) GLib.source_remove(this[name]);
        this[name] = 0;
    }

    _load() {
        this._saved = "";
        if (!GLib.file_test(this._path, GLib.FileTest.EXISTS)) return [];
        try {
            const [, bytes] = GLib.file_get_contents(this._path);
            this._saved = new TextDecoder().decode(bytes);
            const data = JSON.parse(this._saved), goals = data.goals;
            if (typeof data.title === "string" && data.title.trim()) this._title.text = data.title.trim();
            return goals.filter(goal => goal && typeof goal.text === "string").map(goal => ({
                id: String(goal.id || GLib.uuid_string_random()),
                text: goal.text,
                level: String(goal.level || ""),
                done: !!goal.done,
            }));
        } catch (e) {
            global.logError(e);
            // 讀不到就改存別的檔名，不要蓋掉原本的內容
            this._path += ".new";
            return [];
        }
    }

    _save() {
        this._clearTimer("_saveTimer");
        // 還沒寫字的新目標不存
        const goals = this._goals.filter(goal => goal.text.trim())
            .map(({ id, text, level, done }) => ({ id, text: text.trim(), level, done }));
        const data = JSON.stringify({ title: this._title.text, goals }, null, 2);
        if (data === this._saved) return;
        try {
            GLib.mkdir_with_parents(DATA_DIR, 0o700);
            GLib.file_set_contents(this._path, data);
            this._saved = data;
        } catch (e) {
            global.logError(e);
            Main.notify("人生目標", "存檔失敗：" + e.message);
        }
    }

    on_desklet_removed() {
        this._stopMotion();
        if (this._home) this.actor.set_position(...this._home.from);
        this._stopEditing();
        this._save();
        // 重新載入時，新組件會比這裡先登記好設定；finalize 會把它一起刪掉，所以要放回去
        const registered = Main.settingsManager.uuids[this.metadata.uuid];
        const current = registered[this.settings.instanceId];
        this.settings.finalize();
        if (current !== this.settings) registered[this.settings.instanceId] = current;
    }
}

function rgb(hex) {
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

function rgba(hex, alpha) {
    return `rgba(${rgb(hex).join(", ")}, ${alpha})`;
}

function main(metadata, deskletId) {
    return new LifeGoal(metadata, deskletId);
}

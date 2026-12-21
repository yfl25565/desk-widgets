const Clutter = imports.gi.Clutter;
const Meta = imports.gi.Meta;
const GLib = imports.gi.GLib;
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
const SMALL_WIDTH = 170;    // 縮小時小卡片的總寬度（字體 14px 時）
const SMALL_PADDING = 10;
const MOVE = 300;           // 展開、縮小動畫的長度（毫秒）

class LifeGoal extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._editing = null;       // 正在編輯的目標
        this._expanded = false;     // 平常是小卡片，點一下才展開成心智圖
        this._moving = 0;           // 動畫結束的計時器
        this._home = null;          // 展開時為了不超出螢幕移過去的話，原本的位置
        this._saveTimer = 0;
        this._idleTimer = 0;
        this._capturedId = 0;
        this._goalNodes = new Map();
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
        this._lines = new St.DrawingArea();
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

        this._box = new St.BoxLayout({ vertical: true, visible: false });
        this._box.add_actor(layer);

        // 小卡片：每個等級有幾個目標、完成幾個
        this._smallCard = new St.BoxLayout({ vertical: true });
        this._root = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        for (const actor of [this._box, this._smallCard]) {
            actor.x_align = actor.y_align = Clutter.ActorAlign.START;
            this._root.add_actor(actor);
        }
        this.setContent(this._root);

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

        this._center = new St.Label({
            text: "人生目標",
            style: font + `color: ${INK}; font-weight: bold; padding: ${NODE_Y + 2}px ${NODE_X + 4}px;` +
                `border-radius: 999px; border: 1px solid #5a5a5a; background-color: rgba(255, 255, 255, 0.08);`,
        });
        this._map.add_actor(this._center);

        this._groups = this._levelCache.map(level => {
            const actor = new St.BoxLayout({
                style: font + `spacing: 6px; padding: ${NODE_Y}px ${NODE_X}px; border-radius: 8px;` +
                    `border: 1px solid ${level.color}; background-color: ${rgba(level.color, 0.16)};`,
            });
            actor.add_actor(new St.Label({ text: level.name, style: `color: ${INK};`, y_align: Clutter.ActorAlign.CENTER }));
            const add = new St.Button({
                label: "＋", reactive: true, can_focus: false, y_align: Clutter.ActorAlign.CENTER,
                style: `color: ${level.color}; font-weight: bold; padding: 0 2px;`,
            });
            add.connect("clicked", () => this._later(() => this._addGoal(level.name)));
            actor.add_actor(add);
            this._map.add_actor(actor);
            const goals = this._goals.filter(goal => goal.level === level.name && !(this.hideDone && goal.done));
            return { level, actor, goals: goals.map(goal => this._goalNode(goal, level)) };
        });
        this._layout();
        this._fillSmall();
    }

    // 小卡片要塞得進桌面的小空位，字比心智圖小一點
    _fillSmall() {
        this._smallCard.destroy_all_children();
        const title = Math.round(this.fontSize * 0.93), font = Math.round(this.fontSize * 0.86), gap = 2;
        this._smallCard.add_actor(new St.Label({
            text: "人生目標", style: `font-size: ${title}px; font-weight: bold; color: ${INK}; padding-bottom: ${gap}px;`,
        }));
        for (const level of this._levelCache) {
            const goals = this._goals.filter(goal => goal.level === level.name && goal.text.trim());
            const done = goals.filter(goal => goal.done).length;
            const row = new St.BoxLayout({ style: `spacing: 6px; padding-top: ${gap}px;` });
            row.add_actor(new St.Widget({
                width: DOT - 2, height: DOT - 2, y_align: Clutter.ActorAlign.CENTER,
                style: `border-radius: ${DOT / 2 - 1}px; background-color: ${level.color};`,
            }));
            row.add_actor(new St.Label({ text: level.name, x_expand: true, style: `font-size: ${font}px; color: ${INK};` }));
            row.add_actor(new St.Label({
                text: goals.length ? `${done} / ${goals.length}` : "—",
                style: `font-size: ${font}px; color: ${FAINT};`,
            }));
            this._smallCard.add_actor(row);
        }
    }

    _goalNode(goal, level) {
        const actor = new St.BoxLayout({ style: this._goalStyle(goal) });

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

        const entry = new St.Entry({ track_hover: false, can_focus: true, hint_text: "寫下目標" });
        const text = entry.clutter_text;
        text.single_line_mode = false;
        text.activatable = true;        // Enter 結束編輯
        text.line_wrap = true;
        text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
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
        actor.add_actor(entry);

        const check = new St.Button({
            label: "✓", reactive: true, can_focus: false, y_align: Clutter.ActorAlign.START,
            style: `padding: 0 2px; font-weight: bold; color: ${goal.done ? level.color : "#5a5a5a"};`,
        });
        check.connect("clicked", () => this._later(() => this._toggleDone(goal)));
        actor.add_actor(check);

        this._map.add_actor(actor);
        const node = { goal, actor, entry, dot, check, color: level.color };
        this._goalNodes.set(goal, node);
        return node;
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
        const total = Math.round(y - GROUP_GAP);
        const top = Math.max(0, Math.round((page - total) / 2));   // 內容少時放在中間

        const centerY = Math.round(top + (total - centerH) / 2);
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
        this._box.style = `width: ${this.mapWidth}px; padding: ${PADDING}px; border-radius: 12px;` +
            `border: 1px solid ${this._editing ? ACCENT : BORDER};` +
            `background-color: rgba(25, 25, 25, ${this.opacity});`;
        const inner = Math.round(SMALL_WIDTH * this.fontSize / 14) - 2 * (SMALL_PADDING + 1);
        this._smallCard.style = `width: ${inner}px; padding: ${SMALL_PADDING}px; border-radius: 12px;` +
            `border: 1px solid ${BORDER}; background-color: rgba(25, 25, 25, ${this.opacity});`;
        // FixedLayout 不會自己撐開，要直接設大小
        this._clip.set_size(this.mapWidth, this._pageHeight());
        this._bar.style = `width: ${BAR}px; border-radius: ${BAR / 2}px; background-color: ${INK};`;
        this._scrollTo(this._offset);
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
    on_desklet_clicked(event) {
        if (event.get_button() !== 1 || this._moving) return;
        if (!this._expanded) {
            this._expand();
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
        else this._collapse();
    }

    // ---- 展開和縮小 ----

    _workArea() {
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        return global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index);
    }

    _expand() {
        const [smallW, smallH] = this._smallCard.get_size();
        this._expanded = true;
        this._box.opacity = 0;
        this._box.show();
        this._layout();
        const [, , largeW, largeH] = this._box.get_preferred_size();
        // 放大後超出螢幕的話先移進來，縮回時再放回原位
        const area = this._workArea(), from = [this.actor.x, this.actor.y];
        const to = [Math.max(area.x, Math.min(from[0], area.x + area.width - Math.round(largeW))),
            Math.max(area.y, Math.min(from[1], area.y + area.height - Math.round(largeH)))];
        this._home = to[0] !== from[0] || to[1] !== from[1] ? { from, to } : null;
        this.actor.set_position(...to);
        this.actor.get_parent().set_child_above_sibling(this.actor, null);
        this._scrollTo(0);
        // 整張從小卡片的大小和位置長大；小卡片反過來放大，看起來是同一張卡片
        this._ratio = [smallW / largeW, smallH / largeH];
        this._smallCard.set_scale(1 / this._ratio[0], 1 / this._ratio[1]);
        this._move({ scale_x: this._ratio[0], scale_y: this._ratio[1], translation_x: from[0] - to[0], translation_y: from[1] - to[1] },
            { scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0 }, true, () => this._smallCard.hide());
    }

    _collapse() {
        this._smallCard.show();
        const home = this._home && this.actor.x === this._home.to[0] && this.actor.y === this._home.to[1] ? this._home.from : [this.actor.x, this.actor.y];
        this._move({ scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0 },
            { scale_x: this._ratio[0], scale_y: this._ratio[1], translation_x: home[0] - this.actor.x, translation_y: home[1] - this.actor.y }, false, () => {
                this._expanded = false;
                this._box.hide();
                this._smallCard.set_scale(1, 1);
                this.actor.set_position(...home);
                this._home = null;
            });
    }

    _move(from, to, opening, done) {
        const actor = this.actor;
        actor.remove_all_transitions();
        actor.set(from);
        this._box.opacity = opening ? 0 : 255;
        this._smallCard.opacity = opening ? 255 : 0;
        const duration = Main.animations_enabled ? MOVE : 1;
        const ease = (target, props, time = duration, delay = 0) => {
            target.save_easing_state();
            target.set_easing_duration(time);
            target.set_easing_delay(delay);
            target.set_easing_mode(Clutter.AnimationMode.EASE_IN_OUT_CUBIC);
            target.set(props);
            target.restore_easing_state();
        };
        ease(actor, to);
        // 心智圖在放大的後半才淡入，縮小時先淡出
        ease(this._box, { opacity: opening ? 255 : 0 }, duration / 2, opening ? duration / 2 : 0);
        ease(this._smallCard, { opacity: opening ? 0 : 255 }, duration / 2, opening ? 0 : duration / 2);
        Meta.disable_unredirect_for_display(global.display);
        this._moving = GLib.timeout_add(GLib.PRIORITY_DEFAULT, duration + 30, () => {
            this._moving = 0;
            Meta.enable_unredirect_for_display(global.display);
            for (const target of [actor, this._box, this._smallCard]) target.remove_all_transitions();
            actor.set({ scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0 });
            this._box.opacity = this._smallCard.opacity = 255;
            done();
            Main.layoutManager.updateChrome();      // 可點擊的範圍要跟著更新
            return GLib.SOURCE_REMOVE;
        });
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
        node.actor.style = this._goalStyle(goal);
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
        if (value) goal.text = value;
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
        this._saved = JSON.stringify({ goals: [] });
        if (!GLib.file_test(this._path, GLib.FileTest.EXISTS)) return [];
        try {
            const [, bytes] = GLib.file_get_contents(this._path);
            this._saved = new TextDecoder().decode(bytes);
            const goals = JSON.parse(this._saved).goals;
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
        const data = JSON.stringify({ goals }, null, 2);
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
        if (this._moving) {
            GLib.source_remove(this._moving);
            this._moving = 0;
            Meta.enable_unredirect_for_display(global.display);
        }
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

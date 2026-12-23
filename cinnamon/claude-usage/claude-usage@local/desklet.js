const Cinnamon = imports.gi.Cinnamon;
const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Graphene = imports.gi.Graphene;
const Meta = imports.gi.Meta;
const St = imports.gi.St;
const Desklet = imports.ui.desklet;
const DeskletManager = imports.ui.deskletManager;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Tooltips = imports.ui.tooltips;

const WIDTH = 270;
const BAR_HEIGHT = 44;
const PADDING = 14;
const ZOOM = 2;         // 連點兩下時放大幾倍
const LIST_ROWS = 5;    // 單日頁的模型和專案最多各列幾個
const WEEK_ROWS = 3;    // 整體頁的
const DOUBLE_CLICK = 400;   // 兩下之間最多隔多久（毫秒）
const KEY_REPEAT = 150;     // 按住方向鍵時最快多久換一天（毫秒）
const MOVE = 450;       // 元件移動的動畫長度（毫秒）
const STAGGER = 220;    // 依序出現的元件，最後一個比第一個晚多久（毫秒）
const GRID = 10;        // 組件寬高進位到這個的倍數，方便排版
const INK = "#efefef";
const INK_2 = "#9c9c9c";
const BRAND = "#e76624";
// 填色與同色系的暗色軌道；每個區塊一個顏色，黃與紅只用於警示
const SESSION = ["#338ced", "#1d3350"];
const WEEKLY = ["#00a888", "#0d4036"];
const TOKENS = ["#9887ef", "#5d529a"];     // 選到的那天、其他天
const WARNING = ["#fbb315", "#4a3a12"];
const CRITICAL = ["#dc3c3d", "#4d2122"];

function formatTokens(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return Math.round(n / 1e3) + "K";
    return String(n);
}

const total = d => d.input + d.cache_write + d.output;

// ["12/15", "二"]
function dateParts(day) {
    const [y, m, d] = day.date.split("-").map(Number);
    return [`${m}/${d}`, "日一二三四五六"[new Date(y, m - 1, d).getDay()]];
}

// 額度的計時週期（毫秒），用來估計用量的速度
function periodOf(limit) {
    return (limit.kind === "session" ? 5 : 7 * 24) * 3600 * 1000;
}

// "今天 19:10"、"12/23（三）13:00"
function formatMoment(iso, at = Date.now()) {
    const time = new Date(Math.round(Date.parse(iso) / 60000) * 60000), now = new Date(at);
    const clock = [time.getHours(), time.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
    const days = Math.round((new Date(time).setHours(0, 0, 0, 0) - now.setHours(0, 0, 0, 0)) / 86400000);
    if (days === 0 || days === 1) return `${days ? "明天" : "今天"} ${clock}`;
    return `${time.getMonth() + 1}/${time.getDate()}（${"日一二三四五六"[time.getDay()]}）${clock}`;
}

function formatDuration(ms) {
    const minutes = Math.max(1, Math.ceil(ms / 60000));
    const d = Math.floor(minutes / 1440), h = Math.floor(minutes % 1440 / 60), m = minutes % 60;
    if (d) return `${d} 天 ${h} 小時`;
    if (h) return `${h} 小時 ${m} 分`;
    return `${m} 分`;
}

// 照目前的速度估計：重置時會用到幾 %，或大約什麼時候用完。left 是離重置還有幾毫秒
function paceText(percent, left, period, now = Date.now()) {
    const used = period - left;
    // 剛開始時樣本太少，估不準
    if (used < period * 0.1 || left <= 0 || percent <= 0) return "";
    if (percent >= 100) return "⚠ 已經用完";
    const estimate = Math.round(percent * period / used);
    if (estimate < 100) return `照這速度，重置時約 ${estimate}%`;
    const empty = new Date(now + (100 - percent) * used / percent).toISOString();
    return `⚠ 照這速度，約 ${formatMoment(empty, now)} 用完`;
}

class ClaudeUsageDesklet extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._data = null;
        this._error = null;
        this._proc = null;
        this._timer = 0;
        this._tooltips = { overview: [], detail: [] };
        this._tooltipPage = "overview";     // 正在畫的是哪一頁
        this._stale = false;            // 動畫期間有新內容，結束時要重畫
        this._overviewStale = false;    // 放大期間有新內容，縮回前要重畫總覽
        this._columns = [];     // 長條圖的每一天：[日期, actor]
        this._selected = null;  // 點選的日期，null 代表今天
        this._expanded = false;
        this._animating = false;
        this._zoom = 1;         // 正在畫的內容要放大幾倍
        this._oldDetail = null; // 換頁時正在離開的前一頁
        this._timeline = null;  // 元件正在移動時的計時器
        this._page = "week";    // 放大時看的是哪一頁：整體 "week" 或某一天 "day"
        this._fromWeek = false; // 單日頁是不是從整體頁點進來的
        this._small = [0, 0];   // 縮回時的 [寬, 高]
        this._buttons = [];     // 詳細頁的按鈕：[actor, 動作]
        this._lastClick = [null, 0];    // [日期, 時間]，用來判斷連點兩下
        this._deselectTimer = 0;
        this._lastKey = 0;      // 上次用方向鍵換天的時間
        this._typingWindow = null;  // 展開前正在打字的視窗
        this._home = null;      // 展開時為了不超出螢幕而移動前的位置

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        this.settings.bind("refresh-minutes", "refreshMinutes");
        this.settings.bind("cli-refresh", "cliRefresh");
        this.settings.bind("show-tokens", "showTokens", () => this._refresh());
        this.settings.bind("scale", "scale", () => this._render());
        this.settings.bind("opacity", "opacity", () => this._render());

        this.setHeader("Claude 用量");
        this._root = new St.BoxLayout({ vertical: true });
        this._frame = new St.BoxLayout();       // 總覽
        this._frame.add_actor(this._root);
        this._detail = new St.BoxLayout({ vertical: true });    // 某一天的詳細頁
        this._detail.hide();
        this._stack = new St.Widget({ layout_manager: new Clutter.FixedLayout() });
        // 詳細頁自己沒有背景，元件才能在兩頁之間飛來飛去
        this._backdrop = new St.Widget({ visible: false });
        this._stack.add_actor(this._backdrop);
        this._stack.add_actor(this._frame);
        this._stack.add_actor(this._detail);
        this.setContent(this._stack);
        this.actor.connect("key-press-event", (actor, event) => this._onKey(event));

        const item = new PopupMenu.PopupMenuItem("立即更新");
        item.connect("activate", () => this._refresh(true));
        this._menu.addMenuItem(item);
    }

    on_desklet_added_to_desktop() {
        // Cinnamon 重新載入後不會馬上接收點擊，要主動請它更新
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            DeskletManager.mouseTrackEnabled = -1;
            DeskletManager.checkMouseTracking();
            return GLib.SOURCE_REMOVE;
        });
        this._render();
        this._refresh();
        // 每分鐘重畫倒數；要不要真的查 API 由 usage.py 依間隔決定
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    on_desklet_removed() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        this._removed = true;
        this._clearDeselect();
        this._stopMotion();
        this._releaseKeys();
        this.actor.remove_all_transitions();
        this._goHome();
        if (this._proc) this._proc.force_exit();
        this._clearTooltips("overview");
        this._clearTooltips("detail");
        // 重新載入時，新組件會比這裡先登記好設定；finalize 會把它一起刪掉，所以要放回去
        const registered = Main.settingsManager.uuids[this.metadata.uuid];
        const current = registered[this.settings.instanceId];
        this.settings.finalize();
        if (current !== this.settings) registered[this.settings.instanceId] = current;
    }

    // 總覽：點某一天就看那天，再點一次回到今天，連點兩下放大看那天；
    // 點其他地方放大看整體。放大後：整體頁點一下縮回，單日頁連點兩下回到來的地方
    on_desklet_clicked(event) {
        if (this._animating) return;
        const [x, y] = event.get_coords();
        const isOn = ([, actor]) => {
            const [left, top] = actor.get_transformed_position(), [width, height] = actor.get_transformed_size();
            return x >= left && x < left + width && y >= top && y < top + height;
        };
        if (this._expanded) {
            this._grabKeys();       // 中途點過別的視窗的話，鍵盤已經跟過去了
            if (!this._detail.has_allocation()) return;     // 剛換頁還沒排好版，按鈕的位置還不對
            const button = this._buttons.find(isOn);
            if (button) button[0]();
            else if (this._page === "week" || this._isDoubleClick("detail", event.get_time())) this._back();
            return;
        }
        const hit = this._columns.find(isOn);
        this._clearDeselect();
        if (!hit) {
            this._expand("week");
            this._refresh(true);
            return;
        }
        const date = hit[0];
        if (this._isDoubleClick(date, event.get_time())) {
            this._select(date);
            this._expand("day");
        } else if (date === this._selected) {
            // 可能是連點的第一下，等一下再回到今天，畫面才不會閃
            this._deselectTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DOUBLE_CLICK, () => {
                this._deselectTimer = 0;
                this._select(null);
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this._select(date);
        }
    }

    // 展開時讓鍵盤輸入到組件。不鎖住畫面，點別的視窗鍵盤就跟著過去
    _grabKeys() {
        if (Main.modalCount) return;
        if (!this._hasKeys()) {
            this._typingWindow = global.display.focus_window;
            global.set_stage_input_mode(Cinnamon.StageInputMode.FOCUSED);
        }
        this.actor.grab_key_focus();
    }

    _hasKeys() {
        return global.stage_input_mode === Cinnamon.StageInputMode.FOCUSED && global.stage.get_key_focus() === this.actor;
    }

    // 還給展開前正在打字的視窗
    _releaseKeys() {
        const window = this._typingWindow;
        this._typingWindow = null;
        if (!this._hasKeys()) return;
        global.stage.set_key_focus(null);
        global.set_stage_input_mode(Cinnamon.StageInputMode.NORMAL);
        if (window && window.get_compositor_private() && !window.minimized && window.showing_on_its_workspace() &&
            window.located_on_workspace(global.workspace_manager.get_active_workspace()))
            window.focus(global.get_current_time());
    }

    // 單日頁用左右鍵換到前後一天
    _onKey(event) {
        const step = { [Clutter.KEY_Left]: -1, [Clutter.KEY_KP_Left]: -1, [Clutter.KEY_Right]: 1, [Clutter.KEY_KP_Right]: 1 }[event.get_key_symbol()];
        if (!step || !this._expanded || this._page !== "day") return Clutter.EVENT_PROPAGATE;
        const now = event.get_time(), days = this._days(), day = days[days.indexOf(this._shownDay()) + step];
        if (day && !this._animating && now - this._lastKey >= KEY_REPEAT) {
            this._lastKey = now;
            this._open("day", day.date);
        }
        return Clutter.EVENT_STOP;
    }

    // 用滑鼠事件本身的時間，桌面忙碌、處理得慢時才不會誤判
    _isDoubleClick(target, now) {
        const isDouble = this._lastClick[0] === target && now - this._lastClick[1] < DOUBLE_CLICK;
        this._lastClick = isDouble ? [null, 0] : [target, now];
        return isDouble;
    }

    _clearDeselect() {
        if (this._deselectTimer) GLib.source_remove(this._deselectTimer);
        this._deselectTimer = 0;
    }

    _days() {
        return this.showTokens && this._data && this._data.days || [];
    }

    // 目前看的那天。超出這一週後，自動回到今天
    _shownDay() {
        const days = this._days();
        return days.find(day => day.date === this._selected) || days[days.length - 1];
    }

    _select(date) {
        const days = this._days(), today = days.length ? days[days.length - 1].date : null;
        const selected = date === today ? null : date;
        if (selected === this._selected) return;
        this._selected = selected;
        this._render();
    }

    _workArea() {
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        return global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index);
    }

    // 這一頁有沒有東西可以看
    _hasPage(page) {
        const day = this._shownDay();
        return page === "day" ? !!(day && day.hours) : !!(this._data && (this._data.limits || this._data.week));
    }

    // 放大後換頁
    _open(page, date = this._selected) {
        this._stopMotion();         // 連續換頁時不等前一次播完，從目前的位置接著動
        const days = this._days(), before = this._detail._date;
        if (page !== this._page) this._fromWeek = page === "day";   // 前後換天時不變
        this._page = page;
        this._selected = days.length && date === days[days.length - 1].date ? null : date;
        this._lastClick = [null, 0];
        this._overviewStale = true;
        const old = this._oldDetail = this._detail;
        this._detail = new St.BoxLayout({ vertical: true });
        this._stack.insert_child_below(this._detail, old);
        this._renderDetail();
        const after = this._detail._date;
        // 換天時往同一個方向滑，其他時候由下往上浮出
        const slide = before && after ? [before < after ? 60 : -60, 0] : [0, 30];
        this._settle(this._move(old, this._detail, slide), () => {});
    }

    // 從整體頁點進來的單日頁回到整體頁，其他的縮回小卡片
    _back() {
        if (this._page === "day" && this._fromWeek && this._hasPage("week")) this._open("week");
        else this._collapse();
    }

    // 停下正在進行的移動，拿掉前一頁
    _stopMotion() {
        if (this._timeline) {
            this._timeline.stop();
            this._timeline = null;
            Meta.enable_unredirect_for_display(global.display);
            global.end_work();
        }
        const old = this._oldDetail;
        this._oldDetail = null;
        if (old) old.destroy();
    }

    // 整張卡片等比例放大，裡面的元件同時移到詳細頁的位置
    _expand(page) {
        if (!this._hasPage(page)) return;
        this._page = page;
        this._fromWeek = false;
        const [width, height] = this._small, area = this._workArea();
        this._expandedZoom = Math.min(ZOOM, area.width / width, area.height / height);
        this._expanded = true;
        this._grabKeys();
        this._detail.show();        // 要先顯示，內容的高度才量得準
        this._renderDetail();
        const [x, y] = [this.actor.x, this.actor.y];
        this._keepOnScreen(width * this._expandedZoom, height * this._expandedZoom);
        this.actor.get_parent().set_child_above_sibling(this.actor, null);
        const scale = 1 / this._expandedZoom;
        this._animate(this._frame, this._detail, [scale, x - this.actor.x, y - this.actor.y], [1, 0, 0], () => this._frame.hide());
    }

    _collapse() {
        this._stopMotion();
        this._releaseKeys();
        this._frame.show();
        if (this._overviewStale) this._renderOverview();
        const [homeX, homeY] = this._isAtHomeShift() ? this._home.from : [this.actor.x, this.actor.y];
        const scale = 1 / this._expandedZoom;
        this._animate(this._detail, this._frame, [1, 0, 0], [scale, homeX - this.actor.x, homeY - this.actor.y], () => this._finishCollapse());
    }

    _finishCollapse() {
        this._stopMotion();
        this._releaseKeys();
        this._expanded = false;
        this._clearTooltips("detail");
        this._buttons = [];
        this._detail.hide();
        this._detail.destroy_all_children();
        this._backdrop.hide();
        this._frame.show();
        this._stack.set_size(...this._small);
        this._goHome();
    }

    // from 和 to 是整張卡片的 [縮放, 水平位移, 垂直位移]，相對於放大後的大小和位置
    _animate(oldPage, newPage, from, to, done) {
        const actor = this.actor, opening = newPage === this._detail;
        this._animating = true;
        // 總覽跟著放大，這樣一開始和縮回的最後都和原本的畫面完全重疊
        this._frame.set_scale(this._expandedZoom, this._expandedZoom);
        // 總覽可以半透明，放大後不行，所以墊一層會淡入淡出的底色
        this._backdrop.show();
        this._backdrop.opacity = opening ? 0 : 255;
        this._ease(this._backdrop, { opacity: opening ? 255 : 0 });
        const length = this._move(oldPage, newPage, [0, 30]);
        const card = ([scale, x, y]) => ({ scale_x: scale, scale_y: scale, translation_x: x, translation_y: y });
        actor.set(card(from));
        this._ease(actor, card(to));
        this._settle(length, () => {
            this._animating = false;
            this._frame.set_scale(1, 1);
            actor.remove_all_transitions();
            actor.set(card([1, 0, 0]));
            done();
            Main.layoutManager.updateChrome();      // 可點擊的範圍要跟著更新
        });
    }

    // 動畫全部播完後收尾。動畫期間來的新資料也在這時候才畫
    _settle(length, done) {
        this._stale = false;
        this._timeline = new Clutter.Timeline({ duration: Main.animations_enabled ? length : 1 });
        this._timeline.connect("completed", () => {
            if (this._removed) return;
            this._stopMotion();
            done();
            if (this._stale) this._render();
        });
        // 和 Cinnamon 內建的動畫一樣，播放期間請它持續更新畫面
        Meta.disable_unredirect_for_display(global.display);
        global.begin_work();
        this._timeline.start();
    }

    _ease(actor, props, delay = 0, duration = MOVE, mode = Clutter.AnimationMode.EASE_IN_OUT_CUBIC) {
        actor.save_easing_state();
        actor.set_easing_duration(Main.animations_enabled ? duration : 0);
        actor.set_easing_delay(delay);
        actor.set_easing_mode(mode);
        actor.set(props);
        actor.restore_easing_state();
    }

    // 標記兩頁之間相對應的元件：有共同 key 的會從舊位置移到新位置。
    // kind：text 文字、box 方塊、track 裡面有填色的橫條、bar 每天的長條、hour 每小時的長條
    _tag(actor, kind, ...keys) {
        actor._motion = { kind, keys };
        return actor;
    }

    // 頁面上所有會動的元件，和它們現在的位置（以 _stack 為準，包含正在進行的移動）
    _parts(page) {
        const parts = [];
        const walk = actor => {
            const isText = actor instanceof St.Label;
            if (!actor._motion && !isText && actor.get_n_children()) {
                actor.get_children().forEach(walk);
                return;
            }
            const { kind, keys } = actor._motion || { kind: isText ? "text" : "box", keys: [] };
            if (!isText && !actor._motion && !actor.get_theme_node().get_background_color().alpha) return;  // 只是留空
            const { x1, y1, x2, y2 } = actor.get_allocation_box(), width = x2 - x1, height = y2 - y1;
            if (!width || !height) return;
            const corner = (x, y) => actor.apply_relative_transform_to_point(this._stack, new Graphene.Point3D({ x, y, z: 0 }));
            const a = corner(0, 0), b = corner(width, height);
            const part = { actor, kind, keys, width, height, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
            if (isText) part.font = actor.get_theme_node().get_font().get_size() * part.h / height;
            if (kind === "track") {
                part.fill = actor.get_child_at_index(0);
                part.filled = part.fill ? part.fill.width * part.fill.scale_x / width : 0;
            }
            parts.push(part);
        };
        walk(page);
        return parts;
    }

    // 讓新頁的元件從舊頁相對應的位置出發。回傳要播多久
    _move(oldPage, newPage, [slideX, slideY]) {
        this._stack.get_allocation_box();       // 先排好版才有位置
        const before = this._parts(oldPage), after = this._parts(newPage);
        const byKey = {}, matched = new Set();
        for (const part of before) for (const key of part.keys) byKey[key] = part;
        const bottom = Math.max(1, ...after.map(part => part.y + part.h));
        // 把一天的長條切成幾份，對應到有用量的每個小時
        const slices = (bar, hours) => hours.map((hour, i) =>
            [hour, { x: bar.x + bar.w * i / hours.length, y: bar.y, w: bar.w / hours.length, h: bar.h }]);
        const hoursOf = parts => parts.filter(part => part.kind === "hour");
        const origin = new Map();
        const split = byKey[`bar:${newPage._date}`];
        if (split && hoursOf(after).length) {
            matched.add(split);
            slices(split, hoursOf(after)).forEach(([hour, slice]) => origin.set(hour, slice));
        }

        for (const part of after) {
            const { actor, kind } = part, unit = part.h / part.height;      // 總覽本身有放大，位移要換算
            const rest = { translation_x: 0, translation_y: 0, scale_x: 1, scale_y: 1 };
            const key = part.keys.find(name => byKey[name]);
            const from = origin.get(part) || byKey[key];
            const wave = STAGGER * Math.min(1, part.y / bottom);
            actor.opacity = 255;
            if (from) {
                matched.add(from);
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
                this._ease(actor, rest, origin.has(part) ? STAGGER * (part.x / this._stack.width) : 0);
            } else if (kind === "bar" && oldPage._date && part.keys[0] === `bar:${oldPage._date}`) {
                // 每小時的長條合併成這一天，合好才換成真正的長條
                actor.set(rest);
                actor.opacity = 0;
                this._ease(actor, { opacity: 255 }, MOVE - 80, 80);
                for (const [hour, slice] of slices(part, hoursOf(before))) {
                    matched.add(hour);
                    this._ease(hour.actor, {
                        scale_x: slice.w / hour.width, scale_y: slice.h / hour.height,
                        translation_x: slice.x - (hour.x - hour.actor.translation_x),
                        translation_y: slice.y - (hour.y - hour.actor.translation_y),
                    });
                    hour.merging = true;
                }
            } else if (kind === "bar" || kind === "hour") {
                // 從底部長出來
                actor.set({ ...rest, scale_y: 0, translation_y: part.height });
                this._ease(actor, rest, STAGGER * (part.x / this._stack.width), MOVE, Clutter.AnimationMode.EASE_OUT_CUBIC);
            } else {
                actor.set({ ...rest, translation_x: slideX / unit, translation_y: slideY / unit, opacity: 0 });
                this._ease(actor, { ...rest, opacity: 255 }, wave, MOVE, Clutter.AnimationMode.EASE_OUT_CUBIC);
            }
            if (part.fill) {
                // 填色的長度單獨變化
                part.fill.scale_x = from ? from.filled * part.width / part.fill.width : 0;
                this._ease(part.fill, { scale_x: 1 }, from ? 0 : wave);
            }
        }

        for (const part of before) {
            const { actor } = part;
            if (part.merging) continue;
            if (matched.has(part)) {
                actor.remove_all_transitions();
                actor.opacity = 0;
            } else if (part.kind === "bar" || part.kind === "hour") {
                this._ease(actor, { scale_y: 0, translation_y: actor.translation_y + part.height * actor.scale_y, opacity: 0 }, 0, MOVE / 2);
            } else {
                this._ease(actor, { opacity: 0, translation_x: actor.translation_x - slideX }, 0, MOVE / 2);
            }
        }
        return MOVE + STAGGER + 20;
    }

    // 放不下時往左或往上移，縮回後再移回來
    _keepOnScreen(width, height) {
        const area = this._workArea(), from = [this.actor.x, this.actor.y];
        const to = [Math.max(area.x, Math.min(from[0], area.x + area.width - Math.round(width))),
            Math.max(area.y, Math.min(from[1], area.y + area.height - Math.round(height)))];
        if (to[0] === from[0] && to[1] === from[1]) return;
        this.actor.set_position(...to);
        this._home = { from, to };
    }

    _isAtHomeShift() {
        return !!this._home && this.actor.x === this._home.to[0] && this.actor.y === this._home.to[1];
    }

    // 放大期間被拖走的話就留在新位置
    _goHome() {
        if (this._isAtHomeShift()) this.actor.set_position(...this._home.from);
        this._home = null;
    }

    _refresh(force = false) {
        if (this._proc || this._removed) return;
        // 少 5 秒，避免剛好差一點而多等一輪
        const maxAge = force ? 0 : this.refreshMinutes * 60 - 5;
        const argv = ["python3", this.metadata.path + "/usage.py", "--max-age", String(maxAge)];
        if (!this.cliRefresh) argv.push("--no-cli");
        if (!this.showTokens) argv.push("--no-tokens");
        try {
            this._proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            global.logError(e);
            this._error = "無法執行 python3";
            this._render();
            return;
        }
        this._proc.communicate_utf8_async(null, null, (proc, result) => {
            this._proc = null;
            if (this._removed) return;
            try {
                const [, stdout, stderr] = proc.communicate_utf8_finish(result);
                if (!proc.get_successful()) throw new Error(stderr);
                this._data = JSON.parse(stdout);
                this._error = null;
            } catch (e) {
                global.logError("claude-usage: " + e.message);
                this._error = "讀取用量失敗，詳見 ~/.xsession-errors";
            }
            this._render();
        });
    }

    _px(n) {
        return Math.round(n * this.scale * this._zoom);
    }

    // 內容的寬度，讓加上左右內距後的總寬是 GRID 的倍數
    _contentWidth() {
        const padding = 2 * this._px(PADDING);
        return Math.ceil((this._px(WIDTH) + padding) / GRID) * GRID - padding;
    }

    _label(text, size, color = INK, extra = "") {
        return new St.Label({
            text,
            y_align: Clutter.ActorAlign.CENTER,
            style: `font-size: ${this._px(size)}px; color: ${color}; ${extra}`,
        });
    }

    // 前面帶色點的標題，文字本身維持白色
    _dotLabel(text, color, size, key) {
        const box = new St.BoxLayout();
        const dot = this._px(8);
        box.add(this._tag(new St.Bin({
            style: `width: ${dot}px; height: ${dot}px; border-radius: ${dot / 2}px;` +
                `background-color: ${color}; margin-right: ${this._px(7)}px;`,
        }), "box", `${key}:dot`), { y_fill: false, y_align: St.Align.MIDDLE });
        box.add_actor(this._tag(this._label(text, size), "text", key));
        return box;
    }

    // 左右兩端對齊的一列
    _row(left, right, marginTop = 0) {
        const row = new St.BoxLayout({ style: `margin-top: ${this._px(marginTop)}px;` });
        row.add(left, { expand: true, x_fill: false, x_align: St.Align.START });
        row.add(right, { expand: false, x_align: St.Align.END });
        return row;
    }

    _tooltip(actor, text) {
        actor.reactive = true;
        this._tooltips[this._tooltipPage].push(new Tooltips.Tooltip(actor, text));
    }

    _clearTooltips(page) {
        this._tooltips[page].forEach(t => t.destroy());
        this._tooltips[page] = [];
        this._tooltipPage = page;
    }

    _render() {
        if (this._removed) return;
        this._overviewStale = this._expanded;
        if (this._timeline) {
            this._stale = true;     // 等動畫結束
            return;
        }
        if (this._expanded && !this._hasPage(this._page)) this._finishCollapse();     // 沒有資料可看了
        if (this._expanded) this._renderDetail();
        else this._renderOverview();
    }

    _renderOverview() {
        this._overviewStale = false;
        this._clearTooltips("overview");
        this._columns = [];
        this._root.destroy_all_children();
        this._root.style = `width: ${this._contentWidth()}px;`;
        const padding = this._px(PADDING);
        const setStyle = (top, bottom) => {
            this._frame.style = `padding: ${top}px ${padding}px ${bottom}px; border-radius: ${this._px(12)}px;` +
                `background-color: rgba(25, 25, 25, ${this.opacity});`;
        };
        setStyle(padding, padding);

        const data = this._data || {};
        const error = this._error || data.error;
        const updated = data.fetched_at
            ? GLib.DateTime.new_from_unix_local(Math.floor(data.fetched_at)).format("%H:%M 更新") : "";
        const title = new St.BoxLayout();
        title.add_actor(this._tag(this._label("✳", 16, BRAND, `font-weight: bold; margin-right: ${this._px(6)}px;`), "text", "logo"));
        title.add_actor(this._tag(this._label("Claude 用量", 14, INK, "font-weight: bold;"), "text", "title"));
        this._root.add_actor(this._row(
            title,
            this._tag(this._label(updated, 11, INK_2), "text", "updated")));

        for (const limit of data.limits || []) this._renderLimit(limit, data);
        if (!data.limits && !error)
            this._root.add_actor(this._label("讀取中…", 12, INK_2, `margin-top: ${this._px(10)}px;`));
        if (error) {
            const label = this._label("⚠ " + error, 11, WARNING[0], `margin-top: ${this._px(10)}px;`);
            label.clutter_text.line_wrap = true;
            this._root.add_actor(label);
        }
        const days = this._days();
        if (days.length) this._renderTokens(days, this._shownDay());

        if (!this._root.get_stage()) return;    // 還沒放上桌面，量不到高度
        const [, height] = this._frame.get_preferred_height(-1);
        const extra = Math.ceil(height / GRID) * GRID - height;
        const top = Math.floor(extra / 2);
        setStyle(padding + top, padding + extra - top);
        this._small = [this._contentWidth() + 2 * padding, height + extra];
        if (!this._expanded) this._stack.set_size(...this._small);
    }

    _limitState(limit, data, left) {
        // 資料是重置前抓的，舊的百分比已經不算數
        const expired = left !== null && left <= 0;
        const percent = expired ? 0 : limit.percent;
        let colors = limit.kind === "session" ? SESSION : WEEKLY, mark = "";
        if (percent >= data.critical) [colors, mark] = [CRITICAL, "⚠ 快用完 "];
        else if (percent >= data.warning) [colors, mark] = [WARNING, "⚠ 偏高 "];
        return { percent, colors, mark, expired };
    }

    _bar(full, height, percent, colors, marginTop) {
        const radius = `border-radius: ${Math.floor(height / 2)}px;`;
        const track = new St.BoxLayout({
            style: `margin-top: ${marginTop}px; height: ${height}px; width: ${full}px;` +
                `background-color: ${colors[1]}; ${radius}`,
        });
        if (percent > 0) {
            const width = Math.max(height, Math.round(full * Math.min(percent, 100) / 100));
            track.add_actor(new St.Bin({
                style: `width: ${width}px; height: ${height}px; background-color: ${colors[0]}; ${radius}`,
            }));
        }
        return track;
    }

    _renderLimit(limit, data) {
        const left = limit.resets_at ? Date.parse(limit.resets_at) - Date.now() : null;
        const { percent, colors, mark, expired } = this._limitState(limit, data, left);
        const key = `limit:${limit.label}`;
        this._root.add_actor(this._row(
            this._dotLabel(limit.label, colors[0], 12, key),
            this._tag(this._label(expired ? "—" : `${mark}${Math.round(percent)}%`, 13, INK, "font-weight: bold;"), "text", `${key}:percent`), 12));
        this._root.add_actor(this._tag(this._bar(this._contentWidth(), this._px(8), percent, colors, this._px(5)), "track", `${key}:bar`));

        let reset = "尚未開始計時";
        if (expired) reset = "已重置，等待更新";
        else if (left !== null) reset = `${formatDuration(left)}後重置`;
        this._root.add_actor(this._tag(this._label(reset, 11, INK_2, `margin-top: ${this._px(4)}px;`), "text", `${key}:reset`));
    }

    _renderTokens(days, shown) {
        this._root.add_actor(this._tag(new St.Bin({
            style: `height: 1px; background-color: #383838; margin-top: ${this._px(12)}px;`,
        }), "box", "line"));
        const today = days[days.length - 1];
        const [date, weekday] = dateParts(shown);
        this._root.add_actor(this._row(
            this._dotLabel(`${shown === today ? "今日 " : `${date}（${weekday}）`}token（本機）`, TOKENS[0], 12, "caption"),
            this._tag(this._label(formatTokens(total(shown)), 13, INK, "font-weight: bold;"), "text", "total:week", `total:${shown.date}`), 10));
        this._root.add_actor(this._label(
            `輸入 ${formatTokens(shown.input + shown.cache_write)} · 輸出 ${formatTokens(shown.output)}` +
            ` · 快取讀取 ${formatTokens(shown.cache_read)}`, 11, INK_2, `margin-top: ${this._px(3)}px;`));

        const max = Math.max(1, ...days.map(total));
        const slot = Math.floor(this._contentWidth() / days.length), bar = this._px(20);
        const chart = new St.BoxLayout({ style: `margin-top: ${this._px(10)}px;` });
        days.forEach(day => {
            const isShown = day === shown;
            const value = total(day);
            const height = value ? Math.max(2, Math.round(this._px(BAR_HEIGHT) * value / max)) : 1;
            const columnStyle = `width: ${slot}px; border-radius: ${this._px(4)}px;`;
            const column = new St.BoxLayout({ vertical: true, track_hover: true, style: columnStyle });
            column.connect("notify::hover", () => {
                column.style = columnStyle + (column.hover ? "background-color: rgba(255, 255, 255, 0.07);" : "");
            });
            const r = Math.min(this._px(4), height);
            column.add_actor(new St.Bin({ style: `height: ${this._px(BAR_HEIGHT) - height}px;` }));
            const block = new St.Bin({
                style: `width: ${bar}px; height: ${height}px; border-radius: ${r}px ${r}px 0 0;` +
                    `background-color: ${value ? TOKENS[isShown ? 0 : 1] : "#383838"};`,
            });
            if (value) this._tag(block, "bar", `bar:${day.date}`);
            column.add(block, { x_fill: false, x_align: St.Align.MIDDLE });
            const [monthDay, weekdayName] = dateParts(day);
            column.add(this._tag(this._label(day === today ? "今天" : weekdayName, 10, isShown ? INK : INK_2,
                `margin-top: ${this._px(3)}px;` + (isShown ? "font-weight: bold;" : "")), "text", `date:${day.date}`),
                { x_fill: false, x_align: St.Align.MIDDLE });
            this._tooltip(column, `${monthDay}　${formatTokens(value)}\n` +
                `輸入 ${formatTokens(day.input + day.cache_write)}，輸出 ${formatTokens(day.output)}\n` +
                `快取讀取 ${formatTokens(day.cache_read)}（未計入）\n連點兩下看詳細`);
            this._columns.push([day.date, column]);
            chart.add_actor(column);
        });
        this._root.add_actor(chart);
    }

    // 詳細頁，和總覽同樣比例，放大 _expandedZoom 倍
    _renderDetail() {
        this._clearTooltips("detail");
        this._buttons = [];
        this._detail.destroy_all_children();
        this._detail.set_size(-1, -1);      // 取消固定大小，才量得到內容的高度
        const size = this._small.map(length => Math.round(length * this._expandedZoom));
        this._zoom = this._expandedZoom / ZOOM;     // 螢幕放不下兩倍時，內容也一起縮
        const padding = this._px(PADDING * ZOOM);
        // 會蓋到別的組件，背景要不透明才看得清楚
        this._backdrop.style = `border-radius: ${this._px(12 * ZOOM)}px; background-color: rgb(25, 25, 25);`;
        this._detail.style = `padding: ${padding}px;`;
        this._detail._date = this._page === "day" ? this._shownDay().date : null;
        if (this._page === "day") this._fillDay(this._shownDay(), size[0] - 2 * padding, ...size);
        else this._fillWeek(size[0] - 2 * padding, ...size);
        this._zoom = 1;
        this._detail.set_size(...size);
        this._backdrop.set_size(...size);
        this._stack.set_size(...size);
    }

    // 標題和右上角的按鈕：[文字, 動作]，沒有動作的顯示成停用
    _pageHeader(title, items) {
        const buttons = new St.BoxLayout();
        for (const [text, action] of items) {
            const size = text.length > 1 ? 13 : 20;
            const label = this._label(text, size, action ? INK_2 : "#383838", `padding: 0 ${this._px(9)}px; font-weight: bold;`);
            if (action) {
                label.reactive = label.track_hover = true;
                const normal = label.style;
                label.connect("notify::hover", () => { label.style = normal + (label.hover ? `color: ${INK};` : ""); });
                this._buttons.push([action, label]);
            }
            this._tag(label, "text", `button:${text}`);
            buttons.add(label, { y_fill: false, y_align: St.Align.MIDDLE });
        }
        this._detail.add_actor(this._row(title, buttons));
    }

    _headline(usage, caption, size, marginTop, ...keys) {
        const headline = new St.BoxLayout({ style: `margin-top: ${this._px(marginTop)}px;` });
        headline.add_actor(this._tag(this._label(formatTokens(total(usage)), size, TOKENS[0], "font-weight: bold;"), "text", ...keys));
        headline.add_actor(this._tag(this._label(caption, 13, INK_2, `margin-left: ${this._px(10)}px;`), "text", "caption"));
        this._detail.add_actor(headline);
    }

    _tokenTiles(inner, usage) {
        const context = usage.input + usage.cache_write + usage.cache_read;
        return this._tiles(inner, [
            ["輸入", formatTokens(usage.input + usage.cache_write)],
            ["輸出", formatTokens(usage.output)],
            ["快取讀取（未計入）", formatTokens(usage.cache_read)],
            ["快取命中率", context ? `${Math.floor(usage.cache_read / context * 100)}%` : "—"],
        ]);
    }

    // 模型和專案並排。高度固定，換天時圖表才不會忽高忽低
    _rankings(inner, usage, count) {
        const gap = this._px(24), width = Math.floor((inner - gap) / 2);
        const lists = new St.BoxLayout({ style: `margin-top: ${this._px(14)}px; height: ${this._px(22 + count * 29)}px;` });
        lists.add_actor(this._ranking("模型", usage.models, width, count));
        lists.add_actor(new St.Bin({ style: `width: ${gap}px;` }));
        lists.add_actor(this._ranking("專案 / 對話", usage.projects, width, count));
        return lists;
    }

    // 整體的詳細用量：額度的重置時間與速度，加上最近 7 天的總計
    _fillWeek(inner, width, height) {
        const page = this._detail, data = this._data, week = data.week, days = this._days();
        const title = new St.BoxLayout();
        title.add_actor(this._tag(this._label("✳", 22, BRAND, `font-weight: bold; margin-right: ${this._px(8)}px;`), "text", "logo"));
        title.add_actor(this._tag(this._label("詳細用量", 20, INK, "font-weight: bold;"), "text", "title"));
        if (data.fetched_at) {
            const updated = GLib.DateTime.new_from_unix_local(Math.floor(data.fetched_at)).format("%H:%M 更新");
            title.add_actor(this._tag(this._label(updated, 12, INK_2, `margin-left: ${this._px(12)}px;`), "text", "updated"));
        }
        this._pageHeader(title, [["更新", () => this._refresh(true)], ["✕", () => this._collapse()]]);

        const error = this._error || data.error;
        if (error) page.add_actor(this._label("⚠ " + error, 12, WARNING[0], `margin-top: ${this._px(8)}px;`));
        for (const limit of data.limits || []) this._fillLimit(limit, data, inner);
        if (!week || !days.length) return;

        page.add_actor(this._tag(new St.Bin({ style: `height: 1px; background-color: #383838; margin-top: ${this._px(14)}px;` }), "box", "line"));
        this._headline(week, "token · 最近 7 天（本機）", 28, 8, "total:week");
        page.add_actor(this._tokenTiles(inner, week));
        const used = days.filter(day => total(day)).length;
        const busiest = days.reduce((best, day) => total(day) > total(best) ? day : best);
        page.add_actor(this._tiles(inner, [
            ["回覆", String(week.replies.reduce((sum, n) => sum + n, 0))],
            ["對話", String(week.sessions)],
            ["使用日平均", used ? formatTokens(Math.round(total(week) / used)) : "—"],
            ["用最多的一天", used ? dateParts(busiest)[0] : "—"],
        ]));

        const chart = new St.BoxLayout({ style: `margin-top: ${this._px(12)}px;` });
        page.add_actor(chart);
        page.add_actor(this._rankings(inner, week, WEEK_ROWS));
        // 圖表用掉剩下的高度；34 是每欄上下兩行字
        const rest = height - page.get_preferred_height(width)[1];
        this._fillDays(chart, days, Math.floor(inner / days.length), Math.max(this._px(30), rest - this._px(34)));
    }

    _fillLimit(limit, data, inner) {
        const left = limit.resets_at ? Date.parse(limit.resets_at) - Date.now() : null;
        const { percent, colors, mark, expired } = this._limitState(limit, data, left);
        const key = `limit:${limit.label}`;
        this._detail.add_actor(this._row(
            this._dotLabel(limit.label, colors[0], 15, key),
            this._tag(this._label(expired ? "—" : `${mark}${Math.round(percent)}%`, 18, INK, "font-weight: bold;"), "text", `${key}:percent`), 12));
        this._detail.add_actor(this._tag(this._bar(inner, this._px(12), percent, colors, this._px(5)), "track", `${key}:bar`));

        let reset = "尚未開始計時", pace = "";
        if (expired) reset = "已重置，等待更新";
        else if (left !== null) {
            reset = `${formatDuration(left)}後重置（${formatMoment(limit.resets_at)}）`;
            pace = paceText(percent, left, periodOf(limit));
        }
        this._detail.add_actor(this._row(
            this._tag(this._label(reset, 12, INK_2), "text", `${key}:reset`), this._label(pace, 12, pace.startsWith("⚠") ? WARNING[0] : INK_2), 5));
    }

    // 每天一欄，點了就換到那天的詳細頁
    _fillDays(chart, days, slot, full) {
        const max = Math.max(1, ...days.map(total)), bar = this._px(40);
        days.forEach((day, i) => {
            const value = total(day), [monthDay, weekday] = dateParts(day);
            const height = value ? Math.max(2, Math.round(full * value / max)) : 1;
            const r = Math.min(this._px(5), height);
            const columnStyle = `width: ${slot}px; border-radius: ${this._px(5)}px;`;
            const column = new St.BoxLayout({ vertical: true, reactive: true, track_hover: true, style: columnStyle });
            column.connect("notify::hover", () => {
                column.style = columnStyle + (column.hover ? "background-color: rgba(255, 255, 255, 0.07);" : "");
            });
            const center = { x_fill: false, x_align: St.Align.MIDDLE };
            column.add_actor(new St.Bin({ style: `height: ${full - height}px;` }));
            column.add(this._tag(this._label(value ? formatTokens(value) : "", 11, INK_2, `height: ${this._px(17)}px;`), "text", `total:${day.date}`), center);
            const block = new St.Bin({
                style: `width: ${bar}px; height: ${height}px; border-radius: ${r}px ${r}px 0 0;` +
                    `background-color: ${value ? TOKENS[0] : "#383838"};`,
            });
            if (value) this._tag(block, "bar", `bar:${day.date}`);
            column.add(block, center);
            const isToday = i === days.length - 1;
            column.add(this._tag(this._label(isToday ? "今天" : `${monthDay} ${weekday}`, 11, isToday ? INK : INK_2,
                `height: ${this._px(17)}px;`), "text", `date:${day.date}`), center);
            this._buttons.push([() => this._open("day", day.date), column]);
            chart.add_actor(column);
        });
    }

    // 某一天的詳細用量
    _fillDay(day, inner, width, height) {
        const page = this._detail;
        const days = this._days(), index = days.indexOf(day), [date, weekday] = dateParts(day);
        const go = step => days[index + step] && (() => this._open("day", days[index + step].date));
        const title = `${date}（${weekday}）` + (index === days.length - 1 ? "今天" : "");
        this._pageHeader(this._tag(this._label(title, 20, INK, "font-weight: bold;"), "text", `date:${day.date}`),
            [["整體", () => this._open("week")], ["‹", go(-1)], ["›", go(1)], ["✕", () => this._back()]]);

        if (!total(day) && !day.cache_read) {
            page.add(this._label("這天在這台電腦上沒有使用紀錄", 15, INK_2),
                { expand: true, x_fill: false, y_fill: false, x_align: St.Align.MIDDLE, y_align: St.Align.MIDDLE });
            return;
        }

        this._headline(day, "token（本機）", 36, 10, `total:${day.date}`, "total:day");
        const peak = day.hours.indexOf(Math.max(...day.hours));
        page.add_actor(this._tokenTiles(inner, day));
        page.add_actor(this._tiles(inner, [
            ["回覆", String(day.replies.reduce((sum, n) => sum + n, 0))],
            ["對話", String(day.sessions)],
            ["活躍時數", String(day.hours.filter(n => n).length)],
            ["最忙時段", `${peak}:00–${peak + 1}:00`],
        ]));

        page.add_actor(this._tag(this._label("每小時 token", 12, INK_2, `margin-top: ${this._px(16)}px;`), "text", "hours"));
        const chart = new St.BoxLayout({ style: `margin-top: ${this._px(6)}px;` });
        page.add_actor(chart);
        const slot = Math.floor(inner / 24);
        const axis = new St.BoxLayout({ style: `margin-top: ${this._px(3)}px;` });
        for (const hour of [0, 6, 12, 18])
            axis.add_actor(this._tag(this._label(`${hour} 時`, 11, INK_2, `width: ${slot * 6}px;`), "text", `axis:${hour}`));
        page.add_actor(axis);

        page.add_actor(this._rankings(inner, day, LIST_ROWS));

        // 圖表用掉剩下的高度
        const used = page.get_preferred_height(width)[1];
        this._fillHours(chart, day, slot, Math.max(this._px(60), height - used));
    }

    _tiles(width, items) {
        const tiles = new St.BoxLayout({ style: `margin-top: ${this._px(12)}px;` });
        for (const [name, value] of items) {
            const tile = new St.BoxLayout({ vertical: true, style: `width: ${Math.floor(width / items.length)}px;` });
            tile.add_actor(this._tag(this._label(name, 11, INK_2), "text", `tile:${name}`));
            tile.add_actor(this._tag(this._label(value, 17, INK, "font-weight: bold;"), "text", `tile:${name}:value`));
            tiles.add_actor(tile);
        }
        return tiles;
    }

    _fillHours(chart, day, slot, full) {
        const max = Math.max(1, ...day.hours), bar = Math.max(2, slot - this._px(6));
        day.hours.forEach((value, hour) => {
            const height = value ? Math.max(2, Math.round(full * value / max)) : 1;
            const r = Math.min(this._px(4), height);
            const column = new St.BoxLayout({ vertical: true, style: `width: ${slot}px;` });
            column.add_actor(new St.Bin({ style: `height: ${full - height}px;` }));
            const block = new St.Bin({
                style: `width: ${bar}px; height: ${height}px; border-radius: ${r}px ${r}px 0 0;` +
                    `background-color: ${value ? TOKENS[0] : "#383838"};`,
            });
            if (value) this._tag(block, "hour", `hour:${hour}`);
            column.add(block, { x_fill: false, x_align: St.Align.START });
            this._tooltip(column, `${hour}–${hour + 1} 時　${formatTokens(value)}\n${day.replies[hour]} 則回覆`);
            chart.add_actor(column);
        });
    }

    // 由多到少列出前幾名，其餘合併，才不會超出卡片
    _ranking(title, items, width, count) {
        const box = new St.BoxLayout({ vertical: true, style: `width: ${width}px;` });
        box.add_actor(this._tag(this._label(title, 12, INK_2), "text", `rank:${title}`));
        const sum = Math.max(1, items.reduce((n, item) => n + item.tokens, 0));
        const rows = items.slice(0, items.length > count ? count - 1 : count);
        const rest = items.slice(rows.length);
        if (rest.length)
            rows.push({ name: `其他 ${rest.length} 個`, tokens: rest.reduce((n, item) => n + item.tokens, 0), rest });
        for (const { name, tokens, rest } of rows) {
            const percent = tokens / sum * 100;
            const shown = percent > 0 && percent < 1 ? "<1" : Math.round(percent);
            const key = `rank:${title}:${rest ? "" : name}`;
            const value = this._tag(this._label(`${formatTokens(tokens)} · ${shown}%`, 12, INK_2), "text", `${key}:value`);
            const label = this._tag(this._label(name, 12, INK, `max-width: ${width - this._px(90)}px;`), "text", key);
            const row = this._row(label, value, 5);
            const height = this._px(5), radius = `border-radius: ${Math.floor(height / 2)}px;`;
            const track = new St.BoxLayout({
                style: `margin-top: ${this._px(2)}px; width: ${width}px; height: ${height}px; background-color: #2e2a45; ${radius}`,
            });
            if (tokens) track.add_actor(new St.Bin({
                style: `width: ${Math.max(height, Math.round(width * percent / 100))}px; height: ${height}px;` +
                    `background-color: ${TOKENS[0]}; ${radius}`,
            }));
            this._tooltip(row, (rest || [{ name, tokens }]).map(item => `${item.name}　${formatTokens(item.tokens)}`).join("\n"));
            box.add_actor(row);
            box.add_actor(this._tag(track, "track", `${key}:bar`));
        }
        return box;
    }
}

function main(metadata, deskletId) {
    return new ClaudeUsageDesklet(metadata, deskletId);
}

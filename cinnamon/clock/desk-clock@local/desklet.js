const CinnamonDesktop = imports.gi.CinnamonDesktop;
const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Graphene = imports.gi.Graphene;
const Meta = imports.gi.Meta;
const Pango = imports.gi.Pango;
const St = imports.gi.St;
const Desklet = imports.ui.desklet;
const DeskletManager = imports.ui.deskletManager;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const { Goals } = require("./goals");

const PADDING = 14;
const GRID = 10;            // 組件寬高進位到這個的倍數，方便排版
const BORDER = "#383838";
const SMALL = "45%";        // 秒數和上午／下午相對於時間的大小
const DATE_RATIO = 0.3;     // 日期相對於時間的大小
const MEASURE = 100;        // 量文字寬高時用的字體大小
const RICH = [240, 200];    // 小卡片至少這麼大才放本週和接下來的事，不然只有時間和日期
const WEEKDAYS = "一二三四五六日";
const WIDEST = ["2000", "12", "30", "3", "22", "00", "00"];     // 位數最多的時刻，用來決定字體大小

// 放大頁
const MOVE = 450;           // 元件移動的動畫長度（毫秒），和其他組件一樣
const SOLID = 60;           // 底色變實要多久（毫秒）。太慢的話桌布會透出來，像破圖
const STAGGER = 220;        // 依序出現的元件，最後一個比第一個晚多久（毫秒）
const CALENDAR_WIDTH = 562;     // 放大頁左邊：時間、日曆、事項
const COLUMN_GAP = 28;          // 左邊、分隔線、心智圖之間
const INK = "#efefef";
const INK_2 = "#9c9c9c";
const LINE = "#383838";
const ACCENT = "#338ced";
const CELL = 34;            // 月曆一格
const BAR_HEIGHT = 6;
const SIDE_GAP = 32;        // 月曆和右邊的進度條之間
const SIDE_WIDTH = CALENDAR_WIDTH - 7 * CELL - SIDE_GAP;
const EVENTS_PATH = GLib.build_filenamev([GLib.get_user_data_dir(), "desk-clock", "events.json"]);   // 所有時鐘共用
const IDLE_STOP = 120;      // 寫事項時會獨佔鍵盤滑鼠，閒置太久就結束，才不會擋住螢幕鎖定
// 世界時間：[名稱, 時區]
const WORLD = [["東京", "Asia/Tokyo"], ["倫敦", "Europe/London"], ["紐約", "America/New_York"], ["洛杉磯", "America/Los_Angeles"]];
// 二十四節氣：[名稱, 月份, 21 世紀的 C 值]。日期 = floor(Y × 0.2422 + C) − floor(L / 4)，
// Y 是年份後兩位；1、2 月的節氣 L = Y − 1，其他 L = Y。誤差最多一天
const TERMS = [["小寒", 1, 5.4055], ["大寒", 1, 20.12], ["立春", 2, 3.87], ["雨水", 2, 18.73],
    ["驚蟄", 3, 5.63], ["春分", 3, 20.646], ["清明", 4, 4.81], ["穀雨", 4, 20.1],
    ["立夏", 5, 5.52], ["小滿", 5, 21.04], ["芒種", 6, 5.678], ["夏至", 6, 21.37],
    ["小暑", 7, 7.108], ["大暑", 7, 22.83], ["立秋", 8, 7.5], ["處暑", 8, 23.13],
    ["白露", 9, 7.646], ["秋分", 9, 23.042], ["寒露", 10, 8.318], ["霜降", 10, 23.438],
    ["立冬", 11, 7.438], ["小雪", 11, 22.36], ["大雪", 12, 7.18], ["冬至", 12, 21.94]];
const HOLIDAY = "#e5534b";  // 國定假日的字
const FESTIVAL = "#e0a84d"; // 其他節日的字
const QUICK_TIMES = ["09:00", "12:00", "18:00", "23:59"];     // 設時間點時常用的時刻
// 國曆節日："月-日": [名稱, 是否放假]。2025 年起教師節、光復節、行憲紀念日也放假
const SOLAR_DAYS = {
    "1-1": ["元旦", true], "2-14": ["情人節", false], "2-28": ["和平", true], "4-4": ["兒童節", true],
    "5-1": ["勞動節", true], "8-8": ["父親節", false], "9-28": ["教師節", true], "10-10": ["國慶", true],
    "10-25": ["光復", true], "12-25": ["聖誕", true],
};
// 農曆節日："月-日"（月份是 1–12）: [名稱, 是否放假]
const LUNAR_FESTIVALS = {
    "1-1": ["春節", true], "1-2": ["初二", true], "1-3": ["初三", true], "1-15": ["元宵", false],
    "5-5": ["端午", true], "7-7": ["七夕", false], "7-15": ["中元", false], "8-15": ["中秋", true], "9-9": ["重陽", false],
};
// 春節（正月初一）的國曆日期。系統內建的農曆在月初剛好跨午夜時會差一天（例如 2027 年），春節前後用這張表
const NEW_YEAR = { 2024: [2, 10], 2025: [1, 29], 2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13],
    2030: [2, 3], 2031: [1, 23], 2032: [2, 11], 2033: [1, 31], 2034: [2, 19], 2035: [2, 8] };
const LUNAR_MONTHS = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "臘月"];
const ZODIAC = { 子: "鼠", 丑: "牛", 寅: "虎", 卯: "兔", 辰: "龍", 巳: "蛇", 午: "馬", 未: "羊", 申: "猴", 酉: "雞", 戌: "狗", 亥: "豬" };
const LUNAR_DAYS = ["初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
    "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
    "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"];

const lunarFormat = new Intl.DateTimeFormat("zh-TW-u-ca-chinese", { month: "long", day: "numeric" });     // 建立很慢，共用一個
const festivals = new Map();

class DeskClock extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        for (const [key, prop] of [["use-24h", "use24h"], ["show-seconds", "showSeconds"],
            ["date-style", "dateStyle"], ["width", "clockWidth"], ["height", "clockHeight"],
            ["time-color", "timeColor"], ["date-color", "dateColor"], ["opacity", "opacity"]])
            this.settings.bind(key, prop, () => this._apply());
        this.settings.bind("goal-levels", "goalLevels", () => this._goals.onLevelsChanged());
        for (const [key, prop] of [["goal-hide-done", "goalHideDone"], ["goal-font-size", "goalFont"], ["goal-height", "goalHeight"],
            ["goal-width", "goalWidth"]])
            this.settings.bind(key, prop, () => this._rebuild());
        this._goals = new Goals(this);
        this._picking = null;       // 正在選時間點的目標，左邊的日曆用來選日期
        this._mapHeight = 0;
        this._loadEvents();
        this._lastClick = null;     // 判斷點兩下用

        this.setHeader("桌面時鐘");
        this._time = this._tag(new St.Label(), "text", "time");
        this._date = this._tag(new St.Label(), "text", "date", true);
        this._column = new St.BoxLayout({ vertical: true });
        this._box = new St.Bin({ child: this._column, x_align: St.Align.MIDDLE, y_align: St.Align.MIDDLE });
        // 小卡片。St.Bin 的 x_align 是對齊內容用的，蓋掉了 Clutter 的同名屬性，所以外面再包一層
        this._card = new St.BoxLayout();
        this._card.add_actor(this._box);

        // 和其他組件一樣分三層：底色、小卡片、放大頁。點一下放大，再點一下縮回
        this._expanded = false;
        this._moving = null;
        this._home = null;
        this._backdrop = new St.Widget({ visible: false });
        this._smallBg = new St.Widget();       // 小卡片的背景另外一層，動畫時才能單獨淡出淡入
        this._detail = new St.BoxLayout({ vertical: true, visible: false });
        this._stack = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        for (const layer of [this._backdrop, this._smallBg, this._card, this._detail]) {
            layer.x_align = layer.y_align = Clutter.ActorAlign.START;
            layer.x_expand = layer.y_expand = true;      // BinLayout 要有 expand 才照對齊方式放，不然會置中
            this._stack.add_actor(layer);
        }
        this.setContent(this._stack);
        this._menu.addSettingsAction("日期與時間設定", "calendar");

        // 心智圖太長時，滾輪和觸控板在整個組件上都能捲
        const onMap = () => this._expanded && !this._moving;
        this.actor.connect("scroll-event", (actor, event) => onMap() ? this._goals.onScroll(event) : Clutter.EVENT_PROPAGATE);
        this.actor.connect("enter-event", () => { if (onMap()) this._goals.showBar(true); });
        this.actor.connect("leave-event", () => { if (onMap()) this._goals.showBar(false); });

        // 系統的時鐘會處理睡眠喚醒、改時間和換時區
        this._clock = new CinnamonDesktop.WallClock();
        this._clockId = this._clock.connect("notify::clock", () => this._update());
    }

    on_desklet_added_to_desktop() {
        this._apply();
        // Cinnamon 重新載入後不會馬上接收點擊，要主動請它更新
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            DeskletManager.mouseTrackEnabled = -1;
            DeskletManager.checkMouseTracking();
            return GLib.SOURCE_REMOVE;
        });
    }

    _apply() {
        if (!this._box.get_stage()) return;     // 還沒放上桌面，量不到文字大小
        const [width, height] = [this.clockWidth, this.clockHeight].map(n => Math.ceil(n / GRID) * GRID);
        this._smallBg.set_size(width, height);
        this._smallBg.style = `border-radius: 12px; border: 1px solid ${this.opacity > 0 ? BORDER : "transparent"};` +
            `background-color: rgba(25, 25, 25, ${this.opacity});`;
        this._box.set_size(width, height);
        this._date.visible = this.dateStyle !== "none";
        this._buildSmall(width - 2 * PADDING, height - 2 * PADDING, width >= RICH[0] && height >= RICH[1]);
        this._setTick();
    }

    // 這個格式只決定多久更新一次；放大時要顯示秒數
    _setTick() {
        this._clock.set_format_string(this.showSeconds || this._expanded ? "%F %H:%M:%S" : "%F %H:%M");
        this._update();
    }

    // ---- 小卡片 ----

    // 夠大時：時間和日期、本週、接下來的事；太小時只有時間和日期
    _buildSmall(width, height, rich) {
        for (const label of [this._time, this._date]) if (label.get_parent()) label.get_parent().remove_actor(label);
        this._column.destroy_all_children();
        this._week = this._agenda = null;
        this._column.style = rich ? `width: ${width}px;` : "";
        if (!rich) {
            for (const label of [this._time, this._date]) this._column.add(label, { x_fill: false, x_align: St.Align.MIDDLE });
            this._fit(width, height);
            return;
        }
        this._smallSize = [width, height];
        this._k = Math.min(2, width / 272);        // 字跟著寬度放大
        const k = this._k, gap = Math.round(12 * k);
        const head = new St.BoxLayout({ style: `spacing: ${gap}px;` });
        const side = new St.BoxLayout({ vertical: true, style: `spacing: ${Math.round(3 * k)}px;` });
        side.add_actor(this._date);
        this._lunarLabel = this._tag(this._label("", Math.round(12 * k), INK_2), "text", "lunar", true);
        side.add_actor(this._lunarLabel);
        head.add(this._time, { y_fill: false, y_align: St.Align.MIDDLE });
        head.add(side, { y_fill: false, y_align: St.Align.MIDDLE });
        this._column.add_actor(head);
        this._week = new St.BoxLayout();
        this._column.add_actor(this._week);
        this._agenda = new St.BoxLayout({ vertical: true });
        this._column.add_actor(this._agenda);
        const timeWidth = this._measure(this._time, this._timeMarkup(WIDEST))[0];
        const time = Math.floor(Math.min(50 * k, width * 0.52 / timeWidth));
        const dateWidth = this._date.visible ? this._measure(this._date, this._dateText(WIDEST))[0] : 0;
        this._setFonts(time, Math.max(8, Math.floor(Math.min(15 * k, dateWidth ? (width - time * timeWidth - gap) / dateWidth : 15))));
        this._fillSmall();
    }

    // 每分鐘、換日、目標或事項改了、縮回之前重畫
    _fillSmall() {
        this._smallDirty = false;
        if (!this._week || !this._week.get_stage()) return;
        const now = GLib.DateTime.new_now_local(), k = this._k, [width, height] = this._smallSize;
        const px = n => Math.round(n * k);
        this._smallMinute = now.format("%F %H:%M");
        this._lunarLabel.text = this._lunar(now).split(" · ")[0];

        // 本週，標記和放大頁的月曆一樣
        this._week.destroy_all_children();
        const monday = GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 12, 0, 0).add_days(1 - now.get_day_of_week());
        for (let i = 0; i < 7; i++) {
            const date = monday.add_days(i), [year, month, day] = [date.get_year(), date.get_month(), date.get_day_of_month()];
            const today = i === now.get_day_of_week() - 1, festival = this._festival(year, month, day);
            const cell = new St.BoxLayout({ vertical: true, style: `width: ${Math.floor(width / 7)}px; padding: ${px(4)}px 0; border-radius: ${px(8)}px;` + (today ? `background-color: ${ACCENT};` : "") });
            const middle = { x_fill: false, x_align: St.Align.MIDDLE };
            cell.add(this._label(WEEKDAYS[i], px(10), today ? "#ffffff" : INK_2), middle);
            const color = today ? "#ffffff" : festival ? (festival[1] ? HOLIDAY : FESTIVAL) : i > 4 ? INK_2 : INK;
            cell.add(this._label(String(day), px(14), color, today ? "font-weight: bold;" : ""), middle);
            const dots = new St.BoxLayout({ style: `height: ${px(5)}px; spacing: ${px(2)}px; padding-top: 1px;` });
            for (const dot of this._dots(this._dayKey(year, month, day)))
                dots.add_actor(new St.Widget({ style: `width: ${px(4)}px; height: ${px(4)}px; border-radius: ${px(2)}px; background-color: ${today ? "#ffffff" : dot};` }));
            cell.add(dots, middle);
            this._week.add_actor(this._tag(cell, "box", "day " + this._dayKey(year, month, day), true));
        }

        // 剩下的高度放得下幾行就放幾行
        this._agenda.destroy_all_children();
        const rowHeight = px(21), minGap = px(8);
        const used = this._column.get_children().slice(0, 2).reduce((sum, child) => sum + child.get_preferred_height(-1)[1], 0);
        const rows = this._agendaRows(now, Math.max(0, Math.floor((height - used - 2 * minGap) / rowHeight)));
        for (const { color, text, when, late, faint, key } of rows) {
            const row = this._tag(new St.BoxLayout({ style: `height: ${rowHeight}px; spacing: ${px(8)}px; font-size: ${px(13)}px;` }), "text", key || null, true), middle = { x_fill: false, y_fill: false, y_align: St.Align.MIDDLE };
            row.add(new St.Widget({ style: `width: ${px(7)}px; height: ${px(7)}px; border-radius: ${px(4)}px; background-color: ${color};` }), middle);
            const label = this._label(text, px(13), faint ? INK_2 : INK);
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            row.add(label, { expand: true, x_fill: true, y_fill: false, y_align: St.Align.MIDDLE });
            if (when) {
                const right = this._label(when, px(12), late ? "#fbb315" : INK_2);
                right.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
                row.add(right, middle);
                this._agenda.add_actor(row);        // 放上畫面後才量得準
                right.min_width = Math.ceil(right.get_preferred_width(-1)[1]);     // 名稱太長時縮短名稱，不擠掉天數
            } else this._agenda.add_actor(row);
        }
        this._column.style = `width: ${width}px; spacing: ${Math.max(minGap, Math.min(px(16), Math.floor((height - used - rows.length * rowHeight) / 2)))}px;`;
    }

    // 過期和有日期的目標、一週內的事項照時間排，再來是沒設時間的目標，最後補下個節日和節氣
    _agendaRows(now, count) {
        const noon = GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 12, 0, 0);
        const inDays = i => i === 0 ? "今天" : i === 1 ? "明天" : `${i} 天後`;
        const dated = [], undated = [];
        for (const goal of this._goals.pending()) {
            const row = { color: this._goals.color(goal), text: goal.text, key: "goal " + goal.id };
            if (!goal.date) undated.push(row);
            else dated.push({ ...row, sort: goal.date + (goal.time || "24"), when: this._goals.shortWhen(goal), late: this._goals.isLate(goal) });
        }
        for (let i = 0; i < 7; i++) {
            const key = noon.add_days(i).format("%Y-%m-%d");
            for (const text of this._events[key] || []) dated.push({ color: ACCENT, text, sort: key, when: inDays(i) });
        }
        dated.sort((a, b) => a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0);
        const items = dated.concat(undated);
        const extra = [[this._nextFestival(now), FESTIVAL], [this._nextTerm(now), INK_2]].map(([line, color]) => {
            // 「下個節日：元旦 1月1日（3 天後）」拆成名稱和天數
            const match = /^下個..：(\S+) .*（(.+)）$/.exec(line);
            return match ? { color, text: match[1], when: match[2], faint: true } : { color, text: line.trim(), faint: true };
        }).filter((row, i, all) => row.text && (i === 0 || row.text !== all[0].text));
        if (items.length <= count) return items.concat(extra).slice(0, count);
        const rest = items.length - count + 1;
        return items.slice(0, Math.max(0, count - 1)).concat(count > 0 ? [{ color: "transparent", text: `還有 ${rest} 項`, faint: true }] : []);
    }

    // 某一天要標的點：還沒完成的目標用等級的顏色，事項用藍色
    _dots(key) {
        const goals = this._goals.on(key).filter(goal => !goal.done);
        const dots = [...new Set(goals.map(goal => this._goals.color(goal)))].slice(0, 3);
        if ((this._events[key] || []).length) dots.push(ACCENT);
        return dots;
    }

    // 用位數最多的內容算出放得下的最大字體，時間跳動時大小才不會變
    _fit(width, height) {
        const [timeWidth, timeHeight] = this._measure(this._time, this._timeMarkup(WIDEST));
        const [dateWidth, dateHeight] = this._date.visible
            ? this._measure(this._date, this._dateText(WIDEST)) : [0, 0];
        const time = Math.min(width / timeWidth, height / (timeHeight + DATE_RATIO * dateHeight));
        const date = dateWidth ? Math.min(time * DATE_RATIO, width / dateWidth) : time;
        this._setFonts(Math.max(1, Math.floor(time)), Math.max(1, Math.floor(date)));
    }

    // 字體 1 px 時的 [寬, 高]。直接用 Pango 量，因為 St.Label 會回報改內容之前的寬度
    _measure(label, markup) {
        const layout = label.clutter_text.create_pango_layout(null);
        const font = label.get_theme_node().get_font().copy();
        font.set_absolute_size(MEASURE * Pango.SCALE);
        layout.set_font_description(font);
        layout.set_markup(markup, -1);
        return layout.get_pixel_size().map(length => length / MEASURE);
    }

    _setFonts(time, date) {
        this._time.style = `font-size: ${time}px; color: ${this.timeColor};`;
        this._date.style = `font-size: ${date}px; color: ${this.dateColor};`;
    }

    _update() {
        this._show(this._clock.get_clock_for_format("%Y %m %d %u %H %M %S").split(" "));
    }

    _show(now) {
        this._time.clutter_text.set_markup(this._timeMarkup(now));
        this._date.set_text(this._dateText(now));
        if (this._expanded && !this._moving) {
            if (this._detailDay !== now.slice(0, 3).join("-")) this._buildDetail();
            else this._fillDetail();
        } else if (!this._expanded && this._week && this._smallMinute !== `${now.slice(0, 3).join("-")} ${now[4]}:${now[5]}`) this._fillSmall();
    }

    _timeMarkup([, , , , hour, minute, second]) {
        const small = text => `<span size="${SMALL}" foreground="${this._hex(this.dateColor)}">${text}</span>`;
        let time = `${hour}:${minute}`;
        if (!this.use24h) time = small(hour < 12 ? "上午 " : "下午 ") + `${hour % 12 || 12}:${minute}`;
        if (this.showSeconds) time += small(" " + second);
        // tnum 讓每個數字一樣寬，跳動時不會左右晃
        return `<span font_features="tnum">${time}</span>`;
    }

    _dateText([year, month, day, weekday]) {
        const name = WEEKDAYS[weekday - 1], monthDay = `${Number(month)}月${Number(day)}日 星期${name}`;
        return {
            short: monthDay,
            long: `${year}年${monthDay}`,
            slash: `${year}/${month}/${day}（${name}）`,
            iso: `${year}-${month}-${day}`,
        }[this.dateStyle] || "";
    }

    // 選色器給的是 rgb(…)，文字標記只認 #rrggbb
    _hex(color) {
        const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
        return rgb ? "#" + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, "0")).join("") : color;
    }

    // ---- 放大頁 ----

    on_desklet_clicked(event) {
        if (event.get_button() !== 1 || this._moving) return;
        const double = this._isDoubleClick(event);
        if (!this._expanded) {
            this._expand();
            return;
        }
        // 點目標的文字開始編輯；編輯中點別處只結束編輯
        const coords = event.get_coords(), goal = this._goals.nodeAt(...coords);
        if (goal) {
            this._stopEditing(true);
            this._goals.click(goal, coords);
        } else if (this._editing || this._goals.editing) {
            this._stopEditing(true);
            this._goals.stopEditing();
        } else if (double || !this._picking && !this._goals.contains(...coords)) this._collapse();
        // 心智圖的空白處和選時間點時要點兩下才縮回，免得不小心關掉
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

    _label(text, size, color = INK, extra = "") {
        return new St.Label({ text, style: `font-size: ${size}px; color: ${color}; ${extra}` });
    }

    _buildDetail() {
        this._stopEditing(true);        // 換日重畫時正在寫的事項先存起來
        this._goals.stopEditing();
        if (this._picking) this._selected = null;
        this._picking = null;
        this._selected = this._selected || GLib.DateTime.new_now_local().format("%Y-%m-%d");
        this._calendarBox = this._eventsBox = this._whenBox = this._pageBox = null;
        this._detail.destroy_all_children();
        const now = GLib.DateTime.new_now_local();
        this._detailDay = now.format("%Y-%m-%d");
        // 螢幕不夠寬時心智圖縮窄一點
        const frame = 2 * (PADDING * 2 + 1), left = CALENDAR_WIDTH + 2 * COLUMN_GAP + 1;
        const mapWidth = Math.max(300, Math.min(this.goalWidth, this._workArea().width - frame - left));
        this._detail.style = `width: ${left + mapWidth}px; padding: ${PADDING * 2}px; border: 1px solid transparent;`;
        const columns = new St.BoxLayout({ style: `spacing: ${COLUMN_GAP}px;` });
        this._detail.add_actor(columns);
        this._leftColumn = new St.BoxLayout({ vertical: true, style: `width: ${CALENDAR_WIDTH}px; spacing: 18px;` });
        columns.add(this._leftColumn, { y_fill: false, y_align: St.Align.START });
        columns.add(new St.Widget({ style: `width: 1px; background-color: ${LINE};` }), { y_fill: true });

        // 上面：大時間，旁邊是日期、農曆、週數
        const top = new St.BoxLayout({ style: "spacing: 24px;" });
        // 秒數另外一個，移動時才能和小卡片的時間對上；往上墊一點，和大字的底線切齊
        const bigTime = new St.BoxLayout();
        this._bigTime = this._tag(new St.Label({ style: `font-size: 64px; color: ${this.timeColor};` }), "text", "time");
        this._bigSecond = this._label("", 29, this.dateColor, "padding: 0 0 7px 8px; min-width: 34px;");
        bigTime.add_actor(this._bigTime);
        bigTime.add(this._bigSecond, { y_fill: false, y_align: St.Align.END });
        top.add(bigTime, { y_fill: false, y_align: St.Align.MIDDLE });
        const facts = new St.BoxLayout({ vertical: true, y_align: Clutter.ActorAlign.CENTER, style: "spacing: 4px;" });
        const bigDate = new St.BoxLayout();
        this._bigYear = this._label("", 17, INK, "font-weight: bold;");
        this._bigDate = this._tag(this._label(" ", 17, INK, "font-weight: bold;"), "text", "date", true);
        bigDate.add_actor(this._bigYear);
        bigDate.add_actor(this._bigDate);
        facts.add_actor(bigDate);
        facts.add_actor(this._tag(this._label(this._lunar(now), 13, INK_2), "text", "lunar", true));
        facts.add_actor(this._label(this._yearFacts(now), 13, INK_2));
        facts.add_actor(this._label(this._nextTerm(now), 13, INK_2));
        const festival = this._nextFestival(now);
        if (festival !== this._nextTerm(now)) facts.add_actor(this._label(festival, 13, FESTIVAL));     // 冬至、清明兩行會一樣
        this._nextGoal = this._label("", 13, ACCENT);
        facts.add_actor(this._nextGoal);
        this._fillNextGoal();
        top.add_actor(facts);
        this._leftColumn.add_actor(top);

        this._pageBox = new St.BoxLayout({ vertical: true, style: "spacing: 18px;" });
        this._leftColumn.add_actor(this._pageBox);
        this._fillPage();
        // 右邊：人生目標的心智圖
        columns.add_actor(this._goals.build(mapWidth, this._fitMap()));
        this._goals.relayout();
    }

    // 設定改了，重畫放大頁
    _rebuild() {
        if (!this._expanded || this._moving) return;
        this._mapHeight = 0;
        this._buildDetail();
        this._fitPage();
        this._fillDetail();
    }

    // 時間下面：平常是日曆和事項，選時間點時換成選日期和時刻
    _fillPage() {
        this._pageBox.destroy_all_children();
        this._calendarBox = this._eventsBox = this._whenBox = null;
        this._progress = this._world = [];
        if (this._picking) this._buildWhen();
        else this._buildCalendar();
        this._fillDetail();
    }

    // 換成選 goal 的時間點，null 是回到日曆
    _setPicking(goal) {
        this._stopEditing(true);
        this._picking = goal;
        if (!goal) this._selected = this._selected || GLib.DateTime.new_now_local().format("%Y-%m-%d");
        this._fillPage();
        this._goals.restyle();      // 正在選的目標加外框
        this._fitPage();
        // 和放大時一樣由下往上淡入
        this._pageBox.remove_all_transitions();
        this._pageBox.set({ opacity: 0, translation_y: 20 });
        this._ease(this._pageBox, { opacity: 255, translation_y: 0 }, 0, MOVE / 2, Clutter.AnimationMode.EASE_OUT_CUBIC);
    }

    // 心智圖和左邊一樣高。放大期間只會變高，翻月份時才不會一直跳
    _fitMap() {
        this._mapHeight = Math.max(this._mapHeight, this.goalHeight, Math.ceil(this._leftColumn.get_preferred_height(-1)[1]));
        return this._mapHeight;
    }

    // 內容的高度變了：底色跟著調整，超出螢幕的話往上移，縮回時再放回原位
    _fitPage() {
        if (!this._expanded || this._moving || !this._backdrop.visible) return;
        this._goals.resize(this._fitMap());
        const [, , width, height] = this._detail.get_preferred_size();
        this._backdrop.set_size(width, height);
        const area = this._workArea(), { x, y } = this.actor;
        const left = Math.max(area.x, Math.min(x, area.x + area.width - Math.round(width)));
        const top = Math.max(area.y, Math.min(y, area.y + area.height - Math.round(height)));
        if (left !== x || top !== y) {
            const moved = this._home && x === this._home.to[0] && y === this._home.to[1];
            this._home = { from: moved ? this._home.from : [x, y], to: [left, top] };
            this.actor.set_position(left, top);
        }
        Main.layoutManager.updateChrome();      // 可點擊的範圍要跟著更新
    }

    // 目標改了（goals.js 呼叫）
    _goalsChanged() {
        this._smallDirty = true;
        if (!this._expanded) this._fillSmall();
        if (!this._expanded || !this._pageBox) return;
        this._stopEditing(true);
        this._fillNextGoal();
        if (this._picking && !this._goals.has(this._picking)) this._setPicking(null);      // 正在選的目標被刪掉了
        else {
            if (this._picking) this._whenTitle.text = this._pickingTitle();
            this._refreshCalendar();
        }
    }

    // 下個目標：跑一次全馬 1月15日（五）· 17 天後
    _fillNextGoal() {
        const goal = this._goals.next();
        this._nextGoal.visible = !!goal;
        if (!goal) return;
        const text = [...goal.text];
        this._nextGoal.text = `下個目標：${text.length > 12 ? text.slice(0, 12).join("") + "…" : goal.text} ${this._goals.whenText(goal)}`;
    }

    // ---- 選目標的時間點 ----

    _openPicker(goal) {
        this._goals.stopEditing();
        if (!this._goals.has(goal)) return;      // 還沒寫字就刪掉了
        const now = GLib.DateTime.new_now_local();
        const [year, month] = goal.date ? goal.date.split("-").map(Number) : [now.get_year(), now.get_month()];
        this._picking = goal;
        this._view = { year, month };
        this._selected = goal.date;
        this._setPicking(goal);
    }

    _pickingTitle() {
        return `「${this._picking.text}」的時間點`;
    }

    _buildWhen() {
        const head = new St.BoxLayout();
        const title = this._whenTitle = this._label(this._pickingTitle(), 14, INK, `font-weight: bold; max-width: ${CALENDAR_WIDTH - 90}px;`);
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        head.add(title, { y_fill: false, y_align: St.Align.MIDDLE });
        const done = this._button(this._label("完成", 13, "#ffffff"), `padding: 4px 14px; border-radius: 8px; background-color: ${ACCENT};`, () => this._setPicking(null));
        head.add(done, { expand: true, x_fill: false, x_align: St.Align.END });
        this._pageBox.add_actor(head);
        const body = new St.BoxLayout({ style: `spacing: ${SIDE_GAP}px;` });
        this._calendarBox = new St.BoxLayout({ vertical: true });
        body.add_actor(this._calendarBox);
        this._whenBox = new St.BoxLayout({ vertical: true, x_expand: true, style: "spacing: 12px; padding-top: 6px;" });
        body.add_actor(this._whenBox);
        this._pageBox.add_actor(body);
        this._refreshCalendar();
    }

    // 月曆右邊：選好的時間點和時刻
    _fillWhen() {
        const box = this._whenBox, goal = this._picking;
        if (!goal.date) {
            box.add_actor(this._label("點左邊的日期設定時間點", 13, INK_2));
            return;
        }
        const set = time => this._goals.setWhen(goal, goal.date, time);
        box.add_actor(this._label(this._goals.whenText(goal), 14, INK, "font-weight: bold;"));
        const quiet = "padding: 3px 9px; border-radius: 6px; background-color: rgba(255,255,255,0.06);";
        const [hour, minute] = (goal.time || "12:00").split(":").map(Number);
        const two = n => String(n).padStart(2, "0");
        const row = new St.BoxLayout({ style: "spacing: 6px;" });
        const step = (text, h, m) => row.add(this._button(this._label(text, 14, INK_2), quiet, () => set(`${two((h + 24) % 24)}:${two((m + 60) % 60)}`)), { y_fill: false, y_align: St.Align.MIDDLE });
        const value = text => row.add(this._label(text, 20, goal.time ? INK : INK_2, "min-width: 30px; text-align: center; font-weight: bold;"), { y_fill: false, y_align: St.Align.MIDDLE });
        step("−", hour - 1, minute);
        value(goal.time ? two(hour) : "--");
        step("＋", hour + 1, minute);
        row.add(this._label(":", 20, INK_2, "padding: 0 4px;"), { y_fill: false, y_align: St.Align.MIDDLE });
        step("−", hour, (Math.ceil(minute / 5) - 1) * 5);
        value(goal.time ? two(minute) : "--");
        step("＋", hour, (Math.floor(minute / 5) + 1) * 5);
        box.add_actor(row);
        const quick = new St.BoxLayout({ style: "spacing: 6px;" });
        for (const time of QUICK_TIMES)
            quick.add_actor(this._button(this._label(time, 12, time === goal.time ? "#ffffff" : INK_2), time === goal.time ? quiet + `background-color: ${ACCENT};` : quiet, () => set(time)));
        box.add_actor(quick);
        const last = new St.BoxLayout({ style: "spacing: 6px;" });
        if (goal.time) last.add_actor(this._button(this._label("不設時刻", 12, INK_2), quiet, () => set(null)));
        last.add_actor(this._button(this._label("拿掉時間點", 12, HOLIDAY), quiet, () => {
            this._selected = null;
            this._goals.setWhen(goal, null, null);
        }));
        box.add_actor(last);
    }

    // ---- 日曆 ----

    _buildCalendar() {
        const body = new St.BoxLayout({ style: `spacing: ${SIDE_GAP}px;` });
        this._calendarBox = new St.BoxLayout({ vertical: true });
        body.add_actor(this._calendarBox);

        // 右邊：時間過了多少、世界時間
        const side = new St.BoxLayout({ vertical: true, x_expand: true, style: "spacing: 6px;" });
        side.add_actor(this._label("過了多少", 12, INK_2));
        this._progress = ["今天", "這週", "這個月", "今年"].map(name => {
            const row = new St.BoxLayout({ vertical: true, style: "spacing: 3px; padding-bottom: 4px;" });
            const head = new St.BoxLayout();
            head.add_actor(this._label(name, 13, INK, ""));
            const value = this._label(" ", 13, INK_2, "min-width: 64px; text-align: right;");     // 不給最小寬度會被擠到看不見
            head.add(value, { expand: true, x_fill: false, x_align: St.Align.END });
            row.add_actor(head);
            const track = new St.Widget({ style: `height: ${BAR_HEIGHT}px; border-radius: ${BAR_HEIGHT / 2}px; background-color: ${LINE};`, layout_manager: new Clutter.BinLayout() });
            const fill = new St.Widget({ x_expand: true, x_align: Clutter.ActorAlign.START, style: `height: ${BAR_HEIGHT}px; border-radius: ${BAR_HEIGHT / 2}px; background-color: ${ACCENT};` });
            track.add_actor(fill);
            row.add_actor(this._tag(track, "box", null));
            side.add_actor(row);
            return { value, fill, track };
        });
        side.add_actor(this._label("世界時間", 12, INK_2, "padding-top: 8px;"));
        this._world = WORLD.map(([name, zone]) => {
            const row = new St.BoxLayout();
            row.add_actor(this._label(name, 13));
            const value = this._label(" ", 13, INK, "min-width: 90px; text-align: right;");     // 不給最小寬度會被擠到看不見
            row.add(value, { expand: true, x_fill: false, x_align: St.Align.END });
            side.add_actor(row);
            return { zone: GLib.TimeZone.new_identifier(zone) || GLib.TimeZone.new_utc(), value };
        });
        body.add_actor(side);
        this._pageBox.add_actor(body);
        this._eventsBox = new St.BoxLayout({ vertical: true, style: `spacing: 2px; padding-top: 12px; border-top: 1px solid ${LINE};` });
        this._pageBox.add_actor(this._eventsBox);
        this._refreshCalendar();
    }

    // ---- 月曆翻頁和事項 ----

    _dayKey(year, month, day) {
        return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }

    // 重畫月曆和事項；放大頁的高度會變，底色跟著調整
    _refreshCalendar() {
        if (!this._calendarBox) return;
        this._calendarBox.destroy_all_children();
        this._calendarBox.add_actor(this._calendar(GLib.DateTime.new_now_local()));
        for (const [box, fill] of [[this._eventsBox, "_fillEvents"], [this._whenBox, "_fillWhen"]]) {
            if (!box) continue;
            box.destroy_all_children();
            this[fill]();
        }
        this._fitPage();
    }

    _page(step) {
        this._stopEditing(true);
        const view = this._view;
        let month = view.month + step, year = view.year;
        if (step === 0) [year, month] = [GLib.DateTime.new_now_local().get_year(), GLib.DateTime.new_now_local().get_month()];
        while (month < 1) [year, month] = [year - 1, month + 12];
        while (month > 12) [year, month] = [year + 1, month - 12];
        this._view = { year, month };
        if (step === 0 && !this._picking) this._selected = GLib.DateTime.new_now_local().format("%Y-%m-%d");
        this._refreshCalendar();
    }

    _select(key) {
        this._stopEditing(true);
        this._selected = key;
        if (this._picking) this._goals.setWhen(this._picking, key, this._picking.time);
        else this._refreshCalendar();
    }

    _button(child, style, callback) {
        const button = new St.Button({ child, style, reactive: true, can_focus: false, track_hover: true });
        // 等這次點擊處理完再重畫，按鈕不會在自己的事件裡被刪掉
        button.connect("clicked", () => GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            callback();
            return GLib.SOURCE_REMOVE;
        }));
        return button;
    }

    _loadEvents() {
        this._events = {};
        try {
            if (!GLib.file_test(EVENTS_PATH, GLib.FileTest.EXISTS)) return;
            const [, bytes] = GLib.file_get_contents(EVENTS_PATH);
            const data = JSON.parse(new TextDecoder().decode(bytes));
            for (const [key, items] of Object.entries(data))
                if (/^\d{4}-\d{2}-\d{2}$/.test(key) && Array.isArray(items)) {
                    const texts = items.filter(text => typeof text === "string" && text.trim());
                    if (texts.length) this._events[key] = texts;
                }
        } catch (e) {
            global.logError(e);
            this._eventsBroken = true;      // 讀不到就不存，不要蓋掉原本的內容
        }
    }

    _saveEvents() {
        this._smallDirty = true;
        if (this._eventsBroken) {
            Main.notify("桌面時鐘", "事項檔讀不到，這次的改動沒有存。");
            return;
        }
        const data = {};
        for (const key of Object.keys(this._events).sort()) if (this._events[key].length) data[key] = this._events[key];
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(EVENTS_PATH), 0o700);
            GLib.file_set_contents(EVENTS_PATH, JSON.stringify(data, null, 2));
        } catch (e) {
            global.logError(e);
            Main.notify("桌面時鐘", "事項存檔失敗：" + e.message);
        }
    }

    // 選到的那天：標題、事項列表、新增
    _fillEvents() {
        const box = this._eventsBox, key = this._selected;
        const [year, month, day] = key.split("-").map(Number);
        const date = GLib.DateTime.new_local(year, month, day, 12, 0, 0);
        const festival = this._festival(year, month, day);
        const head = new St.BoxLayout({ style: "padding-bottom: 4px;" });
        const today = GLib.DateTime.new_now_local();
        const diff = Math.round(date.difference(GLib.DateTime.new_local(today.get_year(), today.get_month(), today.get_day_of_month(), 12, 0, 0)) / 86400e6);
        const when = diff === 0 ? "今天" : diff === 1 ? "明天" : diff === -1 ? "昨天" : diff > 0 ? `${diff} 天後` : `${-diff} 天前`;
        head.add_actor(this._label(`${year === today.get_year() ? "" : year + "年"}${month}月${day}日 星期${WEEKDAYS[date.get_day_of_week() - 1]}`, 13, INK, "font-weight: bold;"));
        head.add_actor(this._label(`  ${when}` + (festival ? ` · ${festival[0]}` : ""), 13, festival ? (festival[1] ? HOLIDAY : FESTIVAL) : INK_2));
        const add = this._button(this._label("＋ 新增事項", 12, ACCENT), "padding: 2px 8px; border-radius: 6px;", () => this._startEditing(key, -1));
        const addGoal = this._button(this._label("＋ 新增目標", 12, ACCENT), "padding: 2px 8px; border-radius: 6px;", () => this._goals.addOn(key));
        const buttons = new St.BoxLayout();
        buttons.add_actor(addGoal);
        buttons.add_actor(add);
        head.add(buttons, { expand: true, x_fill: false, x_align: St.Align.END });
        box.add_actor(head);
        const goals = this._goals.on(key);
        for (const goal of goals) box.add_actor(this._goalRow(goal));

        const items = this._events[key] || [];
        const editing = this._editing && this._editing.key === key ? this._editing.index : null;
        items.forEach((text, index) => box.add_actor(index === editing ? this._editRow(text) : this._eventRow(key, index, text)));
        if (editing === -1) box.add_actor(this._editRow(""));
        else if (!items.length && !goals.length) box.add_actor(this._label("沒有事項，按「新增事項」寫一筆", 13, INK_2, "padding: 4px 0;"));
    }

    // 那天的目標：等級的顏色、時刻、打勾。點文字到心智圖上修改
    _goalRow(goal) {
        const row = new St.BoxLayout(), color = this._goals.color(goal), middle = { x_fill: false, y_fill: false, y_align: St.Align.MIDDLE };
        row.add(new St.Widget({ style: `width: 8px; height: 8px; border-radius: 4px; background-color: ${color}; margin-left: 6px;` }), middle);
        const text = (goal.time ? goal.time + "　" : "") + goal.text;
        const label = this._label(text, 13, goal.done ? INK_2 : INK, goal.done ? "text-decoration: line-through;" : "");
        label.clutter_text.line_wrap = true;
        label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        const open = this._button(label, "padding: 3px 6px; border-radius: 6px; text-align: left;", () => this._goals.startEditing(goal, null));
        open.x_align = St.Align.START;     // St.Button 的 x_align 是對齊內容用的
        row.add(open, { expand: true, x_fill: true });
        if (this._goals.isLate(goal)) row.add(this._label("過期", 11, "#fbb315", "padding: 0 4px;"), middle);
        row.add(this._label(goal.level, 11, color, "padding: 0 4px;"), middle);
        row.add(this._button(this._label("✓", 14, goal.done ? color : "#5a5a5a", "font-weight: bold;"), "padding: 0 8px; border-radius: 6px;", () => this._goals.toggle(goal)), middle);
        return row;
    }

    _eventRow(key, index, text) {
        const row = new St.BoxLayout();
        const label = new St.Label({ text: "• " + text, style: `font-size: 13px; color: ${INK};` });
        label.clutter_text.line_wrap = true;
        label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        // 點文字改內容，清空就刪掉
        const edit = this._button(label, "padding: 3px 6px; border-radius: 6px; text-align: left;", () => this._startEditing(key, index));
        edit.x_align = St.Align.START;     // St.Button 的 x_align 是對齊內容用的
        row.add(edit, { expand: true, x_fill: true });
        const remove = this._button(this._label("×", 15, INK_2), "padding: 0 8px; border-radius: 6px;", () => {
            this._stopEditing(true);
            this._events[key].splice(index, 1);
            if (!this._events[key].length) delete this._events[key];
            this._saveEvents();
            this._refreshCalendar();
        });
        row.add(remove, { x_fill: false, y_fill: false, y_align: St.Align.MIDDLE });
        return row;
    }

    _editRow(text) {
        const entry = new St.Entry({ text, hint_text: "寫下事項，Enter 存、Esc 取消", can_focus: true,
            style: `font-size: 13px; color: ${INK}; padding: 3px 6px; border-radius: 6px; border: 1px solid ${ACCENT}; background-color: rgba(255,255,255,0.04); selected-color: #ffffff; selection-background-color: ${ACCENT};` });
        if (entry.hint_actor) entry.hint_actor.style = `color: ${INK_2};`;
        const clutterText = entry.clutter_text;
        clutterText.activatable = true;
        clutterText.connect("activate", () => this._later(() => this._stopEditing(true)));
        clutterText.connect("key-press-event", (actor, event) => {
            this._restartIdleTimer();
            const composing = Main.inputMethod && Main.inputMethod._preeditStr;     // 選字途中的 Esc 留給輸入法
            if (event.get_key_symbol() !== Clutter.KEY_Escape || composing) return Clutter.EVENT_PROPAGATE;
            this._later(() => this._stopEditing(false));
            return Clutter.EVENT_STOP;
        });
        this._editEntry = entry;
        return entry;
    }

    _later(callback) {
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    // index 是 -1 時是新事項
    _startEditing(key, index) {
        this._stopEditing(true);
        this._goals.stopEditing();
        if (!this._eventsBox || !Main.pushModal(this.actor)) return;
        this._editing = { key, index };
        this._selected = key;
        this._draggable.inhibit = true;     // 拖曳要用來選取文字
        this._capturedId = global.stage.connect("captured-event", (stage, event) => this._onCaptured(event));
        this._refreshCalendar();
        if (!this._editEntry) {             // 理論上不會發生；放掉輸入，不要卡住整個桌面
            this._stopEditing(false);
            return;
        }
        const text = this._editEntry.clutter_text;
        text.grab_key_focus();
        text.set_cursor_position(-1);
        text.set_selection_bound(-1);
        this._restartIdleTimer();
    }

    // save 是 false 時（按 Esc）不存
    _stopEditing(save) {
        const editing = this._editing;
        if (!editing) return;
        this._editing = null;
        this._clearIdleTimer();
        global.stage.disconnect(this._capturedId);
        this._capturedId = 0;
        Main.popModal(this.actor);
        this._draggable.inhibit = global.settings.get_boolean("lock-desklets");
        const value = this._editEntry ? this._editEntry.get_text().replace(/\s+/g, " ").trim() : "";
        this._editEntry = null;
        if (save) {
            const items = this._events[editing.key] || [];
            if (editing.index === -1) {
                if (value) items.push(value);
            } else if (value) items[editing.index] = value;
            else items.splice(editing.index, 1);
            if (items.length) this._events[editing.key] = items;
            else delete this._events[editing.key];
            this._saveEvents();
        }
        if (this._calendarBox) this._refreshCalendar();
    }

    // 寫事項時點到組件外面就結束（會存）
    _onCaptured(event) {
        const type = event.type();
        if (type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.BUTTON_RELEASE) return Clutter.EVENT_PROPAGATE;
        this._restartIdleTimer();
        const [x, y] = event.get_coords();
        const [left, top] = this.actor.get_transformed_position();
        const [w, h] = this.actor.get_transformed_size();
        if (x >= left && x < left + w && y >= top && y < top + h)
            return event.get_button() === 3 ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;   // 右鍵選單會和這裡搶輸入
        if (type === Clutter.EventType.BUTTON_PRESS) this._stopEditing(true);
        return Clutter.EVENT_STOP;
    }

    _restartIdleTimer() {
        this._clearIdleTimer();
        this._idleTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, IDLE_STOP, () => {
            this._idleTimer = 0;
            this._stopEditing(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearIdleTimer() {
        if (this._idleTimer) GLib.source_remove(this._idleTimer);
        this._idleTimer = 0;
    }

    // 每秒更新的部分
    _fillDetail() {
        const now = GLib.DateTime.new_now_local();
        const parts = now.format("%Y %m %d %u %H %M %S").split(" ");
        const { showSeconds, dateStyle } = this;
        [this.showSeconds, this.dateStyle] = [false, "short"];      // 只是借用格式
        this._bigTime.clutter_text.set_markup(this._timeMarkup(parts));
        this._bigDate.set_text(this._dateText(parts));
        [this.showSeconds, this.dateStyle] = [showSeconds, dateStyle];
        this._bigSecond.clutter_text.set_markup(`<span font_features="tnum">${parts[6]}</span>`);
        this._bigYear.set_text(`${parts[0]}年`);

        const day = now.get_hour() * 3600 + now.get_minute() * 60 + now.get_second();
        const daysInMonth = GLib.Date.get_days_in_month(now.get_month(), now.get_year());
        const daysInYear = GLib.Date.is_leap_year(now.get_year()) ? 366 : 365;
        const ratios = [day / 86400, (now.get_day_of_week() - 1 + day / 86400) / 7,
            (now.get_day_of_month() - 1 + day / 86400) / daysInMonth, (now.get_day_of_year() - 1 + day / 86400) / daysInYear];
        this._progress.forEach((bar, i) => {
            bar.value.text = `${(ratios[i] * 100).toFixed(i === 0 ? 1 : i === 3 ? 2 : 1)}%`;
            bar.fill.width = Math.round(SIDE_WIDTH * ratios[i]);
        });
        const today = now.format("%Y%m%d");
        for (const row of this._world) {
            const there = now.to_timezone(row.zone), date = there.format("%Y%m%d");
            const note = date > today ? "明天 " : date < today ? "昨天 " : "";
            row.value.text = note + there.format(this.use24h ? "%H:%M" : "%p %I:%M").replace("AM", "上午").replace("PM", "下午");
        }
    }

    _calendar(now) {
        const box = new St.BoxLayout({ vertical: true, style: "spacing: 2px;" });
        const { year, month } = this._view;
        const isThisMonth = year === now.get_year() && month === now.get_month();
        // 標題列：‹ 2026年12月 回到今天 ›
        const title = new St.BoxLayout({ style: "padding-bottom: 4px;" });
        const picking = !!this._picking;        // 選時間點時多了前後一年的箭頭，要擠一點
        const arrow = (text, step) => this._button(this._label(text, 18, INK_2), `padding: 0 ${picking ? 5 : 10}px; border-radius: 6px;`, () => this._page(step));
        if (picking) title.add(arrow("«", -12), { x_fill: false, y_fill: false, y_align: St.Align.MIDDLE });
        title.add(arrow("‹", -1), { x_fill: false, y_fill: false, y_align: St.Align.MIDDLE });
        title.add(this._label(`${year}年${month}月`, 13, isThisMonth ? INK_2 : INK, "padding: 0 4px;"), { y_fill: false, y_align: St.Align.MIDDLE });
        const back = this._button(this._label("回到今天", 11, ACCENT), "padding: 1px 6px; border-radius: 6px;", () => this._page(0));
        back.opacity = isThisMonth ? 0 : 255;       // 佔著位置，標題才不會左右跳
        back.reactive = !isThisMonth;
        title.add(back, { expand: true, x_fill: false, x_align: St.Align.MIDDLE, y_fill: false, y_align: St.Align.MIDDLE });
        title.add(arrow("›", 1), { x_fill: false, y_fill: false, y_align: St.Align.MIDDLE });
        if (picking) title.add(arrow("»", 12), { x_fill: false, y_fill: false, y_align: St.Align.MIDDLE });
        box.add_actor(title);
        const cell = (text, color, extra = "") => new St.Label({
            text, x_align: Clutter.ActorAlign.CENTER,
            style: `width: ${CELL}px; height: ${CELL - 8}px; font-size: 13px; color: ${color}; text-align: center; padding-top: 6px; border-radius: ${CELL / 2}px; ${extra}`,
        });
        // 日期下面一行小字標節日
        // 有事項的日子在節日那行標一個藍點，有目標的標等級顏色的點；有節日的日子改用底色。選到的那天加框
        const day = (date, color, festival, today, key) => {
            const dots = this._dots(key), numberStyle = `font-size: 13px; color: ${color}; text-align: center;` + (today ? "font-weight: bold;" : "");
            let child;
            if (!festival && !dots.length) child = new St.Label({ text: String(date), style: numberStyle + "padding-bottom: 5px;" });     // 大部分的日子只有數字，元件越少放大時越不卡
            else {
                child = new St.BoxLayout({ vertical: true });
                child.add(new St.Label({ text: String(date), style: numberStyle }), { x_fill: true });
                if (festival) child.add(new St.Label({
                    text: festival[0],
                    style: `font-size: 9px; text-align: center; color: ${today ? "#ffffff" : festival[1] ? HOLIDAY : FESTIVAL};`,
                }), { x_fill: true });
                else {
                    const row = new St.BoxLayout({ style: "spacing: 3px; padding-top: 5px;" });
                    for (const color of dots) row.add_actor(new St.Widget({ style: `width: 5px; height: 5px; border-radius: 3px; background-color: ${today ? "#ffffff" : color};` }));
                    child.add(row, { x_fill: false, x_align: St.Align.MIDDLE });
                }
            }
            const tint = dots.length && [1, 3, 5].map(i => parseInt(dots[0].slice(i, i + 2), 16)).join(",");
            const selected = key === this._selected;
            const style = `width: ${CELL - 2}px; height: ${CELL + 4}px; border-radius: 8px; padding-top: 4px;` +
                `border: 1px solid ${selected ? (today ? "#ffffff" : ACCENT) : "transparent"};` +
                (today ? `background-color: ${ACCENT};` : tint && festival ? `background-color: rgba(${tint},0.22);` : "");
            return this._tag(this._button(child, style, () => this._select(key)), "box", "day " + key, true);
        };
        const head = new St.BoxLayout();
        for (const name of WEEKDAYS) head.add_actor(cell(name, INK_2));
        box.add_actor(head);
        const first = GLib.DateTime.new_local(year, month, 1, 0, 0, 0);
        const days = GLib.Date.get_days_in_month(month, year);
        let row = null;
        for (let i = 0, offset = first.get_day_of_week() - 1; i < offset + days; i++) {
            if (i % 7 === 0) {
                row = new St.BoxLayout();
                box.add_actor(row);
            }
            const date = i - offset + 1;
            if (date < 1) {
                row.add_actor(cell("", INK));
                continue;
            }
            const isToday = isThisMonth && date === now.get_day_of_month(), weekend = i % 7 >= 5;
            const festival = this._festival(year, month, date);
            const color = isToday ? "#ffffff" : festival && festival[1] ? HOLIDAY : weekend ? INK_2 : INK;
            row.add_actor(day(date, color, festival, isToday, this._dayKey(year, month, date)));
        }
        return box;
    }

    // 農曆的 [月份 1–12, 日, 是否閏月]，算不出來時是 null
    _lunarDate(year, month, day) {
        try {
            const parts = {};
            for (const part of lunarFormat.formatToParts(new Date(year, month - 1, day, 12)))
                parts[part.type] = part.value;
            const leap = parts.month.startsWith("閏");
            const index = LUNAR_MONTHS.indexOf(leap ? parts.month.slice(1) : parts.month);
            return index < 0 ? null : [index + 1, Number(parts.day), leap];
        } catch (e) {
            return null;
        }
    }

    // 二十四節氣在某年的日期
    _termDay(year, term) {
        const y = year % 100, [, month, c] = TERMS.find(item => item[0] === term);
        return Math.floor(y * 0.2422 + c) - Math.floor((month <= 2 ? y - 1 : y) / 4);
    }

    // 這一天的節日 [名稱, 是否放假]，沒有就是 null。放假的優先
    // 同一天會問很多次，算過就記著
    _festival(year, month, day) {
        const key = this._dayKey(year, month, day);
        if (!festivals.has(key)) festivals.set(key, this._findFestival(year, month, day));
        return festivals.get(key);
    }

    _findFestival(year, month, day) {
        const found = [];
        if (SOLAR_DAYS[`${month}-${day}`]) found.push(SOLAR_DAYS[`${month}-${day}`]);
        if (month === 4 && day === this._termDay(year, "清明")) found.push(["清明", true]);
        if (month === 12 && day === this._termDay(year, "冬至")) found.push(["冬至", false]);
        // 母親節：五月第二個星期日
        if (month === 5 && GLib.DateTime.new_local(year, 5, day, 0, 0, 0).get_day_of_week() === 7 && day > 7 && day <= 14) found.push(["母親節", false]);
        const newYear = NEW_YEAR[year];
        if (newYear) {
            const start = GLib.DateTime.new_local(year, newYear[0], newYear[1], 12, 0, 0);
            const offset = Math.round(GLib.DateTime.new_local(year, month, day, 12, 0, 0).difference(start) / 86400e6);
            const spring = { [-1]: ["除夕", true], 0: ["春節", true], 1: ["初二", true], 2: ["初三", true], 14: ["元宵", false] }[offset];
            if (spring) found.push(spring);
        }
        const lunar = this._lunarDate(year, month, day);
        if (lunar && !lunar[2] && !(newYear && lunar[0] === 1 && lunar[1] <= 15) && !(newYear && lunar[0] === 12)) {
            if (LUNAR_FESTIVALS[`${lunar[0]}-${lunar[1]}`]) found.push(LUNAR_FESTIVALS[`${lunar[0]}-${lunar[1]}`]);
            // 除夕：明天是正月初一
            const next = GLib.DateTime.new_local(year, month, day, 12, 0, 0).add_days(1);
            const tomorrow = lunar[0] === 12 && this._lunarDate(next.get_year(), next.get_month(), next.get_day_of_month());
            if (tomorrow && tomorrow[0] === 1 && tomorrow[1] === 1) found.push(["除夕", true]);
        }
        return found.find(item => item[1]) || found[0] || null;
    }

    // 今天是冬至；或 下個節日：冬至 12月22日（明天）
    _nextFestival(now) {
        for (let i = 0; i <= 120; i++) {
            const date = GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 12, 0, 0).add_days(i);
            const festival = this._festival(date.get_year(), date.get_month(), date.get_day_of_month());
            if (!festival) continue;
            const name = festival[0] === "和平" ? "和平紀念日" : festival[0] === "光復" ? "光復節" : festival[0] === "國慶" ? "國慶日" : festival[0];
            if (i === 0) return `今天是${name}` + (festival[1] ? "（放假）" : "");
            const when = i === 1 ? "明天" : `${i} 天後`;
            return `下個節日：${name} ${date.get_month()}月${date.get_day_of_month()}日（${when}）`;
        }
        return " ";
    }

    // 農曆冬月十三 · 丙午馬年
    _lunar(now) {
        try {
            const date = new Date(now.get_year(), now.get_month() - 1, now.get_day_of_month(), 12);
            const parts = {};
            for (const part of new Intl.DateTimeFormat("zh-TW-u-ca-chinese", { year: "numeric", month: "long", day: "numeric" }).formatToParts(date))
                parts[part.type] = part.value;
            const day = LUNAR_DAYS[Number(parts.day) - 1] || parts.day;
            const animal = parts.yearName ? ZODIAC[parts.yearName.slice(-1)] || "" : "";
            return `農曆${parts.month}${day}` + (parts.yearName ? ` · ${parts.yearName}${animal}年` : "");
        } catch (e) {
            return " ";
        }
    }

    // 第 52 週 · 今年第 355 天，還有 10 天
    _yearFacts(now) {
        const days = GLib.Date.is_leap_year(now.get_year()) ? 366 : 365, day = now.get_day_of_year();
        return `第 ${now.get_week_of_year()} 週 · 今年第 ${day} 天，還有 ${days - day} 天`;
    }

    // 下一個節氣：冬至 12月22日（明天）
    _nextTerm(now) {
        const today = GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 0, 0, 0);
        for (const year of [now.get_year(), now.get_year() + 1]) {
            const y = year % 100;
            for (const [name, month, c] of TERMS) {
                const day = Math.floor(y * 0.2422 + c) - Math.floor((month <= 2 ? y - 1 : y) / 4);
                const date = GLib.DateTime.new_local(year, month, day, 0, 0, 0);
                const diff = Math.round(date.difference(today) / 86400e6);
                if (diff < 0) continue;
                const when = diff === 0 ? "今天" : diff === 1 ? "明天" : `${diff} 天後`;
                return diff === 0 ? `今天是${name}` : `下個節氣：${name} ${month}月${day}日（${when}）`;
            }
        }
        return " ";
    }

    // ---- 展開和縮小，和其他組件同一套 ----

    _workArea() {
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        return global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index);
    }

    _expand() {
        const [smallW, smallH] = this._card.get_size();
        this._expanded = true;
        const now = GLib.DateTime.new_now_local();
        this._view = { year: now.get_year(), month: now.get_month() };
        this._selected = now.format("%Y-%m-%d");
        this._loadEvents();
        this._goals.load();
        this._picking = null;
        this._mapHeight = 0;
        this._detail.show();        // 要先顯示，內容的大小才量得準
        this._buildDetail();
        this._setTick();            // 換成每秒更新
        const [, , largeW, largeH] = this._detail.get_preferred_size();
        this._backdrop.style = `border-radius: 12px; border: 1px solid ${BORDER}; background-color: rgb(25, 25, 25);`;
        this._backdrop.set_size(largeW, largeH);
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
        this._animate(this._card, this._detail, [scale, from[0] - to[0], from[1] - to[1]], [1, 0, 0], () => {
            this._card.hide();
            this._smallBg.hide();
            this._goals.showBar(false);
        });
    }

    _collapse() {
        this._stopEditing(true);
        this._goals.stopEditing();
        this._card.show();
        if (this._smallDirty || this._smallMinute !== GLib.DateTime.new_now_local().format("%F %H:%M")) this._fillSmall();
        const home = this._home && this.actor.x === this._home.to[0] && this.actor.y === this._home.to[1] ? this._home.from : [this.actor.x, this.actor.y];
        const scale = 1 / this._zoom;
        this._animate(this._detail, this._card, [1, 0, 0], [scale, home[0] - this.actor.x, home[1] - this.actor.y], () => {
            this._expanded = false;
            this._detail.hide();
            this._detail.destroy_all_children();
            this._calendarBox = this._eventsBox = this._whenBox = this._pageBox = this._picking = null;
            this._backdrop.hide();
            this.actor.set_position(...home);
            this._home = null;
            this._setTick();        // 不用再每秒更新
        });
    }

    // from 和 to 是整張卡片的 [縮放, 水平位移, 垂直位移]，相對於放大後的大小和位置
    _animate(oldPage, newPage, from, to, done) {
        const actor = this.actor, opening = newPage === this._detail;
        // 小卡片跟著放大，這樣一開始和縮回的最後都和原本的畫面完全重疊
        this._card.set_scale(this._zoom, this._zoom);
        this._moving = new Clutter.Timeline({ duration: Main.animations_enabled ? MOVE + (opening ? STAGGER : 0) + 20 : 1 });
        // 小卡片可以半透明，放大後不行，所以墊一層會淡入淡出的底色
        this._backdrop.show();
        this._backdrop.set({ opacity: opening ? 0 : 255, scale_y: opening ? this._short : 1 });
        this._ease(this._backdrop, { scale_y: opening ? 1 : this._short });
        // 小卡片自己的背景大小跟著底色。底色全實的時候才換手，中途不會透出桌布
        const tall = this._backdrop.height / this._smallBg.height;
        this._smallBg.show();
        this._smallBg.set({ scale_x: this._zoom, scale_y: opening ? this._zoom : tall, opacity: opening ? 255 : 0 });
        this._ease(this._smallBg, { scale_y: opening ? tall : this._zoom });
        // 放大時底色馬上變實，縮回時最後一刻才變回半透明
        const linear = Clutter.AnimationMode.LINEAR;
        if (opening) {
            this._ease(this._backdrop, { opacity: 255 }, 0, SOLID, linear);
            this._ease(this._smallBg, { opacity: 0 }, SOLID, SOLID, linear);
        } else {
            this._ease(this._smallBg, { opacity: 255 }, MOVE - 3 * SOLID, SOLID, linear);
            this._ease(this._backdrop, { opacity: 0 }, MOVE - 2 * SOLID, 2 * SOLID, linear);
        }
        // 內容只畫在底色範圍內，底色還沒長到的地方不會先冒出元件
        const clip = () => {
            const height = this._backdrop.height * this._backdrop.scale_y;
            this._detail.set_clip(0, 0, this._backdrop.width, height);
            this._card.set_clip(0, 0, this._card.width, height / this._zoom);
        };
        clip();
        this._clipId = this._backdrop.connect("notify::scale-y", clip);
        this._move(oldPage, newPage);
        const card = ([scale, x, y]) => ({ scale_x: scale, scale_y: scale, translation_x: x, translation_y: y });
        actor.remove_all_transitions();
        actor.set(card(from));
        this._ease(actor, card(to));
        this._moving.connect("completed", () => {
            this._stopMotion();
            this._card.set_scale(1, 1);
            this._smallBg.set_scale(1, 1);
            this._smallBg.remove_all_transitions();
            this._smallBg.opacity = 255;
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
        if (this._clipId) this._backdrop.disconnect(this._clipId);
        this._clipId = 0;
        this._detail.remove_clip();
        this._card.remove_clip();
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
    // cross：兩邊長得不一樣，一起移動並交叉淡化；沒有的話直接換成新的
    _tag(actor, kind, key, cross = false) {
        actor._motion = { kind, key, cross };
        return actor;
    }

    // 頁面上所有會動的元件，和它們現在的位置（以 _stack 為準）
    _parts(page) {
        const parts = [];
        const walk = actor => {
            if (!actor.visible) return;
            const isText = actor instanceof St.Label;
            // 有底色或框線的方塊（今天那格、選到的日子、事項上面的分隔線）要整塊一起淡入淡出，不然會留在畫面上
            if (!actor._motion && !isText && !this._painted(actor)) {
                actor.get_children().forEach(walk);
                return;
            }
            const { kind, key, cross } = actor._motion || { kind: isText ? "text" : "box", key: null };
            const { x1, y1, x2, y2 } = actor.get_allocation_box(), width = x2 - x1, height = y2 - y1;
            if (!width || !height) return;
            const corner = (x, y) => actor.apply_relative_transform_to_point(this._stack, new Graphene.Point3D({ x, y, z: 0 }));
            const a = corner(0, 0), b = corner(width, height);
            const part = { actor, kind, key, cross, width, height, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
            if (kind === "text") part.font = actor.get_theme_node().get_font().get_size() * part.h / height;
            parts.push(part);
        };
        walk(page);
        return parts;
    }

    _painted(actor) {
        if (!(actor instanceof St.Widget) || actor === this._detail || actor === this._card) return false;
        const node = actor.get_theme_node();
        if (node.get_background_color().alpha > 0) return true;
        return [St.Side.TOP, St.Side.RIGHT, St.Side.BOTTOM, St.Side.LEFT]
            .some(side => node.get_border_width(side) > 0 && node.get_border_color(side).alpha > 0);
    }

    // 讓新頁的元件從舊頁相對應的位置出發，其他的由上往下依序淡入
    _move(oldPage, newPage) {
        // 上次動畫留下的變形先歸零，量到的才是原本的位置
        const rest = { translation_x: 0, translation_y: 0, scale_x: 1, scale_y: 1 };
        const reset = actor => {
            if (actor._motion) {
                actor.remove_all_transitions();
                actor.set(rest);
            }
            actor.get_children().forEach(reset);
        };
        reset(newPage);
        this._stack.get_allocation_box();       // 先排好版才有位置
        const before = this._parts(oldPage), after = this._parts(newPage);
        const opening = newPage === this._detail, find = parts => new Map(parts.filter(part => part.key).map(part => [part.key, part]));
        const oldParts = find(before), newParts = find(after);
        const bottom = Math.max(1, ...after.map(part => part.y + part.h));
        const smooth = Clutter.AnimationMode.EASE_OUT_CUBIC, linear = Clutter.AnimationMode.LINEAR;
        // 讓 part 看起來在 other 的位置要怎麼變形。文字以字級算比例，以左邊和垂直中心對齊
        const onto = (part, other) => {
            const unit = part.h / part.height;      // 小卡片本身有放大，位移要換算
            if (part.kind !== "text") return { scale_x: other.w / part.w, scale_y: other.h / part.h, translation_x: (other.x - part.x) / unit, translation_y: (other.y - part.y) / unit };
            const scale = other.font / part.font;
            return { scale_x: scale, scale_y: scale, translation_x: (other.x - part.x) / unit, translation_y: (other.y + other.h / 2 - part.y - part.h * scale / 2) / unit };
        };

        for (const part of after) {
            const { actor } = part, from = oldParts.get(part.key);
            actor.remove_all_transitions();
            if (from) {
                actor.set({ ...onto(part, from), opacity: part.cross ? 0 : 255 });
                this._ease(actor, rest);
                if (part.cross) this._ease(actor, { opacity: 255 }, 0, MOVE * 0.5, linear);
            } else if (opening) {
                // 等舊的淡掉一些再由上往下依序出現
                const wave = STAGGER * Math.min(1, Math.max(0, part.y) / bottom);
                actor.set({ ...rest, translation_y: 30, opacity: 0 });
                this._ease(actor, { ...rest, opacity: 255 }, MOVE * 0.2 + wave, MOVE * 0.8, smooth);
            } else {
                // 縮回時快到定位才出現，不然會看到放得很大的字
                actor.set({ ...rest, opacity: 0 });
                this._ease(actor, { opacity: 255 }, MOVE * 0.5, MOVE * 0.5, linear);
            }
        }
        for (const part of before) {
            const { actor } = part, to = newParts.get(part.key);
            actor.remove_all_transitions();
            if (!to) this._ease(actor, { opacity: 0 }, 0, MOVE / 3, linear);
            else if (!to.cross) actor.opacity = 0;
            else {
                this._ease(actor, onto(part, to));
                this._ease(actor, { opacity: 0 }, MOVE * 0.15, MOVE * 0.45, linear);
            }
        }
    }

    on_desklet_removed() {
        this._stopEditing(true);
        this._goals.destroy();
        this._stopMotion();
        if (this._home) this.actor.set_position(...this._home.from);
        if (this._clockId) this._clock.disconnect(this._clockId);
        this._clockId = 0;
        // 重新載入時，新組件會比這裡先登記好設定；finalize 會把它一起刪掉，所以要放回去
        const registered = Main.settingsManager.uuids[this.metadata.uuid];
        const current = registered[this.settings.instanceId];
        this.settings.finalize();
        if (current !== this.settings) registered[this.settings.instanceId] = current;
    }
}

function main(metadata, deskletId) {
    return new DeskClock(metadata, deskletId);
}

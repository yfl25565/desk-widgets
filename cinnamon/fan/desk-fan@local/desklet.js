const ByteArray = imports.byteArray;
const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Desklet = imports.ui.desklet;
const DeskletManager = imports.ui.deskletManager;
const Settings = imports.ui.settings;

const FAN = "/proc/acpi/ibm/fan";
const HELPER = "/usr/local/libexec/desk-fan";
const WIDTH = 270;
const PADDING = 14;
const GRID = 10;            // 組件寬高進位到這個的倍數，方便排版
const READ_INTERVAL = 2;    // 幾秒讀一次轉速和溫度
const KEEP_ALIVE = 60;      // 手動檔位每幾秒重送一次；超過 120 秒沒送，韌體會改回自動
const INK = "#efefef";
const INK_2 = "#9c9c9c";
const ACCENT = "#338ced";
const ALERT = "#fbb315";
const LEVELS = [["auto", "自動"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"], ["6", "6"], ["7", "7"], ["full-speed", "全速"]];

function read(path) {
    try {
        return ByteArray.toString(GLib.file_get_contents(path)[1]);
    } catch (e) {
        return "";
    }
}

// CPU 的溫度感測器：coretemp 的 Package，沒有的話用第一個
function findSensor() {
    const base = "/sys/class/hwmon";
    let found = null;
    try {
        const list = Gio.File.new_for_path(base).enumerate_children("standard::name", 0, null);
        let info;
        while ((info = list.next_file(null))) {
            const dir = `${base}/${info.get_name()}`;
            if (read(`${dir}/name`).trim() !== "coretemp") continue;
            for (let i = 1; i < 10; i++) {
                if (!GLib.file_test(`${dir}/temp${i}_input`, GLib.FileTest.EXISTS)) continue;
                if (!found || read(`${dir}/temp${i}_label`).startsWith("Package")) found = `${dir}/temp${i}_input`;
                if (read(`${dir}/temp${i}_label`).startsWith("Package")) return found;
            }
        }
    } catch (e) {
        global.logError(e);
    }
    return found;
}

class DeskFan extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._timer = 0;
        this._keepTimer = 0;
        this._chosen = null;        // 手動選的檔位，自動時是 null
        this._busy = false;
        this._note = null;          // [文字, 是否警示]
        this._buttons = [];
        this._sensor = findSensor();

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        this.settings.bind("hot", "hot");
        this.settings.bind("opacity", "opacity", () => this._build());

        this.setHeader("風扇");
        this._box = new St.BoxLayout({ vertical: true });
        this.setContent(this._box);
    }

    on_desklet_added_to_desktop() {
        // Cinnamon 重新載入後不會馬上接收點擊，要主動請它更新
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            DeskletManager.mouseTrackEnabled = -1;
            DeskletManager.checkMouseTracking();
            return GLib.SOURCE_REMOVE;
        });
        this._build();
        // 重新載入前選的手動檔位繼續維持
        const fan = this._readFan();
        if (fan && fan.control && /^[1-7]$|^full-speed$|^disengaged$/.test(fan.level)) {
            this._chosen = fan.level === "disengaged" ? "full-speed" : fan.level;
            this._keepAlive();
        }
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, READ_INTERVAL, () => {
            this._update();
            return GLib.SOURCE_CONTINUE;
        });
    }

    on_desklet_removed() {
        this._removed = true;
        for (const name of ["_timer", "_keepTimer"]) if (this[name]) GLib.source_remove(this[name]);
        // 不在這裡改回自動：重新載入時會閃一下。看門狗會在兩分鐘內改回去
        this.settings.finalize();
    }

    // ---- 風扇 ----

    // {speed, level, control}：control 是有沒有開啟風扇控制
    _readFan() {
        const text = read(FAN), field = name => (text.match(new RegExp(`^${name}:\\s*(.+)$`, "m")) || [])[1];
        if (!text) return null;
        return { speed: Number(field("speed")) || 0, level: (field("level") || "").trim(), control: /^commands:/m.test(text) };
    }

    _set(level) {
        if (this._busy) return;
        this._busy = true;
        let proc;
        try {
            proc = Gio.Subprocess.new(["pkexec", HELPER, level], Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            this._busy = false;
            this._fail("無法執行 pkexec");
            return;
        }
        proc.communicate_utf8_async(null, null, (p, result) => {
            this._busy = false;
            if (this._removed) return;
            let error = "";
            try {
                error = p.communicate_utf8_finish(result)[2] || "";
            } catch (e) {
                error = e.message;
            }
            if (p.get_successful()) {
                this._chosen = level === "auto" ? null : level;
                this._note = null;
                this._keepAlive();
            } else {
                // 126 是使用者取消授權，127 是沒有授權
                const status = p.get_exit_status();
                this._fail(status === 126 || status === 127 ? "沒有切換權限，請執行 sudo shared/fan/setup.sh" : error.trim() || "切換失敗");
            }
            this._update();
        });
    }

    _fail(text) {
        global.logError("desk-fan: " + text);
        this._note = [text, true];
        this._update();
    }

    // 手動檔位要定期重送，看門狗才不會把它改回自動
    _keepAlive() {
        if (this._keepTimer) GLib.source_remove(this._keepTimer);
        this._keepTimer = 0;
        if (!this._chosen) return;
        this._keepTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, KEEP_ALIVE, () => {
            this._keepTimer = 0;
            if (this._chosen) this._set(this._chosen);
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- 畫面 ----

    _label(text, size, color = INK, extra = "") {
        return new St.Label({ text, y_align: Clutter.ActorAlign.CENTER, style: `font-size: ${size}px; color: ${color}; ${extra}` });
    }

    _build() {
        if (!this._box.get_stage()) return;
        this._box.destroy_all_children();
        const inner = Math.ceil((WIDTH + 2 * PADDING) / GRID) * GRID - 2 * PADDING;
        const setStyle = (top, bottom) => {
            this._box.style = `padding: ${top}px ${PADDING}px ${bottom}px; border-radius: 12px; width: ${inner}px;` +
                `background-color: rgba(25, 25, 25, ${this.opacity});`;
        };
        setStyle(PADDING, PADDING);

        const title = new St.BoxLayout();
        title.add(this._label("風扇", 14, INK, "font-weight: bold;"), { expand: true, x_fill: false, x_align: St.Align.START });
        this._speed = this._label(" ", 14, INK, "font-weight: bold;");
        title.add(this._speed, { x_align: St.Align.END });
        this._box.add_actor(title);
        this._status = this._label(" ", 11, INK_2, "margin-top: 4px;");
        this._box.add_actor(this._status);

        // 檔位按鈕，平均分配寬度
        const row = new St.BoxLayout({ style: "margin-top: 10px;" });
        const gap = 4, width = Math.floor((inner - gap * (LEVELS.length - 1)) / LEVELS.length);
        this._buttons = LEVELS.map(([level, text], i) => {
            const button = new St.Bin({ reactive: true, track_hover: true, child: this._label(text, 12, INK, "font-weight: bold;"),
                x_align: St.Align.MIDDLE, y_align: St.Align.MIDDLE });
            button._level = level;
            button._paint = () => {
                const on = this._shownLevel() === level;
                const background = on ? ACCENT : button.hover ? "#3a3a3a" : "#2a2a2a";
                button.style = `width: ${width}px; height: 28px; border-radius: 6px;` +
                    `margin-left: ${i ? gap : 0}px; background-color: ${background};`;
                button.child.style = `font-size: ${text.length > 1 ? 11 : 12}px; color: ${on || button.hover ? INK : INK_2}; font-weight: bold;`;
            };
            button.connect("notify::hover", button._paint);
            row.add_actor(button);
            return button;
        });
        this._box.add_actor(row);
        this._message = this._label(" ", 11, ALERT, "margin-top: 8px;");
        this._message.clutter_text.line_wrap = true;
        this._box.add_actor(this._message);
        this._update();

        // 高度進位到 GRID 的倍數，多出來的平均加在上下
        const [, height] = this._box.get_preferred_height(-1);
        const extra = Math.ceil(height / GRID) * GRID - height, top = Math.floor(extra / 2);
        setStyle(PADDING + top, PADDING + extra - top);
    }

    // 目前的檔位；手動選的優先，韌體報的 "disengaged" 等等算成全速
    _shownLevel() {
        const fan = this._fan;
        if (!fan) return null;
        if (fan.level === "auto") return "auto";
        if (/^[0-7]$/.test(fan.level)) return fan.level;
        return "full-speed";
    }

    _update() {
        if (this._removed || !this._speed) return;
        const fan = this._fan = this._readFan();
        const temp = this._sensor ? Number(read(this._sensor)) / 1000 : null;

        // 手動時太熱就改回自動，交給韌體處理
        if (fan && fan.control && this._chosen && temp !== null && temp >= this.hot && !this._busy) {
            this._chosen = null;
            this._set("auto");
            this._note = [`CPU ${Math.round(temp)}°C 太熱，已改回自動`, true];
        }

        this._speed.text = fan ? `${fan.speed} RPM` : "—";
        const name = (LEVELS.find(([level]) => level === this._shownLevel()) || [, fan ? fan.level : "—"])[1];
        const parts = [];
        if (temp !== null) parts.push(`CPU ${Math.round(temp)}°C`);
        parts.push(name === "自動" || name === "全速" || name === "—" ? name : `${name} 檔`);
        this._status.text = parts.join(" · ");
        for (const button of this._buttons) button._paint();

        let note = this._note;
        if (!fan) note = ["這台電腦沒有 ThinkPad 的風扇介面", true];
        else if (!fan.control) note = ["風扇控制還沒開啟，請執行 sudo shared/fan/setup.sh", true];
        this._message.text = note ? note[0] : " ";     // 留著這一行，大小才不會跳動
    }

    on_desklet_clicked(event) {
        if (event.get_button() !== 1) return;
        const [x, y] = event.get_coords();
        const hit = this._buttons.find(button => {
            const [left, top] = button.get_transformed_position(), [width, height] = button.get_transformed_size();
            return x >= left && x < left + width && y >= top && y < top + height;
        });
        if (!hit) return;
        if (!this._fan || !this._fan.control) {
            this._update();
            return;
        }
        this._set(hit._level);
    }
}

function main(metadata, deskletId) {
    return new DeskFan(metadata, deskletId);
}

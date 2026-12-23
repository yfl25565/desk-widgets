// 系統狀態：Cinnamon 版 desk-system-desklet 的 GNOME Shell 版本。
// 卡片放在桌布那一層（所有視窗下面），點一下放大、再點一下縮回，可以拖曳。

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const WIDTH = 270;
const PADDING = 14;
const ZOOM = 2;         // 點一下放大幾倍
const GRID = 10;        // 卡片寬高進位到這個的倍數，方便排版
const POINTS = 60;      // 曲線上有幾個點
const ROWS = 5;         // 程式排行列幾個，和 procs.py 一致
const DISK_INTERVAL = 30;   // 磁碟空間幾秒查一次
const BATTERY_INTERVAL = 5; // 電池幾秒查一次
const BATTERY_LOW = 20;     // 剩多少 % 時提醒
const CHARGE_HOURS = 6;      // 電量曲線最多畫幾小時
const CHARGE_HEIGHT = 100;   // 放大後，電量曲線那一段多高
const SIDE = 300;           // 放大後，右邊溫度和網路那一欄多寬
const MOVE = 450;       // 元件移動的動畫長度（毫秒）
const STAGGER = 220;    // 依序出現的元件，最後一個比第一個晚多久（毫秒）
const MARGIN = 40;      // 第一次放上桌面時，離工作區左上角多遠
const INK = '#efefef';
const INK_2 = '#9c9c9c';
const LINE = '#383838';
const ALERT = '#fbb315';        // 只用於警示
// 填色與同色系的暗色軌道
const CPU = ['#338ced', '#1d3350'];
const MEMORY = ['#9887ef', '#2e2a45'];
const HEAT = ['#e0703a', '#4a2a1a'];
const NETWORK = ['#00a888', '#0d4036'];
const BATTERY = ['#d55181', '#47202f'];
const DISK = ['#9c9c9c', '#333333'];

const decoder = new TextDecoder();

function read(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? decoder.decode(bytes) : '';
    } catch {
        return '';
    }
}

function list(path) {
    const names = [];
    try {
        const dir = GLib.Dir.open(path, 0);
        for (let name; (name = dir.read_name());)
            names.push(name);
        dir.close();
    } catch {
        // 沒有這個資料夾
    }
    return names;
}

// 1234567 -> "1.2 MB"
function formatBytes(n, base = 1000) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= base && i < units.length - 1) {
        n /= base;
        i++;
    }
    return `${i >= 2 && n < 100 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

function formatDuration(seconds) {
    const minutes = Math.floor(seconds / 60);
    const d = Math.floor(minutes / 1440), h = Math.floor(minutes % 1440 / 60), m = minutes % 60;
    if (d)
        return `${d} 天 ${h} 小時`;
    if (h)
        return `${h} 小時 ${m} 分`;
    return `${m} 分`;
}

// 量過大小的文字換內容後，寬度會停在舊的長度，要另外請它重新排版
function setText(label, text) {
    if (label.get_text() === text)
        return;
    label.set_text(text);
    label.clutter_text.queue_relayout();
}

// "#rrggbb" -> [r, g, b]，0 到 1
function rgb(color) {
    const n = parseInt(color.slice(1), 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

// 直的 St.BoxLayout（GNOME 51 拿掉了 vertical 屬性）
function vbox(params = {}) {
    return new St.BoxLayout({...params, orientation: Clutter.Orientation.VERTICAL});
}

// 找 CPU 的溫度感測器。各種電腦的名稱不一樣，由最準的開始找
function findSensor() {
    const root = '/sys/class/hwmon', chips = {};
    for (const dir of list(root))
        chips[read(`${root}/${dir}/name`).trim()] = `${root}/${dir}`;
    const wanted = {coretemp: /^Package/, k10temp: /^T(die|ctl)/, zenpower: /^T(die|ctl)/, thinkpad: /^CPU/, cpu_thermal: /./, acpitz: /./};
    for (const chip in wanted) {
        if (!chips[chip])
            continue;
        const files = list(chips[chip]).filter(name => /^temp\d+_input$/.test(name)).sort();
        const match = files.find(name => wanted[chip].test(read(`${chips[chip]}/${name.replace('input', 'label')}`).trim()));
        const file = match || files[0];
        if (file && Number(read(`${chips[chip]}/${file}`)) > 0)
            return `${chips[chip]}/${file}`;
    }
    return null;
}

// 所有溫度感測器：[名稱, °C]，CPU 排前面
const SENSOR_NAMES = {coretemp: 'CPU', k10temp: 'CPU', zenpower: 'CPU', acpitz: '主機板（ACPI）', nvme: 'SSD',
    thinkpad: 'ThinkPad 控制器', amdgpu: '顯示卡', nouveau: '顯示卡', radeon: '顯示卡'};
function readTemperatures() {
    const found = [];
    for (const dir of list('/sys/class/hwmon')) {
        const path = `/sys/class/hwmon/${dir}`, device = read(`${path}/name`).trim();
        let group = SENSOR_NAMES[device] || device;
        if (device.startsWith('pch_'))
            group = '晶片組';
        else if (device.startsWith('iwlwifi'))
            group = 'Wi-Fi 網卡';
        for (const file of list(path)) {
            const match = file.match(/^temp(\d+)_input$/);
            if (!match)
                continue;
            const celsius = Number(read(`${path}/${file}`)) / 1000;
            if (!(celsius > 0))
                continue;       // 讀不到或沒有接的
            let label = read(`${path}/temp${match[1]}_label`).trim()
                .replace(/^Package id \d+$/, '整體').replace(/^Core (\d+)$/, '核心 $1').replace(/^Sensor (\d+)$/, '感測器 $1')
                .replace(/^Composite$/, '整體').replace(/^Tctl$/, '整體');
            if (group === label)
                label = '';
            // 排序：CPU 先，同一組裡「整體」先
            found.push([label ? `${group} · ${label}` : group, celsius, [group === 'CPU' ? 0 : 1, group, label === '整體' ? 0 : 1, label]]);
        }
    }
    const compare = (a, b) => a[0] - b[0] || a[1].localeCompare(b[1]) || a[2] - b[2] || a[3].localeCompare(b[3], undefined, {numeric: true});
    return found.sort((a, b) => compare(a[2], b[2])).map(([name, celsius]) => [name, celsius]);
}

const isWireless = name => GLib.file_test(`/sys/class/net/${name}/wireless`, GLib.FileTest.EXISTS);
const isPhysical = name => GLib.file_test(`/sys/class/net/${name}/device`, GLib.FileTest.EXISTS);

function linkName(name) {
    if (isWireless(name))
        return `Wi-Fi（${name}）`;
    if (isPhysical(name))
        return `有線網路（${name}）`;
    if (/^(tailscale|wg|tun|tap|ppp|zt)/.test(name))
        return `VPN（${name}）`;
    if (/^(docker|br-|virbr|veth|vmnet|vboxnet)/.test(name))
        return `虛擬網路（${name}）`;
    return name;
}

const linkOrder = name => isWireless(name) ? 0 : isPhysical(name) ? 1 : 2;

function linkState(name) {
    const state = read(`/sys/class/net/${name}/operstate`).trim();
    return state === 'up' ? '已連線' : state === 'down' ? '未連線' : '使用中';
}

// 各核心目前頻率的檔案。核心很多時平均挑 8 個，讀取才不會拖慢桌面
function findClocks() {
    const root = '/sys/devices/system/cpu';
    const files = list(root).filter(name => /^cpu\d+$/.test(name)).sort((a, b) => a.slice(3) - b.slice(3))
        .map(name => `${root}/${name}/cpufreq/scaling_cur_freq`).filter(path => Number(read(path)) > 0);
    const step = Math.max(1, files.length / 8);
    return files.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step));
}

// 電腦本身的電池，不含滑鼠之類的周邊
function findBatteries() {
    const root = '/sys/class/power_supply';
    return list(root).map(name => `${root}/${name}`).filter(path =>
        read(`${path}/type`).trim() === 'Battery' && read(`${path}/scope`).trim() !== 'Device');
}

class SystemCard {
    constructor(extension) {
        this._extension = extension;
        this._settings = extension.getSettings();
        this._timer = 0;
        this._history = [];     // 最近幾次的 {cpu, memory, heat, down, up}
        this._now = {};         // 最新的數字
        this._last = null;      // 上一次的累計值，用來算速度
        this._disk = null;
        this._diskAt = 0;
        this._sensor = findSensor();
        this._clocks = findClocks();
        this._batteries = findBatteries();
        this._battery = null;
        this._batteryAt = 0;
        this._watts = [];       // 最近幾次的功率，平均後才拿來估時間
        this._charge = [];      // 電量紀錄，由舊到新的 [時間（秒）, %]
        this._proc = null;      // 放大時才執行的 procs.py
        this._programs = null;  // 它最新的結果
        this._links = {};       // 每張網路卡的 {down, up, received, sent}
        this._zoom = 1;         // 正在畫的內容要放大幾倍
        this._small = [0, 0];   // 縮回時的 [寬, 高]
        this._expanded = false;
        this._timeline = null;  // 元件正在移動時的計時器
        this._closing = false;  // 正在縮回
        this._home = null;      // 放大時為了不超出螢幕而移動前的位置
        this._views = {};       // 兩頁各自要更新的元件
        this._press = null;     // 按下滑鼠時的位置，用來分辨點擊和拖曳
        this._grab = null;

        this.actor = new St.Widget({reactive: true, layout_manager: new Clutter.BinLayout()});
        this._stack = new St.Widget({layout_manager: new Clutter.FixedLayout()});
        this._backdrop = new St.Widget({visible: false});
        this._frame = vbox();                                   // 小卡片
        this._detail = new St.BoxLayout({visible: false});      // 放大頁：左邊是原本的內容，右邊是溫度和網路
        for (const layer of [this._backdrop, this._frame, this._detail])
            this._stack.add_child(layer);
        this.actor.add_child(this._stack);
        this.actor.connect('button-press-event', (actor, event) => this._onPress(event));
        this.actor.connect('motion-event', (actor, event) => this._onMotion(event));
        this.actor.connect('button-release-event', (actor, event) => this._onRelease(event));

        // 放在桌布那一層：所有視窗下面、桌布上面
        Main.layoutManager._backgroundGroup.add_child(this.actor);
        this._place();
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._place());

        this._settingIds = [
            this._settings.connect('changed::interval', () => this._restart()),
            this._settings.connect('changed::hot', () => this._update()),
            this._settings.connect('changed::scale', () => this._build()),
            this._settings.connect('changed::opacity', () => this._build()),
        ];
        this._build();
        this._readCharge();
        this._restart();
    }

    get interval() {
        return this._settings.get_int('interval');
    }

    get hot() {
        return this._settings.get_int('hot');
    }

    get scale() {
        return this._settings.get_double('scale');
    }

    get opacity() {
        return this._settings.get_double('opacity');
    }

    destroy() {
        this._removed = true;
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this._endDrag();
        this._stopMotion();
        this._stopPrograms();
        this.actor.remove_all_transitions();
        this._goHome();
        Main.layoutManager.disconnect(this._monitorsId);
        for (const id of this._settingIds)
            this._settings.disconnect(id);
        this.actor.destroy();
        this._settings = null;
    }

    // ---- 位置和滑鼠 ----

    // 放到記住的位置；第一次或螢幕變了放不下時，放回工作區裡
    _place() {
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        let [x, y] = this._settings.get_value('position').deepUnpack();
        if (x < 0 || y < 0)
            [x, y] = [area.x + MARGIN, area.y + MARGIN];
        const monitors = Main.layoutManager.monitors;
        const visible = monitors.some(m => x >= m.x && y >= m.y && x < m.x + m.width - 40 && y < m.y + m.height - 40);
        if (!visible)
            [x, y] = [area.x + MARGIN, area.y + MARGIN];
        this.actor.set_position(x, y);
    }

    _savePosition() {
        if (!this._settings)
            return;
        const [x, y] = this._isAtHomeShift() ? this._home.from : [this.actor.x, this.actor.y];
        this._settings.set_value('position', new GLib.Variant('ai', [Math.round(x), Math.round(y)]));
    }

    _onPress(event) {
        const button = event.get_button();
        if (button !== 1 && button !== 3)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        this._press = {button, x, y, from: [this.actor.x, this.actor.y], dragging: false};
        // 抓住滑鼠，拖到卡片外面也收得到移動
        this._grab = global.stage.grab(this.actor);
        return Clutter.EVENT_STOP;      // 也不讓桌布的右鍵選單跳出來
    }

    _onMotion(event) {
        const press = this._press;
        if (!press || press.button !== 1 || this._timeline)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        if (!press.dragging && Math.hypot(x - press.x, y - press.y) < St.Settings.get().drag_threshold)
            return Clutter.EVENT_STOP;
        press.dragging = true;
        this.actor.set_position(Math.round(press.from[0] + x - press.x), Math.round(press.from[1] + y - press.y));
        return Clutter.EVENT_STOP;
    }

    _onRelease(event) {
        const press = this._press;
        if (!press || event.get_button() !== press.button)
            return Clutter.EVENT_PROPAGATE;
        this._endDrag();
        if (press.dragging) {
            this._home = null;      // 放大期間被拖走的話就留在新位置
            this._savePosition();
        } else if (press.button === 3) {
            this._extension.openPreferences();
        } else if (!this._timeline) {
            if (this._expanded)
                this._collapse();
            else
                this._expand();
        }
        return Clutter.EVENT_STOP;
    }

    _endDrag() {
        this._press = null;
        if (this._grab)
            this._grab.dismiss();
        this._grab = null;
    }

    // ---- 資料 ----

    _restart() {
        if (this._removed)
            return;
        if (this._timer)
            GLib.source_remove(this._timer);
        this._history = [];     // 間隔變了，舊的點就對不上時間
        this._sample();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this.interval, () => {
            this._sample();
            return GLib.SOURCE_CONTINUE;
        });
        if (this._proc)
            this._startPrograms();
    }

    _sample() {
        const now = this._now, time = GLib.get_monotonic_time() / 1e6;
        const cpu = read('/proc/stat').split('\n', 1)[0].trim().split(/\s+/).slice(1, 9).map(Number);
        const counters = {time, busy: 0, all: cpu.reduce((sum, n) => sum + n, 0), down: 0, up: 0};
        counters.busy = counters.all - cpu[3] - cpu[4];     // 扣掉閒置和等硬碟

        // 總網速只算真的網路卡，VPN 和虛擬網路的流量最後也會經過它們
        counters.links = {};
        for (const line of read('/proc/net/dev').split('\n').slice(2)) {
            const [rawName, rest] = line.split(':'), name = rawName.trim();
            if (!rest || name === 'lo')
                continue;
            const fields = rest.trim().split(/\s+/).map(Number);
            counters.links[name] = [fields[0], fields[8]];
            if (!GLib.file_test(`/sys/class/net/${name}/device`, GLib.FileTest.EXISTS))
                continue;
            counters.down += fields[0];
            counters.up += fields[8];
        }

        const memory = {};
        for (const match of read('/proc/meminfo').matchAll(/^(\w+):\s+(\d+)/gm))
            memory[match[1]] = match[2] * 1024;
        now.total = memory.MemTotal || 1;
        now.used = now.total - (memory.MemAvailable || 0);
        now.memory = now.used / now.total * 100;
        now.swap = (memory.SwapTotal || 0) - (memory.SwapFree || 0);
        now.heat = this._sensor ? Number(read(this._sensor)) / 1000 || null : null;
        // 停用的核心讀不到，不算
        const clocks = this._clocks.map(path => Number(read(path)) / 1e6).filter(ghz => ghz > 0);
        now.ghz = clocks.length ? clocks.reduce((sum, n) => sum + n, 0) / clocks.length : null;
        now.uptime = parseFloat(read('/proc/uptime'));

        const last = this._last;
        this._last = counters;
        if (last && time > last.time && counters.all > last.all) {
            now.cpu = Math.max(0, Math.min(100, (counters.busy - last.busy) / (counters.all - last.all) * 100));
            // 網路卡拔掉時累計值會變小
            now.down = Math.max(0, counters.down - last.down) / (time - last.time);
            now.up = Math.max(0, counters.up - last.up) / (time - last.time);
            const seconds = time - last.time, links = {};
            for (const [name, [received, sent]] of Object.entries(counters.links)) {
                const old = last.links && last.links[name];
                links[name] = {
                    received, sent,
                    down: old ? Math.max(0, received - old[0]) / seconds : 0,
                    up: old ? Math.max(0, sent - old[1]) / seconds : 0,
                };
            }
            this._links = links;
            this._history.push({cpu: now.cpu, memory: now.memory, heat: now.heat, down: now.down, up: now.up});
            if (this._history.length > POINTS)
                this._history.shift();
        }
        if (this._batteries.length && (time - this._batteryAt >= BATTERY_INTERVAL || !this._battery))
            this._readBattery(time);
        if (time - this._diskAt >= DISK_INTERVAL || !this._disk)
            this._readDisk(time);
        this._update();
    }

    // 電池要向硬體問，一次約 10 毫秒，所以在背景讀，桌面才不會頓
    _readBattery(time) {
        this._batteryAt = time;
        const files = this._batteries.flatMap(path => [`${path}/uevent`, `${path}/charge_control_end_threshold`]);
        const texts = [];
        let waiting = files.length;
        files.forEach((path, i) => Gio.File.new_for_path(path).load_contents_async(null, (file, result) => {
            try {
                texts[i] = decoder.decode(file.load_contents_finish(result)[1]);
            } catch {
                texts[i] = '';      // 不是每台電腦都能設充電上限
            }
            if (--waiting || this._removed)
                return;
            this._setBattery(this._batteries.map((_, n) => [texts[2 * n], texts[2 * n + 1]]));
            this._update();
        }));
    }

    _setBattery(batteries) {
        const sum = {now: 0, full: 0, design: 0, watts: 0};
        let status = '', limit = 100;
        for (const [text, threshold] of batteries) {
            const values = {};
            for (const match of text.matchAll(/^POWER_SUPPLY_(\w+)=(.*)$/gm))
                values[match[1]] = match[2];
            const number = name => Math.abs(Number(values[name])) || 0;
            // 有的電池回報能量（µWh），有的回報電量（µAh），後者乘上電壓就一樣了
            const energy = !!number('ENERGY_FULL'), volts = energy ? 1 : number('VOLTAGE_NOW') / 1e6;
            const unit = energy ? 'ENERGY' : 'CHARGE';
            sum.now += number(`${unit}_NOW`) * volts / 1e6;
            sum.full += number(`${unit}_FULL`) * volts / 1e6;
            sum.design += number(`${unit}_FULL_DESIGN`) * volts / 1e6;
            sum.watts += number(energy ? 'POWER_NOW' : 'CURRENT_NOW') * volts / 1e6;
            const state = values.STATUS || '';
            if (!status || state === 'Charging' || state === 'Discharging')
                status = state;
            limit = Number(threshold) || 100;
        }
        if (!sum.full)
            return;
        if (!this._battery || this._battery.status !== status)
            this._watts = [];
        this._watts.push(sum.watts);
        if (this._watts.length > 12)
            this._watts.shift();
        const watts = this._watts.reduce((total, n) => total + n, 0) / this._watts.length;
        const left = status === 'Charging' ? sum.full * limit / 100 - sum.now : sum.now;
        const percent = Math.min(100, sum.now / sum.full * 100);
        this._battery = {
            status, limit, watts,
            percent,
            health: sum.design ? Math.min(100, sum.full / sum.design * 100) : null,
            seconds: watts > 0.1 && left > 0 ? left / watts * 3600 : null,
        };
        const time = Date.now() / 1000, charge = this._charge;
        if (!charge.length || time - charge[charge.length - 1][0] >= 60)
            charge.push([time, percent]);
        while (charge.length > 1 && charge[1][0] < time - CHARGE_HOURS * 3600)
            charge.shift();
    }

    // 系統的電源服務（UPower）本來就會記錄電量，拿來補上卡片啟動之前的部分
    _readCharge() {
        if (this._batteries.length !== 1)
            return;       // 它是每顆電池分開記的
        const name = GLib.path_get_basename(this._batteries[0]).replace(/\W/g, '_');
        Gio.DBus.system.call('org.freedesktop.UPower', `/org/freedesktop/UPower/devices/battery_${name}`,
            'org.freedesktop.UPower.Device', 'GetHistory', new GLib.Variant('(suu)', ['charge', CHARGE_HOURS * 3600, 300]),
            null, Gio.DBusCallFlags.NONE, -1, null, (bus, result) => {
                if (this._removed)
                    return;
                try {
                    // 狀態 0 是服務剛啟動、還沒讀到電量時記的
                    const past = bus.call_finish(result).deepUnpack()[0].filter(([, percent, state]) => state && percent)
                        .map(([time, percent]) => [time, percent]).sort((a, b) => a[0] - b[0]);
                    const first = this._charge.length ? this._charge[0][0] : Infinity;
                    this._charge = past.filter(([time]) => time < first).concat(this._charge);
                    this._update();
                } catch {
                    // 沒有這個服務，就從現在開始記
                }
            });
    }

    _readDisk(time) {
        this._diskAt = time;
        const keys = ['filesystem::size', 'filesystem::free', 'filesystem::used'];
        Gio.File.new_for_path('/').query_filesystem_info_async(keys.join(','), GLib.PRIORITY_DEFAULT, null, (file, result) => {
            if (this._removed)
                return;
            try {
                const info = file.query_filesystem_info_finish(result);
                const [size, free, used] = keys.map(key => info.get_attribute_uint64(key));
                // 和 df 一樣，保留給系統的空間不算可用
                this._disk = {size, free, used, percent: used / Math.max(1, used + free) * 100};
                this._update();
            } catch (e) {
                console.error(`desk-system: ${e.message}`);
            }
        });
    }

    _startPrograms() {
        this._stopPrograms();
        try {
            this._proc = Gio.Subprocess.new(['python3', `${this._extension.path}/procs.py`, String(this.interval)],
                Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            console.error(e);
            return;
        }
        const proc = this._proc, stream = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const next = () => stream.read_line_async(GLib.PRIORITY_DEFAULT, null, (source, result) => {
            if (this._proc !== proc)
                return;
            try {
                const [line] = source.read_line_finish_utf8(result);
                if (line === null)
                    return;
                this._programs = JSON.parse(line);
                this._update();
                next();
            } catch (e) {
                console.error(`desk-system: ${e.message}`);
            }
        });
        next();
    }

    _stopPrograms() {
        const proc = this._proc;
        this._proc = null;
        this._programs = null;
        if (proc)
            proc.force_exit();
    }

    // ---- 畫面 ----

    _px(n) {
        return Math.round(n * this.scale * this._zoom);
    }

    _label(text, size, color = INK, extra = '') {
        return new St.Label({
            text,
            y_align: Clutter.ActorAlign.CENTER,
            style: `font-size: ${this._px(size)}px; color: ${color}; ${extra}`,
        });
    }

    // 左右兩端對齊的一列
    _row(left, right, marginTop = 0) {
        const row = new St.BoxLayout({style: `margin-top: ${this._px(marginTop)}px;`});
        left.x_expand = true;
        left.x_align = Clutter.ActorAlign.START;
        right.x_align = Clutter.ActorAlign.END;
        row.add_child(left);
        row.add_child(right);
        return row;
    }

    // 前面帶色點的標題
    _dotLabel(text, color, size, key) {
        const box = new St.BoxLayout(), dot = this._px(8);
        box.add_child(this._tag(new St.Widget({
            y_align: Clutter.ActorAlign.CENTER,
            style: `width: ${dot}px; height: ${dot}px; border-radius: ${dot / 2}px;` +
                `background-color: ${color}; margin-right: ${this._px(6)}px;`,
        }), 'box', `${key}:dot`));
        box.add_child(this._tag(this._label(text, size), 'text', `${key}:name`));
        return box;
    }

    _bar(width, height, colors, marginTop, key) {
        const radius = `border-radius: ${Math.floor(height / 2)}px;`;
        const track = new St.BoxLayout({
            style: `margin-top: ${marginTop}px; width: ${width}px; height: ${height}px; background-color: ${colors[1]}; ${radius}`,
        });
        const fill = new St.Widget();
        fill._style = `height: ${height}px; background-color: ${colors[0]}; ${radius}`;
        fill._range = [height, width];
        fill.style = `width: ${height}px; ${fill._style}`;
        track.add_child(fill);
        this._tag(track, 'track', key);
        return [track, fill];
    }

    // 數字變了，橫條就滑到新的長度
    _setBar(fill, percent) {
        const [least, full] = fill._range, old = fill.width * fill.scale_x;
        const width = Math.max(least, Math.round(full * Math.min(100, percent) / 100));
        if (fill._width === width)
            return;
        const isFirst = fill._width === undefined;
        fill._width = width;
        fill.style = `width: ${width}px; ${fill._style}`;
        if (isFirst || this._timeline || !fill.mapped || !old)
            return;
        fill.scale_x = old / width;
        this._ease(fill, {scale_x: 1});
    }

    // 曲線圖。series 是 [名稱, 顏色, 要不要填滿]
    _chart(width, height, series, range, key) {
        const area = new St.DrawingArea({style: `width: ${width}px; height: ${height}px; margin-top: ${this._px(4)}px;`});
        const stroke = Math.max(1, this._px(1.4));
        area.connect('repaint', () => {
            const cr = area.get_context();
            this._draw(cr, ...area.get_surface_size(), stroke, series, range());
            cr.$dispose();
        });
        return this._tag(area, 'box', key);
    }

    _setColor(cr, color, alpha = 1) {
        cr.setSourceRGBA(...rgb(color), alpha);
    }

    _draw(cr, w, h, stroke, series, [low, high]) {
        this._baseline(cr, w, h);
        // 最新的在最右邊
        const step = w / (POINTS - 1), count = this._history.length;
        for (const [name, color, filled] of series) {
            const points = this._history.map((point, i) => [w - (count - 1 - i) * step, point[name]])
                .filter(([, value]) => value !== null)
                .map(([x, value]) => [x, (value - low) / (high - low)]);
            this._curve(cr, h, stroke, points, color, filled);
        }
    }

    _baseline(cr, w, h) {
        cr.setLineWidth(1);
        this._setColor(cr, LINE);
        cr.moveTo(0, h - 0.5);
        cr.lineTo(w, h - 0.5);
        cr.stroke();
    }

    // points 是 [水平位置, 0 到 1 的高度]
    _curve(cr, h, stroke, points, color, filled) {
        if (points.length < 2)
            return;
        const rise = h - 1 - 2 * stroke;
        const trace = () => points.forEach(([x, part]) => cr.lineTo(x, stroke + rise * (1 - Math.max(0, Math.min(1, part)))));
        cr.setLineWidth(stroke);
        cr.setLineJoin(1);      // 圓角
        if (filled) {
            trace();
            cr.lineTo(points[points.length - 1][0], h - 1);
            cr.lineTo(points[0][0], h - 1);
            cr.closePath();
            this._setColor(cr, color, 0.22);
            cr.fill();
        }
        trace();
        this._setColor(cr, color);
        cr.stroke();
    }

    // 電量曲線的時間軸：[一格幾小時, 共幾格]。紀錄越長，一格代表的時間越長
    _chargeAxis() {
        const hours = this._charge.length ? Math.min(CHARGE_HOURS, (Date.now() / 1000 - this._charge[0][0]) / 3600) : 0;
        const unit = hours <= 1 ? 0.1 : hours <= 2 ? 0.2 : 0.5;
        return [unit, Math.max(Math.round(1 / unit), Math.ceil(hours / unit - 0.01))];
    }

    // 電量曲線，下面標時間
    _chargeChart(width, height) {
        const size = this._px(11), area = new St.DrawingArea({
            style: `width: ${width}px; height: ${height}px; margin-top: ${this._px(4)}px; font-size: ${size}px;`,
        });
        const stroke = Math.max(1, this._px(1.4)), axis = Math.round(size * 1.6);
        area.connect('repaint', () => {
            const cr = area.get_context(), [w, full] = area.get_surface_size();
            this._drawCharge(cr, w, full - axis, stroke, area.get_theme_node().get_font());
            cr.$dispose();
        });
        return this._tag(area, 'box', 'battery:history');
    }

    _drawCharge(cr, w, h, stroke, font) {
        const [unit, count] = this._chargeAxis(), step = w / count;
        const layout = PangoCairo.create_layout(cr);
        layout.set_font_description(font);
        const base = h + Math.round(font.get_size() / Pango.SCALE * 1.2);
        let edge = -1;      // 上一個標籤的右邊，會疊到的就不寫
        const write = (i, text) => {
            layout.set_text(text, -1);
            const [length] = layout.get_pixel_size(), x = Math.max(0, Math.min(w - length, i * step - length / 2));
            if (x < edge)
                return;
            this._setColor(cr, INK_2);
            cr.moveTo(Math.round(x), base - layout.get_baseline() / Pango.SCALE);     // 數字和中文的高度不同，以基線對齊
            PangoCairo.show_layout(cr, layout);
            edge = x + length + stroke * 6;
        };
        cr.setLineWidth(1);
        this._setColor(cr, LINE);
        for (let i = 0; i < count; i++) {
            const x = Math.round(i * step) + 0.5;
            cr.moveTo(x, 0);
            cr.lineTo(x, h);
        }
        cr.stroke();
        for (let i = 0; i < count; i++)
            write(i, `${parseFloat(((count - i) * unit).toFixed(1))}${i ? '' : ' 小時前'}`);
        write(count, '現在');

        this._baseline(cr, w, h);
        if (!this._battery)
            return;
        const now = Date.now() / 1000;
        const points = [...this._charge, [now, this._battery.percent]]
            .map(([time, percent]) => [w - (now - time) / 3600 / unit * step, percent / 100]);
        cr.rectangle(0, 0, w, h);
        cr.clip();
        this._curve(cr, h, stroke, points, BATTERY[0], true);
    }

    // 四項的 [代號, 名稱, 顏色, 曲線, 範圍]
    _items() {
        const percent = () => [0, 100];
        const traffic = () => [0, Math.max(50000, ...this._history.map(point => Math.max(point.down, point.up))) * 1.05];
        return [
            ['cpu', 'CPU', CPU, [['cpu', CPU[0], true]], percent],
            ['memory', '記憶體', MEMORY, [['memory', MEMORY[0], true]], percent],
            ['heat', '溫度', HEAT, [['heat', HEAT[0], true]], () => [20, 100]],
            ['network', '網路', NETWORK, [['down', NETWORK[0], true], ['up', INK, false]], traffic],
        ];
    }

    // 兩兩並排的四張圖
    _grid(page, view, inner, gap, chartHeight, sizes, marginTop) {
        const width = Math.floor((inner - gap) / 2), items = this._items();
        for (let i = 0; i < items.length; i += 2) {
            const line = new St.BoxLayout({style: `margin-top: ${this._px(marginTop)}px;`});
            for (const [key, name, colors, series, range] of items.slice(i, i + 2)) {
                const tile = this._tile(view, key, name, colors, width, sizes);
                const chart = this._chart(width, chartHeight, series, range, `${key}:chart`);
                view.charts.push(chart);
                tile.add_child(chart);
                line.add_child(tile);
                if (key === items[i][0])
                    line.add_child(new St.Widget({style: `width: ${inner - 2 * width}px;`}));
            }
            page.add_child(line);
        }
    }

    // 電量和磁碟並排。沒有電池的電腦只有磁碟
    _meters(page, view, inner, gap, sizes, height, marginTop) {
        const meters = [['disk', '磁碟', DISK]];
        if (this._batteries.length)
            meters.unshift(['battery', '電量', BATTERY]);
        const width = meters.length > 1 ? Math.floor((inner - gap) / 2) : inner;
        const line = new St.BoxLayout({style: `margin-top: ${this._px(marginTop)}px;`});
        meters.forEach(([key, name, colors], i) => {
            if (i)
                line.add_child(new St.Widget({style: `width: ${inner - 2 * width}px;`}));
            const tile = this._tile(view, key, name, colors, width, sizes);
            const [track, fill] = this._bar(width, this._px(height), colors, this._px(4), `${key}:bar`);
            view[`${key}Fill`] = fill;
            tile.add_child(track);
            line.add_child(tile);
        });
        page.add_child(line);
    }

    // 一格的標題、數字和說明
    _tile(view, key, name, colors, width, sizes) {
        const tile = vbox({style: `width: ${width}px;`});
        view[key] = this._tag(this._label('—', sizes[1], INK, 'font-weight: bold;'), 'text', `${key}:value`);
        // 高度固定，有沒有中文字都一樣高，左右兩格才會對齊
        const row = this._row(this._dotLabel(name, colors[0], sizes[0], key), view[key]);
        row.style = `height: ${this._px(sizes[1] * 1.5)}px;`;
        tile.add_child(row);
        if (sizes[2]) {
            view[`${key}Note`] = this._label(' ', sizes[2], INK_2, `height: ${this._px(sizes[2] * 1.5)}px;`);
            tile.add_child(view[`${key}Note`]);
        }
        return tile;
    }

    _build() {
        if (this._removed)
            return;
        if (this._expanded)
            this._finishCollapse();
        const page = this._frame, view = this._views.small = {charts: []};
        page.destroy_all_children();
        const padding = this._px(PADDING);
        // 內容的寬度，讓加上左右內距後的總寬是 GRID 的倍數
        const inner = Math.ceil((this._px(WIDTH) + 2 * padding) / GRID) * GRID - 2 * padding;
        const setStyle = (top, bottom) => {
            page.style = `padding: ${top}px ${padding}px ${bottom}px; border-radius: ${this._px(12)}px;` +
                `background-color: rgba(25, 25, 25, ${this.opacity});`;
        };
        setStyle(padding, padding);
        view.uptime = this._tag(this._label(' ', 11, INK_2), 'text', 'uptime');
        page.add_child(this._row(this._tag(this._label('系統狀態', 14, INK, 'font-weight: bold;'), 'text', 'title'), view.uptime));
        this._grid(page, view, inner, this._px(16), this._px(47), [12, 12, 0], 11);
        this._meters(page, view, inner, this._px(16), [12, 12, 0], 8, 11);
        this._update();

        const [, height] = page.get_preferred_height(-1);
        const extra = Math.ceil(height / GRID) * GRID - height, top = Math.floor(extra / 2);
        setStyle(padding + top, padding + extra - top);
        this._small = [inner + 2 * padding, height + extra];
        this._stack.set_size(...this._small);
    }

    _buildDetail() {
        const detail = this._detail, view = this._views.large = {charts: []};
        const [width, height] = this._largeSize();
        detail.destroy_all_children();
        detail.set_size(-1, -1);    // 取消固定大小，才量得到內容的高度
        this._zoom = this._expandedZoom / ZOOM;     // 螢幕放不下兩倍時，內容也一起縮
        const padding = this._px(PADDING * ZOOM), side = this._px(SIDE), inner = width - side - 2 * padding;
        this._backdrop.style = `border-radius: ${this._px(12 * ZOOM)}px; background-color: rgb(25, 25, 25);`;
        detail.style = `padding: ${padding}px;`;
        const page = vbox({style: `width: ${inner}px;`});
        detail.add_child(page);
        this._buildSide(detail, view, side - padding, padding);

        const right = new St.BoxLayout();
        view.uptime = this._tag(this._label(' ', 12, INK_2), 'text', 'uptime');
        right.add_child(view.uptime);
        right.add_child(this._label('✕', 18, INK_2, `margin-left: ${this._px(14)}px; font-weight: bold;`));
        page.add_child(this._row(this._tag(this._label('系統狀態', 20, INK, 'font-weight: bold;'), 'text', 'title'), right));
        this._grid(page, view, inner, this._px(28), 0, [14, 17, 11], 12);
        this._meters(page, view, inner, this._px(28), [14, 17, 11], 10, 12);

        if (this._batteries.length) {
            view.charge = this._label(' ', 12, INK_2);
            view.chargeRange = this._label(' ', 12, INK_2);
            page.add_child(this._row(view.charge, view.chargeRange, 12));
            view.chargeChart = this._chargeChart(inner, this._px(CHARGE_HEIGHT - 12 - 18 - 4));
            page.add_child(view.chargeChart);
        }

        const gap = this._px(28), half = Math.floor((inner - gap) / 2);
        const lists = new St.BoxLayout({style: `margin-top: ${this._px(14)}px;`});
        view.cpuRows = this._ranking(lists, '最吃 CPU 的程式', half, CPU, 'cpu');
        lists.add_child(new St.Widget({style: `width: ${inner - 2 * half}px;`}));
        view.memoryRows = this._ranking(lists, '最吃記憶體的程式', half, MEMORY, 'memory');
        page.add_child(lists);

        // 先填好內容，圖表再用掉剩下的高度
        this._update();
        const rest = Math.floor((height - 2 * padding - page.get_preferred_height(inner)[1]) / 2);
        for (const chart of view.charts)
            chart.style = `width: ${half}px; height: ${Math.max(this._px(20), rest)}px; margin-top: ${this._px(4)}px;`;
        this._zoom = 1;
        detail.set_size(width, height);
        this._backdrop.set_size(width, height);
        this._stack.set_size(width, height);
    }

    // 右邊一欄：所有溫度感測器和每張網路卡
    _buildSide(detail, view, width, gap) {
        const column = vbox({
            style: `width: ${width - gap}px; margin-left: ${gap - 1}px; padding-left: ${gap}px;` +
                'border-left: 1px solid rgba(255, 255, 255, 0.08);',
        });
        detail.add_child(column);
        view.side = {width: width - gap, heatRows: [], linkRows: []};
        column.add_child(this._row(this._dotLabel('所有溫度感測器', HEAT[0], 14, 'side:heat'), new St.Widget(), 4));
        view.side.heat = vbox();
        column.add_child(view.side.heat);
        column.add_child(this._row(this._dotLabel('所有網路連線', NETWORK[0], 14, 'side:network'), new St.Widget(), 18));
        view.side.network = vbox();
        column.add_child(view.side.network);
        this._fillSide(view, true);
    }

    // 數量變了才重排，不然只換數字
    _fillSide(view, building = false) {
        const side = view.side;
        if (!side)
            return;
        const sensors = readTemperatures().slice(0, 12);
        const links = Object.entries(this._links).sort(([a], [b]) => linkOrder(a) - linkOrder(b));
        const zoom = this._zoom;
        this._zoom = this._expandedZoom / ZOOM;
        if (building || side.heatRows.length !== sensors.length) {
            side.heat.destroy_all_children();
            side.heatRows = [];
            if (!sensors.length)
                side.heat.add_child(this._label('找不到溫度感測器', 12, INK_2, `margin-top: ${this._px(8)}px;`));
            sensors.forEach((sensor, i) => {
                const name = this._label(' ', 12, INK, `max-width: ${side.width - this._px(60)}px;`);
                const value = this._label(' ', 12, INK_2, 'font-weight: bold;');
                side.heat.add_child(this._row(name, value, 6));
                const [track, fill] = this._bar(side.width, this._px(3), HEAT, this._px(3), `side:heat${i}`);
                side.heat.add_child(track);
                side.heatRows.push({name, value, fill});
            });
        }
        if (building || side.linkRows.length !== links.length) {
            side.network.destroy_all_children();
            side.linkRows = [];
            for (let i = 0; i < links.length; i++) {
                const name = this._label(' ', 12, INK, `max-width: ${side.width - this._px(108)}px;`);
                const value = this._label(' ', 12, INK_2, 'font-weight: bold;');
                const note = this._label(' ', 10, INK_2, `margin-top: ${this._px(1)}px;`);
                side.network.add_child(this._row(name, value, 8));
                side.network.add_child(note);
                side.linkRows.push({name, value, note});
            }
        }
        this._zoom = zoom;
        sensors.forEach(([name, celsius], i) => {
            const row = side.heatRows[i], alert = celsius >= this.hot;
            setText(row.name, (alert ? '⚠ ' : '') + name);
            setText(row.value, `${Math.round(celsius)}°C`);
            row.name.style = row.name.style.replace(/color: [^;]+;/, `color: ${alert ? ALERT : INK};`);
            row.value.style = row.value.style.replace(/color: [^;]+;/, `color: ${alert ? ALERT : INK_2};`);
            this._setBar(row.fill, celsius);
        });
        links.forEach(([name, link], i) => {
            const row = side.linkRows[i];
            setText(row.name, linkName(name));
            setText(row.value, `↓ ${formatBytes(link.down)}/s  ↑ ${formatBytes(link.up)}/s`);
            setText(row.note, `${linkState(name)} · 開機後收到 ${formatBytes(link.received)}，送出 ${formatBytes(link.sent)}`);
        });
    }

    _ranking(parent, title, width, colors, key) {
        const box = vbox({style: `width: ${width}px;`}), rows = [];
        rows.loading = this._label('讀取中…', 12, INK_2);
        box.add_child(this._row(this._label(title, 12, INK_2), rows.loading));
        for (let i = 0; i < ROWS; i++) {
            const name = this._label(' ', 12, INK, `max-width: ${width - this._px(80)}px;`);
            const value = this._label(' ', 12, INK_2);
            const [track, fill] = this._bar(width, this._px(4), colors, this._px(2), `${key}:row${i}`);
            for (const actor of [name, value, track]) {
                actor._shown = false;       // 有資料才出現
                actor.opacity = 0;
            }
            box.add_child(this._row(name, value, 3));
            box.add_child(track);
            rows.push({name, value, track, fill});
        }
        parent.add_child(box);
        return rows;
    }

    // 把最新的數字填進目前有的頁面
    _update() {
        if (this._removed)
            return;
        this._fill(this._views.small, false);
        if (this._expanded)
            this._fill(this._views.large, true);
    }

    _fill(view, large) {
        if (!view)
            return;
        const now = this._now, known = now.cpu !== undefined;
        const put = (label, text, alert = false) => {
            if (!label)
                return;
            if (!!label._alert !== alert) {
                label._alert = alert;
                label._normal = label._normal || label.style;
                label.style = label._normal + (alert ? ` color: ${ALERT};` : '');
            }
            setText(label, (alert ? '⚠ ' : '') + text);
        };
        put(view.uptime, `開機 ${formatDuration(now.uptime || 0)}`);
        const clock = now.ghz ? large ? `${now.ghz.toFixed(2)} GHz　` : `${now.ghz.toFixed(1)}GHz ` : '';
        put(view.cpu, known ? `${clock}${Math.round(now.cpu)}%` : '—');
        const used = formatBytes(now.used, 1024), full = now.memory >= 90, share = `${Math.round(now.memory)}%`;
        // 小卡片多了警示符號就放不下百分比
        put(view.memory, large ? `${used}　${share}` : used.replace(' ', '') + (full ? '' : ` ${share}`), full);
        put(view.heat, now.heat ? `${Math.round(now.heat)}°C` : '—', !!now.heat && now.heat >= this.hot);
        const speed = n => large ? `${formatBytes(n)}/s` : formatBytes(n).replace(' ', '').replace(/B$/, '');
        put(view.network, known ? `↓ ${speed(now.down)}${large ? '　' : ' '}↑ ${speed(now.up)}` : '—');
        if (this._disk) {
            const {size, free, used: taken, percent} = this._disk;
            put(view.disk, `${Math.round(taken / 1e9)} / ${Math.round(size / 1e9)} GB`, percent >= 90);
            put(view.diskNote, `剩 ${formatBytes(free)} · 用了 ${Math.round(percent)}%`);
            this._setBar(view.diskFill, percent);
        }
        if (this._battery) {
            const {status, limit, watts, percent, health, seconds} = this._battery;
            const charging = status === 'Charging', discharging = status === 'Discharging';
            put(view.battery, `${charging ? '⚡ ' : ''}${Math.round(percent)}%`, discharging && percent <= BATTERY_LOW);
            this._setBar(view.batteryFill, percent);
            const time = seconds && formatDuration(seconds);
            const notes = [];
            if (charging)
                notes.push(time ? `${limit < 100 ? `充到 ${limit}% ` : '充飽'}還要 ${time}` : '充電中');
            else if (discharging)
                notes.push(time ? `還能用 ${time}` : '使用電池');
            else
                notes.push(status === 'Full' ? '已充飽' : '已接電源，沒有在充電');
            if ((charging || discharging) && watts > 0.1)
                notes.push(`${watts.toFixed(1)} W`);
            if (health)
                notes.push(`健康度 ${Math.round(health)}%`);
            put(view.batteryNote, notes.join(' · '));
        }
        view.charts.forEach(chart => chart.queue_repaint());
        if (!large)
            return;

        if (view.chargeChart && this._battery && this._charge.length) {
            put(view.charge, `電量變化（每格 ${this._chargeAxis()[0]} 小時）`);
            put(view.chargeRange, `${Math.round(this._charge[0][1])}% → ${Math.round(this._battery.percent)}%`);
            view.chargeChart.queue_repaint();
        }
        const stats = (name, format) => {
            const values = this._history.map(point => point[name]).filter(value => value !== null);
            if (!values.length)
                return ' ';
            return `平均 ${format(values.reduce((sum, n) => sum + n, 0) / values.length)} · 最高 ${format(Math.max(...values))}`;
        };
        const percent = n => `${Math.round(n)}%`;
        put(view.cpuNote, stats('cpu', percent));
        put(view.memoryNote, `共 ${formatBytes(now.total, 1024)}${now.swap ? ` · 置換空間用了 ${formatBytes(now.swap, 1024)}` : ''}`);
        put(view.heatNote, now.heat ? stats('heat', n => `${Math.round(n)}°C`) : '找不到溫度感測器');
        put(view.networkNote, known ? `最高 ↓ ${speed(Math.max(...this._history.map(p => p.down)))} · ↑ ${speed(Math.max(...this._history.map(p => p.up)))}` : ' ');
        if (!this._closing)
            this._fillSide(view);
        if (!this._programs || this._closing)
            return;
        this._fillRows(view.cpuRows, this._programs.cpu, value => value < 1 ? '<1%' : percent(value), 100);
        this._fillRows(view.memoryRows, this._programs.memory, value => formatBytes(value, 1024), now.total);
    }

    _fillRows(rows, items, format, full) {
        if (rows.loading._shown !== false) {
            rows.loading._shown = false;
            this._ease(rows.loading, {opacity: 0}, 0, MOVE / 2);
        }
        rows.forEach(({name, value, track, fill}, i) => {
            const item = items[i], isNew = item && !track._shown, wave = STAGGER * i / ROWS;
            if (item) {
                setText(name, item.name);
                setText(value, format(item.value));
                this._setBar(fill, item.value / full * 100);
            }
            if (!!item === track._shown)
                return;
            // 第一次有資料：由上往下依序淡入，橫條從 0 長出來
            for (const actor of [name, value, track]) {
                actor._shown = !!item;
                if (isNew)
                    actor.set({opacity: 0, translation_y: this._px(10)});      // 也停掉放大時的動畫
                this._ease(actor, {opacity: item ? 255 : 0, translation_y: 0}, wave, MOVE, Clutter.AnimationMode.EASE_OUT_CUBIC);
            }
            if (!isNew)
                return;
            fill.scale_x = 0;
            this._ease(fill, {scale_x: 1}, wave, MOVE, Clutter.AnimationMode.EASE_OUT_CUBIC);
        });
    }

    // ---- 放大與縮回 ----

    _workArea() {
        return Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.findIndexForActor(this.actor));
    }

    _keepOnScreen(width, height) {
        const area = this._workArea(), from = [this.actor.x, this.actor.y];
        const to = [Math.max(area.x, Math.min(from[0], area.x + area.width - Math.round(width))),
            Math.max(area.y, Math.min(from[1], area.y + area.height - Math.round(height)))];
        if (to[0] === from[0] && to[1] === from[1])
            return;
        this.actor.set_position(...to);
        this._home = {from, to};
    }

    _isAtHomeShift() {
        return !!this._home && this.actor.x === this._home.to[0] && this.actor.y === this._home.to[1];
    }

    _goHome() {
        if (this._isAtHomeShift())
            this.actor.set_position(...this._home.from);
        this._home = null;
    }

    // 放大後的 [寬, 高]。有電池的話，比小卡片等比例放大再高一些
    _largeSize() {
        const [width, height] = this._small, extra = this._batteries.length ? CHARGE_HEIGHT * this.scale / ZOOM : 0;
        return [width + SIDE * this.scale / ZOOM, height + extra].map(length => Math.round(length * this._expandedZoom));
    }

    _expand() {
        const area = this._workArea();
        this._expandedZoom = 1;
        const [width, height] = this._largeSize();
        this._expandedZoom = Math.min(ZOOM, area.width / width, area.height / height);
        this._expanded = true;
        this._detail.show();        // 要先顯示，內容的高度才量得準
        this._buildDetail();
        this._startPrograms();
        const [x, y] = [this.actor.x, this.actor.y];
        this._keepOnScreen(...this._largeSize());
        this.actor.get_parent().set_child_above_sibling(this.actor, null);
        const scale = 1 / this._expandedZoom;
        this._animate(this._frame, this._detail, [scale, x - this.actor.x, y - this.actor.y], [1, 0, 0], () => {
            this._frame.hide();
            this._update();
        });
    }

    _collapse() {
        this._frame.show();
        const [homeX, homeY] = this._isAtHomeShift() ? this._home.from : [this.actor.x, this.actor.y];
        const scale = 1 / this._expandedZoom;
        this._animate(this._detail, this._frame, [1, 0, 0], [scale, homeX - this.actor.x, homeY - this.actor.y], () => this._finishCollapse());
    }

    _finishCollapse() {
        this._stopMotion();
        this._stopPrograms();
        this._expanded = false;
        this._views.large = null;
        this._detail.hide();
        this._detail.destroy_all_children();
        this._backdrop.hide();
        this._frame.show();
        this._frame.set_scale(1, 1);
        this.actor.remove_all_transitions();
        this.actor.set({scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0});
        this._stack.set_size(...this._small);
        this._goHome();
    }

    // from 和 to 是整張卡片的 [縮放, 水平位移, 垂直位移]，相對於放大後的大小和位置
    _animate(oldPage, newPage, from, to, done) {
        const actor = this.actor, opening = newPage === this._detail;
        this._closing = !opening;
        // 小卡片跟著放大，這樣一開始和縮回的最後都和原本的畫面完全重疊
        this._frame.set_scale(this._expandedZoom, this._expandedZoom);
        // 小卡片可以半透明，放大後不行，所以墊一層會淡入淡出的底色
        this._backdrop.show();
        // 放大頁可能比小卡片的比例高，底色的高度要從小卡片的開始長
        const [largeWidth, largeHeight] = this._largeSize();
        const narrow = this._small[0] * this._expandedZoom / largeWidth, short = this._small[1] * this._expandedZoom / largeHeight;
        this._backdrop.set({opacity: opening ? 0 : 255, scale_x: opening ? narrow : 1, scale_y: opening ? short : 1});
        this._ease(this._backdrop, {opacity: opening ? 255 : 0, scale_x: opening ? 1 : narrow, scale_y: opening ? 1 : short});
        this._move(oldPage, newPage);
        const card = ([scale, x, y]) => ({scale_x: scale, scale_y: scale, translation_x: x, translation_y: y});
        actor.set(card(from));
        this._ease(actor, card(to));
        const animated = St.Settings.get().enable_animations;
        this._timeline = new Clutter.Timeline({actor, duration: animated ? MOVE + STAGGER + 20 : 1});
        this._timeline.connect('completed', () => {
            if (this._removed)
                return;
            this._stopMotion();
            this._frame.set_scale(1, 1);
            actor.remove_all_transitions();
            actor.set(card([1, 0, 0]));
            done();
        });
        // 和 GNOME 內建的動畫一樣，播放期間請它持續更新畫面
        global.begin_work();
        this._timeline.start();
    }

    _stopMotion() {
        if (!this._timeline)
            return;
        this._timeline.stop();
        this._timeline = null;
        global.end_work();
    }

    // GNOME 會依「動畫效果」和「減少動態效果」的設定調整時間
    _ease(actor, props, delay = 0, duration = MOVE, mode = Clutter.AnimationMode.EASE_IN_OUT_CUBIC) {
        actor.save_easing_state();
        actor.set_easing_duration(duration);
        actor.set_easing_delay(delay);
        actor.set_easing_mode(mode);
        actor.set(props);
        actor.restore_easing_state();
    }

    // 標記兩頁之間相對應的元件：key 相同的會從舊位置移到新位置。
    // kind：text 文字、box 方塊、track 裡面有填色的橫條
    _tag(actor, kind, key) {
        actor._motion = {kind, key};
        return actor;
    }

    // 頁面上所有會動的元件，和它們現在的位置（以 _stack 為準）
    _parts(page) {
        const parts = [];
        const walk = actor => {
            const isText = actor instanceof St.Label;
            if (!actor._motion && !isText) {
                actor.get_children().forEach(walk);
                return;
            }
            const {kind, key} = actor._motion || {kind: 'text', key: null};
            const {x1, y1, x2, y2} = actor.get_allocation_box(), width = x2 - x1, height = y2 - y1;
            if (!width || !height)
                return;
            const corner = (x, y) => actor.apply_relative_transform_to_point(this._stack, new Graphene.Point3D({x, y, z: 0}));
            const a = corner(0, 0), b = corner(width, height);
            const part = {actor, kind, key, width, height, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y};
            if (isText)
                part.font = actor.get_theme_node().get_font().get_size() * part.h / height;
            if (kind === 'track') {
                part.fill = actor.get_child_at_index(0);
                part.filled = part.fill.width * part.fill.scale_x / width;
            }
            parts.push(part);
        };
        walk(page);
        return parts;
    }

    // 讓新頁的元件從舊頁相對應的位置出發
    _move(oldPage, newPage) {
        this._stack.get_allocation_box();       // 先排好版才有位置
        const before = this._parts(oldPage), after = this._parts(newPage);
        const byKey = {}, matched = new Set();
        for (const part of before) {
            if (part.key)
                byKey[part.key] = part;
        }
        // 放大時，底色從小卡片的寬度往右拉開；右邊那一欄等底色拉過去再出現
        const edge = newPage === this._detail ? this._small[0] * this._expandedZoom - 1 : Infinity;
        const bottom = Math.max(1, ...after.map(part => part.y + part.h));
        const rest = {translation_x: 0, translation_y: 0, scale_x: 1, scale_y: 1};

        for (const part of after) {
            const {actor, kind} = part, unit = part.h / part.height;      // 小卡片本身有放大，位移要換算
            const from = byKey[part.key];
            const wave = part.x >= edge ? STAGGER + 20 : STAGGER * Math.min(1, part.y / bottom);
            const opacity = actor._shown === false ? 0 : 255;       // 還沒有資料的排行
            if (from) {
                matched.add(from);
                actor.opacity = 255;
                if (kind === 'text') {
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
                actor.set({...rest, translation_y: 30 / unit, opacity: 0});
                this._ease(actor, {...rest, opacity}, wave, MOVE, Clutter.AnimationMode.EASE_OUT_CUBIC);
            }
            if (part.fill) {
                part.fill.scale_x = from ? from.filled * part.width / part.fill.width : 0;
                this._ease(part.fill, {scale_x: 1}, from ? 0 : wave);
            }
        }
        for (const part of before) {
            if (matched.has(part))
                part.actor.opacity = 0;
            else
                this._ease(part.actor, {opacity: 0}, 0, MOVE / 2);
        }
    }
}

export default class DeskSystemExtension extends Extension {
    enable() {
        this._card = new SystemCard(this);
    }

    disable() {
        this._card?.destroy();
        this._card = null;
    }
}

// 系統狀態：桌面上是 CPU、記憶體、溫度、網路四張曲線圖和電量、磁碟；
// 點一下打開放大頁，多了說明、電量曲線、最吃資源的程式、所有溫度感測器和網路卡
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore

PlasmoidItem {
    id: root

    readonly property color ink: "#efefef"
    readonly property color ink2: "#9c9c9c"
    readonly property color line: "#383838"
    readonly property color alert: "#fbb315"       // 只用於警示
    // 填色與同色系的暗色軌道
    readonly property var cpuColors: ["#338ced", "#1d3350"]
    readonly property var memoryColors: ["#9887ef", "#2e2a45"]
    readonly property var heatColors: ["#e0703a", "#4a2a1a"]
    readonly property var networkColors: ["#00a888", "#0d4036"]
    readonly property var batteryColors: ["#d55181", "#47202f"]
    readonly property var diskColors: ["#9c9c9c", "#333333"]
    readonly property int points: 60           // 曲線上有幾個點
    readonly property int batteryLow: 20       // 剩多少 % 時提醒
    readonly property int chargeHours: 6       // 電量曲線最多畫幾小時

    readonly property var config: Plasmoid.configuration
    readonly property real zoom: config.scale || 1

    property var history: []        // 最近幾次的 {cpu, memory, heat, down, up}
    property var now: ({})          // 最新的數字
    property var last: null         // 上一次的累計值
    property var links: []          // 每張網路卡
    property var sensors: []
    property var battery: null
    property var disk: null
    property var programs: null
    property var charge: []         // 電量紀錄 [[秒, %], ...]
    property var watts: []          // 最近幾次的功率，平均起來比較穩
    property string caller: "s" + Math.floor(Math.random() * 1e9)     // 程式排行比較用的代號，每個組件各一個

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: compactRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    Exec { id: exec }

    Timer {
        interval: Math.max(1, root.config.interval) * 1000
        running: true; repeat: true; triggeredOnStart: true
        onTriggered: root.sample()
        onIntervalChanged: { root.history = []; root.last = null; }     // 間隔變了，舊的點就對不上時間
    }

    onExpandedChanged: {
        programs = null;
        if (!expanded) return;
        exec.python("system.py", ["procs", caller], () => {});      // 第一次只記下現在的數字
        exec.python("system.py", ["history", String(chargeHours)], out => {
            try {
                const past = JSON.parse(out), first = charge.length ? charge[0][0] : Infinity;
                charge = past.filter(point => point[0] < first).concat(charge);
            } catch (e) { }
        });
    }

    function sample() {
        exec.python("system.py", ["sample"], out => {
            let data;
            try { data = JSON.parse(out); } catch (e) { return; }
            use(data);
        });
        if (expanded)
            exec.python("system.py", ["procs", caller], out => {
                try { const result = JSON.parse(out); if (result) programs = result; } catch (e) { }
            });
    }

    function use(data) {
        const time = Date.now() / 1000, n = {};
        // 總網速只算真的網路卡，VPN 和虛擬網路的流量最後也會經過它們
        let down = 0, up = 0;
        for (const name in data.links)
            if (data.links[name].physical) { down += data.links[name].received; up += data.links[name].sent; }
        const counters = { time: time, all: data.cpu[0], busy: data.cpu[1], down: down, up: up, links: data.links };
        n.total = data.total;
        n.used = data.total - data.available;
        n.memory = n.used / data.total * 100;
        n.swap = data.swap;
        n.heat = data.heat;
        n.ghz = data.ghz;
        n.uptime = data.uptime;
        const old = last, list = [];
        if (old && time > old.time && counters.all > old.all) {
            const seconds = time - old.time;
            n.cpu = Math.max(0, Math.min(100, (counters.busy - old.busy) / (counters.all - old.all) * 100));
            // 網路卡拔掉時累計值會變小
            n.down = Math.max(0, counters.down - old.down) / seconds;
            n.up = Math.max(0, counters.up - old.up) / seconds;
            const h = history.concat([{ cpu: n.cpu, memory: n.memory, heat: n.heat, down: n.down, up: n.up }]);
            history = h.length > points ? h.slice(h.length - points) : h;
        }
        for (const name in data.links) {
            const link = data.links[name], before = old && old.links[name], seconds = old ? time - old.time : 0;
            list.push(Object.assign({ name: name,
                down: before && seconds ? Math.max(0, link.received - before.received) / seconds : 0,
                up: before && seconds ? Math.max(0, link.sent - before.sent) / seconds : 0 }, link));
        }
        list.sort((a, b) => a.order - b.order);
        last = counters;
        now = n;
        links = list;
        sensors = data.sensors;
        if (data.disk) disk = Object.assign({ percent: data.disk.used / Math.max(1, data.disk.used + data.disk.free) * 100 }, data.disk);
        useBattery(data.battery, time);
    }

    function useBattery(b, time) {
        if (!b) { battery = null; return; }
        if (!battery || battery.status !== b.status) watts = [];
        const w = watts.concat([b.watts]).slice(-12), average = w.reduce((sum, x) => sum + x, 0) / w.length;
        watts = w;
        const charging = b.status === "Charging";
        const left = charging ? b.full * b.limit / 100 - b.now : b.now;
        const percent = Math.min(100, b.now / b.full * 100);
        battery = { status: b.status, limit: b.limit, watts: average, percent: percent,
            health: b.design ? Math.min(100, b.full / b.design * 100) : null,
            seconds: average > 0.1 && left > 0 ? left / average * 3600 : null };
        let c = charge.slice();
        if (!c.length || time - c[c.length - 1][0] >= 60) c.push([time, percent]);
        while (c.length > 1 && c[1][0] < time - chargeHours * 3600) c.shift();
        charge = c;
    }

    // ---- 文字 ----

    // 1234567 -> "1.2 MB"
    function bytes(n, base) {
        base = base || 1000;
        const units = ["B", "KB", "MB", "GB", "TB"];
        let i = 0;
        while (n >= base && i < units.length - 1) { n /= base; i++; }
        return `${i >= 2 && n < 100 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
    }

    function duration(seconds) {
        const minutes = Math.floor(seconds / 60);
        const d = Math.floor(minutes / 1440), h = Math.floor(minutes % 1440 / 60), m = minutes % 60;
        if (d) return `${d} 天 ${h} 小時`;
        if (h) return `${h} 小時 ${m} 分`;
        return `${m} 分`;
    }

    function speed(n, large) {
        return large ? `${bytes(n)}/s` : bytes(n).replace(" ", "").replace(/B$/, "");
    }

    function stats(name, format) {
        const values = history.map(point => point[name]).filter(value => value !== null && value !== undefined);
        if (!values.length) return " ";
        return `平均 ${format(values.reduce((sum, n) => sum + n, 0) / values.length)} · 最高 ${format(Math.max.apply(null, values))}`;
    }

    // 每一格的 [數字, 說明, 要不要警示]
    function tileText(key, large) {
        const n = now, known = n.cpu !== undefined;
        if (key === "cpu") {
            const clock = n.ghz ? large ? `${n.ghz.toFixed(2)} GHz　` : `${n.ghz.toFixed(1)}GHz ` : "";
            return [known ? `${clock}${Math.round(n.cpu)}%` : "—", stats("cpu", x => `${Math.round(x)}%`), false];
        }
        if (key === "memory") {
            if (!n.total) return ["—", " ", false];
            const used = bytes(n.used, 1024), full = n.memory >= 90, share = `${Math.round(n.memory)}%`;
            // 小卡片多了警示符號就放不下百分比
            return [large ? `${used}　${share}` : used.replace(" ", "") + (full ? "" : ` ${share}`),
                `共 ${bytes(n.total, 1024)}` + (n.swap ? ` · 置換空間用了 ${bytes(n.swap, 1024)}` : ""), full];
        }
        if (key === "heat")
            return [n.heat ? `${Math.round(n.heat)}°C` : "—", n.heat ? stats("heat", x => `${Math.round(x)}°C`) : "找不到溫度感測器",
                !!n.heat && n.heat >= config.hot];
        if (key === "network") {
            if (!known) return ["—", " ", false];
            const top = name => Math.max.apply(null, history.map(p => p[name]).concat([0]));
            return [`↓ ${speed(n.down, large)}${large ? "　" : " "}↑ ${speed(n.up, large)}`,
                `最高 ↓ ${speed(top("down"), large)} · ↑ ${speed(top("up"), large)}`, false];
        }
        if (key === "disk") {
            if (!disk) return ["—", " ", false];
            return [`${Math.round(disk.used / 1e9)} / ${Math.round(disk.size / 1e9)} GB`,
                `剩 ${bytes(disk.free)} · 用了 ${Math.round(disk.percent)}%`, disk.percent >= 90];
        }
        if (key === "battery") {
            const b = battery;
            if (!b) return ["—", " ", false];
            const charging = b.status === "Charging", discharging = b.status === "Discharging";
            const time = b.seconds && duration(b.seconds), notes = [];
            if (charging) notes.push(time ? `${b.limit < 100 ? `充到 ${b.limit}% ` : "充飽"}還要 ${time}` : "充電中");
            else if (discharging) notes.push(time ? `還能用 ${time}` : "使用電池");
            else notes.push(b.status === "Full" ? "已充飽" : "已接電源，沒有在充電");
            if ((charging || discharging) && b.watts > 0.1) notes.push(`${b.watts.toFixed(1)} W`);
            if (b.health) notes.push(`健康度 ${Math.round(b.health)}%`);
            return [`${charging ? "⚡ " : ""}${Math.round(b.percent)}%`, notes.join(" · "), discharging && b.percent <= batteryLow];
        }
        return ["—", " ", false];
    }

    function percentOf(key) {
        if (key === "disk") return disk ? disk.percent : 0;
        if (key === "battery") return battery ? battery.percent : 0;
        return 0;
    }

    // 電量曲線的時間軸：[一格幾小時, 共幾格]。紀錄越長，一格代表的時間越長
    function chargeAxis() {
        const hours = charge.length ? Math.min(chargeHours, (Date.now() / 1000 - charge[0][0]) / 3600) : 0;
        const unit = hours <= 1 ? 0.1 : hours <= 2 ? 0.2 : 0.5;
        return [unit, Math.max(Math.round(1 / unit), Math.ceil(hours / unit - 0.01))];
    }

    // 四項的 [代號, 名稱, 顏色, 曲線, 範圍]
    readonly property var items: [
        ["cpu", "CPU", cpuColors, [["cpu", cpuColors[0], true]], () => [0, 100]],
        ["memory", "記憶體", memoryColors, [["memory", memoryColors[0], true]], () => [0, 100]],
        ["heat", "溫度", heatColors, [["heat", heatColors[0], true]], () => [20, 100]],
        ["network", "網路", networkColors, [["down", networkColors[0], true], ["up", ink, false]],
            () => [0, Math.max.apply(null, [50000].concat(root.history.map(p => Math.max(p.down, p.up)))) * 1.05]],
    ]

    // ---- 元件 ----

    // 曲線圖：最新的在最右邊
    component Chart: Canvas {
        id: chart
        property var series: []
        property var range: () => [0, 100]
        property real stroke: 1.4
        property var samples: root.history
        onSamplesChanged: requestPaint()
        onWidthChanged: requestPaint()
        onHeightChanged: requestPaint()
        onPaint: {
            const cr = getContext("2d"), w = width, h = height;
            cr.reset();
            cr.strokeStyle = root.line; cr.lineWidth = 1;
            cr.beginPath(); cr.moveTo(0, h - 0.5); cr.lineTo(w, h - 0.5); cr.stroke();
            const [low, high] = range(), step = w / (root.points - 1), count = samples.length;
            for (const [name, color, filled] of series) {
                const pts = samples.map((point, i) => [w - (count - 1 - i) * step, point[name]])
                    .filter(p => p[1] !== null && p[1] !== undefined).map(p => [p[0], (p[1] - low) / (high - low)]);
                curve(cr, h, pts, color, filled);
            }
        }
        // points 是 [水平位置, 0 到 1 的高度]
        function curve(cr, h, pts, color, filled) {
            if (pts.length < 2) return;
            const rise = h - 1 - 2 * stroke;
            const y = part => stroke + rise * (1 - Math.max(0, Math.min(1, part)));
            cr.lineWidth = stroke; cr.lineJoin = "round";
            if (filled) {
                cr.beginPath();
                pts.forEach((p, i) => i ? cr.lineTo(p[0], y(p[1])) : cr.moveTo(p[0], y(p[1])));
                cr.lineTo(pts[pts.length - 1][0], h - 1); cr.lineTo(pts[0][0], h - 1); cr.closePath();
                cr.fillStyle = Qt.rgba(color.r, color.g, color.b, 0.22); cr.fill();
            }
            cr.beginPath();
            pts.forEach((p, i) => i ? cr.lineTo(p[0], y(p[1])) : cr.moveTo(p[0], y(p[1])));
            cr.strokeStyle = color; cr.stroke();
        }
    }

    // 前面帶色點的標題
    component DotLabel: RowLayout {
        property alias text: label.text
        property color dot
        property real size: 12
        spacing: 6 * root.zoom
        Rectangle { width: 8 * root.zoom; height: width; radius: width / 2; color: parent.dot }
        QQC2.Label { id: label; color: root.ink; font.pixelSize: parent.size }
    }

    // 一格的標題、數字和說明，下面接曲線或橫條
    component Tile: ColumnLayout {
        id: tile
        property string key
        property string name
        property var colors
        property bool large: false
        property var texts: root.tileText(key, large)
        readonly property real px: root.zoom * (large ? 1 : 1)
        spacing: 0
        RowLayout {
            Layout.fillWidth: true
            Layout.preferredHeight: (large ? 17 : 12) * 1.5 * root.zoom
            DotLabel { text: tile.name; dot: tile.colors[0]; size: (tile.large ? 14 : 12) * root.zoom }
            Item { Layout.fillWidth: true }
            QQC2.Label {
                text: (tile.texts[2] ? "⚠ " : "") + tile.texts[0]
                color: tile.texts[2] ? root.alert : root.ink
                font.pixelSize: (tile.large ? 17 : 12) * root.zoom
                font.bold: true
            }
        }
        QQC2.Label {
            visible: tile.large
            text: tile.texts[1]
            color: root.ink2
            font.pixelSize: 11 * root.zoom
            Layout.preferredHeight: 11 * 1.5 * root.zoom
            elide: Text.ElideRight
            Layout.fillWidth: true
        }
    }

    // 標題列：系統狀態、開機多久
    component Title: RowLayout {
        property bool large: false
        Layout.fillWidth: true
        QQC2.Label { text: "系統狀態"; color: root.ink; font.pixelSize: (parent.large ? 20 : 14) * root.zoom; font.bold: true }
        Item { Layout.fillWidth: true }
        QQC2.Label { text: `開機 ${root.duration(root.now.uptime || 0)}`; color: root.ink2; font.pixelSize: (parent.large ? 12 : 11) * root.zoom }
    }

    // 四張曲線圖，兩兩並排
    component Charts: GridLayout {
        id: grid
        property bool large: false
        property real chartHeight: 47 * root.zoom
        columns: 2
        columnSpacing: (large ? 28 : 16) * root.zoom
        rowSpacing: (large ? 12 : 11) * root.zoom
        Layout.fillWidth: true
        Repeater {
            model: root.items
            Tile {
                required property var modelData
                key: modelData[0]; name: modelData[1]; colors: modelData[2]; large: grid.large
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                Chart {
                    Layout.fillWidth: true
                    Layout.topMargin: 4 * root.zoom
                    Layout.preferredHeight: grid.chartHeight
                    series: modelData[3]; range: modelData[4]
                    stroke: Math.max(1, 1.4 * root.zoom)
                }
            }
        }
    }

    // 電量和磁碟並排，沒有電池的電腦只有磁碟
    component Meters: RowLayout {
        id: meters
        property bool large: false
        spacing: (large ? 28 : 16) * root.zoom
        Layout.fillWidth: true
        Repeater {
            model: (root.battery ? [["battery", "電量", root.batteryColors]] : []).concat([["disk", "磁碟", root.diskColors]])
            Tile {
                required property var modelData
                key: modelData[0]; name: modelData[1]; colors: modelData[2]; large: meters.large
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                Bar {
                    Layout.fillWidth: true
                    Layout.topMargin: 4 * root.zoom
                    Layout.preferredHeight: (meters.large ? 10 : 8) * root.zoom
                    percent: root.percentOf(modelData[0])
                    fill: modelData[2][0]; track: modelData[2][1]
                }
            }
        }
    }

    // ---- 桌面上的小卡片 ----

    compactRepresentation: Item {
        Layout.preferredWidth: 300 * root.zoom
        Layout.preferredHeight: card.implicitHeight + 28 * root.zoom
        Layout.minimumWidth: 200 * root.zoom
        Layout.minimumHeight: Layout.preferredHeight

        Rectangle {
            anchors.fill: parent
            radius: 12 * root.zoom
            color: Qt.rgba(25 / 255, 25 / 255, 25 / 255, root.config.opacity)
        }
        ColumnLayout {
            id: card
            anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: 14 * root.zoom }
            spacing: 11 * root.zoom
            Title { }
            Charts { }
            Meters { }
        }
        MouseArea {
            anchors.fill: parent
            onClicked: root.expanded = !root.expanded
        }
    }

    // ---- 放大頁 ----

    fullRepresentation: Item {
        id: full
        readonly property real pad: 28 * root.zoom
        Layout.preferredWidth: 900 * root.zoom
        Layout.minimumWidth: 900 * root.zoom
        Layout.preferredHeight: Math.max(page.implicitHeight, side.implicitHeight) + 2 * pad
        Layout.minimumHeight: Layout.preferredHeight

        Rectangle { anchors.fill: parent; radius: 12; color: "#191919" }

        ColumnLayout {
            id: page
            x: full.pad; y: full.pad
            width: full.width - 3 * full.pad - sideBox.width
            spacing: 12 * root.zoom
            Title { id: title; large: true }
            Charts { id: charts; large: true; chartHeight: 70 * root.zoom }
            Meters { id: meters; large: true }

            // 電量變化
            ColumnLayout {
                id: chargeBox
                visible: root.battery !== null
                Layout.fillWidth: true
                spacing: 4 * root.zoom
                RowLayout {
                    QQC2.Label { text: `電量變化（每格 ${root.chargeAxis()[0]} 小時）`; color: root.ink2; font.pixelSize: 12 * root.zoom }
                    Item { Layout.fillWidth: true }
                    QQC2.Label {
                        text: root.charge.length && root.battery ? `${Math.round(root.charge[0][1])}% → ${Math.round(root.battery.percent)}%` : ""
                        color: root.ink2; font.pixelSize: 12 * root.zoom
                    }
                }
                Canvas {
                    id: chargeChart
                    Layout.fillWidth: true
                    Layout.preferredHeight: 70 * root.zoom
                    property var samples: root.charge
                    onSamplesChanged: requestPaint()
                    onWidthChanged: requestPaint()
                    onPaint: {
                        const cr = getContext("2d"), w = width, size = 11 * root.zoom, axis = Math.round(size * 1.6), h = height - axis;
                        const [unit, count] = root.chargeAxis(), step = w / count, stroke = Math.max(1, 1.4 * root.zoom);
                        cr.reset();
                        cr.strokeStyle = root.line; cr.lineWidth = 1;
                        cr.beginPath();
                        for (let i = 0; i < count; i++) { const x = Math.round(i * step) + 0.5; cr.moveTo(x, 0); cr.lineTo(x, h); }
                        cr.moveTo(0, h - 0.5); cr.lineTo(w, h - 0.5);
                        cr.stroke();
                        cr.font = `${size}px sans-serif`;
                        cr.fillStyle = root.ink2;
                        let edge = -1;      // 上一個標籤的右邊，會疊到的就不寫
                        const write = (i, text) => {
                            const length = cr.measureText(text).width, x = Math.max(0, Math.min(w - length, i * step - length / 2));
                            if (x < edge) return;
                            cr.fillText(text, Math.round(x), h + size * 1.3);
                            edge = x + length + stroke * 6;
                        };
                        for (let i = 0; i < count; i++) write(i, `${parseFloat(((count - i) * unit).toFixed(1))}${i ? "" : " 小時前"}`);
                        write(count, "現在");
                        if (!root.battery) return;
                        const t = Date.now() / 1000;
                        const pts = root.charge.concat([[t, root.battery.percent]]).map(p => [w - (t - p[0]) / 3600 / unit * step, p[1] / 100]);
                        cr.save(); cr.beginPath(); cr.rect(0, 0, w, h); cr.clip();
                        const color = Qt.color(root.batteryColors[0]), rise = h - 1 - 2 * stroke;
                        const y = part => stroke + rise * (1 - Math.max(0, Math.min(1, part)));
                        cr.lineWidth = stroke; cr.lineJoin = "round";
                        cr.beginPath(); pts.forEach((p, i) => i ? cr.lineTo(p[0], y(p[1])) : cr.moveTo(p[0], y(p[1])));
                        cr.lineTo(pts[pts.length - 1][0], h - 1); cr.lineTo(pts[0][0], h - 1); cr.closePath();
                        cr.fillStyle = Qt.rgba(color.r, color.g, color.b, 0.22); cr.fill();
                        cr.beginPath(); pts.forEach((p, i) => i ? cr.lineTo(p[0], y(p[1])) : cr.moveTo(p[0], y(p[1])));
                        cr.strokeStyle = color; cr.stroke();
                        cr.restore();
                    }
                }
            }

            // 最吃資源的程式
            RowLayout {
                id: rankings
                Layout.fillWidth: true
                Layout.topMargin: 2 * root.zoom
                spacing: 28 * root.zoom
                Repeater {
                    model: [["cpu", "最吃 CPU 的程式", root.cpuColors], ["memory", "最吃記憶體的程式", root.memoryColors]]
                    ColumnLayout {
                        id: ranking
                        required property var modelData
                        readonly property var rows: root.programs ? root.programs[modelData[0]] : []
                        Layout.fillWidth: true
                        Layout.preferredWidth: 1
                        Layout.alignment: Qt.AlignTop
                        spacing: 2 * root.zoom
                        RowLayout {
                            QQC2.Label { text: ranking.modelData[1]; color: root.ink2; font.pixelSize: 12 * root.zoom }
                            Item { Layout.fillWidth: true }
                            QQC2.Label { visible: !root.programs; text: "讀取中…"; color: root.ink2; font.pixelSize: 12 * root.zoom }
                        }
                        Repeater {
                            model: 5
                            ColumnLayout {
                                id: row
                                required property int index
                                readonly property var item: ranking.rows[index]
                                Layout.fillWidth: true
                                Layout.topMargin: 3 * root.zoom
                                spacing: 2 * root.zoom
                                // 有資料才由上往下依序淡入
                                opacity: item ? 1 : 0
                                Behavior on opacity { SequentialAnimation { PauseAnimation { duration: row.index * 45 } NumberAnimation { duration: 380 } } }
                                RowLayout {
                                    QQC2.Label {
                                        text: row.item ? row.item.name : " "
                                        color: root.ink; font.pixelSize: 12 * root.zoom
                                        elide: Text.ElideRight; Layout.fillWidth: true
                                    }
                                    QQC2.Label {
                                        text: !row.item ? " " : ranking.modelData[0] === "cpu" ? (row.item.value < 1 ? "<1%" : `${Math.round(row.item.value)}%`) : root.bytes(row.item.value, 1024)
                                        color: root.ink2; font.pixelSize: 12 * root.zoom
                                    }
                                }
                                Bar {
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: 4 * root.zoom
                                    fill: ranking.modelData[2][0]; track: ranking.modelData[2][1]
                                    percent: !row.item ? 0 : ranking.modelData[0] === "cpu" ? row.item.value : row.item.value / (root.now.total || 1) * 100
                                }
                            }
                        }
                    }
                }
            }
        }

        // 右邊一欄：所有溫度感測器和每張網路卡
        Item {
            id: sideBox
            anchors { top: parent.top; bottom: parent.bottom; right: parent.right; topMargin: full.pad; bottomMargin: full.pad; rightMargin: full.pad }
            width: 300 * root.zoom
            Rectangle { width: 1; height: parent.height; color: Qt.rgba(1, 1, 1, 0.08) }
            ColumnLayout {
                id: side
                x: full.pad; width: parent.width - full.pad
                spacing: 0
                DotLabel { text: "所有溫度感測器"; dot: root.heatColors[0]; size: 14 * root.zoom; Layout.topMargin: 4 * root.zoom }
                QQC2.Label {
                    visible: !root.sensors.length
                    text: "找不到溫度感測器"; color: root.ink2; font.pixelSize: 12 * root.zoom; Layout.topMargin: 8 * root.zoom
                }
                Repeater {
                    model: root.sensors
                    ColumnLayout {
                        required property var modelData
                        readonly property bool hot: modelData[1] >= root.config.hot
                        Layout.fillWidth: true
                        Layout.topMargin: 6 * root.zoom
                        spacing: 3 * root.zoom
                        RowLayout {
                            QQC2.Label {
                                text: (hot ? "⚠ " : "") + modelData[0]; color: hot ? root.alert : root.ink
                                font.pixelSize: 12 * root.zoom; elide: Text.ElideRight; Layout.fillWidth: true
                            }
                            QQC2.Label { text: `${Math.round(modelData[1])}°C`; color: hot ? root.alert : root.ink2; font.pixelSize: 12 * root.zoom; font.bold: true }
                        }
                        Bar {
                            Layout.fillWidth: true; Layout.preferredHeight: 3 * root.zoom
                            fill: root.heatColors[0]; track: root.heatColors[1]; percent: modelData[1]
                        }
                    }
                }
                DotLabel { text: "所有網路連線"; dot: root.networkColors[0]; size: 14 * root.zoom; Layout.topMargin: 18 * root.zoom }
                Repeater {
                    model: root.links
                    ColumnLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.topMargin: 8 * root.zoom
                        spacing: 1 * root.zoom
                        RowLayout {
                            QQC2.Label { text: modelData.label; color: root.ink; font.pixelSize: 12 * root.zoom; elide: Text.ElideRight; Layout.fillWidth: true }
                            QQC2.Label { text: `↓ ${root.bytes(modelData.down)}/s  ↑ ${root.bytes(modelData.up)}/s`; color: root.ink2; font.pixelSize: 12 * root.zoom; font.bold: true }
                        }
                        QQC2.Label {
                            text: `${modelData.state} · 開機後收到 ${root.bytes(modelData.received)}，送出 ${root.bytes(modelData.sent)}`
                            color: root.ink2; font.pixelSize: 10 * root.zoom; elide: Text.ElideRight; Layout.fillWidth: true
                        }
                    }
                }
            }
        }

        Appear { target: title; active: root.expanded; order: 0 }
        Appear { target: charts; active: root.expanded; order: 1 }
        Appear { target: meters; active: root.expanded; order: 2 }
        Appear { target: chargeBox; active: root.expanded; order: 3 }
        Appear { target: rankings; active: root.expanded; order: 4 }
        Appear { target: sideBox; active: root.expanded; order: 2 }
    }

}

// 天氣：桌面上是現在的天氣和未來 5 天；點一下打開放大頁，有體感、濕度、風、
// 接下來 24 小時的溫度和降雨、7 天預報，以及日出日落、月相、星座、農曆、節氣等資料。
// 放大頁點某一天（或按 ←/→）看那天的逐時圖和資料，再點一次回到接下來 24 小時
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore
import "weather.js" as Weather
import "astro.js" as Astro
import "icons.js" as Icons
import "lunar.js" as Lunar

PlasmoidItem {
    id: root

    readonly property color ink: "#efefef"
    readonly property color ink2: "#9c9c9c"
    readonly property color line: "#383838"
    readonly property color alert: "#fbb315"       // 只用於警示
    readonly property color heat: "#e0703a"
    readonly property color rainColor: "#338ced"
    readonly property int refreshMinutes: 15
    readonly property int relocateMinutes: 180     // 自動定位時，幾分鐘重新定位一次
    readonly property int staleMinutes: 120        // 資料超過幾分鐘沒更新時提醒
    readonly property int hoursShown: 24
    readonly property int slot: 3                  // 每幾小時標一次數字

    readonly property var config: Plasmoid.configuration
    readonly property real zoom: config.scale || 1

    property var place: null        // {name, latitude, longitude, detected}
    property real locatedAt: 0      // 上次嘗試定位的時間（毫秒）
    property bool campus: false     // 連的是 IP 看不出位置的學術網路
    property var report: null       // 最新的天氣
    property real dataAt: 0
    property string problem: ""
    property int request: 0         // 只採用最後一次查詢的結果
    property bool busy: false
    property string day: ""         // 放大頁選了哪一天，空的是接下來 24 小時
    property string zone: ""        // 電腦的時區，沒填城市時用
    property real tick: 0           // 每分鐘變一次，讓和時間有關的文字更新

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: compactRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    Exec { id: exec }

    Component.onCompleted: {
        exec.run("timedatectl show -p Timezone --value 2>/dev/null || readlink /etc/localtime", out => {
            zone = out.trim().split("\n")[0].replace(/^.*zoneinfo\//, "");
            load();
        });
    }

    // 每分鐘看一次，而不是等 15 分鐘，這樣電腦睡醒或網路恢復後很快就會更新
    Timer {
        interval: 60000; running: true; repeat: true
        onTriggered: {
            root.tick = Date.now();
            if (root.problem || root.age() >= root.refreshMinutes) root.load();
        }
    }
    // 城市打完字才去查
    Timer {
        id: typing
        interval: 1200
        onTriggered: {
            root.place = null; root.locatedAt = 0; root.report = null; root.problem = ""; root.day = "";
            root.busy = false;      // 前一個城市還沒查完也不等了
            root.load();
        }
    }
    Connections {
        target: root.config
        function onCityChanged() { if (!root.place || !root.place.detected) typing.restart(); }
        function onAutoChanged() { typing.restart(); }
    }

    onExpandedChanged: if (!expanded) day = ""

    function age() { return (Date.now() - dataAt) / 60000; }

    // 定位不到就沿用上次的位置，從來沒定位到過才用設定的城市。
    // 在學術網路上 IP 看不出位置，改用設定的城市
    function locatePlace() {
        const byCity = () => Weather.locate(config.city, zone);
        if (config.auto && Date.now() - locatedAt >= relocateMinutes * 60000) {
            locatedAt = Date.now();
            return Weather.detect().then(found => {
                campus = !found;
                if (found) return found;
                return !place || place.detected ? byCity() : place;
            }, error => {
                console.log("desk-weather: " + error.message);
                if (!place || !place.detected) locatedAt = 0;      // 下次更新時再試
                return place || byCity();
            });
        }
        if (config.auto && campus && (!place || place.detected)) return byCity();
        return place ? Promise.resolve(place) : byCity();
    }

    function load() {
        if (busy) return;
        busy = true;
        const id = ++request;
        locatePlace().then(found => {
            if (id !== request) return;
            if (found && place && (found.latitude !== place.latitude || found.longitude !== place.longitude)) report = null;
            place = found;
            if (!found) { busy = false; problem = `找不到「${String(config.city).trim()}」`; return; }
            return Weather.forecast(found).then(result => {
                if (id !== request) return;
                report = result;
                dataAt = Date.now();
                busy = false;
                problem = "";
                if (day && !days().some(d => d.date === day)) day = "";
            });
        }).catch(error => {
            if (id !== request) return;
            busy = false;
            problem = "連不上天氣服務";
            console.log("desk-weather: " + error.message);
        });
    }

    // 那個城市現在的時間，格式和資料裡的一樣
    function localTime() {
        tick;
        return new Date(Date.now() + report.offset * 1000).toISOString().slice(0, 16);
    }

    // 從今天開始的每一天
    function days() {
        if (!report) return [];
        const today = localTime().slice(0, 10);
        return report.days.filter(d => d.date >= today);
    }

    function dayName(date) {
        if (report && date === localTime().slice(0, 10)) return "今天";
        return "週" + "日一二三四五六"[new Date(date + "T00:00:00Z").getUTCDay()];
    }

    function shortDate(date) { return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`; }

    // 逐時圖要畫的小時：選了某天就是那一天，不然從現在開始
    function hours() {
        if (!report) return [];
        const from = day ? `${day}T00:00` : localTime().slice(0, 13) + ":00";
        const start = report.hours.findIndex(hour => hour.time >= from);
        return start < 0 ? [] : report.hours.slice(start, start + hoursShown);
    }

    // 城市名稱旁邊的字：平常是更新時間，有問題時說明原因
    function status() {
        tick;
        if (!report) return [problem || "讀取中…", !!problem];
        const time = report.now.time.slice(11);
        const isAway = report.offset !== -new Date().getTimezoneOffset() * 60;
        if (age() >= staleMinutes) return [`⚠ ${time} 之後沒有更新`, true];
        const source = !config.auto ? "" : place && place.detected ? "自動定位 · " : campus ? "學術網路 · " : "定位不到 · ";
        return [source + (isAway ? `當地 ${time}` : `${time} 更新`), false];
    }

    // 農曆，例如 "十一月初十"。月份名稱用一般月曆上的寫法
    function lunarText(date) {
        const lunar = Lunar.lunarDate(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8)));
        if (!lunar) return "—";
        const months = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
        return (lunar[2] ? "閏" : "") + months[lunar[0] - 1] + Lunar.dayName(lunar[1]);
    }

    // 曲線和橫條的高度，都換算成 0 到 1
    function shape() {
        const list = hours(), temps = list.map(hour => hour.temp);
        const least = Math.min.apply(null, temps), most = Math.max.apply(null, temps);
        const spread = Math.max(4, most - least), middle = (least + most) / 2;
        const slots = [];
        for (let i = 0; i < hoursShown / slot; i++) slots.push(list.slice(i * slot, (i + 1) * slot));
        return {
            temps: temps.map(temp => 0.5 + (temp - middle) / spread),
            rains: slots.map(s => Math.max.apply(null, [0].concat(s.map(hour => hour.rain || 0))) / 100),
            labels: slots.map(s => s.length ? {
                temp: Weather.degrees(s[0].temp), hour: `${Number(s[0].time.slice(11, 13))} 時`,
                rain: Weather.percent(s.every(hour => hour.rain === null) ? null : Math.max.apply(null, s.map(hour => hour.rain || 0))),
            } : null),
        };
    }

    // 看的那天的資料：選了某天就是那天，不然是今天和現在
    function facts() {
        const empty = { title: " ", values: {}, phase: null, south: false };
        if (!report || !place) return empty;
        const today = localTime().slice(0, 10), date = day || today, isNow = !day;
        const d = report.days.find(item => item.date === date), values = {};
        const offset = report.offset * 1000, start = Date.parse(date + "T00:00:00Z") - offset;
        const at = isNow ? Date.now() : start + Astro.DAY / 2;      // 月相和星座看哪個時間
        const clock = ms => ms === null ? "這天沒有" : new Date(ms + offset + 30000).toISOString().slice(11, 16);
        const known = v => v !== null && v !== undefined;
        values.sunrise = d && d.sunrise;
        values.sunset = d && d.sunset;
        values.daylight = d && known(d.daylight) ? Weather.duration(d.daylight) : null;
        values.sunshine = d && known(d.sunshine) ? `${(d.sunshine / 3600).toFixed(1)} 小時` : null;
        const moon = Astro.riseSet(Astro.moon, start, place.latitude, place.longitude);
        values.moonrise = clock(moon.rise);
        values.moonset = clock(moon.set);
        const phase = Astro.moonPhase(at);
        values.phase = `${phase.name} ${Math.round(phase.lit * 100)}%`;
        values.age = `${phase.age.toFixed(1)} 天`;
        values.sign = Astro.sunSign(at);
        values.moonSign = Astro.moonSign(at);
        values.lunar = lunarText(date);
        const term = Astro.nextTerm(start);
        if (term) {
            const when = new Date(Date.parse(date + "T00:00:00Z") + term.days * Astro.DAY);
            values.term = term.days ? `${term.name} ${when.getUTCMonth() + 1}/${when.getUTCDate()}` : `${term.name}（當天）`;
        }
        // 現在就用這個小時的數字，其他天用整天的
        const list = report.hours.filter(hour => hour.time.startsWith(date));
        const hour = isNow && report.hours.find(item => item.time === localTime().slice(0, 13) + ":00");
        const pick = (key, combine) => hour ? hour[key] : list.length ? combine(list.map(item => item[key])) : null;
        const direction = hour ? hour.direction : d && d.direction;
        const gust = hour ? hour.gust : d && d.gust;
        values.direction = known(direction) ? Weather.windFrom(direction) : null;
        values.gust = known(gust) ? `${Math.round(gust)} km/h` : null;
        values.rainfall = d && known(d.rainfall) ? `${d.rainfall.toFixed(1)} mm` : null;
        const pressure = pick("pressure", Weather.average), dew = pick("dew", Weather.average), cloud = pick("cloud", Weather.average);
        const visibility = pick("visibility", v => Math.min.apply(null, v.filter(x => x !== null)));
        values.pressure = known(pressure) ? `${Math.round(pressure)} hPa` : null;
        values.dew = known(dew) ? Weather.degrees(dew) : null;
        values.cloud = known(cloud) ? Weather.percent(cloud) : null;
        values.visibility = known(visibility) && isFinite(visibility)
            ? `${visibility >= 10000 ? Math.round(visibility / 1000) : (visibility / 1000).toFixed(1)} km` : null;
        values.uv = d && known(d.uv) ? `${Math.round(d.uv)} · ${Weather.uvLevel(d.uv)}` : null;
        return { title: `${dayName(date)} ${shortDate(date)}` + (isNow ? " · 現在" : ""), values: values, phase: phase, south: place.latitude < 0 };
    }

    // 再選一次同一天就是取消
    function pick(date) {
        day = day === date ? "" : date;
    }

    // ---- 元件 ----

    component WeatherIcon: Canvas {
        property string kind: "cloudy"
        property bool night: false
        property real size: 30
        implicitWidth: size
        implicitHeight: size
        onKindChanged: requestPaint()
        onNightChanged: requestPaint()
        onSizeChanged: requestPaint()
        onPaint: {
            const ctx = getContext("2d");
            ctx.reset();
            Icons.draw(ctx, width, kind, night);
        }
    }

    component Words: QQC2.Label {
        property real size: 12
        color: root.ink
        font.pixelSize: size * root.zoom
    }

    // 城市名稱和狀態
    component TitleRow: RowLayout {
        property bool large: false
        readonly property var info: root.status()
        Layout.fillWidth: true
        Layout.preferredHeight: (large ? 20 : 14) * 1.6 * root.zoom
        Words {
            text: root.place ? root.place.name : String(root.config.city).trim() || "天氣"
            size: parent.large ? 20 : 14; font.bold: true
            elide: Text.ElideRight
            Layout.maximumWidth: (parent.large ? 290 : 135) * root.zoom
        }
        Item { Layout.fillWidth: true }
        Words { text: parent.info[0]; size: parent.large ? 12 : 11; color: parent.info[1] ? root.alert : root.ink2 }
    }

    // 現在的天氣：圖示、溫度，旁邊是說明
    component Summary: RowLayout {
        id: summary
        property bool large: false
        readonly property var now: root.report ? root.report.now : null
        readonly property var today: root.days()[0]
        readonly property var kind: now ? Weather.describe(now.code) : ["cloudy", "—"]
        spacing: 0
        WeatherIcon {
            size: (summary.large ? 76 : 62) * root.zoom
            kind: summary.kind[0]; night: !!summary.now && summary.now.night
            opacity: summary.now ? 1 : 0.25
        }
        Words {
            text: summary.now ? Weather.degrees(summary.now.temp) : "—"
            size: summary.large ? 50 : 40; font.bold: true
            Layout.leftMargin: 10 * root.zoom
        }
        Column {
            Layout.leftMargin: (summary.large ? 26 : 14) * root.zoom
            Words { text: summary.kind[1]; size: summary.large ? 18 : 14; font.bold: true }
            Words { text: summary.today ? `${Weather.degrees(summary.today.low)} – ${Weather.degrees(summary.today.high)}` : " "; size: summary.large ? 13 : 12; color: root.ink2 }
            Words { text: summary.today ? `降雨 ${Weather.percent(summary.today.rain)}` : " "; size: summary.large ? 13 : 12; color: root.ink2 }
        }
        Column {
            visible: summary.large
            Layout.leftMargin: 26 * root.zoom
            Words { text: summary.now ? `體感 ${Weather.degrees(summary.now.feels)}` : " "; size: 13; color: root.ink2 }
            Words { text: summary.now ? `濕度 ${Weather.percent(summary.now.humidity)}` : " "; size: 13; color: root.ink2 }
            Words { text: summary.now ? `風 ${Weather.windLevel(summary.now.wind)} 級 · ${Math.round(summary.now.wind)} km/h` : " "; size: 13; color: root.ink2 }
        }
        Column {
            visible: summary.large
            Layout.leftMargin: 26 * root.zoom
            Words { text: summary.today ? `日出 ${summary.today.sunrise}` : " "; size: 13; color: root.ink2 }
            Words { text: summary.today ? `日落 ${summary.today.sunset}` : " "; size: 13; color: root.ink2 }
            Words {
                text: summary.today && summary.today.uv !== null ? `紫外線 ${Math.round(summary.today.uv)} · ${Weather.uvLevel(summary.today.uv)}` : " "
                size: 13; color: root.ink2
            }
        }
        Item { Layout.fillWidth: true }
    }

    // 未來幾天並排。放大頁的可以點
    component DayStrip: RowLayout {
        id: strip
        property bool large: false
        readonly property var list: root.days()
        Layout.fillWidth: true
        spacing: 0
        Repeater {
            model: strip.large ? 7 : 5
            Rectangle {
                id: column
                required property int index
                readonly property var info: strip.list[index] || null
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                implicitHeight: content.implicitHeight + (strip.large ? 10 * root.zoom : 0)
                radius: 8 * root.zoom
                color: Qt.rgba(1, 1, 1, !strip.large || !info ? 0 : info.date === root.day ? 0.13 : area.containsMouse ? 0.07 : 0)
                Column {
                    id: content
                    anchors.centerIn: parent
                    Words {
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: column.info ? root.dayName(column.info.date) : " "
                        size: strip.large ? 13 : 12; color: column.index ? root.ink2 : root.ink
                    }
                    WeatherIcon {
                        anchors.horizontalCenter: parent.horizontalCenter
                        size: (strip.large ? 34 : 30) * root.zoom
                        kind: column.info ? Weather.describe(column.info.code)[0] : "cloudy"
                        opacity: column.info ? 1 : 0.25
                    }
                    Words {
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: column.info ? `${Weather.degrees(column.info.low)} ${Weather.degrees(column.info.high)}` : " "
                        size: strip.large ? 13 : 12
                    }
                    // 水滴加上降雨機率
                    Row {
                        anchors.horizontalCenter: parent.horizontalCenter
                        WeatherIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            visible: !!column.info
                            size: (strip.large ? 12 : 11) * root.zoom; kind: "drop"
                        }
                        Words { text: column.info ? Weather.percent(column.info.rain) : " "; size: strip.large ? 12 : 11; color: root.ink2 }
                    }
                }
                MouseArea {
                    id: area
                    anchors.fill: parent
                    enabled: strip.large && !!column.info
                    hoverEnabled: true
                    onClicked: root.pick(column.info.date)
                }
            }
        }
    }

    // 月亮被照亮的部分。北半球漸盈時亮在右邊
    component Moon: Canvas {
        property var phase: null
        property bool south: false
        onPhaseChanged: requestPaint()
        onPaint: {
            const ctx = getContext("2d"), r = Math.min(width, height) / 2 - 0.5;
            ctx.reset();
            ctx.translate(width / 2, height / 2);
            ctx.fillStyle = Qt.rgba(0.27, 0.28, 0.31, 1);
            ctx.beginPath(); ctx.arc(0, 0, r, 0, 2 * Math.PI); ctx.fill();
            if (!phase) return;
            const waning = phase.angle > 180;
            if (waning !== south) ctx.scale(-1, 1);
            const turn = (waning ? 360 - phase.angle : phase.angle) * Math.PI / 180;
            ctx.fillStyle = Qt.rgba(0.93, 0.93, 0.88, 1);
            ctx.beginPath();
            ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
            ctx.save();
            ctx.scale(Math.cos(turn) || 1e-6, 1);
            ctx.arc(0, 0, r, Math.PI / 2, -Math.PI / 2, true);
            ctx.restore();
            ctx.fill();
        }
    }

    // ---- 桌面上的小卡片 ----

    compactRepresentation: Item {
        Layout.preferredWidth: 300 * root.zoom
        Layout.preferredHeight: Math.ceil((card.implicitHeight + 28 * root.zoom) / 10) * 10
        Layout.minimumWidth: Layout.preferredWidth
        Layout.minimumHeight: Layout.preferredHeight

        Rectangle {
            anchors.fill: parent
            radius: 12 * root.zoom
            color: Qt.rgba(25 / 255, 25 / 255, 25 / 255, root.config.opacity)
        }
        ColumnLayout {
            id: card
            anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: 14 * root.zoom }
            spacing: 0
            TitleRow { }
            Summary { Layout.topMargin: 8 * root.zoom }
            DayStrip { Layout.topMargin: 12 * root.zoom }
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
        readonly property var info: root.facts()
        Layout.preferredWidth: 640 * root.zoom
        Layout.minimumWidth: Layout.preferredWidth
        Layout.preferredHeight: page.implicitHeight + 2 * pad
        Layout.minimumHeight: Layout.preferredHeight

        focus: true
        // ←/→ 換天：接下來 24 小時、第一天、第二天…
        Keys.onPressed: event => {
            const step = event.key === Qt.Key_Left ? -1 : event.key === Qt.Key_Right ? 1 : 0;
            if (!step) return;
            event.accepted = true;
            const dates = [""].concat(root.days().slice(0, 7).map(d => d.date));
            const next = dates.indexOf(root.day) + step;
            if (next >= 0 && next < dates.length) root.day = dates[next];
        }

        Rectangle { anchors.fill: parent; radius: 12; color: "#191919" }

        ColumnLayout {
            id: page
            x: full.pad; y: full.pad
            width: full.width - 2 * full.pad
            spacing: 0

            TitleRow { id: title; large: true }
            Summary { id: summary; large: true; Layout.topMargin: 4 * root.zoom }

            // 逐時圖：溫度曲線、降雨的橫條、幾點
            ColumnLayout {
                id: hourly
                Layout.fillWidth: true
                Layout.topMargin: 10 * root.zoom
                spacing: 4 * root.zoom
                RowLayout {
                    Words { text: !root.report ? " " : root.day ? `${root.dayName(root.day)} ${root.shortDate(root.day)}` : "接下來 24 小時"; size: 13 }
                    Item { Layout.fillWidth: true }
                    Rectangle { width: 8 * root.zoom; height: width; radius: width / 2; color: root.heat }
                    Words { text: "溫度"; size: 11 }
                    Item { width: 8 * root.zoom }
                    Rectangle { width: 8 * root.zoom; height: width; radius: width / 2; color: root.rainColor }
                    Words { text: "降雨機率"; size: 11 }
                }
                Canvas {
                    id: plot
                    Layout.fillWidth: true
                    Layout.preferredHeight: 150 * root.zoom
                    property var target: root.shape()
                    property var from: null
                    property var shown: target
                    property real progress: 1
                    // 換天時曲線慢慢變形成那天的樣子
                    onTargetChanged: {
                        if (shown && shown.temps.length === target.temps.length && shown.temps.length) {
                            from = shown; progress = 0; morph.restart();
                        } else { from = null; progress = 1; requestPaint(); }
                    }
                    NumberAnimation { id: morph; target: plot; property: "progress"; from: 0; to: 1; duration: 450; easing.type: Easing.InOutCubic }
                    onProgressChanged: requestPaint()
                    onWidthChanged: requestPaint()
                    onPaint: {
                        const ctx = getContext("2d"), w = width, h = height, s = root.zoom;
                        ctx.reset();
                        const t = target, f = from, p = progress;
                        const mix = (a, b) => b.map((v, i) => a && a[i] !== undefined ? a[i] + (v - a[i]) * p : v);
                        const temps = f ? mix(f.temps, t.temps) : t.temps, rains = f ? mix(f.rains, t.rains) : t.rains;
                        shown = { temps: temps, rains: rains, labels: t.labels };
                        const label = 12 * 1.5 * s, small = 11 * 1.5 * s, bars = 26 * s, gap = 5 * s, radius = 3 * s;
                        const slots = root.hoursShown / root.slot, slotWidth = w / slots;
                        const base = h - small - gap, low = base - bars - small - gap, high = label + gap;
                        const x = i => (i + root.slot / 2) * w / root.hoursShown;
                        const y = i => low - (low - high) * temps[i];
                        // 降雨機率：底線上的橫條，上面兩角是圓的
                        const barWidth = Math.round(slotWidth * 0.5);
                        ctx.fillStyle = root.rainColor;
                        rains.forEach((rain, i) => {
                            const height = bars * rain, r = Math.min(radius, height), left = Math.round((i + 0.5) * slotWidth - barWidth / 2), top = base - height;
                            if (height < 1) return;
                            ctx.beginPath();
                            ctx.moveTo(left, base);
                            ctx.arc(left + r, top + r, r, Math.PI, 1.5 * Math.PI, false);
                            ctx.arc(left + barWidth - r, top + r, r, 1.5 * Math.PI, 2 * Math.PI, false);
                            ctx.lineTo(left + barWidth, base);
                            ctx.closePath();
                            ctx.fill();
                        });
                        ctx.strokeStyle = root.line; ctx.lineWidth = 1;
                        ctx.beginPath(); ctx.moveTo(0, base + 0.5); ctx.lineTo(w, base + 0.5); ctx.stroke();
                        // 最後一個點會超出右邊，所以少畫一個
                        const count = Math.min(temps.length, root.hoursShown - 1), stroke = Math.max(1, 2 * s);
                        if (count >= 2) {
                            ctx.strokeStyle = ctx.fillStyle = root.heat;
                            ctx.lineWidth = stroke; ctx.lineJoin = "round"; ctx.lineCap = "round";
                            ctx.beginPath();
                            for (let i = 0; i < count; i++) i ? ctx.lineTo(x(i), y(i)) : ctx.moveTo(x(i), y(i));
                            ctx.stroke();
                            for (let i = 0; i < count; i += root.slot) { ctx.beginPath(); ctx.arc(x(i), y(i), stroke * 1.6, 0, 2 * Math.PI); ctx.fill(); }
                        }
                        // 數字
                        ctx.textAlign = "center";
                        t.labels.forEach((item, i) => {
                            if (!item) return;
                            const center = (i + 0.5) * slotWidth;
                            ctx.font = `${12 * s}px sans-serif`; ctx.fillStyle = root.ink;
                            if (temps[i * root.slot] !== undefined) ctx.fillText(item.temp, center, y(i * root.slot) - gap / 2 - 4 * s);
                            ctx.font = `${11 * s}px sans-serif`; ctx.fillStyle = root.ink2;
                            ctx.fillText(item.rain, center, base - bars * rains[i] - 4 * s);
                            ctx.fillText(item.hour, center, base + gap + 11 * s);
                        });
                    }
                }
            }

            DayStrip { id: strip; large: true; Layout.topMargin: 12 * root.zoom }

            // 日月和其他資料
            ColumnLayout {
                id: factsBox
                Layout.fillWidth: true
                Layout.topMargin: 12 * root.zoom
                spacing: 7 * root.zoom
                Rectangle { Layout.fillWidth: true; height: 1; color: root.line }
                Words { text: full.info.title; size: 13; Layout.topMargin: 1 * root.zoom }
                GridLayout {
                    Layout.fillWidth: true
                    columns: 4
                    rowSpacing: 7 * root.zoom
                    columnSpacing: 0
                    Repeater {
                        model: [["日出", "sunrise"], ["日落", "sunset"], ["白天長度", "daylight"], ["日照", "sunshine"],
                            ["月出", "moonrise"], ["月沒", "moonset"], ["月相", "phase"], ["月齡", "age"],
                            ["太陽星座", "sign"], ["月亮星座", "moonSign"], ["農曆", "lunar"], ["下一個節氣", "term"],
                            ["風向", "direction"], ["陣風", "gust"], ["雨量", "rainfall"], ["氣壓", "pressure"],
                            ["露點", "dew"], ["雲量", "cloud"], ["能見度", "visibility"], ["紫外線", "uv"]]
                        Column {
                            required property var modelData
                            Layout.fillWidth: true
                            Layout.preferredWidth: 1
                            Words { text: modelData[0]; size: 11; color: root.ink2 }
                            Row {
                                height: 22 * root.zoom
                                spacing: 6 * root.zoom
                                Moon {
                                    visible: modelData[1] === "phase"
                                    anchors.verticalCenter: parent.verticalCenter
                                    width: 16 * root.zoom; height: width
                                    phase: full.info.phase; south: full.info.south
                                }
                                Words {
                                    anchors.verticalCenter: parent.verticalCenter
                                    readonly property var value: full.info.values[modelData[1]]
                                    text: value === null || value === undefined ? "—" : value
                                    size: 15; font.bold: true
                                }
                            }
                        }
                    }
                }
            }
        }

        Appear { target: title; active: root.expanded; order: 0 }
        Appear { target: summary; active: root.expanded; order: 1 }
        Appear { target: hourly; active: root.expanded; order: 2 }
        Appear { target: strip; active: root.expanded; order: 3 }
        Appear { target: factsBox; active: root.expanded; order: 4 }
    }
}

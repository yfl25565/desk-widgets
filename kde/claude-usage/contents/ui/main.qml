// Claude 用量：5 小時和每週額度、重置倒數，以及這台電腦上 Claude Code 最近 7 天的 token。
// 小卡片點某一天看那天的數字，連點兩下放大看那天；點其他地方放大看整體。
// 整體頁點某一天換到那天；單日頁按 ←/→ 換天
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore

PlasmoidItem {
    id: root

    readonly property color ink: "#efefef"
    readonly property color ink2: "#9c9c9c"
    readonly property color brand: "#e76624"
    readonly property var sessionColors: ["#338ced", "#1d3350"]
    readonly property var weeklyColors: ["#00a888", "#0d4036"]
    readonly property var tokenColors: ["#9887ef", "#5d529a"]      // 選到的那天、其他天
    readonly property var warningColors: ["#fbb315", "#4a3a12"]
    readonly property var criticalColors: ["#dc3c3d", "#4d2122"]
    readonly property int doubleClick: 400     // 兩下之間最多隔多久（毫秒）

    readonly property var config: Plasmoid.configuration
    readonly property real zoom: config.scale || 1

    property var report: null       // usage.py 的輸出
    property string error: ""
    property bool busy: false
    property string selected: ""    // 點選的日期，空的代表今天
    property string page: "week"    // 放大時看的是哪一頁：整體 "week" 或某一天 "day"
    property bool fromWeek: false   // 單日頁是不是從整體頁點進來的
    property real tick: Date.now()  // 每分鐘變一次，倒數才會更新
    property var lastClick: ["", 0] // [目標, 時間]，用來判斷連點兩下

    readonly property var days: config.showTokens && report && report.days ? report.days : []
    readonly property var shownDay: days.find(d => d.date === selected) || days[days.length - 1] || null

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: compactRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    Plasmoid.contextualActions: [
        PlasmaCore.Action {
            text: "立即更新"
            icon.name: "view-refresh"
            onTriggered: root.refresh(true)
        }
    ]

    Exec { id: exec }

    // 每分鐘重畫倒數；要不要真的查 API 由 usage.py 依間隔決定
    Timer {
        interval: 60000; running: true; repeat: true; triggeredOnStart: true
        onTriggered: { root.tick = Date.now(); root.refresh(false); }
    }
    Connections {
        target: root.config
        function onShowTokensChanged() { root.refresh(false); }
    }

    function refresh(force) {
        if (busy) return;
        busy = true;
        // 少 5 秒，避免剛好差一點而多等一輪
        const args = ["--max-age", String(force ? 0 : config.refreshMinutes * 60 - 5)];
        if (!config.cliRefresh) args.push("--no-cli");
        if (!config.showTokens) args.push("--no-tokens");
        exec.python("usage.py", args, (out, code, err) => {
            busy = false;
            try {
                if (code !== 0) throw new Error(err);
                report = JSON.parse(out);
                error = "";
            } catch (e) {
                console.log("claude-usage: " + e.message);
                error = "讀取用量失敗";
            }
            tick = Date.now();
        });
    }

    function isDouble(target) {
        const now = Date.now(), result = lastClick[0] === target && now - lastClick[1] < doubleClick;
        lastClick = result ? ["", 0] : [target, now];
        return result;
    }

    function select(date) {
        selected = days.length && date === days[days.length - 1].date ? "" : date;
    }

    // 放大後換頁
    function open(name, date) {
        if (name !== page) fromWeek = name === "day";       // 前後換天時不變
        if (date !== undefined) select(date);
        page = name;
        lastClick = ["", 0];
        expanded = true;
    }

    // 從整體頁點進來的單日頁回到整體頁，其他的縮回小卡片
    function back() {
        if (page === "day" && fromWeek) open("week");
        else expanded = false;
    }

    // 小卡片上點一下：點某一天就看那天，再點一次回到今天，連點兩下放大看那天
    function clickDay(date) {
        if (isDouble(date)) { select(date); open("day"); return; }
        if (date === shownDay.date && selected) deselect.restart();     // 可能是連點的第一下，等一下再回到今天
        else select(date);
    }
    Timer { id: deselect; interval: root.doubleClick; onTriggered: root.selected = "" }

    // ---- 文字 ----

    function tokens(n) {
        if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
        if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
        if (n >= 1e3) return Math.round(n / 1e3) + "K";
        return String(n);
    }
    function total(d) { return d.input + d.cache_write + d.output; }

    // ["12/15", "二"]
    function dateParts(day) {
        const p = day.date.split("-").map(Number);
        return [`${p[1]}/${p[2]}`, "日一二三四五六"[new Date(p[0], p[1] - 1, p[2]).getDay()]];
    }

    function two(n) { return String(n).padStart(2, "0"); }

    // "今天 19:10"、"12/23（三）13:00"
    function moment(iso, at) {
        const time = new Date(Math.round(Date.parse(iso) / 60000) * 60000), now = new Date(at || Date.now());
        const clock = `${two(time.getHours())}:${two(time.getMinutes())}`;
        const diff = Math.round((new Date(time).setHours(0, 0, 0, 0) - now.setHours(0, 0, 0, 0)) / 86400000);
        if (diff === 0 || diff === 1) return `${diff ? "明天" : "今天"} ${clock}`;
        return `${time.getMonth() + 1}/${time.getDate()}（${"日一二三四五六"[time.getDay()]}）${clock}`;
    }

    function duration(ms) {
        const minutes = Math.max(1, Math.ceil(ms / 60000));
        const d = Math.floor(minutes / 1440), h = Math.floor(minutes % 1440 / 60), m = minutes % 60;
        if (d) return `${d} 天 ${h} 小時`;
        if (h) return `${h} 小時 ${m} 分`;
        return `${m} 分`;
    }

    // 照目前的速度估計：重置時會用到幾 %，或大約什麼時候用完。left 是離重置還有幾毫秒
    function pace(percent, left, period) {
        const used = period - left, now = Date.now();
        if (used < period * 0.1 || left <= 0 || percent <= 0) return "";     // 剛開始時樣本太少，估不準
        if (percent >= 100) return "⚠ 已經用完";
        const estimate = Math.round(percent * period / used);
        if (estimate < 100) return `照這速度，重置時約 ${estimate}%`;
        return `⚠ 照這速度，約 ${moment(new Date(now + (100 - percent) * used / percent).toISOString(), now)} 用完`;
    }

    // 一個額度現在的樣子
    function limitState(limit) {
        tick;
        const left = limit.resets_at ? Date.parse(limit.resets_at) - Date.now() : null;
        const expired = left !== null && left <= 0;        // 資料是重置前抓的，舊的百分比已經不算數
        const percent = expired ? 0 : limit.percent;
        let colors = limit.kind === "session" ? sessionColors : weeklyColors, mark = "";
        if (percent >= report.critical) { colors = criticalColors; mark = "⚠ 快用完 "; }
        else if (percent >= report.warning) { colors = warningColors; mark = "⚠ 偏高 "; }
        let reset = "尚未開始計時", detail = "尚未開始計時", note = "";
        if (expired) reset = detail = "已重置，等待更新";
        else if (left !== null) {
            reset = `${duration(left)}後重置`;
            detail = `${reset}（${moment(limit.resets_at)}）`;
            note = pace(percent, left, (limit.kind === "session" ? 5 : 7 * 24) * 3600 * 1000);
        }
        return { percent: percent, colors: colors, value: expired ? "—" : `${mark}${Math.round(percent)}%`, reset: reset, detail: detail, pace: note };
    }

    function updated() {
        if (!report || !report.fetched_at) return "";
        const d = new Date(report.fetched_at * 1000);
        return `${two(d.getHours())}:${two(d.getMinutes())} 更新`;
    }

    // ---- 元件 ----

    component Words: QQC2.Label {
        property real size: 12
        color: root.ink
        font.pixelSize: size * root.zoom
    }

    component DotLabel: RowLayout {
        property alias text: label.text
        property color dot
        property real size: 12
        spacing: 6 * root.zoom
        Rectangle { width: 8 * root.zoom; height: width; radius: width / 2; color: parent.dot }
        Words { id: label; size: parent.size }
    }

    // 圓角的橫條；0% 時只有軌道
    component Meter: Rectangle {
        property real percent: 0
        property var colors: root.sessionColors
        radius: height / 2
        color: colors[1]
        Rectangle {
            visible: parent.percent > 0
            height: parent.height
            radius: parent.radius
            color: parent.colors[0]
            width: Math.max(parent.height, parent.width * Math.min(parent.percent, 100) / 100)
            Behavior on width { NumberAnimation { duration: 450; easing.type: Easing.InOutCubic } }
        }
    }

    // 只有上面兩角是圓的長條
    component Column3: Item {
        property real value: 0
        property real max: 1
        property real full: 44
        property real barWidth: 20
        property color fill: root.tokenColors[0]
        implicitHeight: full
        Rectangle {
            readonly property real h: parent.value ? Math.max(2, Math.round(parent.full * parent.value / parent.max)) : 1
            anchors.bottom: parent.bottom
            anchors.horizontalCenter: parent.horizontalCenter
            width: parent.barWidth
            height: h + radius
            anchors.bottomMargin: -radius
            radius: Math.min(4 * root.zoom, h)
            color: parent.value ? parent.fill : "#383838"
            Behavior on height { NumberAnimation { duration: 300; easing.type: Easing.OutCubic } }
        }
        clip: true
    }

    // 由多到少列出前幾名，其餘合併
    component Ranking: ColumnLayout {
        id: ranking
        property string title
        property var items: []
        property int count: 3
        readonly property real sum: Math.max(1, items.reduce((n, item) => n + item.tokens, 0))
        readonly property var rows: {
            const shown = items.slice(0, items.length > count ? count - 1 : count), rest = items.slice(shown.length);
            if (rest.length) shown.push({ name: `其他 ${rest.length} 個`, tokens: rest.reduce((n, item) => n + item.tokens, 0) });
            return shown;
        }
        Layout.fillWidth: true
        Layout.preferredWidth: 1
        Layout.alignment: Qt.AlignTop
        spacing: 2 * root.zoom
        Words { text: ranking.title; color: root.ink2 }
        Repeater {
            model: ranking.rows
            ColumnLayout {
                required property var modelData
                readonly property real percent: modelData.tokens / ranking.sum * 100
                Layout.fillWidth: true
                Layout.topMargin: 3 * root.zoom
                spacing: 2 * root.zoom
                RowLayout {
                    Words { text: modelData.name; elide: Text.ElideRight; Layout.fillWidth: true }
                    Words { text: `${root.tokens(modelData.tokens)} · ${percent > 0 && percent < 1 ? "<1" : Math.round(percent)}%`; color: root.ink2 }
                }
                Meter { Layout.fillWidth: true; Layout.preferredHeight: 5 * root.zoom; percent: parent.percent; colors: [root.tokenColors[0], "#2e2a45"] }
            }
        }
        Item { Layout.fillHeight: true }
    }

    component Tiles: RowLayout {
        property var items: []
        Layout.fillWidth: true
        Layout.topMargin: 12 * root.zoom
        spacing: 0
        Repeater {
            model: parent.items
            Column {
                required property var modelData
                Layout.fillWidth: true
                Layout.preferredWidth: 1
                Words { text: modelData[0]; size: 11; color: root.ink2 }
                Words { text: modelData[1]; size: 17; font.bold: true }
            }
        }
    }

    // 標題右邊可以點的字
    component Button: Words {
        property bool enabledButton: true
        signal activated()
        size: text.length > 1 ? 13 : 20
        font.bold: true
        leftPadding: 9 * root.zoom; rightPadding: 9 * root.zoom
        color: !enabledButton ? "#383838" : area.containsMouse ? root.ink : root.ink2
        MouseArea { id: area; anchors.fill: parent; enabled: parent.enabledButton; hoverEnabled: true; onClicked: parent.activated() }
    }

    function tokenTiles(usage) {
        const context = usage.input + usage.cache_write + usage.cache_read;
        return [["輸入", tokens(usage.input + usage.cache_write)], ["輸出", tokens(usage.output)],
            ["快取讀取（未計入）", tokens(usage.cache_read)], ["快取命中率", context ? `${Math.floor(usage.cache_read / context * 100)}%` : "—"]];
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
        // 點長條以外的地方放大看整體
        MouseArea {
            anchors.fill: parent
            onClicked: { if (root.expanded) root.expanded = false; else { root.open("week"); root.refresh(true); } }
        }
        ColumnLayout {
            id: card
            anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: 14 * root.zoom }
            spacing: 0
            RowLayout {
                Words { text: "✳"; size: 16; color: root.brand; font.bold: true }
                Words { text: "Claude 用量"; size: 14; font.bold: true }
                Item { Layout.fillWidth: true }
                Words { text: root.updated(); size: 11; color: root.ink2 }
            }
            Repeater {
                model: root.report && root.report.limits ? root.report.limits : []
                ColumnLayout {
                    required property var modelData
                    readonly property var info: root.limitState(modelData)
                    Layout.fillWidth: true
                    Layout.topMargin: 12 * root.zoom
                    spacing: 0
                    RowLayout {
                        DotLabel { text: modelData.label; dot: parent.parent.info.colors[0] }
                        Item { Layout.fillWidth: true }
                        Words { text: parent.parent.info.value; size: 13; font.bold: true }
                    }
                    Meter { Layout.fillWidth: true; Layout.topMargin: 5 * root.zoom; Layout.preferredHeight: 8 * root.zoom; percent: parent.info.percent; colors: parent.info.colors }
                    Words { text: parent.info.reset; size: 11; color: root.ink2; Layout.topMargin: 4 * root.zoom }
                }
            }
            Words {
                visible: !root.report && !root.error
                text: "讀取中…"; color: root.ink2; Layout.topMargin: 10 * root.zoom
            }
            Words {
                readonly property string message: root.error || (root.report && root.report.error) || ""
                visible: message !== ""
                text: "⚠ " + message; size: 11; color: root.warningColors[0]
                wrapMode: Text.Wrap; Layout.fillWidth: true; Layout.topMargin: 10 * root.zoom
            }

            // 最近 7 天的 token
            ColumnLayout {
                visible: root.days.length > 0
                Layout.fillWidth: true
                spacing: 0
                Rectangle { Layout.fillWidth: true; Layout.topMargin: 12 * root.zoom; height: 1; color: "#383838" }
                RowLayout {
                    Layout.topMargin: 10 * root.zoom
                    readonly property var day: root.shownDay
                    DotLabel {
                        dot: root.tokenColors[0]
                        text: !parent.day ? "" : (parent.day === root.days[root.days.length - 1] ? "今日 " : `${root.dateParts(parent.day)[0]}（${root.dateParts(parent.day)[1]}）`) + "token（本機）"
                    }
                    Item { Layout.fillWidth: true }
                    Words { text: parent.day ? root.tokens(root.total(parent.day)) : ""; size: 13; font.bold: true }
                }
                Words {
                    readonly property var day: root.shownDay
                    text: day ? `輸入 ${root.tokens(day.input + day.cache_write)} · 輸出 ${root.tokens(day.output)} · 快取讀取 ${root.tokens(day.cache_read)}` : ""
                    size: 11; color: root.ink2; Layout.topMargin: 3 * root.zoom
                }
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 10 * root.zoom
                    spacing: 0
                    readonly property real max: Math.max.apply(null, [1].concat(root.days.map(root.total)))
                    Repeater {
                        model: root.days
                        Rectangle {
                            id: dayColumn
                            required property var modelData
                            required property int index
                            readonly property bool shown: root.shownDay && modelData.date === root.shownDay.date
                            Layout.fillWidth: true
                            Layout.preferredWidth: 1
                            implicitHeight: dayBox.implicitHeight
                            radius: 4 * root.zoom
                            color: Qt.rgba(1, 1, 1, dayArea.containsMouse ? 0.07 : 0)
                            Column {
                                id: dayBox
                                width: parent.width
                                Column3 {
                                    width: parent.width
                                    full: 44 * root.zoom; barWidth: 20 * root.zoom
                                    value: root.total(dayColumn.modelData); max: dayColumn.parent.max
                                    fill: dayColumn.shown ? root.tokenColors[0] : root.tokenColors[1]
                                }
                                Words {
                                    anchors.horizontalCenter: parent.horizontalCenter
                                    topPadding: 3 * root.zoom
                                    text: dayColumn.index === root.days.length - 1 ? "今天" : root.dateParts(dayColumn.modelData)[1]
                                    size: 10; color: dayColumn.shown ? root.ink : root.ink2; font.bold: dayColumn.shown
                                }
                            }
                            MouseArea {
                                id: dayArea
                                anchors.fill: parent
                                hoverEnabled: true
                                onClicked: root.clickDay(dayColumn.modelData.date)
                            }
                            QQC2.ToolTip.visible: dayArea.containsMouse
                            QQC2.ToolTip.delay: 600
                            QQC2.ToolTip.text: `${root.dateParts(modelData)[0]}　${root.tokens(root.total(modelData))}\n` +
                                `輸入 ${root.tokens(modelData.input + modelData.cache_write)}，輸出 ${root.tokens(modelData.output)}\n` +
                                `快取讀取 ${root.tokens(modelData.cache_read)}（未計入）\n連點兩下看詳細`
                        }
                    }
                }
            }
        }
    }

    // ---- 放大頁 ----

    fullRepresentation: Item {
        id: full
        readonly property real pad: 28 * root.zoom
        Layout.preferredWidth: 600 * root.zoom
        Layout.minimumWidth: Layout.preferredWidth
        Layout.preferredHeight: Math.max(560 * root.zoom, (root.page === "day" ? dayPage.implicitHeight : weekPage.implicitHeight) + 2 * pad)
        Layout.minimumHeight: Layout.preferredHeight

        focus: true
        Keys.onPressed: event => {
            if (root.page !== "day") return;
            const step = event.key === Qt.Key_Left ? -1 : event.key === Qt.Key_Right ? 1 : 0;
            const index = root.days.indexOf(root.shownDay) + step;
            if (step && root.days[index]) { root.open("day", root.days[index].date); event.accepted = true; }
        }

        Rectangle { anchors.fill: parent; radius: 12; color: "#191919" }
        // 單日頁連點兩下回到原本那一頁
        MouseArea {
            anchors.fill: parent
            onClicked: { if (root.page === "week") root.expanded = false; else if (root.isDouble("detail")) root.back(); }
        }

        // 整體：額度的重置時間與速度，加上最近 7 天的總計
        ColumnLayout {
            id: weekPage
            visible: root.page === "week"
            x: full.pad; y: full.pad
            width: full.width - 2 * full.pad
            spacing: 0
            readonly property var week: root.report ? root.report.week : null
            RowLayout {
                Words { text: "✳"; size: 22; color: root.brand; font.bold: true }
                Words { text: "詳細用量"; size: 20; font.bold: true; Layout.leftMargin: 2 * root.zoom }
                Words { text: root.updated(); color: root.ink2; Layout.leftMargin: 12 * root.zoom }
                Item { Layout.fillWidth: true }
                Button { text: "更新"; onActivated: root.refresh(true) }
                Button { text: "✕"; onActivated: root.expanded = false }
            }
            Words {
                readonly property string message: root.error || (root.report && root.report.error) || ""
                visible: message !== ""
                text: "⚠ " + message; color: root.warningColors[0]; Layout.topMargin: 8 * root.zoom
            }
            Repeater {
                model: root.report && root.report.limits ? root.report.limits : []
                ColumnLayout {
                    required property var modelData
                    readonly property var info: root.limitState(modelData)
                    Layout.fillWidth: true
                    Layout.topMargin: 12 * root.zoom
                    spacing: 0
                    RowLayout {
                        DotLabel { text: modelData.label; dot: parent.parent.info.colors[0]; size: 15 }
                        Item { Layout.fillWidth: true }
                        Words { text: parent.parent.info.value; size: 18; font.bold: true }
                    }
                    Meter { Layout.fillWidth: true; Layout.topMargin: 5 * root.zoom; Layout.preferredHeight: 12 * root.zoom; percent: parent.info.percent; colors: parent.info.colors }
                    RowLayout {
                        Layout.topMargin: 5 * root.zoom
                        Words { text: parent.parent.info.detail; color: root.ink2 }
                        Item { Layout.fillWidth: true }
                        Words { text: parent.parent.info.pace; color: text.startsWith("⚠") ? root.warningColors[0] : root.ink2 }
                    }
                }
            }
            ColumnLayout {
                visible: !!weekPage.week && root.days.length > 0
                Layout.fillWidth: true
                spacing: 0
                Rectangle { Layout.fillWidth: true; Layout.topMargin: 14 * root.zoom; height: 1; color: "#383838" }
                RowLayout {
                    Layout.topMargin: 8 * root.zoom
                    Words { text: weekPage.week ? root.tokens(root.total(weekPage.week)) : ""; size: 28; color: root.tokenColors[0]; font.bold: true }
                    Words { text: "token · 最近 7 天（本機）"; size: 13; color: root.ink2; Layout.leftMargin: 10 * root.zoom }
                }
                Tiles { items: weekPage.week ? root.tokenTiles(weekPage.week) : [] }
                Tiles {
                    items: {
                        const week = weekPage.week;
                        if (!week || !root.days.length) return [];
                        const used = root.days.filter(d => root.total(d)).length;
                        const busiest = root.days.reduce((best, d) => root.total(d) > root.total(best) ? d : best);
                        return [["回覆", String(week.replies.reduce((sum, n) => sum + n, 0))], ["對話", String(week.sessions)],
                            ["使用日平均", used ? root.tokens(Math.round(root.total(week) / used)) : "—"],
                            ["用最多的一天", used ? root.dateParts(busiest)[0] : "—"]];
                    }
                }
                // 每天一欄，點了就換到那天的詳細頁
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 12 * root.zoom
                    spacing: 0
                    readonly property real max: Math.max.apply(null, [1].concat(root.days.map(root.total)))
                    Repeater {
                        model: root.days
                        Rectangle {
                            id: weekColumn
                            required property var modelData
                            required property int index
                            Layout.fillWidth: true
                            Layout.preferredWidth: 1
                            implicitHeight: weekBox.implicitHeight
                            radius: 5 * root.zoom
                            color: Qt.rgba(1, 1, 1, weekArea.containsMouse ? 0.07 : 0)
                            Column {
                                id: weekBox
                                width: parent.width
                                Words {
                                    anchors.horizontalCenter: parent.horizontalCenter
                                    text: root.total(weekColumn.modelData) ? root.tokens(root.total(weekColumn.modelData)) : " "
                                    size: 11; color: root.ink2
                                }
                                Column3 {
                                    width: parent.width
                                    full: 110 * root.zoom; barWidth: 40 * root.zoom
                                    value: root.total(weekColumn.modelData); max: weekColumn.parent.max
                                }
                                Words {
                                    anchors.horizontalCenter: parent.horizontalCenter
                                    readonly property bool today: weekColumn.index === root.days.length - 1
                                    text: today ? "今天" : root.dateParts(weekColumn.modelData).join(" ")
                                    size: 11; color: today ? root.ink : root.ink2
                                }
                            }
                            MouseArea { id: weekArea; anchors.fill: parent; hoverEnabled: true; onClicked: root.open("day", weekColumn.modelData.date) }
                        }
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 14 * root.zoom
                    Layout.preferredHeight: (22 + 3 * 29) * root.zoom
                    spacing: 24 * root.zoom
                    Ranking { title: "模型"; items: weekPage.week ? weekPage.week.models : []; count: 3 }
                    Ranking { title: "專案 / 對話"; items: weekPage.week ? weekPage.week.projects : []; count: 3 }
                }
            }
        }

        // 某一天的詳細用量
        ColumnLayout {
            id: dayPage
            visible: root.page === "day"
            x: full.pad; y: full.pad
            width: full.width - 2 * full.pad
            spacing: 0
            readonly property var day: root.shownDay
            readonly property int index: root.days.indexOf(day)
            readonly property bool empty: !day || (!root.total(day) && !day.cache_read)
            RowLayout {
                Words {
                    text: dayPage.day ? `${root.dateParts(dayPage.day)[0]}（${root.dateParts(dayPage.day)[1]}）` + (dayPage.index === root.days.length - 1 ? "今天" : "") : ""
                    size: 20; font.bold: true
                }
                Item { Layout.fillWidth: true }
                Button { text: "整體"; onActivated: root.open("week") }
                Button { text: "‹"; enabledButton: dayPage.index > 0; onActivated: root.open("day", root.days[dayPage.index - 1].date) }
                Button { text: "›"; enabledButton: dayPage.index < root.days.length - 1; onActivated: root.open("day", root.days[dayPage.index + 1].date) }
                Button { text: "✕"; onActivated: root.back() }
            }
            Words {
                visible: dayPage.empty
                text: "這天在這台電腦上沒有使用紀錄"; size: 15; color: root.ink2
                Layout.alignment: Qt.AlignHCenter; Layout.topMargin: 180 * root.zoom
            }
            ColumnLayout {
                id: dayBody
                visible: !dayPage.empty
                Layout.fillWidth: true
                spacing: 0
                RowLayout {
                    Layout.topMargin: 10 * root.zoom
                    Words { text: dayPage.day ? root.tokens(root.total(dayPage.day)) : ""; size: 36; color: root.tokenColors[0]; font.bold: true }
                    Words { text: "token（本機）"; size: 13; color: root.ink2; Layout.leftMargin: 10 * root.zoom }
                }
                Tiles { items: dayPage.day ? root.tokenTiles(dayPage.day) : [] }
                Tiles {
                    items: {
                        const d = dayPage.day;
                        if (!d || !d.hours) return [];
                        const peak = d.hours.indexOf(Math.max.apply(null, d.hours));
                        return [["回覆", String(d.replies.reduce((sum, n) => sum + n, 0))], ["對話", String(d.sessions)],
                            ["活躍時數", String(d.hours.filter(n => n).length)], ["最忙時段", `${peak}:00–${peak + 1}:00`]];
                    }
                }
                Words { text: "每小時 token"; color: root.ink2; Layout.topMargin: 16 * root.zoom }
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 6 * root.zoom
                    spacing: 0
                    readonly property var hours: dayPage.day && dayPage.day.hours ? dayPage.day.hours : []
                    readonly property real max: Math.max.apply(null, [1].concat(hours))
                    Repeater {
                        model: parent.hours.length
                        Column3 {
                            id: hourBar
                            required property int index
                            Layout.fillWidth: true
                            Layout.preferredWidth: 1
                            full: 120 * root.zoom
                            barWidth: Math.max(2, width - 6 * root.zoom)
                            value: parent.hours[index]; max: parent.max
                            MouseArea { id: hourArea; anchors.fill: parent; hoverEnabled: true }
                            QQC2.ToolTip.visible: hourArea.containsMouse
                            QQC2.ToolTip.text: `${index}–${index + 1} 時　${root.tokens(value)}\n${dayPage.day.replies[index]} 則回覆`
                        }
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 3 * root.zoom
                    spacing: 0
                    Repeater {
                        model: [0, 6, 12, 18]
                        Words { required property int modelData; text: `${modelData} 時`; size: 11; color: root.ink2; Layout.fillWidth: true; Layout.preferredWidth: 1 }
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 14 * root.zoom
                    Layout.preferredHeight: (22 + 5 * 29) * root.zoom
                    spacing: 24 * root.zoom
                    Ranking { title: "模型"; items: dayPage.day ? dayPage.day.models : []; count: 5 }
                    Ranking { title: "專案 / 對話"; items: dayPage.day ? dayPage.day.projects : []; count: 5 }
                }
            }
        }

        Appear { target: weekPage; active: root.expanded && root.page === "week"; order: 0 }
        Appear { target: dayPage; active: root.expanded && root.page === "day"; order: 0 }
    }
}

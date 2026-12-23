// 桌面時鐘：桌面上是時間和日期，點一下打開放大頁（農曆、節日、月曆事項、時間進度、世界時間）
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore
import "calendar.js" as Cal

PlasmoidItem {
    id: root

    readonly property color ink: "#efefef"
    readonly property color ink2: "#9c9c9c"
    readonly property color line: "#383838"
    readonly property color accent: "#338ced"
    readonly property color holiday: "#e5534b"     // 國定假日
    readonly property color festivalColor: "#e0a84d"   // 其他節日
    readonly property var world: [["東京", "Asia/Tokyo"], ["倫敦", "Europe/London"], ["紐約", "America/New_York"], ["洛杉磯", "America/Los_Angeles"]]
    readonly property var config: Plasmoid.configuration

    property date now: new Date()
    property var offsets: ({})          // 各時區和 UTC 差幾秒
    property var events: ({})           // "2026-12-24": ["事項", ...]
    property bool eventsLoaded: false
    property int viewYear: now.getFullYear()
    property int viewMonth: now.getMonth() + 1
    property string selected: Cal.key(now.getFullYear(), now.getMonth() + 1, now.getDate())
    property var editing: null          // 正在寫的事項 {key, index}，index 是 -1 時是新的
    property var editorField: null      // 正在寫的輸入框

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: compactRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    Exec { id: exec }

    // 一秒檢查幾次，有需要顯示的變化才更新
    Timer {
        interval: 200; running: true; repeat: true
        onTriggered: {
            const d = new Date();
            const perSecond = root.expanded || root.config.showSeconds;
            if (perSecond ? d.getSeconds() !== root.now.getSeconds() : d.getMinutes() !== root.now.getMinutes()) root.now = d;
        }
    }
    Timer {
        interval: 60000; running: root.expanded; repeat: true
        onTriggered: root.loadZones()
    }

    onExpandedChanged: {
        if (expanded) {
            const d = new Date();
            now = d;
            viewYear = d.getFullYear();
            viewMonth = d.getMonth() + 1;
            selected = Cal.key(d.getFullYear(), d.getMonth() + 1, d.getDate());
            loadZones();
            loadEvents();
        } else {
            stopEditing(true);
        }
    }

    function loadZones() {
        exec.python("clock.py", ["zones"].concat(world.map(item => item[1])), out => {
            try { offsets = JSON.parse(out); } catch (e) { }
        });
    }

    function loadEvents() {
        exec.python("clock.py", ["events"], out => {
            try {
                const data = JSON.parse(out), clean = {};
                for (const k in data)
                    if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Array.isArray(data[k])) {
                        const texts = data[k].filter(t => typeof t === "string" && t.trim());
                        if (texts.length) clean[k] = texts;
                    }
                events = clean;
                eventsLoaded = true;
            } catch (e) {
                eventsLoaded = false;       // 讀不到就不存，不要蓋掉原本的內容
            }
        });
    }

    function saveEvents() {
        if (!eventsLoaded) return;
        exec.python("clock.py", ["save", encodeURIComponent(JSON.stringify(events))], () => {});
    }

    function setEvents(k, items) {
        const copy = Object.assign({}, events);
        if (items.length) copy[k] = items; else delete copy[k];
        events = copy;
        saveEvents();
    }

    function page(step) {
        stopEditing(true);
        if (step === 0) {
            viewYear = now.getFullYear();
            viewMonth = now.getMonth() + 1;
            selected = Cal.key(viewYear, viewMonth, now.getDate());
            return;
        }
        let month = viewMonth + step, year = viewYear;
        if (month < 1) { year--; month = 12; }
        if (month > 12) { year++; month = 1; }
        viewYear = year;
        viewMonth = month;
    }

    function startEditing(k, index) {
        stopEditing(true);
        selected = k;
        editing = { key: k, index: index };
    }

    // save 是 false 時（按 Esc）不存
    function stopEditing(save) {
        const e = editing, text = editorField ? editorField.text : undefined;
        if (!e) return;
        editing = null;
        editorField = null;
        if (!save || text === undefined) return;
        const value = String(text).replace(/\s+/g, " ").trim();
        const items = (events[e.key] || []).slice();
        if (e.index === -1) { if (value) items.push(value); }
        else if (value) items[e.index] = value;
        else items.splice(e.index, 1);
        setEvents(e.key, items);
    }

    // ---- 時間文字 ----

    function two(n) { return String(n).padStart(2, "0"); }

    function hourText(d) {
        return config.use24h ? `${two(d.getHours())}:${two(d.getMinutes())}` : `${d.getHours() % 12 || 12}:${two(d.getMinutes())}`;
    }

    function amPm(d) { return config.use24h ? "" : d.getHours() < 12 ? "上午 " : "下午 "; }

    function dateText(d, style) {
        const name = Cal.weekday(d), monthDay = `${d.getMonth() + 1}月${d.getDate()}日 星期${name}`;
        return {
            short: monthDay,
            long: `${d.getFullYear()}年${monthDay}`,
            slash: `${d.getFullYear()}/${two(d.getMonth() + 1)}/${two(d.getDate())}（${name}）`,
            iso: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
        }[style] || "";
    }

    // ---- 桌面上的小卡片 ----

    compactRepresentation: Item {
        id: card
        Layout.preferredWidth: 300
        Layout.preferredHeight: 150
        Layout.minimumWidth: 80
        Layout.minimumHeight: 40

        readonly property bool hasDate: root.config.dateStyle !== "none"
        readonly property real pad: Math.min(14, height * 0.1)
        // 以位數最多的時刻量大小，數字跳動時字不會忽大忽小
        readonly property real fontSize: {
            const width = mainMetrics.advanceWidth + smallMetrics.advanceWidth * 0.45 + (root.config.use24h ? 0 : prefixMetrics.advanceWidth * 0.45);
            const dateWidth = hasDate ? dateMetrics.advanceWidth * 0.3 : 0;
            const height = mainMetrics.height + (hasDate ? dateMetrics.height * 0.3 : 0);
            return Math.max(6, 100 * Math.min((card.width - 2 * pad) / Math.max(width, dateWidth), (card.height - 2 * pad) / height));
        }

        TextMetrics { id: mainMetrics; font.pixelSize: 100; text: root.config.use24h ? "22:00" : "12:00" }
        TextMetrics { id: smallMetrics; font.pixelSize: 100; text: root.config.showSeconds ? " 00" : "" }
        TextMetrics { id: prefixMetrics; font.pixelSize: 100; text: "下午 " }
        TextMetrics { id: dateMetrics; font.pixelSize: 100; text: root.dateText(new Date(2000, 11, 30), root.config.dateStyle) }

        Rectangle {
            anchors.fill: parent
            radius: 12
            color: Qt.rgba(25 / 255, 25 / 255, 25 / 255, root.config.opacity)
            border.color: Qt.rgba(56 / 255, 56 / 255, 56 / 255, root.config.opacity)
        }

        ColumnLayout {
            anchors.centerIn: parent
            spacing: 0
            RowLayout {
                Layout.alignment: Qt.AlignHCenter
                spacing: 0
                QQC2.Label {
                    visible: !root.config.use24h
                    Layout.alignment: Qt.AlignBaseline
                    text: root.amPm(root.now)
                    color: root.config.dateColor
                    font.pixelSize: card.fontSize * 0.45
                }
                QQC2.Label {
                    Layout.alignment: Qt.AlignBaseline
                    text: root.hourText(root.now)
                    color: root.config.timeColor
                    font.pixelSize: card.fontSize
                    font.features: ({ "tnum": 1 })
                }
                QQC2.Label {
                    visible: root.config.showSeconds
                    Layout.alignment: Qt.AlignBaseline
                    text: " " + root.two(root.now.getSeconds())
                    color: root.config.dateColor
                    font.pixelSize: card.fontSize * 0.45
                    font.features: ({ "tnum": 1 })
                }
            }
            QQC2.Label {
                visible: card.hasDate
                Layout.alignment: Qt.AlignHCenter
                text: root.dateText(root.now, root.config.dateStyle)
                color: root.config.dateColor
                font.pixelSize: card.fontSize * 0.3
            }
        }

        MouseArea {
            anchors.fill: parent
            onClicked: root.expanded = !root.expanded
        }
    }

    // ---- 放大頁 ----

    fullRepresentation: Item {
        id: full
        Layout.preferredWidth: 620
        Layout.minimumWidth: 620
        Layout.preferredHeight: content.implicitHeight + 56
        Layout.minimumHeight: content.implicitHeight + 56

        Rectangle {
            anchors.fill: parent
            radius: 12
            color: "#191919"
        }
        // 點空白處結束編輯
        MouseArea {
            anchors.fill: parent
            onClicked: root.stopEditing(true)
        }

        ColumnLayout {
            id: content
            anchors { left: parent.left; right: parent.right; top: parent.top; margins: 28 }
            spacing: 18

            // 上面：大時間，旁邊是日期、農曆、週數、節氣、節日
            RowLayout {
                id: top
                spacing: 24
                RowLayout {
                    Layout.alignment: Qt.AlignVCenter
                    spacing: 6
                    QQC2.Label {
                        visible: !root.config.use24h
                        Layout.alignment: Qt.AlignBaseline
                        text: root.amPm(root.now)
                        color: root.config.dateColor
                        font.pixelSize: 29
                    }
                    QQC2.Label {
                        Layout.alignment: Qt.AlignBaseline
                        text: root.hourText(root.now)
                        color: root.config.timeColor
                        font.pixelSize: 64
                        font.features: ({ "tnum": 1 })
                    }
                    QQC2.Label {
                        Layout.alignment: Qt.AlignBaseline
                        text: root.two(root.now.getSeconds())
                        color: root.config.dateColor
                        font.pixelSize: 29
                        font.features: ({ "tnum": 1 })
                    }
                }
                ColumnLayout {
                    id: facts
                    Layout.alignment: Qt.AlignVCenter
                    spacing: 4
                    readonly property string term: Cal.nextTerm(root.now)
                    readonly property string festival: Cal.nextFestival(root.now)
                    QQC2.Label { text: root.dateText(root.now, "long"); color: root.ink; font.pixelSize: 17; font.bold: true }
                    QQC2.Label { text: Cal.lunarText(root.now); color: root.ink2; font.pixelSize: 13 }
                    QQC2.Label { text: Cal.yearFacts(root.now); color: root.ink2; font.pixelSize: 13 }
                    QQC2.Label { text: facts.term; color: root.ink2; font.pixelSize: 13; visible: text !== "" }
                    // 冬至、清明兩行會一樣
                    QQC2.Label { text: facts.festival; color: root.festivalColor; font.pixelSize: 13; visible: text !== "" && text !== facts.term }
                }
            }

            RowLayout {
                id: body
                spacing: 32

                // 月曆
                ColumnLayout {
                    id: calendar
                    Layout.alignment: Qt.AlignTop
                    spacing: 2
                    readonly property bool thisMonth: root.viewYear === root.now.getFullYear() && root.viewMonth === root.now.getMonth() + 1

                    RowLayout {
                        Layout.preferredWidth: 7 * 34
                        Layout.bottomMargin: 4
                        TextButton { text: "‹"; size: 18; color: root.ink2; onClicked: root.page(-1) }
                        QQC2.Label { text: `${root.viewYear}年${root.viewMonth}月`; color: calendar.thisMonth ? root.ink2 : root.ink; font.pixelSize: 13 }
                        Item { Layout.fillWidth: true }
                        TextButton { text: "回到今天"; size: 11; color: root.accent; visible: !calendar.thisMonth; onClicked: root.page(0) }
                        TextButton { text: "›"; size: 18; color: root.ink2; onClicked: root.page(1) }
                    }
                    Row {
                        Repeater {
                            model: Array.from("一二三四五六日")
                            QQC2.Label { width: 34; horizontalAlignment: Text.AlignHCenter; text: modelData; color: root.ink2; font.pixelSize: 13 }
                        }
                    }
                    Grid {
                        columns: 7
                        rowSpacing: 2
                        Repeater {
                            model: {
                                const first = new Date(root.viewYear, root.viewMonth - 1, 1).getDay();
                                const offset = (first + 6) % 7, days = Cal.daysInMonth(root.viewYear, root.viewMonth);
                                const cells = [];
                                for (let i = 0; i < offset + days; i++) cells.push(i < offset ? 0 : i - offset + 1);
                                return cells;
                            }
                            Item {
                                id: cell
                                required property int modelData
                                required property int index
                                width: 34; height: 40
                                readonly property string dayKey: modelData ? Cal.key(root.viewYear, root.viewMonth, modelData) : ""
                                readonly property bool today: calendar.thisMonth && modelData === root.now.getDate()
                                readonly property var festival: modelData ? Cal.festival(root.viewYear, root.viewMonth, modelData) : null
                                readonly property int count: modelData && root.events[dayKey] ? root.events[dayKey].length : 0
                                readonly property bool weekend: index % 7 >= 5
                                Rectangle {
                                    visible: cell.modelData > 0
                                    anchors.fill: parent
                                    anchors.margins: 1
                                    radius: 8
                                    color: cell.today ? root.accent : cell.count && cell.festival ? Qt.rgba(51 / 255, 140 / 255, 237 / 255, 0.18) : "transparent"
                                    border.color: cell.dayKey === root.selected ? (cell.today ? "#ffffff" : root.accent) : "transparent"
                                    Column {
                                        anchors.horizontalCenter: parent.horizontalCenter
                                        y: 4
                                        QQC2.Label {
                                            anchors.horizontalCenter: parent.horizontalCenter
                                            text: cell.modelData
                                            font.pixelSize: 13
                                            font.bold: cell.today
                                            color: cell.today ? "#ffffff" : cell.festival && cell.festival[1] ? root.holiday : cell.weekend ? root.ink2 : root.ink
                                        }
                                        // 節日名稱；沒有節日但有事項時標一個點
                                        QQC2.Label {
                                            anchors.horizontalCenter: parent.horizontalCenter
                                            text: cell.festival ? cell.festival[0] : cell.count ? "●" : ""
                                            font.pixelSize: cell.festival ? 9 : 6
                                            topPadding: cell.festival ? 0 : 2
                                            color: cell.today ? "#ffffff" : cell.festival ? (cell.festival[1] ? root.holiday : root.festivalColor) : root.accent
                                        }
                                    }
                                    MouseArea {
                                        anchors.fill: parent
                                        onClicked: {
                                            root.stopEditing(true);
                                            root.selected = cell.dayKey;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // 右邊：時間過了多少、世界時間
                ColumnLayout {
                    id: side
                    Layout.fillWidth: true
                    Layout.alignment: Qt.AlignTop
                    spacing: 6
                    readonly property var ratios: Cal.progress(root.now)

                    QQC2.Label { text: "過了多少"; color: root.ink2; font.pixelSize: 12 }
                    Repeater {
                        model: ["今天", "這週", "這個月", "今年"]
                        ColumnLayout {
                            required property string modelData
                            required property int index
                            Layout.fillWidth: true
                            Layout.bottomMargin: 4
                            spacing: 3
                            RowLayout {
                                QQC2.Label { text: modelData; color: root.ink; font.pixelSize: 13 }
                                Item { Layout.fillWidth: true }
                                QQC2.Label {
                                    text: (side.ratios[index] * 100).toFixed(index === 3 ? 2 : 1) + "%"
                                    color: root.ink2; font.pixelSize: 13
                                }
                            }
                            Rectangle {
                                id: track
                                Layout.fillWidth: true
                                height: 6; radius: 3
                                color: root.line
                                Rectangle {
                                    height: 6; radius: 3
                                    color: root.accent
                                    width: Math.max(6, track.width * side.ratios[index])
                                }
                            }
                        }
                    }
                    QQC2.Label { text: "世界時間"; color: root.ink2; font.pixelSize: 12; Layout.topMargin: 8 }
                    Repeater {
                        model: root.world
                        RowLayout {
                            required property var modelData
                            Layout.fillWidth: true
                            QQC2.Label { text: modelData[0]; color: root.ink; font.pixelSize: 13 }
                            Item { Layout.fillWidth: true }
                            QQC2.Label {
                                color: root.ink; font.pixelSize: 13
                                text: {
                                    const offset = root.offsets[modelData[1]];
                                    if (offset === undefined) return "—";
                                    const there = new Date(root.now.getTime() + offset * 1000);      // 用 UTC 的欄位讀
                                    const here = Cal.key(root.now.getFullYear(), root.now.getMonth() + 1, root.now.getDate());
                                    const day = Cal.key(there.getUTCFullYear(), there.getUTCMonth() + 1, there.getUTCDate());
                                    const note = day > here ? "明天 " : day < here ? "昨天 " : "";
                                    const h = there.getUTCHours(), m = root.two(there.getUTCMinutes());
                                    return note + (root.config.use24h ? `${root.two(h)}:${m}` : `${h < 12 ? "上午" : "下午"} ${h % 12 || 12}:${m}`);
                                }
                            }
                        }
                    }
                }
            }

            // 選到那天的事項
            ColumnLayout {
                id: eventsBox
                Layout.fillWidth: true
                spacing: 2
                readonly property var parts: root.selected.split("-").map(Number)
                readonly property date day: new Date(parts[0], parts[1] - 1, parts[2], 12)
                readonly property var festival: Cal.festival(parts[0], parts[1], parts[2])
                readonly property var items: root.events[root.selected] || []
                readonly property bool adding: root.editing !== null && root.editing.key === root.selected && root.editing.index === -1

                Rectangle { Layout.fillWidth: true; height: 1; color: root.line; Layout.bottomMargin: 10 }
                RowLayout {
                    Layout.fillWidth: true
                    Layout.bottomMargin: 4
                    QQC2.Label {
                        text: `${eventsBox.parts[0] === root.now.getFullYear() ? "" : eventsBox.parts[0] + "年"}${eventsBox.parts[1]}月${eventsBox.parts[2]}日 星期${Cal.weekday(eventsBox.day)}`
                        color: root.ink; font.pixelSize: 13; font.bold: true
                    }
                    QQC2.Label {
                        readonly property int diff: Cal.daysBetween(root.now, eventsBox.day)
                        text: "  " + (diff === 0 ? "今天" : diff === 1 ? "明天" : diff === -1 ? "昨天" : diff > 0 ? `${diff} 天後` : `${-diff} 天前`)
                            + (eventsBox.festival ? " · " + eventsBox.festival[0] : "")
                        color: eventsBox.festival ? (eventsBox.festival[1] ? root.holiday : root.festivalColor) : root.ink2
                        font.pixelSize: 13
                    }
                    Item { Layout.fillWidth: true }
                    TextButton { text: "＋ 新增事項"; size: 12; color: root.accent; onClicked: root.startEditing(root.selected, -1) }
                }
                Repeater {
                    model: eventsBox.items
                    RowLayout {
                        id: row
                        required property string modelData
                        required property int index
                        Layout.fillWidth: true
                        readonly property bool isEditing: root.editing !== null && root.editing.key === root.selected && root.editing.index === index
                        // 點文字改內容，清空就刪掉
                        TextButton {
                            visible: !row.isEditing
                            Layout.fillWidth: true
                            text: "• " + row.modelData
                            size: 13
                            color: root.ink
                            wrap: true
                            onClicked: root.startEditing(root.selected, row.index)
                        }
                        Loader {
                            active: row.isEditing
                            visible: active
                            Layout.fillWidth: true
                            sourceComponent: editorComponent
                            onLoaded: item.text = row.modelData
                        }
                        TextButton {
                            text: "×"; size: 15; color: root.ink2
                            onClicked: {
                                root.stopEditing(true);
                                const items = (root.events[root.selected] || []).slice();
                                items.splice(row.index, 1);
                                root.setEvents(root.selected, items);
                            }
                        }
                    }
                }
                Loader {
                    active: eventsBox.adding
                    visible: active
                    Layout.fillWidth: true
                    sourceComponent: editorComponent
                }
                QQC2.Label {
                    visible: !eventsBox.items.length && !eventsBox.adding
                    text: "沒有事項，按「新增事項」寫一筆"
                    color: root.ink2; font.pixelSize: 13
                    topPadding: 4; bottomPadding: 4
                }
            }
        }

        Component {
            id: editorComponent
            QQC2.TextField {
                id: field
                placeholderText: "寫下事項，Enter 存、Esc 取消"
                placeholderTextColor: root.ink2
                color: root.ink
                font.pixelSize: 13
                background: Rectangle { radius: 6; color: Qt.rgba(1, 1, 1, 0.04); border.color: root.accent }
                Component.onCompleted: { root.editorField = field; forceActiveFocus(); }
                Component.onDestruction: if (root.editorField === field) root.editorField = null
                onAccepted: root.stopEditing(true)
                Keys.onEscapePressed: root.stopEditing(false)
            }
        }

        // 打開時由上往下依序出現
        Appear { target: top; active: root.expanded; order: 0 }
        Appear { target: body; active: root.expanded; order: 2 }
        Appear { target: eventsBox; active: root.expanded; order: 4 }
    }
}

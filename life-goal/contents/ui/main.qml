// 人生目標：依輕重分級的心智圖。平常是小卡片，列出每一級完成了幾個；點兩下展開。
// 展開後：點文字直接修改（清空就刪掉），點小圓點換到下一級，點勾勾標記完成，點兩下空白處縮回
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore

PlasmoidItem {
    id: root

    readonly property color ink: "#efefef"
    readonly property color faint: "#9c9c9c"
    readonly property color accent: "#338ced"       // 編輯中的外框
    readonly property string defaultTitle: "人生目標"
    readonly property var colors: ["#e5534b", "#e0823d", "#d4a72c", "#57ab5a", "#39c5cf", "#539bf5", "#986ee2", "#e275ad", "#909dab"]
    readonly property int gap: 30               // 欄與欄之間留給連線的寬度
    readonly property int dot: 10

    readonly property var config: Plasmoid.configuration
    readonly property int fontSize: config.fontSize || 14

    // 設定裡的等級，名稱空白的略過，一個都沒有時用預設的一級
    readonly property var levels: {
        let list = [];
        try { list = JSON.parse(config.levels) || []; } catch (e) {}
        list = list.map(l => ({ name: String(l.name || "").trim(), color: /^#[0-9a-f]{6}$/i.test(l.color || "") ? l.color : faint }))
            .filter(l => l.name);
        return list.length ? list : [{ name: "一般", color: faint }];
    }

    property string title: defaultTitle
    property var goals: []          // [{id, text, level, done}]
    property int revision: 0        // 目標內容改了就加一，小卡片的數字才會更新
    property var editing: null      // 正在編輯的目標，新增時用來自動對焦
    property bool loaded: false

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: compactRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    Exec { id: exec }

    Component.onCompleted: load()
    onLevelsChanged: if (loaded && fixLevels()) save()

    function load() {
        if (config.goals) {
            parse(config.goals);
            return;
        }
        // 第一次用：有 Cinnamon 版的內容就接著用
        exec.run('f=$(ls -t "${XDG_DATA_HOME:-$HOME/.local/share}"/life-goal/goals-*.json 2>/dev/null | head -n 1); [ -n "$f" ] && cat "$f"', out => {
            parse(out);
            if (goals.length) save();
        });
    }

    function parse(text) {
        try {
            const data = JSON.parse(text);
            if (typeof data.title === "string" && data.title.trim()) title = data.title.trim();
            goals = (data.goals || []).filter(g => g && typeof g.text === "string").map(g => ({
                id: String(g.id || newId()), text: g.text, level: String(g.level || ""), done: !!g.done,
            }));
        } catch (e) {
            goals = [];
        }
        fixLevels();
        loaded = true;
        revision++;
    }

    function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

    function levelIndex(goal) {
        const i = levels.findIndex(l => l.name === goal.level);
        return i < 0 ? levels.length - 1 : i;
    }

    // 等級被刪掉的目標歸到最後一級，不丟資料
    function fixLevels() {
        let changed = false;
        for (const goal of goals) {
            const name = levels[levelIndex(goal)].name;
            if (goal.level !== name) { goal.level = name; changed = true; }
        }
        if (changed) goals = goals.slice();
        return changed;
    }

    Timer { id: saveTimer; interval: 1000; onTriggered: root.save() }
    function queueSave() { revision++; saveTimer.restart(); }

    function save() {
        saveTimer.stop();
        if (!loaded) return;
        // 還沒寫字的新目標不存
        const list = goals.filter(g => g.text.trim()).map(g => ({ id: g.id, text: g.text.trim(), level: g.level, done: g.done }));
        const text = JSON.stringify({ title: title, goals: list });
        if (text !== config.goals) config.goals = text;
    }

    function writeLevels(list) { config.levels = JSON.stringify(list); }

    function addGoal(level) {
        const goal = { id: newId(), text: "", level: level, done: false };
        editing = goal;
        goals = goals.concat([goal]);
    }

    // 編輯結束：清空的目標刪掉
    function finishGoal(goal, text) {
        if (editing === goal) editing = null;
        if (!goals.includes(goal)) return;
        if (!text.trim()) goals = goals.filter(g => g !== goal);
        else goal.text = text.trim();
        queueSave();
    }

    function cycleLevel(goal) {
        goal.level = levels[(levelIndex(goal) + 1) % levels.length].name;
        goals = goals.slice();
        queueSave();
    }

    function toggleDone(goal) {
        goal.done = !goal.done;
        goals = goals.slice();
        queueSave();
    }

    // 分類改名：目標跟著搬到新名稱。和別的分類同名就不改；
    // 名稱清空時，這一級沒有目標就刪掉它（至少留一級），有目標就不改
    function renameLevel(index, name) {
        const old = levels[index];
        if (!old || name === old.name) return false;
        const list = levels.map(l => ({ name: l.name, color: l.color }));
        if (!name) {
            if (levels.length < 2 || goals.some(g => g.level === old.name)) return false;
            list.splice(index, 1);
            writeLevels(list);
            return true;
        }
        if (levels.some(l => l.name === name)) return false;
        for (const goal of goals) if (goal.level === old.name) goal.level = name;
        list[index].name = name;
        writeLevels(list);
        queueSave();
        return true;
    }

    // 新增一個分類，顏色挑還沒用過的
    function addLevel() {
        const used = levels.map(l => l.name);
        let name = "新分類";
        for (let i = 2; used.indexOf(name) >= 0; i++) name = "新分類 " + i;
        const used2 = levels.map(l => l.color);
        const color = colors.find(c => used2.indexOf(c) < 0) || colors[levels.length % colors.length];
        writeLevels(levels.concat([{ name: name, color: color }]));
        return name;
    }

    function setTitle(text) {
        title = text.trim() || defaultTitle;
        queueSave();
    }

    function alpha(color, a) { const c = Qt.color(color); return Qt.rgba(c.r, c.g, c.b, a); }

    // 看起來和一般文字一樣的輸入框
    component PlainField: QQC2.TextField {
        color: root.ink
        font.pixelSize: root.fontSize
        padding: 0
        leftPadding: 0; rightPadding: 0; topPadding: 0; bottomPadding: 0
        selectByMouse: true
        selectionColor: "#1757ac"
        selectedTextColor: root.ink
        background: null
        implicitWidth: Math.max(root.fontSize, contentWidth + 2)
    }

    // ---- 桌面上的小卡片 ----

    compactRepresentation: Item {
        readonly property real pad: 10
        Layout.preferredWidth: Math.round(170 * root.fontSize / 14)
        Layout.preferredHeight: Math.ceil((smallBody.implicitHeight + 2 * pad) / 10) * 10
        Layout.minimumWidth: Layout.preferredWidth
        Layout.minimumHeight: Layout.preferredHeight

        Rectangle {
            anchors.fill: parent
            radius: 12
            color: Qt.rgba(25 / 255, 25 / 255, 25 / 255, root.config.opacity)
            border.color: "#383838"
        }
        MouseArea {
            anchors.fill: parent
            onDoubleClicked: root.expanded = !root.expanded
        }
        ColumnLayout {
            id: smallBody
            anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: parent.pad }
            spacing: 2
            QQC2.Label {
                text: root.title; color: root.ink; font.bold: true
                font.pixelSize: Math.round(root.fontSize * 0.93)
                elide: Text.ElideRight; Layout.fillWidth: true; Layout.bottomMargin: 2
            }
            Repeater {
                model: root.levels
                RowLayout {
                    required property var modelData
                    readonly property var mine: { root.revision; return root.goals.filter(g => g.level === modelData.name && g.text.trim()); }
                    spacing: 6
                    Rectangle { width: root.dot - 2; height: width; radius: width / 2; color: modelData.color }
                    QQC2.Label { text: modelData.name; color: root.ink; font.pixelSize: Math.round(root.fontSize * 0.86); elide: Text.ElideRight; Layout.fillWidth: true }
                    QQC2.Label {
                        text: parent.mine.length ? `${parent.mine.filter(g => g.done).length} / ${parent.mine.length}` : "—"
                        color: root.faint; font.pixelSize: Math.round(root.fontSize * 0.86)
                    }
                }
            }
        }
    }

    // ---- 展開後的心智圖 ----

    fullRepresentation: Item {
        id: full
        readonly property real pad: 14
        Layout.preferredWidth: (root.config.mapWidth || 520) + 2 * pad
        Layout.preferredHeight: (root.config.mapHeight || 360) + 2 * pad
        Layout.minimumWidth: Layout.preferredWidth
        Layout.minimumHeight: Layout.preferredHeight

        Rectangle { anchors.fill: parent; radius: 12; color: "#191919"; border.color: "#383838" }
        // 點空白處結束編輯，點兩下縮回
        MouseArea {
            anchors.fill: parent
            onClicked: full.forceActiveFocus()
            onDoubleClicked: root.expanded = false
        }

        Flickable {
            id: flick
            anchors.fill: parent
            anchors.margins: full.pad
            clip: true
            contentWidth: width
            contentHeight: Math.max(height, map.implicitHeight)
            boundsBehavior: Flickable.StopAtBounds
            QQC2.ScrollBar.vertical: QQC2.ScrollBar {
                policy: flick.contentHeight > flick.height ? QQC2.ScrollBar.AsNeeded : QQC2.ScrollBar.AlwaysOff
                contentItem: Rectangle { implicitWidth: 4; radius: 2; color: "#666666" }
            }

            Item {
                id: map
                width: flick.width
                height: flick.contentHeight
                implicitHeight: content.implicitHeight

                // 連線畫在底下，節點排好後再畫
                Canvas {
                    id: lines
                    anchors.fill: parent
                    onPaint: {
                        const ctx = getContext("2d");
                        ctx.reset();
                        ctx.lineWidth = 2;
                        const curve = (a, b, color, opacity) => {
                            const bend = (b.x - a.x) / 2;
                            ctx.globalAlpha = opacity;
                            ctx.strokeStyle = color;
                            ctx.beginPath();
                            ctx.moveTo(a.x, a.y);
                            ctx.bezierCurveTo(a.x + bend, a.y, b.x - bend, b.y, b.x, b.y);
                            ctx.stroke();
                        };
                        const from = center.mapToItem(map, center.width, center.height / 2);
                        for (let i = 0; i < groups.count; i++) {
                            const group = groups.itemAt(i);
                            if (!group) continue;
                            const node = group.levelNode;
                            const left = node.mapToItem(map, 0, node.height / 2);
                            const right = node.mapToItem(map, node.width, node.height / 2);
                            curve(from, left, group.modelData.color, 0.8);
                            for (const goal of group.goalNodes()) {
                                const to = goal.mapToItem(map, 0, goal.height / 2);
                                curve(right, to, group.modelData.color, goal.goal.done ? 0.3 : 0.7);
                            }
                        }
                    }
                }
                Timer { id: repaint; interval: 0; onTriggered: lines.requestPaint() }
                onWidthChanged: repaint.restart()
                onHeightChanged: repaint.restart()

                RowLayout {
                    id: content
                    width: parent.width
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: root.gap
                    onImplicitHeightChanged: repaint.restart()

                    // 中間那格，點了可以改字，清空就回到「人生目標」
                    Rectangle {
                        id: center
                        Layout.alignment: Qt.AlignVCenter
                        implicitWidth: centerText.implicitWidth + 2 * (8 + 5)
                        implicitHeight: centerText.implicitHeight + 2 * (4 + 3)
                        radius: height / 2
                        color: Qt.rgba(1, 1, 1, 0.08)
                        border.color: centerText.activeFocus ? root.accent : "#5a5a5a"
                        PlainField {
                            id: centerText
                            anchors.centerIn: parent
                            text: root.title
                            font.bold: true
                            onEditingFinished: { root.setTitle(text); text = root.title; }
                            Keys.onEscapePressed: full.forceActiveFocus()
                            onImplicitWidthChanged: repaint.restart()
                        }
                    }

                    ColumnLayout {
                        Layout.fillWidth: true
                        Layout.alignment: Qt.AlignVCenter
                        spacing: 14

                        Repeater {
                            id: groups
                            model: root.levels
                            onItemAdded: repaint.restart()
                            RowLayout {
                                id: group
                                required property var modelData
                                required property int index
                                property alias levelNode: levelNode
                                readonly property var mine: root.goals.filter(g => g.level === modelData.name && !(root.config.hideDone && g.done))
                                function goalNodes() {
                                    const list = [];
                                    for (let i = 0; i < goalRepeater.count; i++) if (goalRepeater.itemAt(i)) list.push(goalRepeater.itemAt(i));
                                    return list;
                                }
                                Layout.fillWidth: true
                                spacing: root.gap
                                onYChanged: repaint.restart()
                                onHeightChanged: repaint.restart()

                                // 分類名稱，點了可以改；旁邊的＋新增目標
                                Rectangle {
                                    id: levelNode
                                    Layout.alignment: Qt.AlignVCenter
                                    Layout.preferredWidth: levelsWidth.value
                                    implicitWidth: levelRow.implicitWidth + 2 * 9
                                    implicitHeight: levelRow.implicitHeight + 2 * 5
                                    radius: 8
                                    color: root.alpha(group.modelData.color, 0.16)
                                    border.color: levelName.activeFocus ? root.accent : group.modelData.color
                                    onImplicitWidthChanged: levelsWidth.update()
                                    Component.onCompleted: levelsWidth.update()
                                    Component.onDestruction: levelsWidth.update()
                                    RowLayout {
                                        id: levelRow
                                        anchors.verticalCenter: parent.verticalCenter
                                        x: 9
                                        spacing: 6
                                        PlainField {
                                            id: levelName
                                            text: group.modelData.name
                                            onEditingFinished: if (!root.renameLevel(group.index, text.trim())) text = group.modelData.name
                                            Keys.onEscapePressed: { text = group.modelData.name; full.forceActiveFocus(); }
                                        }
                                        QQC2.Label {
                                            text: "＋"; color: group.modelData.color; font.bold: true; font.pixelSize: root.fontSize
                                            MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: root.addGoal(group.modelData.name) }
                                        }
                                    }
                                }

                                ColumnLayout {
                                    Layout.fillWidth: true
                                    Layout.alignment: Qt.AlignVCenter
                                    Layout.minimumWidth: 120
                                    spacing: 6
                                    Repeater {
                                        id: goalRepeater
                                        model: group.mine
                                        onItemAdded: repaint.restart()
                                        onItemRemoved: repaint.restart()
                                        Rectangle {
                                            id: goalNode
                                            required property var modelData
                                            readonly property var goal: modelData
                                            Layout.fillWidth: true
                                            implicitHeight: Math.max(root.fontSize + 2, goalText.implicitHeight) + 2 * 5
                                            radius: 8
                                            color: Qt.rgba(1, 1, 1, goal.done ? 0.03 : 0.06)
                                            border.color: goalText.activeFocus ? root.accent : "#3a3a3a"
                                            onHeightChanged: repaint.restart()
                                            onYChanged: repaint.restart()

                                            // 左邊的小圓點：換到下一級
                                            Rectangle {
                                                id: goalDot
                                                x: 9; y: 5 + Math.round(root.fontSize * 0.7 - root.dot / 2)
                                                width: root.dot; height: width; radius: width / 2
                                                color: group.modelData.color
                                                MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: root.cycleLevel(goalNode.goal) }
                                            }
                                            QQC2.TextArea {
                                                id: goalText
                                                anchors { left: goalDot.right; leftMargin: 6; right: check.left; rightMargin: 4; top: parent.top; topMargin: 5 }
                                                text: goalNode.goal.text
                                                placeholderText: "寫下目標"
                                                placeholderTextColor: "#5a5a5a"
                                                wrapMode: TextEdit.Wrap
                                                color: goalNode.goal.done ? root.faint : root.ink
                                                font.pixelSize: root.fontSize
                                                font.strikeout: goalNode.goal.done
                                                padding: 0
                                                leftPadding: 0; rightPadding: 0; topPadding: 0; bottomPadding: 0
                                                background: null
                                                selectByMouse: true
                                                selectionColor: "#1757ac"
                                                selectedTextColor: root.ink
                                                Component.onCompleted: if (root.editing === goalNode.goal) forceActiveFocus()
                                                onTextChanged: if (activeFocus) { goalNode.goal.text = text; saveTimer.restart(); }
                                                onActiveFocusChanged: if (!activeFocus) root.finishGoal(goalNode.goal, text)
                                                Keys.onReturnPressed: event => { if (event.modifiers & Qt.ShiftModifier) event.accepted = false; else full.forceActiveFocus(); }
                                                Keys.onEnterPressed: full.forceActiveFocus()
                                                Keys.onEscapePressed: full.forceActiveFocus()
                                            }
                                            // 右邊的勾勾：標記完成
                                            QQC2.Label {
                                                id: check
                                                anchors { right: parent.right; rightMargin: 7; top: parent.top; topMargin: 5 }
                                                text: "✓"; font.bold: true; font.pixelSize: root.fontSize
                                                color: goalNode.goal.done ? group.modelData.color : "#5a5a5a"
                                                MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: root.toggleDone(goalNode.goal) }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // 最下面加分類的按鈕
                        Rectangle {
                            implicitWidth: addLabel.implicitWidth + 16
                            implicitHeight: addLabel.implicitHeight + 8
                            radius: 8
                            color: addArea.containsMouse ? Qt.rgba(1, 1, 1, 0.05) : "transparent"
                            border.color: "#4a4a4a"
                            QQC2.Label { id: addLabel; anchors.centerIn: parent; text: "＋ 分類"; color: root.faint; font.pixelSize: root.fontSize }
                            MouseArea { id: addArea; anchors.fill: parent; hoverEnabled: true; onClicked: root.addLevel() }
                        }
                    }
                }

                // 所有分類名稱一樣寬，目標才會排成一欄
                QtObject {
                    id: levelsWidth
                    property real value: 0
                    function update() { Qt.callLater(measure); }
                    function measure() {
                        let w = 0;
                        for (let i = 0; i < groups.count; i++) { const g = groups.itemAt(i); if (g) w = Math.max(w, g.levelNode.implicitWidth); }
                        value = w;
                        repaint.restart();
                    }
                }
            }
        }

        Appear { target: flick; active: root.expanded; order: 0 }
    }
}

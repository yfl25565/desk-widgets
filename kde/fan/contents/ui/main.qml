// 風扇：ThinkPad 風扇的轉速和檔位。點按鈕切換，手動檔位每分鐘重送一次，
// 不然韌體的看門狗兩分鐘後會改回自動；CPU 太熱時也改回自動
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore

PlasmoidItem {
    id: root

    readonly property color ink: "#efefef"
    readonly property color ink2: "#9c9c9c"
    readonly property color accent: "#338ced"
    readonly property color alert: "#fbb315"
    readonly property string helper: "/usr/local/libexec/desk-fan"
    readonly property var levels: [["auto", "自動"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"], ["6", "6"], ["7", "7"], ["full-speed", "全速"]]

    property var fan: null          // {speed, level, control}
    property var temp: null
    property bool loaded: false
    property bool hasHelper: true
    property string chosen: ""      // 手動選的檔位，自動時是空的
    property bool busy: false
    property var note: null         // [文字, 是否警示]
    property bool firstRead: true

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: fullRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    Exec { id: exec }

    Timer {
        interval: 2000; running: true; repeat: true; triggeredOnStart: true
        onTriggered: root.read()
    }
    // 手動檔位要定期重送，看門狗才不會把它改回自動
    Timer {
        id: keepAlive
        interval: 60000; repeat: true
        running: root.chosen !== ""
        onTriggered: root.set(root.chosen)
    }

    function read() {
        exec.python("fan.py", [], out => {
            let data;
            try { data = JSON.parse(out); } catch (e) { return; }
            fan = data.fan;
            temp = data.temp;
            hasHelper = data.helper;
            loaded = true;
            // 重新載入前選的手動檔位繼續維持
            if (firstRead) {
                firstRead = false;
                if (fan && fan.control && /^[1-7]$|^full-speed$|^disengaged$/.test(fan.level))
                    chosen = fan.level === "disengaged" ? "full-speed" : fan.level;
            }
            // 手動時太熱就改回自動，交給韌體處理
            if (fan && fan.control && chosen && temp !== null && temp >= Plasmoid.configuration.hot && !busy) {
                chosen = "";
                set("auto");
                note = [`CPU ${Math.round(temp)}°C 太熱，已改回自動`, true];
            }
        });
    }

    function set(level) {
        if (busy) return;
        busy = true;
        exec.run("pkexec " + exec.quote(helper) + " " + exec.quote(level), (out, code, err) => {
            busy = false;
            if (code === 0) {
                chosen = level === "auto" ? "" : level;
                note = null;
            } else {
                // 126 是使用者取消授權，127 是沒有授權
                note = [code === 126 || code === 127 ? "沒有切換權限，請執行 sudo shared/fan/setup.sh" : err.trim() || "切換失敗", true];
            }
            read();
        });
    }

    // 目前的檔位；韌體報的 "disengaged" 等等算成全速
    function shownLevel() {
        if (!fan) return "";
        if (fan.level === "auto") return "auto";
        if (/^[0-7]$/.test(fan.level)) return fan.level;
        return "full-speed";
    }

    function message() {
        if (!loaded) return " ";
        if (!fan) return "這台電腦沒有 ThinkPad 的風扇介面";
        if (!fan.control || !hasHelper) return "風扇控制還沒開啟，請執行 sudo shared/fan/setup.sh";
        return note ? note[0] : " ";        // 留著這一行，大小才不會跳動
    }

    fullRepresentation: Item {
        Layout.preferredWidth: 300
        Layout.preferredHeight: box.implicitHeight + 28
        Layout.minimumWidth: 260
        Layout.minimumHeight: box.implicitHeight + 28

        Rectangle {
            anchors.fill: parent
            radius: 12
            color: Qt.rgba(25 / 255, 25 / 255, 25 / 255, Plasmoid.configuration.opacity)
        }
        ColumnLayout {
            id: box
            anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: 14 }
            spacing: 0
            RowLayout {
                QQC2.Label { text: "風扇"; color: root.ink; font.pixelSize: 14; font.bold: true }
                Item { Layout.fillWidth: true }
                QQC2.Label { text: root.fan ? `${root.fan.speed} RPM` : "—"; color: root.ink; font.pixelSize: 14; font.bold: true }
            }
            QQC2.Label {
                Layout.topMargin: 4
                color: root.ink2; font.pixelSize: 11
                text: {
                    const found = root.levels.find(item => item[0] === root.shownLevel());
                    const name = found ? found[1] : root.fan ? root.fan.level : "—";
                    const parts = [];
                    if (root.temp !== null) parts.push(`CPU ${Math.round(root.temp)}°C`);
                    parts.push(name === "自動" || name === "全速" || name === "—" ? name : `${name} 檔`);
                    return parts.join(" · ");
                }
            }
            // 檔位按鈕，平均分配寬度
            RowLayout {
                Layout.topMargin: 10
                Layout.fillWidth: true
                spacing: 4
                Repeater {
                    model: root.levels
                    Rectangle {
                        id: button
                        required property var modelData
                        readonly property bool on: root.shownLevel() === modelData[0]
                        Layout.fillWidth: true
                        Layout.preferredWidth: 1
                        Layout.preferredHeight: 28
                        radius: 6
                        color: on ? root.accent : area.containsMouse ? "#3a3a3a" : "#2a2a2a"
                        QQC2.Label {
                            anchors.centerIn: parent
                            text: button.modelData[1]
                            font.pixelSize: button.modelData[1].length > 1 ? 11 : 12
                            font.bold: true
                            color: button.on || area.containsMouse ? root.ink : root.ink2
                        }
                        MouseArea {
                            id: area
                            anchors.fill: parent
                            hoverEnabled: true
                            onClicked: if (root.fan && root.fan.control) root.set(button.modelData[0])
                        }
                    }
                }
            }
            QQC2.Label {
                Layout.topMargin: 8
                Layout.fillWidth: true
                text: root.message()
                color: root.alert; font.pixelSize: 11
                wrapMode: Text.Wrap
            }
        }
    }
}

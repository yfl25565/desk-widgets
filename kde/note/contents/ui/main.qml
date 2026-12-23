// 桌面便條：點一下打字，停一秒自動存檔；Esc 或點別的地方結束編輯。
// 內容超出高度時可以用滾輪捲，右邊有細細的捲動條
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore

PlasmoidItem {
    id: root

    readonly property color ink: "#efefef"
    readonly property color faint: "#9c9c9c"
    readonly property color border: "#383838"
    readonly property color accent: "#338ced"      // 編輯中的外框
    readonly property var config: Plasmoid.configuration
    readonly property int pad: 14

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: fullRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    fullRepresentation: Item {
        id: note
        // 總高是 10 的倍數，方便排版
        readonly property int textHeight: Math.ceil((root.config.noteHeight + 2 * (root.pad + 1)) / 10) * 10 - 2 * (root.pad + 1)
        Layout.preferredWidth: root.config.noteWidth + 2 * (root.pad + 1)
        Layout.preferredHeight: textHeight + 2 * (root.pad + 1)
        Layout.minimumWidth: Layout.preferredWidth
        Layout.minimumHeight: Layout.preferredHeight

        Rectangle {
            anchors.fill: parent
            radius: 12
            color: Qt.rgba(25 / 255, 25 / 255, 25 / 255, root.config.opacity)
            border.color: area.activeFocus ? root.accent : root.border
        }

        // 停止輸入一秒後存檔
        Timer {
            id: saveTimer
            interval: 1000
            onTriggered: note.save()
        }
        function save() {
            saveTimer.stop();
            if (root.config.text !== area.text) root.config.text = area.text;
        }
        Component.onDestruction: save()

        MouseArea {
            id: hover
            anchors.fill: parent
            hoverEnabled: true
            acceptedButtons: Qt.NoButton
        }

        Flickable {
            id: flick
            x: root.pad + 1; y: root.pad + 1
            width: root.config.noteWidth
            height: note.textHeight
            clip: true
            contentWidth: width
            contentHeight: area.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            interactive: false      // 拖曳用來選字；滾輪還是能捲

            QQC2.TextArea.flickable: QQC2.TextArea {
                id: area
                objectName: "noteText"
                width: flick.width
                text: root.config.text
                wrapMode: TextEdit.Wrap
                color: root.ink
                selectionColor: "#1757ac"
                selectedTextColor: root.ink
                font.pixelSize: root.config.fontSize
                padding: 0
                leftPadding: 0
                topPadding: 0
                bottomPadding: 0
                rightPadding: 12        // 捲動條在文字右邊留的空隙裡
                background: null
                placeholderText: activeFocus ? "" : "點一下寫便條"
                placeholderTextColor: root.faint
                onTextChanged: if (activeFocus) saveTimer.restart()
                onActiveFocusChanged: if (!activeFocus) note.save()
                Keys.onEscapePressed: { note.save(); focus = false; }
            }

            // 內容超出高度才出現；滑鼠移上來時明顯一點
            QQC2.ScrollBar.vertical: QQC2.ScrollBar {
                id: bar
                policy: flick.contentHeight > flick.height ? QQC2.ScrollBar.AlwaysOn : QQC2.ScrollBar.AlwaysOff
                padding: 0
                leftPadding: 0
                topPadding: 0
                bottomPadding: 0
                width: 4
                contentItem: Rectangle {
                    implicitWidth: 4
                    radius: 2
                    color: root.ink
                    opacity: hover.containsMouse || bar.pressed ? 0.8 : 0.35
                    Behavior on opacity { NumberAnimation { duration: 200 } }
                }
                background: null
            }
        }
    }
}

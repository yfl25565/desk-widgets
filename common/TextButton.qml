// 可以點的文字，滑過時有淡淡的底色
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2

Item {
    id: button
    property alias text: label.text
    property int size: 13
    property color color: "#efefef"
    property bool wrap: false
    signal clicked()

    implicitWidth: label.implicitWidth + 12
    implicitHeight: label.implicitHeight + 4

    Rectangle {
        anchors.fill: parent
        radius: 6
        color: Qt.rgba(1, 1, 1, area.containsMouse ? 0.08 : 0)
    }
    QQC2.Label {
        id: label
        x: 6
        width: button.width - 12
        anchors.verticalCenter: parent.verticalCenter
        color: button.color
        font.pixelSize: button.size
        wrapMode: button.wrap ? Text.Wrap : Text.NoWrap
    }
    MouseArea {
        id: area
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: button.clicked()
    }
}

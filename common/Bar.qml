// 橫條：暗色軌道和填色，數字變了就滑到新的長度
import QtQuick

Rectangle {
    id: bar
    property real percent: 0
    property color fill: "#338ced"
    property color track: "#1d3350"
    property bool animated: true
    implicitHeight: 8
    radius: height / 2
    color: track

    Rectangle {
        height: parent.height
        radius: parent.radius
        color: bar.fill
        width: Math.max(bar.height, bar.width * Math.max(0, Math.min(100, bar.percent)) / 100)
        Behavior on width { enabled: bar.animated; NumberAnimation { duration: 450; easing.type: Easing.InOutCubic } }
    }
}

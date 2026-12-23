// 放大頁打開時，元件依序淡入並稍微放大到原本的大小
import QtQuick

QtObject {
    id: appear
    property Item target
    property bool active: false
    property int order: 0           // 第幾個出現
    readonly property int step: 45  // 每個元件晚多久（毫秒）

    property SequentialAnimation animation: SequentialAnimation {
        PauseAnimation { duration: appear.order * appear.step }
        ParallelAnimation {
            NumberAnimation { target: appear.target; property: "opacity"; to: 1; duration: 380; easing.type: Easing.OutCubic }
            NumberAnimation { target: appear.target; property: "scale"; to: 1; duration: 380; easing.type: Easing.OutCubic }
        }
    }

    onActiveChanged: {
        if (!target) return;
        animation.stop();
        if (active) {
            target.opacity = 0;
            target.scale = 0.96;
            animation.start();
        }
    }
    Component.onCompleted: if (target && !active) target.opacity = 0
}

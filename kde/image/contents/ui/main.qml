// 桌面圖片：一張圖、幾張圖或整個資料夾輪流播放。外框的大小以最高的那張決定，
// 換圖時不會跳動；比較矮或比較窄的圖，空的部分用同一張圖的模糊放大版填滿
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as QQC2
import QtQuick.Effects
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore

PlasmoidItem {
    id: root

    readonly property var config: Plasmoid.configuration
    readonly property int fade: 600         // 淡入淡出的長度（毫秒）

    property var files: []          // [{path, w, h}]
    property int index: 0
    property bool loading: false
    readonly property var current: files.length ? files[Math.min(index, files.length - 1)] : null
    // 每張都放進 寬度 × 最大高度 之後，裝得下全部的外框
    readonly property size frame: {
        let w = 0, h = 0;
        for (const f of files) {
            const scale = Math.min(config.imageWidth / f.w, config.maxHeight > 0 ? config.maxHeight / f.h : Infinity);
            w = Math.max(w, Math.round(f.w * scale));
            h = Math.max(h, Math.round(f.h * scale));
        }
        return w ? Qt.size(w, Math.ceil(h / 10) * 10) : Qt.size(config.imageWidth, 120);
    }

    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground
    preferredRepresentation: compactRepresentation
    toolTipMainText: ""
    toolTipSubText: ""

    Plasmoid.contextualActions: [
        PlasmaCore.Action {
            text: "上一張"
            icon.name: "go-previous"
            visible: root.files.length > 1
            onTriggered: root.step(-1)
        },
        PlasmaCore.Action {
            text: "下一張"
            icon.name: "go-next"
            visible: root.files.length > 1
            onTriggered: root.step(1)
        }
    ]

    Exec { id: exec }

    // 設定改了等一下再重讀，連續調整時才不會一直讀
    Timer {
        id: reload
        interval: 300
        onTriggered: root.list()
    }
    Connections {
        target: root.config
        function onPathsChanged() { reload.restart(); }
        function onShuffleChanged() { reload.restart(); }
    }
    Component.onCompleted: list()

    // 資料夾裡的圖片可能會變，每 5 分鐘重讀一次
    Timer {
        interval: 300000; running: root.config.paths.length > 0; repeat: true
        onTriggered: root.list()
    }

    function list() {
        const paths = config.paths || [];
        if (!paths.length) { files = []; return; }
        loading = true;
        exec.python("image.py", ["list"].concat(paths), out => {
            loading = false;
            let found;
            try { found = JSON.parse(out); } catch (e) { return; }
            const shown = current ? current.path : "";
            if (config.shuffle) shuffle(found);
            files = found;
            // 清單變動時留在原本那張
            index = Math.max(0, found.findIndex(f => f.path === shown));
            schedule();
        });
    }

    function shuffle(list) {
        for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const t = list[i]; list[i] = list[j]; list[j] = t;
        }
    }

    function step(n) {
        const count = files.length;
        if (count < 2) return;
        const next = index + n;
        if (next >= count && config.shuffle) {
            // 播完一輪重新洗牌，並避免同一張連續出現
            const shown = current.path, list = files.slice();
            shuffle(list);
            if (list[0].path === shown) list.push(list.shift());
            files = list;
            index = 0;
        } else {
            index = (next + count) % count;
        }
        schedule();
    }

    // 每張都重新抽一次停留時間，最短 1 秒
    function schedule() {
        slide.stop();
        if (files.length < 2 || expanded) return;
        const shortest = Math.max(1, config.interval - config.jitter), longest = Math.max(1, config.interval + config.jitter);
        slide.interval = Math.round((shortest + Math.random() * (longest - shortest)) * 1000);
        slide.start();
    }
    Timer {
        id: slide
        onTriggered: root.step(1)
    }

    onExpandedChanged: {
        if (expanded && !config.expandable) { expanded = false; return; }
        if (expanded) { slide.stop(); idle.restart(); }
        else schedule();
    }
    // 放大後閒置太久就縮回
    Timer {
        id: idle
        interval: Math.max(1, root.config.idleSeconds) * 1000
        onTriggered: root.expanded = false
    }

    // 一張圖：模糊的背景加上完整的圖
    component Picture: Item {
        id: picture
        property string path
        property bool blur: root.config.blurFill
        readonly property bool ready: image.status === Image.Ready
        clip: true

        Image {
            id: back
            visible: picture.blur && picture.ready
            anchors.fill: parent
            anchors.margins: -24        // 模糊的邊緣會變透明，放大一點蓋掉
            source: picture.blur && picture.path ? "file://" + picture.path : ""
            sourceSize: Qt.size(64, 64)     // 反正要模糊，用很小的版本就好
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            autoTransform: true
            layer.enabled: visible
            layer.effect: MultiEffect {
                blurEnabled: true
                blur: 1.0
                blurMax: 48
                brightness: -0.15
            }
        }
        Image {
            id: image
            anchors.fill: parent
            source: picture.path ? "file://" + picture.path : ""
            sourceSize: Qt.size(picture.width * Screen.devicePixelRatio, picture.height * Screen.devicePixelRatio)
            fillMode: Image.PreserveAspectFit
            asynchronous: true
            autoTransform: true
            smooth: true
            mipmap: true
        }
    }

    // 兩層輪流顯示，換圖時淡入淡出
    component Slides: Item {
        id: slides
        property string path
        property bool front: true
        onPathChanged: {
            if (front) { b.path = path; } else { a.path = path; }
            front = !front;
        }
        Component.onCompleted: { a.path = path; front = true; }
        Picture { id: a; anchors.fill: parent; opacity: slides.front && (a.ready || !b.ready) ? 1 : 0; Behavior on opacity { NumberAnimation { duration: root.fade; easing.type: Easing.InOutQuad } } }
        Picture { id: b; anchors.fill: parent; opacity: !slides.front && (b.ready || !a.ready) ? 1 : 0; Behavior on opacity { NumberAnimation { duration: root.fade; easing.type: Easing.InOutQuad } } }
    }

    // 圓角：用遮罩裁掉外面
    component Rounded: Item {
        id: rounded
        default property alias content: inside.data
        property real radius: root.config.radius
        Item {
            id: inside
            anchors.fill: parent
            layer.enabled: rounded.radius > 0
            layer.effect: MultiEffect {
                maskEnabled: true
                maskSource: mask
                maskThresholdMin: 0.5
                maskSpreadAtMin: 1.0
            }
        }
        Item {
            id: mask
            anchors.fill: parent
            visible: false
            layer.enabled: true
            Rectangle { anchors.fill: parent; radius: rounded.radius; color: "black" }
        }
    }

    compactRepresentation: Item {
        Layout.preferredWidth: root.frame.width
        Layout.preferredHeight: root.frame.height
        Layout.minimumWidth: root.frame.width
        Layout.minimumHeight: root.frame.height
        opacity: root.config.opacity

        Rounded {
            anchors.fill: parent
            Rectangle { anchors.fill: parent; color: "#191919"; visible: !root.current }
            Slides { anchors.fill: parent; path: root.current ? root.current.path : "" }
        }
        QQC2.Label {
            visible: !root.current
            anchors.centerIn: parent
            width: parent.width - 28
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
            color: "#9c9c9c"
            font.pixelSize: 13
            text: root.loading ? "讀取中…" : root.config.paths.length ? "找不到圖片" : "按右鍵 →「設定」選圖片或資料夾"
        }
        MouseArea {
            anchors.fill: parent
            enabled: root.config.expandable && root.current !== null
            onClicked: root.expanded = !root.expanded
        }
    }

    fullRepresentation: Item {
        id: full
        // 放大後的寬度；太高時以螢幕高度的九成為限
        readonly property real ratio: root.current ? root.current.h / root.current.w : 0.6
        readonly property real fit: Math.min(root.config.expandedWidth, Screen.height * 0.9 / ratio)
        Layout.preferredWidth: Math.round(fit)
        Layout.preferredHeight: Math.round(fit * ratio)
        Layout.minimumWidth: Layout.preferredWidth
        Layout.minimumHeight: Layout.preferredHeight

        Rounded {
            id: big
            anchors.fill: parent
            Picture { anchors.fill: parent; blur: false; path: root.current ? root.current.path : "" }
        }
        MouseArea {
            anchors.fill: parent
            hoverEnabled: true
            onPositionChanged: idle.restart()
            onClicked: root.expanded = false
            onWheel: wheel => { root.step(wheel.angleDelta.y > 0 ? -1 : 1); idle.restart(); }
        }
        focus: true
        Keys.onLeftPressed: { root.step(-1); idle.restart(); }
        Keys.onRightPressed: { root.step(1); idle.restart(); }
        Keys.onEscapePressed: root.expanded = false

        Appear { target: big; active: root.expanded; order: 0 }
    }
}

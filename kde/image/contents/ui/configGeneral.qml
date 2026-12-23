import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import QtQuick.Dialogs
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: page
    property var cfg_paths: []
    property alias cfg_interval: interval.value
    property alias cfg_jitter: jitter.value
    property alias cfg_shuffle: shuffle.checked
    property alias cfg_blurFill: blurFill.checked
    property alias cfg_imageWidth: imageWidth.value
    property alias cfg_maxHeight: maxHeight.value
    property alias cfg_expandable: expandable.checked
    property alias cfg_expandedWidth: expandedWidth.value
    property alias cfg_idleSeconds: idleSeconds.value
    property alias cfg_radius: radius.value
    property alias cfg_opacity: opacitySlider.value

    function path(url) {
        return decodeURIComponent(String(url).replace(/^file:\/\//, ""));
    }
    function add(urls) {
        const list = cfg_paths.slice();
        for (const url of urls) {
            const p = path(url);
            if (list.indexOf(p) < 0) list.push(p);
        }
        cfg_paths = list;
    }

    FileDialog {
        id: files
        title: "選擇圖片（按住 Ctrl 可以多選）"
        fileMode: FileDialog.OpenFiles
        nameFilters: ["圖片 (*.jpg *.jpeg *.png *.gif *.webp *.bmp *.avif *.heic *.tif *.tiff *.svg)", "所有檔案 (*)"]
        onAccepted: page.add(selectedFiles)
    }
    FolderDialog {
        id: folder
        title: "選一個資料夾"
        onAccepted: page.add([selectedFolder])
    }

    Kirigami.FormLayout {
        ColumnLayout {
            Kirigami.FormData.label: "圖片和資料夾："
            Layout.fillWidth: true
            Repeater {
                model: page.cfg_paths
                RowLayout {
                    required property string modelData
                    required property int index
                    QQC2.Label { text: modelData; elide: Text.ElideMiddle; Layout.maximumWidth: 360 }
                    QQC2.ToolButton {
                        icon.name: "list-remove"
                        text: "移除"
                        display: QQC2.AbstractButton.IconOnly
                        onClicked: { const list = page.cfg_paths.slice(); list.splice(index, 1); page.cfg_paths = list; }
                    }
                }
            }
            QQC2.Label { visible: !page.cfg_paths.length; text: "還沒有選圖片"; opacity: 0.6 }
            RowLayout {
                QQC2.Button { icon.name: "list-add"; text: "加入圖片…"; onClicked: files.open() }
                QQC2.Button { icon.name: "folder-open"; text: "加入資料夾…"; onClicked: folder.open() }
            }
        }
        QQC2.SpinBox { id: interval; Kirigami.FormData.label: "每張停留（秒）："; from: 1; to: 86400 }
        QQC2.SpinBox { id: jitter; Kirigami.FormData.label: "隨機加減最多（秒）："; from: 0; to: 86400 }
        QQC2.CheckBox { id: shuffle; text: "隨機順序" }
        QQC2.CheckBox { id: blurFill; text: "空的部分用模糊背景填滿" }
        QQC2.SpinBox { id: imageWidth; Kirigami.FormData.label: "寬度："; from: 50; to: 4000; stepSize: 10 }
        QQC2.SpinBox { id: maxHeight; Kirigami.FormData.label: "最大高度（0 是不限）："; from: 0; to: 4000; stepSize: 10 }
        QQC2.CheckBox { id: expandable; Kirigami.FormData.label: "點一下："; text: "放大來看" }
        QQC2.SpinBox { id: expandedWidth; Kirigami.FormData.label: "放大後的寬度："; enabled: expandable.checked; from: 200; to: 8000; stepSize: 50 }
        QQC2.SpinBox { id: idleSeconds; Kirigami.FormData.label: "閒置幾秒縮回："; enabled: expandable.checked; from: 1; to: 3600 }
        QQC2.SpinBox { id: radius; Kirigami.FormData.label: "圓角："; from: 0; to: 100 }
        RowLayout {
            Kirigami.FormData.label: "不透明度："
            QQC2.Slider { id: opacitySlider; from: 0.1; to: 1; stepSize: 0.05 }
            QQC2.Label { text: Math.round(opacitySlider.value * 100) + "%" }
        }
    }
}

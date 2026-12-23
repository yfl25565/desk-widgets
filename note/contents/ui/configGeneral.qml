import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    property string cfg_text        // 不在這裡改，但要列出來，按「套用」時才不會被清掉
    property alias cfg_fontSize: fontSize.value
    property alias cfg_noteWidth: noteWidth.value
    property alias cfg_noteHeight: noteHeight.value
    property alias cfg_opacity: opacitySlider.value

    Kirigami.FormLayout {
        QQC2.SpinBox { id: fontSize; Kirigami.FormData.label: "字的大小："; from: 8; to: 48 }
        QQC2.SpinBox { id: noteWidth; Kirigami.FormData.label: "寬度："; from: 120; to: 1200; stepSize: 10 }
        QQC2.SpinBox { id: noteHeight; Kirigami.FormData.label: "文字區高度："; from: 40; to: 1200; stepSize: 10 }
        RowLayout {
            Kirigami.FormData.label: "背景不透明度："
            QQC2.Slider { id: opacitySlider; from: 0; to: 1; stepSize: 0.05 }
            QQC2.Label { text: Math.round(opacitySlider.value * 100) + "%" }
        }
    }
}

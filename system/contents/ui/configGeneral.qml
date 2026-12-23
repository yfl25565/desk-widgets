import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    property alias cfg_interval: interval.value
    property alias cfg_hot: hot.value
    property real cfg_scale
    property alias cfg_opacity: opacitySlider.value

    Kirigami.FormLayout {
        QQC2.SpinBox { id: interval; Kirigami.FormData.label: "幾秒更新一次："; from: 1; to: 60 }
        QQC2.SpinBox { id: hot; Kirigami.FormData.label: "溫度超過幾度要警示："; from: 40; to: 110 }
        QQC2.SpinBox {
            Kirigami.FormData.label: "大小（%）："
            from: 50; to: 300; stepSize: 10
            value: Math.round(cfg_scale * 100)
            onValueModified: cfg_scale = value / 100
        }
        RowLayout {
            Kirigami.FormData.label: "背景不透明度："
            QQC2.Slider { id: opacitySlider; from: 0; to: 1; stepSize: 0.05 }
            QQC2.Label { text: Math.round(opacitySlider.value * 100) + "%" }
        }
    }
}

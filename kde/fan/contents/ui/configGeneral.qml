import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    property alias cfg_hot: hot.value
    property alias cfg_opacity: opacitySlider.value

    Kirigami.FormLayout {
        QQC2.SpinBox { id: hot; Kirigami.FormData.label: "手動時 CPU 超過幾度改回自動："; from: 60; to: 100 }
        RowLayout {
            Kirigami.FormData.label: "背景不透明度："
            QQC2.Slider { id: opacitySlider; from: 0; to: 1; stepSize: 0.05 }
            QQC2.Label { text: Math.round(opacitySlider.value * 100) + "%" }
        }
    }
}

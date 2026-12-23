import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    property alias cfg_city: city.text
    property alias cfg_auto: auto.checked
    property real cfg_scale
    property alias cfg_opacity: opacitySlider.value

    Kirigami.FormLayout {
        QQC2.TextField {
            id: city
            Kirigami.FormData.label: "城市："
            placeholderText: "例如 台北、高雄、Tokyo，或 25.03, 121.56"
            Layout.preferredWidth: 300
        }
        QQC2.Label {
            text: "空著的話用電腦時區的城市"
            opacity: 0.6
        }
        QQC2.CheckBox {
            id: auto
            text: "用網路位置自動定位（會把 IP 送到 get.geojs.io 查位置）"
        }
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

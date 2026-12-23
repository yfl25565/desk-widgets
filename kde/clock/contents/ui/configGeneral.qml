import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM
import org.kde.kquickcontrols as KQuickControls

KCM.SimpleKCM {
    property alias cfg_use24h: use24h.checked
    property alias cfg_showSeconds: showSeconds.checked
    property string cfg_dateStyle
    property alias cfg_timeColor: timeColor.color
    property alias cfg_dateColor: dateColor.color
    property alias cfg_opacity: opacitySlider.value

    readonly property var styles: [["short", "12月5日 星期六"], ["long", "2026年12月5日 星期六"],
        ["slash", "2026/12/05（六）"], ["iso", "2026-12-05"], ["none", "不顯示"]]

    Kirigami.FormLayout {
        QQC2.CheckBox { id: use24h; Kirigami.FormData.label: "時間："; text: "24 小時制" }
        QQC2.CheckBox { id: showSeconds; text: "顯示秒數" }
        QQC2.ComboBox {
            Kirigami.FormData.label: "日期："
            model: styles.map(item => item[1])
            currentIndex: Math.max(0, styles.findIndex(item => item[0] === cfg_dateStyle))
            onActivated: index => cfg_dateStyle = styles[index][0]
        }
        KQuickControls.ColorButton { id: timeColor; Kirigami.FormData.label: "時間顏色：" }
        KQuickControls.ColorButton { id: dateColor; Kirigami.FormData.label: "日期和秒數顏色：" }
        RowLayout {
            Kirigami.FormData.label: "背景不透明度："
            QQC2.Slider { id: opacitySlider; from: 0; to: 1; stepSize: 0.05 }
            QQC2.Label { text: Math.round(opacitySlider.value * 100) + "%" }
        }
    }
}

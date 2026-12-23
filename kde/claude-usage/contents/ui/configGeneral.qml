import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    property alias cfg_refreshMinutes: refresh.value
    property alias cfg_cliRefresh: cli.checked
    property alias cfg_showTokens: tokens.checked
    property real cfg_scale
    property alias cfg_opacity: opacitySlider.value

    Kirigami.FormLayout {
        QQC2.SpinBox { id: refresh; Kirigami.FormData.label: "幾分鐘查一次額度："; from: 2; to: 60 }
        QQC2.CheckBox { id: cli; text: "登入過期時執行 claude 更新登入（/usage 是本地指令，不會呼叫模型）" }
        QQC2.CheckBox { id: tokens; text: "顯示這台電腦的 token 統計" }
        QQC2.SpinBox {
            Kirigami.FormData.label: "大小（%）："
            from: 80; to: 200; stepSize: 10
            value: Math.round(cfg_scale * 100)
            onValueModified: cfg_scale = value / 100
        }
        RowLayout {
            Kirigami.FormData.label: "背景不透明度："
            QQC2.Slider { id: opacitySlider; from: 0.3; to: 1; stepSize: 0.05 }
            QQC2.Label { text: Math.round(opacitySlider.value * 100) + "%" }
        }
    }
}

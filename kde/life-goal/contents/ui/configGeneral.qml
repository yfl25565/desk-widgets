import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: page
    property string cfg_levels
    property string cfg_goals           // 不在這裡改，但要列出來，按「套用」時才不會被清掉
    property alias cfg_hideDone: hideDone.checked
    property alias cfg_fontSize: fontSize.value
    property alias cfg_mapWidth: mapWidth.value
    property alias cfg_mapHeight: mapHeight.value
    property alias cfg_opacity: opacitySlider.value

    readonly property var colors: [["紅", "#e5534b"], ["橘", "#e0823d"], ["黃", "#d4a72c"], ["綠", "#57ab5a"], ["青", "#39c5cf"],
        ["藍", "#539bf5"], ["紫", "#986ee2"], ["粉", "#e275ad"], ["灰", "#909dab"]]
    readonly property var levels: { try { return JSON.parse(cfg_levels) || []; } catch (e) { return []; } }

    function change(edit) {
        const list = levels.map(level => Object.assign({}, level));
        edit(list);
        cfg_levels = JSON.stringify(list);
    }

    Kirigami.FormLayout {
        ColumnLayout {
            Kirigami.FormData.label: "輕重等級（越上面越重）："
            Repeater {
                model: page.levels
                RowLayout {
                    required property var modelData
                    required property int index
                    Rectangle { width: 12; height: 12; radius: 6; color: modelData.color }
                    QQC2.TextField {
                        text: modelData.name
                        Layout.preferredWidth: 140
                        onEditingFinished: if (text !== modelData.name) page.change(list => { list[index].name = text; })
                    }
                    QQC2.ComboBox {
                        model: page.colors.map(item => item[0])
                        currentIndex: Math.max(0, page.colors.findIndex(item => item[1] === modelData.color))
                        onActivated: i => page.change(list => { list[index].color = page.colors[i][1]; })
                    }
                    QQC2.ToolButton {
                        icon.name: "go-up"; enabled: index > 0
                        onClicked: page.change(list => list.splice(index - 1, 0, list.splice(index, 1)[0]))
                    }
                    QQC2.ToolButton {
                        icon.name: "go-down"; enabled: index < page.levels.length - 1
                        onClicked: page.change(list => list.splice(index + 1, 0, list.splice(index, 1)[0]))
                    }
                    QQC2.ToolButton {
                        icon.name: "list-remove"; enabled: page.levels.length > 1
                        onClicked: page.change(list => list.splice(index, 1))
                    }
                }
            }
            QQC2.Button {
                icon.name: "list-add"; text: "加一級"
                onClicked: page.change(list => {
                    const used = list.map(level => level.color);
                    const color = page.colors.map(item => item[1]).find(c => used.indexOf(c) < 0) || page.colors[list.length % page.colors.length][1];
                    list.push({ name: "新分類 " + (list.length + 1), color: color });
                })
            }
            QQC2.Label { text: "刪掉某一級時，那一級的目標會移到最後一級"; opacity: 0.6 }
        }
        QQC2.CheckBox { id: hideDone; text: "隱藏已完成的目標" }
        QQC2.SpinBox { id: fontSize; Kirigami.FormData.label: "字的大小："; from: 8; to: 32 }
        QQC2.SpinBox { id: mapWidth; Kirigami.FormData.label: "展開後的寬度："; from: 300; to: 2000; stepSize: 10 }
        QQC2.SpinBox { id: mapHeight; Kirigami.FormData.label: "展開後的高度："; from: 150; to: 1500; stepSize: 10 }
        RowLayout {
            Kirigami.FormData.label: "背景不透明度："
            QQC2.Slider { id: opacitySlider; from: 0; to: 1; stepSize: 0.05 }
            QQC2.Label { text: Math.round(opacitySlider.value * 100) + "%" }
        }
    }
}

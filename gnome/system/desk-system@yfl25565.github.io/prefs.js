// 設定視窗：在卡片上按右鍵，或在「擴充功能」程式裡打開
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class DeskSystemPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: '系統狀態'});
        page.add(group);

        // [設定名稱, 標題, 說明, 最小, 最大, 一格, 小數位數]
        const rows = [
            ['interval', '更新間隔', '秒', 1, 60, 1, 0],
            ['hot', '溫度提醒', '超過幾 °C 時數字變黃色', 50, 110, 1, 0],
            ['scale', '大小', '1 是原本的大小', 0.8, 2, 0.1, 1],
            ['opacity', '背景不透明度', '只影響縮小時的卡片', 0.3, 1, 0.05, 2],
        ];
        for (const [key, title, subtitle, lower, upper, step, digits] of rows) {
            const row = new Adw.SpinRow({
                title, subtitle, digits,
                adjustment: new Gtk.Adjustment({lower, upper, step_increment: step, page_increment: step * 10}),
            });
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        }

        const place = new Adw.PreferencesGroup({title: '位置', description: '卡片可以直接用滑鼠拖曳。找不到卡片時，可以放回工作區的左上角。'});
        const reset = new Adw.ButtonRow({title: '放回左上角'});
        reset.connect('activated', () => settings.reset('position'));
        place.add(reset);
        page.add(place);

        window.add(page);
        window._settings = settings;        // 視窗開著時設定物件不能被回收
    }
}

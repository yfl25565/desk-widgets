const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Desklet = imports.ui.desklet;
const DeskletManager = imports.ui.deskletManager;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Image = require("./image");

const RELOAD_DELAY = 300;   // 調整設定或檔案變動時，等停下來再重讀（毫秒）
const ANIMATION = 250;      // 展開與縮回的動畫長度（毫秒）
const GRID = 10;            // 組件高度進位到這個的倍數，方便排版
const FADE = 600;           // 幻燈片淡入淡出的長度（毫秒）
const CACHE_SIZE = 60;      // 最多記住幾張縮小好的圖片

class DeskImage extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._pixbuf = null;
        this._face = null;      // 實際畫出來的：圖片本身，或墊了模糊背景、和外框一樣大的版本
        this._offset = [0, 0];  // 圖片在組件裡的位置
        this._blurs = new Map();    // 算過的模糊背景
        this._pixbufs = new Map();  // 縮小好的圖片，輪播時不必每次重讀原檔
        this._cancellable = null;
        this._listCancellable = null;
        this._monitors = [];
        this._timer = 0;
        this._idleTimer = 0;
        this._slideTimer = 0;
        this._files = [];       // 目前輪播的圖片，只有一張就不輪播
        this._index = 0;
        this._frame = null;     // 輪播時裝得下全部圖片的 [寬, 高]
        this._box = [0, 0];     // 縮回時組件實際佔用的 [寬, 高]，圖片在裡面置中
        this._failures = 0;     // 連續載入失敗的張數
        this._shownUri = null;
        this._expanded = false;
        this._small = null;     // 縮回時直接用，不必重讀
        this._home = null;      // 展開時為了不超出螢幕而移動前的位置
        this._picker = null;    // 開著的選圖視窗

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        this.settings.bind("path", "path", () => this._reset());
        this.settings.bind("browse-folder", "browseFolder", () => this._onBrowseFolder());
        this.settings.bind("images", "images", () => this._reset());
        this.settings.bind("interval", "interval", () => this._scheduleSlide());
        this.settings.bind("jitter", "jitter", () => this._scheduleSlide());
        this.settings.bind("shuffle", "shuffle", () => this._reset());
        this.settings.bind("blur-fill", "blurFill", () => this._reset());
        this.settings.bind("max-height", "maxHeight", () => this._reset());
        this.settings.bind("width", "imageWidth", () => this._reset());
        this.settings.bind("expandable", "expandable", () => this._collapse());
        this.settings.bind("expanded-width", "expandedWidth", () => this._expanded && this._queueLoad());
        this.settings.bind("idle-seconds", "idleSeconds", () => this._restartIdleTimer());
        this.settings.bind("radius", "radius", () => this._area.queue_repaint());
        this.settings.bind("opacity", "opacity", () => this._applyOpacity());

        this.setHeader("桌面圖片");
        this._area = this._createArea(() => this._face);
        this._oldFace = null;
        this._oldArea = this._createArea(() => this._oldFace);      // 換圖時墊在下面的前一張
        this._oldArea.hide();
        this._stack = new St.Widget({ layout_manager: new Clutter.FixedLayout() });
        this._stack.add_actor(this._oldArea);
        this._stack.add_actor(this._area);
        this._message = new St.Label({
            style: "width: 200px; padding: 40px 20px; border-radius: 12px; border: 1px solid #383838;" +
                "background-color: rgba(25, 25, 25, 0.9); color: #9c9c9c; text-align: center;",
        });
        this._message.clutter_text.line_wrap = true;
        const box = new St.BoxLayout({ vertical: true });
        box.add_actor(this._stack);
        box.add_actor(this._message);
        this.setContent(box);
        this.actor.connect("motion-event", () => {
            this._restartIdleTimer();
            return Clutter.EVENT_PROPAGATE;
        });
        for (const [text, action] of [["選擇圖片…", () => this.onPick()], ["加入更多圖片…", () => this.onAdd()]]) {
            const item = new PopupMenu.PopupMenuItem(text);
            item.connect("activate", action);
            this._menu.addMenuItem(item);
        }
        this._menuItems = [["上一張", -1], ["下一張", 1]].map(([text, step]) => {
            const item = new PopupMenu.PopupMenuItem(text);
            item.connect("activate", () => this._step(step));
            this._menu.addMenuItem(item);
            item.actor.hide();
            return item;
        });
        this._applyOpacity();
        this._refresh();
    }

    _createArea(getPixbuf) {
        const area = new St.DrawingArea();
        area.connect("repaint", () => {
            const cr = area.get_context(), pixbuf = getPixbuf();
            if (pixbuf) Image.draw(cr, pixbuf, this.radius);
            cr.$dispose();
        });
        return area;
    }

    on_desklet_added_to_desktop() {
        // Cinnamon 重新載入後不會馬上接收點擊，要主動請它更新
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            DeskletManager.mouseTrackEnabled = -1;
            DeskletManager.checkMouseTracking();
            return GLib.SOURCE_REMOVE;
        });
    }

    on_desklet_clicked(event) {
        if (event.get_button() !== 1) return;
        if (!this._pixbuf) this.onPick();       // 還沒有圖片，直接選
        else if (this._expanded) this._collapse();
        else if (this.expandable) this._expand();
        else this._step(1);     // 沒開展開功能時，點一下換下一張（只有一張就不動）
    }

    _expand() {
        this._expanded = true;
        this._clearTimer("_slideTimer");    // 看大圖時先停住
        if (this._animating) {
            // 還在縮回的途中：大圖還在，直接從目前的大小放回去
            this._animationDone = null;
            this._animateFromCurrent([1, 0, 0]);
            this._restartIdleTimer();
            return;
        }
        this.actor.get_parent().set_child_above_sibling(this.actor, null);
        this._load();
        this._restartIdleTimer();
    }

    _collapse() {
        if (!this._expanded) return;
        this._expanded = false;
        this._clearTimer("_idleTimer");
        const small = this._small;
        if (!small) {
            this._settle();
            this._goHome();
            this._load();
            return;
        }
        if (this._cancellable) this._cancellable.cancel();
        const finish = () => {
            this._goHome();
            this._show(small);
            if (this._face !== small) this._fadeFrom(small);    // 模糊背景慢慢浮現
            this._scheduleSlide();
        };
        if (!this._pixbuf || this._pixbuf === small) {
            this._settle();
            finish();
            return;
        }
        const [homeX, homeY] = this._isAtHomeShift() ? this._home.from : [this.actor.x, this.actor.y];
        const [offsetX, offsetY] = this._centered(small, this._boxFor(small));
        // 用大圖縮小，到位後才換成小圖，過程才不會模糊
        this._animateFromCurrent(
            [small.get_width() / this._pixbuf.get_width(),
                homeX + offsetX - this.actor.x, homeY + offsetY - this.actor.y], finish);
    }

    // 途中改變方向時從目前的大小接著動，不會跳一下
    _animateFromCurrent(to, done = null) {
        const { scale_x: scale, translation_x: x, translation_y: y } = this.actor;
        this._settle();
        this._animate([scale, x, y], to, done);
    }

    // from 和 to 都是 [縮放, 水平位移, 垂直位移]，相對於目前的實際大小和位置
    _animate(from, to, done = null) {
        const actor = this.actor;
        actor.set_scale(from[0], from[0]);
        [actor.translation_x, actor.translation_y] = [from[1], from[2]];
        this._animationDone = done;
        this._animating = true;
        actor.ease({
            scale_x: to[0],
            scale_y: to[0],
            translation_x: to[1],
            translation_y: to[2],
            duration: ANIMATION,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete: () => this._settle(),
        });
    }

    // 結束動畫，直接到最後的狀態
    _settle() {
        if (!this._animating) return;
        this._animating = false;
        const done = this._animationDone;
        this._animationDone = null;
        for (const name of ["scale-x", "scale-y", "translation-x", "translation-y"])
            this.actor.remove_transition(name);
        this.actor.set_scale(1, 1);
        this.actor.translation_x = this.actor.translation_y = 0;
        if (done) done();
        Main.layoutManager.updateChrome();      // 可點擊的範圍要跟著更新
    }

    // 圖片或寬度改了：先縮回，再重讀
    _reset() {
        this._collapse();
        this._small = null;
        this._queueLoad();
    }

    _workArea() {
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        return global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index);
    }

    _keepOnScreen(width, height) {
        this._goHome();
        const area = this._workArea();
        const from = [this.actor.x, this.actor.y];
        const x = Math.max(area.x, Math.min(from[0], area.x + area.width - width));
        const y = Math.max(area.y, Math.min(from[1], area.y + area.height - height));
        if (x === from[0] && y === from[1]) return;
        this.actor.set_position(x, y);
        this._home = { from, to: [x, y] };
    }

    _isAtHomeShift() {
        return !!this._home && this.actor.x === this._home.to[0] && this.actor.y === this._home.to[1];
    }

    // 回到展開前的位置；展開期間被拖走的話就留在新位置
    _goHome() {
        if (this._isAtHomeShift())
            this.actor.set_position(...this._home.from);
        this._home = null;
    }

    _restartIdleTimer() {
        this._clearTimer("_idleTimer");
        if (!this._expanded || !this.idleSeconds) return;
        this._idleTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this.idleSeconds, () => {
            this._idleTimer = 0;
            this._collapse();
            return GLib.SOURCE_REMOVE;
        });
    }

    on_desklet_removed() {
        this._removed = true;
        if (this._picker) this._picker.force_exit();
        this._clearTimer("_timer");
        this._clearTimer("_idleTimer");
        this._clearTimer("_slideTimer");
        if (this._listCancellable) this._listCancellable.cancel();
        if (this._cancellable) this._cancellable.cancel();
        this._monitors.forEach(m => m.cancel());
        // 重新載入時，新組件會比這裡先登記好設定；finalize 會把它一起刪掉，所以要放回去
        const registered = Main.settingsManager.uuids[this.metadata.uuid];
        const current = registered[this.settings.instanceId];
        this.settings.finalize();
        if (current !== this.settings) registered[this.settings.instanceId] = current;
    }

    // 選好的資料夾填進路徑欄，再清空按鈕，下次選同一個才有反應
    _onBrowseFolder() {
        const uri = this.browseFolder;
        if (!uri) return;
        this.path = Image.toFile(uri).get_path() || uri;
        this.browseFolder = "";
        this._reset();
    }

    // 設定視窗的按鈕和右鍵選單都會呼叫這兩個
    onPick() {
        this._openPicker("選擇圖片", paths => this._setImages(paths));
    }

    onAdd() {
        this._openPicker("加入更多圖片", paths => {
            const rows = (this.images || []).map(row => row.file);
            this._setImages([this.path, ...rows, ...paths].filter(path => path && path.trim()));
        });
    }

    // 第一張放路徑欄，其餘放清單
    _setImages(paths) {
        this.path = paths[0];
        this.images = paths.slice(1).map(file => ({ file }));
        this._reset();
    }

    _openPicker(title, callback) {
        if (this._picker) return;
        const start = this.path.trim() ? Image.toFile(this.path).get_path() || "" : "";
        try {
            this._picker = Gio.Subprocess.new(
                ["python3", this.metadata.path + "/picker.py", title, start], Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            global.logError(e);
            return;
        }
        this._picker.communicate_utf8_async(null, null, (proc, result) => {
            this._picker = null;
            if (this._removed) return;
            try {
                const [, stdout] = proc.communicate_utf8_finish(result);
                const paths = JSON.parse(stdout);
                if (paths.length) callback(paths);
            } catch (e) {
                global.logError("desk-image: " + e.message);
            }
        });
    }

    _applyOpacity() {
        this._stopFade();
        this._area.opacity = Math.round(this.opacity * 255);
    }

    _clearTimer(name) {
        if (this[name]) GLib.source_remove(this[name]);
        this[name] = 0;
    }

    _queueLoad() {
        this._clearTimer("_timer");
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DELAY, () => {
            this._timer = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    // 重新整理圖片清單，再載入目前這張
    _refresh() {
        if (this._listCancellable) this._listCancellable.cancel();
        this._monitors.forEach(m => m.cancel());
        const entries = [this.path, ...(this.images || []).map(row => row.file)]
            .filter(path => path && path.trim()).map(Image.toFile);
        // 圖片被換掉、資料夾有增減時自動更新
        this._monitors = entries.map(file => {
            try {
                const monitor = file.monitor(Gio.FileMonitorFlags.WATCH_MOVES, null);
                monitor.connect("changed", () => {
                    this._small = null;
                    this._queueLoad();
                });
                return monitor;
            } catch (e) {
                global.logWarning("desk-image: " + e.message);
                return null;
            }
        }).filter(monitor => monitor);

        if (!entries.length) {
            this._setFiles([]);
            this._fail("點一下選擇圖片");
            return;
        }
        const cancellable = this._listCancellable = new Gio.Cancellable();
        Image.list(entries, cancellable, files => {
            if (this._removed || cancellable.is_cancelled()) return;
            if (!files.length) {
                this._setFiles([]);
                this._fail("資料夾裡沒有圖片");
                return;
            }
            const start = frame => {
                this._setFiles(files);
                this._frame = frame;
                this._load();
            };
            if (files.length === 1) {
                start(null);
                return;
            }
            // 先量好全部的尺寸，外框固定成最高的那張，換圖時大小才不會變
            Image.measure(files, cancellable, sizes => {
                if (this._removed || cancellable.is_cancelled()) return;
                start(Image.frameFor(sizes, this.imageWidth, this.maxHeight));
            });
        });
    }

    _setFiles(files) {
        this._files = files;
        this._blurs.clear();        // 設定或檔案變了才會到這裡，舊的可能已經不對
        this._pixbufs.clear();
        this._failures = 0;
        if (this.shuffle) this._shuffleFiles();
        // 清單變動時留在原本那張
        this._index = Math.max(0, files.findIndex(file => file.get_uri() === this._shownUri));
        this._menuItems.forEach(item => { item.actor.visible = files.length > 1; });
    }

    _shuffleFiles() {
        const files = this._files;
        for (let i = files.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [files[i], files[j]] = [files[j], files[i]];
        }
    }

    _advance(step) {
        const count = this._files.length;
        const next = this._index + step;
        this._index = (next + count) % count;
        if (next === count && this.shuffle) {
            // 播完一輪重新洗牌，並避免同一張連續出現
            this._shuffleFiles();
            if (this._files[0].get_uri() === this._shownUri) this._files.push(this._files.shift());
        }
    }

    // 換到前後第幾張
    _step(step) {
        if (this._files.length < 2) return;
        this._collapse();
        this._failures = 0;
        this._advance(step);
        this._small = null;
        this._load();
    }

    _scheduleSlide() {
        this._clearTimer("_slideTimer");
        if (this._files.length < 2 || this._expanded || !this._pixbuf) return;
        // 每張都重新抽一次，最短 1 秒
        const shortest = Math.max(1, this.interval - this.jitter), longest = Math.max(1, this.interval + this.jitter);
        const seconds = shortest + Math.random() * (longest - shortest);
        this._slideTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.round(seconds * 1000), () => {
            this._slideTimer = 0;
            this._step(1);
            return GLib.SOURCE_REMOVE;
        });
    }

    _load() {
        this._clearTimer("_slideTimer");
        if (this._cancellable) this._cancellable.cancel();
        const file = this._files[this._index];
        if (!file) return;
        const cancellable = this._cancellable = new Gio.Cancellable();
        const expanded = this._expanded;
        let width = this.imageWidth, height = this.maxHeight || -1;
        if (expanded) {
            const area = this._workArea();      // 展開時整張圖要放得進螢幕
            [width, height] = [Math.min(this.expandedWidth, area.width), area.height];
        }
        const key = `${file.get_uri()} ${width}x${height}`;
        const cached = this._pixbufs.get(key);
        const loaded = (pixbuf, error) => {
            if (this._removed || cancellable.is_cancelled()) return;
            if (error) {
                // 輪播時跳過壞掉的圖片，全部都壞掉才顯示錯誤
                if (++this._failures < this._files.length) {
                    this._advance(1);
                    this._load();
                    return;
                }
                const missing = error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);
                this._fail((missing ? "找不到圖片" : "無法開啟圖片") + "\n" + file.get_basename());
                return;
            }
            this._failures = 0;
            this._settle();
            const old = this._pixbuf, oldFace = this._face;
            const x = this.actor.x + this._offset[0], y = this.actor.y + this._offset[1];
            const changed = this._shownUri !== file.get_uri();
            this._shownUri = file.get_uri();
            if (!expanded) this._small = pixbuf;
            this._show(pixbuf);
            if (!expanded) {
                if (old && changed) this._fadeFrom(oldFace);
                this._scheduleSlide();
                return;
            }
            this._keepOnScreen(pixbuf.get_width(), pixbuf.get_height());
            if (old) this._animate(
                [old.get_width() / pixbuf.get_width(), x - this.actor.x, y - this.actor.y], [1, 0, 0]);
        };
        if (cached) {
            loaded(cached, null);
            return;
        }
        Image.load(file, width, height, cancellable, (pixbuf, error) => {
            if (pixbuf && !cancellable.is_cancelled()) {
                this._pixbufs.set(key, pixbuf);
                if (this._pixbufs.size > CACHE_SIZE) this._pixbufs.delete(this._pixbufs.keys().next().value);
            }
            loaded(pixbuf, error);
        });
    }

    // 沒有圖片可以顯示
    _fail(message) {
        if (this._cancellable) this._cancellable.cancel();
        this._settle();
        this._expanded = false;
        this._clearTimer("_idleTimer");
        this._clearTimer("_slideTimer");
        this._goHome();
        this._small = null;
        this._shownUri = null;
        this._show(null, message);
    }

    _show(pixbuf, message = "") {
        this._stopFade();
        this._pixbuf = this._face = pixbuf;
        this._offset = [0, 0];
        this._stack.visible = !!pixbuf;
        this._message.visible = !pixbuf;
        this._message.set_text(message);
        if (pixbuf) {
            if (this._expanded) {
                this._stack.set_size(pixbuf.get_width(), pixbuf.get_height());
            } else {
                this._box = this._boxFor(pixbuf);
                this._stack.set_size(...this._box);
                this._offset = this._centered(pixbuf, this._box);
                // 單張圖只有高度進位多出來的一小條要填；去背的圖保持透明
                const hasGap = this._frame || this._box[1] > pixbuf.get_height() && !Image.isTransparent(pixbuf);
                if (hasGap && this.blurFill) this._face = Image.fill(pixbuf, ...this._box, this._blurs, this._shownUri);
            }
            this._place(this._area, this._face);
        }
        this._area.queue_repaint();
    }

    // 縮回時組件要佔多大。就算 _frame 量不準，至少裝得下目前這張
    _boxFor(pixbuf) {
        const [width, height] = this._frame || [0, 0];
        return [Math.max(width, pixbuf.get_width()),
            Math.ceil(Math.max(height, pixbuf.get_height()) / GRID) * GRID];
    }

    _centered(pixbuf, box) {
        return [Math.floor((box[0] - pixbuf.get_width()) / 2), Math.floor((box[1] - pixbuf.get_height()) / 2)];
    }

    _place(area, pixbuf) {
        area.set_position(...(this._expanded ? [0, 0] : this._centered(pixbuf, this._box)));
        area.set_size(pixbuf.get_width(), pixbuf.get_height());
    }

    // 從前一張淡入目前這張
    _fadeFrom(old) {
        const opacity = Math.round(this.opacity * 255);
        const params = { duration: FADE, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD };
        const face = this._face;
        // 新的完全蓋得住舊的，舊的就不必淡出，過程中才不會透出桌布
        const covers = opacity === 255 && !face.get_has_alpha() &&
            face.get_width() >= old.get_width() && face.get_height() >= old.get_height();
        this._oldFace = old;
        this._place(this._oldArea, old);
        this._oldArea.opacity = opacity;
        this._oldArea.show();
        this._oldArea.queue_repaint();
        this._area.opacity = 0;
        this._area.ease({ opacity, ...params, onComplete: () => this._stopFade() });
        if (!covers) this._oldArea.ease({ opacity: 0, ...params });
    }

    _stopFade() {
        if (!this._oldFace) return;
        this._oldFace = null;
        this._area.remove_transition("opacity");
        this._oldArea.remove_transition("opacity");
        this._oldArea.hide();
        this._oldArea.set_size(0, 0);       // 隱藏後仍會佔位，不歸零的話可點擊範圍會太大
        this._area.opacity = Math.round(this.opacity * 255);
    }
}

function main(metadata, deskletId) {
    return new DeskImage(metadata, deskletId);
}

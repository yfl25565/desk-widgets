// 載入與繪製圖片，不依賴 Cinnamon，可以用 cjs 單獨測試
const Gdk = imports.gi.Gdk;
const GdkPixbuf = imports.gi.GdkPixbuf;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;

// 接受絕對路徑、~ 開頭的路徑和 file:// 網址
function toFile(path) {
    path = path.trim().replace(/^(['"])(.*)\1$/, "$2");
    if (path.startsWith("file://")) return Gio.File.new_for_uri(path);
    if (path === "~" || path.startsWith("~/")) path = GLib.get_home_dir() + path.slice(1);
    return Gio.File.new_for_path(path);
}

// 把圖片和資料夾展開成圖片清單，資料夾內依檔名排序。完成後呼叫 callback(files)
function list(entries, cancellable, callback) {
    const found = entries.map(() => []);
    let pending = entries.length;
    const finish = () => {
        if (--pending === 0) callback([].concat(...found));
    };
    entries.forEach((entry, i) => {
        const attributes = "standard::name,standard::content-type,standard::is-hidden,standard::type";
        entry.enumerate_children_async(attributes, 0, GLib.PRIORITY_DEFAULT, cancellable, (f, result) => {
            let enumerator;
            try {
                enumerator = entry.enumerate_children_finish(result);
            } catch (e) {
                // 不是資料夾：當成一張圖片，不存在的話載入時會回報
                found[i].push(entry);
                finish();
                return;
            }
            const next = () => enumerator.next_files_async(200, GLib.PRIORITY_DEFAULT, cancellable, (en, res) => {
                let infos = [];
                try {
                    infos = enumerator.next_files_finish(res);
                } catch (e) {
                    // 讀到一半失敗就用已經讀到的
                }
                for (const info of infos) {
                    if (!info.get_is_hidden() && (info.get_content_type() || "").startsWith("image/"))
                        found[i].push(entry.get_child(info.get_name()));
                }
                if (infos.length) {
                    next();
                    return;
                }
                enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
                found[i].sort((a, b) =>
                    a.get_basename().localeCompare(b.get_basename(), undefined, { numeric: true }));
                finish();
            });
            next();
        });
    });
}

// JPEG 開頭的 EXIF 是否標示要轉 90 度（方向 5 到 8）
function isSideways(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    try {
        if (view.getUint16(0) !== 0xffd8) return false;
        for (let at = 2; view.getUint8(at) === 0xff; at += 2 + view.getUint16(at + 2)) {
            if (view.getUint8(at + 1) !== 0xe1 || view.getUint32(at + 4) !== 0x45786966) continue;  // "Exif"
            const tiff = at + 10, little = view.getUint16(tiff) === 0x4949;
            const ifd = tiff + view.getUint32(tiff + 4, little);
            for (let i = 0, count = view.getUint16(ifd, little); i < count; i++) {
                const tag = ifd + 2 + i * 12;
                if (view.getUint16(tag, little) === 0x0112) return view.getUint16(tag + 8, little) >= 5;
            }
        }
    } catch (e) {
        // 資料不完整，當成不用轉
    }
    return false;
}

// 只讀檔頭，量出每張圖轉正後的 [寬, 高]；量不到的略過。完成後呼叫 callback(sizes)
function measure(files, cancellable, callback) {
    const sizes = [];
    let next = 0, running = 0;
    const run = () => {
        if (next >= files.length) {
            if (!running) callback(sizes);
            return;
        }
        const file = files[next++], path = file.get_path();
        running++;
        const finish = size => {
            if (size) sizes.push(size);
            running--;
            run();
        };
        if (!path) {
            finish(null);
            return;
        }
        GdkPixbuf.Pixbuf.get_file_info_async(path, cancellable, (source, result) => {
            let format, w, h;
            try {
                [format, w, h] = GdkPixbuf.Pixbuf.get_file_info_finish(result);
            } catch (e) {
                // 下面一起處理
            }
            if (!format || !(w > 0 && h > 0)) {
                finish(null);
                return;
            }
            if (format.get_name() !== "jpeg") {
                finish([w, h]);
                return;
            }
            file.read_async(GLib.PRIORITY_DEFAULT, cancellable, (f, res) => {
                let stream;
                try {
                    stream = file.read_finish(res);
                } catch (e) {
                    finish([w, h]);
                    return;
                }
                stream.read_bytes_async(131072, GLib.PRIORITY_DEFAULT, cancellable, (s, r) => {
                    let sideways = false;
                    try {
                        sideways = isSideways(stream.read_bytes_finish(r).toArray());
                    } catch (e) {
                        // 讀不到就當成不用轉
                    }
                    stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    finish(sideways ? [h, w] : [w, h]);
                });
            });
        });
    };
    if (!files.length) callback(sizes);
    for (let i = 0, parallel = Math.min(8, files.length); i < parallel; i++) run();
}

// 每張都放進 width x maxHeight（0 代表不限高）之後，裝得下全部的外框 [寬, 高]
function frameFor(sizes, width, maxHeight) {
    let frameWidth = 0, frameHeight = 0;
    for (const [w, h] of sizes) {
        const scale = Math.min(width / w, maxHeight ? maxHeight / h : Infinity);
        frameWidth = Math.max(frameWidth, Math.round(w * scale));
        frameHeight = Math.max(frameHeight, Math.round(h * scale));
    }
    return frameWidth ? [frameWidth, frameHeight] : null;
}

// 在背景讀成放得進 width x height 的大小（height 為 -1 代表不限），不會卡住桌面。
// 完成後呼叫 callback(pixbuf, error)
function load(file, width, height, cancellable, callback) {
    const read = (w, h, done) => file.read_async(GLib.PRIORITY_DEFAULT, cancellable, (f, result) => {
        let stream;
        try {
            stream = file.read_finish(result);
        } catch (e) {
            callback(null, e);
            return;
        }
        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, w, h, true, cancellable, (s, res) => {
            let pixbuf = null, error = null;
            try {
                pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(res);
            } catch (e) {
                error = e;
            }
            stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
            if (error) callback(null, error);
            else done(pixbuf);
        });
    });
    read(width, height, pixbuf => {
        // 手機直拍的照片要轉 90 度，轉之前的寬高要對調
        if (Number(pixbuf.get_option("orientation")) >= 5)
            read(height, width, turned => callback(turned.apply_embedded_orientation(), null));
        else
            callback(pixbuf.apply_embedded_orientation(), null);
    });
}

const BLUR_SIZE = 48;       // 先縮到長邊這麼多 px 再模糊，快很多，放大回來看不出差別
const SIGMA = 2.5;          // 縮小後的模糊程度，大約是長邊的 5%
const BACKDROP = 0x191919;  // 透明的圖片墊這個底色

// 把圖片置中放在 width x height 裡，空的部分用同一張圖鋪滿並高斯模糊。結果一定不透明。
// cache 是 Map，以 key 存下縮小的模糊圖（一張不到 7 KB），同一張圖下次就不必再算
function fill(pixbuf, width, height, cache, key) {
    const w = pixbuf.get_width(), h = pixbuf.get_height();
    const shrink = Math.max(1, Math.max(width, height) / BLUR_SIZE);
    const smallWidth = Math.max(1, Math.round(width / shrink)), smallHeight = Math.max(1, Math.round(height / shrink));
    key = `${smallWidth}x${smallHeight} ${key}`;
    let blurred = cache.get(key);
    if (!blurred) {
        blurred = blur(cover(pixbuf, smallWidth, smallHeight));
        cache.set(key, blurred);
    }
    const result = blurred.scale_simple(width, height, GdkPixbuf.InterpType.BILINEAR);
    const x = Math.floor((width - w) / 2), y = Math.floor((height - h) / 2);
    pixbuf.composite(result, x, y, w, h, x, y, 1, 1, GdkPixbuf.InterpType.NEAREST, 255);
    return result;
}

// 有沒有透明的地方
function isTransparent(pixbuf) {
    if (!pixbuf.get_has_alpha()) return false;
    const w = pixbuf.get_width(), h = pixbuf.get_height(), stride = pixbuf.get_rowstride(), pixels = pixbuf.get_pixels();
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) if (pixels[y * stride + x * 4 + 3] < 255) return true;
    return false;
}

// 縮放到剛好鋪滿 width x height，多出來的裁掉
function cover(pixbuf, width, height) {
    const w = pixbuf.get_width(), h = pixbuf.get_height(), scale = Math.max(width / w, height / h);
    const fullWidth = Math.max(width, Math.round(w * scale)), fullHeight = Math.max(height, Math.round(h * scale));
    return pixbuf.composite_color_simple(
        fullWidth, fullHeight, GdkPixbuf.InterpType.BILINEAR, 255, 8, BACKDROP, BACKDROP)
        .new_subpixbuf(Math.floor((fullWidth - width) / 2), Math.floor((fullHeight - height) / 2), width, height);
}

// 高斯模糊：先橫向再縱向，邊緣以外當成和邊緣同色
function blur(pixbuf) {
    const w = pixbuf.get_width(), h = pixbuf.get_height();
    const channels = pixbuf.get_n_channels(), stride = pixbuf.get_rowstride(), pixels = pixbuf.get_pixels();
    const reach = Math.ceil(SIGMA * 3), kernel = new Float32Array(2 * reach + 1);
    let total = 0;
    for (let k = -reach; k <= reach; k++) total += kernel[k + reach] = Math.exp(-k * k / (2 * SIGMA * SIGMA));
    for (let k = 0; k < kernel.length; k++) kernel[k] /= total;

    const size = w * h * 3, across = new Float32Array(size), out = new Uint8Array(size);
    for (let y = 0, i = 0; y < h; y++) {
        for (let x = 0; x < w; x++, i += 3) {
            let r = 0, g = 0, b = 0;
            for (let k = -reach; k <= reach; k++) {
                const from = y * stride + Math.min(w - 1, Math.max(0, x + k)) * channels, weight = kernel[k + reach];
                r += pixels[from] * weight;
                g += pixels[from + 1] * weight;
                b += pixels[from + 2] * weight;
            }
            across[i] = r;
            across[i + 1] = g;
            across[i + 2] = b;
        }
    }
    for (let y = 0, i = 0; y < h; y++) {
        for (let x = 0; x < w; x++, i += 3) {
            let r = 0, g = 0, b = 0;
            for (let k = -reach; k <= reach; k++) {
                const from = (Math.min(h - 1, Math.max(0, y + k)) * w + x) * 3, weight = kernel[k + reach];
                r += across[from] * weight;
                g += across[from + 1] * weight;
                b += across[from + 2] * weight;
            }
            out[i] = Math.round(r);
            out[i + 1] = Math.round(g);
            out[i + 2] = Math.round(b);
        }
    }
    return GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(out), GdkPixbuf.Colorspace.RGB, false, 8, w, h, w * 3);
}

function draw(cr, pixbuf, radius) {
    const w = pixbuf.get_width(), h = pixbuf.get_height();
    const r = Math.min(radius, w / 2, h / 2);
    cr.newSubPath();
    cr.arc(w - r, r, r, -Math.PI / 2, 0);
    cr.arc(w - r, h - r, r, 0, Math.PI / 2);
    cr.arc(r, h - r, r, Math.PI / 2, Math.PI);
    cr.arc(r, r, r, Math.PI, Math.PI * 1.5);
    cr.closePath();
    Gdk.cairo_set_source_pixbuf(cr, pixbuf, 0, 0);
    cr.fill();
}

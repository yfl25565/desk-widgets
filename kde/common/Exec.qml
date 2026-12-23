// 執行指令並把輸出交給 callback。QML 不能直接讀寫檔案，所以讀數和存檔都透過小程式
import QtQuick
import org.kde.plasma.plasma5support as P5Support

P5Support.DataSource {
    id: source
    engine: "executable"
    connectedSources: []

    property var callbacks: ({})
    property int counter: 0

    // 把字串包成 shell 的單引號參數
    function quote(text) {
        return "'" + String(text).replace(/'/g, "'\\''") + "'";
    }

    // 組件 contents/code/ 底下的檔案路徑（安裝時這個檔會複製到 contents/ui/）
    function code(name) {
        return decodeURIComponent(String(Qt.resolvedUrl("../code/" + name)).replace(/^file:\/\//, ""));
    }

    // 執行 contents/code/ 底下的 python 小程式，args 會加上引號
    function python(name, args, callback) {
        run("python3 " + quote(code(name)) + " " + args.map(quote).join(" "), callback);
    }

    function run(command, callback) {
        // 同樣的指令同時只會跑一份，所以加上編號（shell 的註解）讓每次都不一樣
        const key = command + " #" + (++counter);
        callbacks[key] = callback;
        connectSource(key);
    }

    onNewData: (sourceName, data) => {
        const callback = callbacks[sourceName];
        delete callbacks[sourceName];
        disconnectSource(sourceName);
        if (callback) callback(data["stdout"] || "", data["exit code"], data["stderr"] || "");
    }
}

// 查城市和讀天氣。資料來自 Open-Meteo，不用申請金鑰
.pragma library

const FORECAST = "https://api.open-meteo.com/v1/forecast";
const SEARCH = "https://geocoding-api.open-meteo.com/v1/search";
const IP_LOCATION = "https://get.geojs.io/v1/ip/geo.json";
const TANET = 1659;     // 台灣學術網路，各校的 IP 都會被定到台中

// 台灣的縣市名稱它不一定查得到，所以直接寫在這裡
const TAIWAN = {
    "台北市": [25.04, 121.56], "新北市": [25.01, 121.46], "基隆市": [25.13, 121.74], "桃園市": [24.99, 121.30],
    "新竹市": [24.80, 120.97], "新竹縣": [24.83, 121.01], "苗栗縣": [24.56, 120.82], "台中市": [24.16, 120.65],
    "彰化縣": [24.08, 120.54], "南投縣": [23.90, 120.69], "雲林縣": [23.70, 120.53], "嘉義市": [23.48, 120.45],
    "嘉義縣": [23.46, 120.29], "台南市": [22.99, 120.19], "高雄市": [22.63, 120.30], "屏東縣": [22.68, 120.49],
    "宜蘭縣": [24.75, 121.75], "花蓮縣": [23.99, 121.62], "台東縣": [22.76, 121.14], "澎湖縣": [23.57, 119.57],
    "金門縣": [24.43, 118.32], "連江縣": [26.16, 119.95],
};

// 天氣代碼（WMO）-> [圖示, 說明]
const CODES = {
    0: ["clear", "晴"], 1: ["clear", "大致晴朗"], 2: ["partly", "晴時多雲"], 3: ["cloudy", "陰"],
    45: ["fog", "霧"], 48: ["fog", "霧"],
    51: ["drizzle", "毛毛雨"], 53: ["drizzle", "毛毛雨"], 55: ["drizzle", "毛毛雨"],
    56: ["sleet", "凍雨"], 57: ["sleet", "凍雨"], 66: ["sleet", "凍雨"], 67: ["sleet", "凍雨"],
    61: ["drizzle", "小雨"], 63: ["rain", "雨"], 65: ["rain", "大雨"],
    71: ["snow", "小雪"], 73: ["snow", "雪"], 75: ["snow", "大雪"], 77: ["snow", "雪粒"], 85: ["snow", "陣雪"], 86: ["snow", "大陣雪"],
    80: ["drizzle", "短暫陣雨"], 81: ["rain", "陣雨"], 82: ["rain", "強陣雨"],
    95: ["thunder", "雷雨"], 96: ["thunder", "雷雨夾冰雹"], 99: ["thunder", "強雷雨夾冰雹"],
};

function describe(code) {
    return CODES[code] || ["cloudy", "—"];
}

// 時區名稱的城市，例如 Asia/Taipei -> Taipei
function cityOfZone(zone) {
    const name = String(zone || "").trim().split("/").pop().replace(/_/g, " ");
    return name === "Taipei" || !name ? "台北" : name;
}

// 兩點大約相距幾公里
function distance(a, b) {
    const y = (a[0] - b[0]) * 111, x = (a[1] - b[1]) * 111 * Math.cos(a[0] * Math.PI / 180);
    return Math.hypot(x, y);
}

function get(url, params) {
    const query = Object.keys(params).map(key => `${key}=${encodeURIComponent(params[key])}`).join("&");
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("GET", query ? `${url}?${query}` : url);
        request.timeout = 20000;
        request.onreadystatechange = () => {
            if (request.readyState !== XMLHttpRequest.DONE) return;
            if (request.status !== 200) { reject(new Error(`HTTP ${request.status}`)); return; }
            try { resolve(JSON.parse(request.responseText)); } catch (e) { reject(e); }
        };
        request.send();
    });
}

// 找到就回傳 {name, latitude, longitude}，找不到回傳 null
function locate(text, zone) {
    text = String(text || "").trim() || cityOfZone(zone);
    const point = text.match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (point) {
        const latitude = Number(point[1]), longitude = Number(point[2]);
        if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return Promise.resolve(null);
        return Promise.resolve({ name: `${latitude}, ${longitude}`, latitude: latitude, longitude: longitude });
    }
    const plain = text.replace(/臺/g, "台");
    for (const name of [plain, plain + "市", plain + "縣"])
        if (TAIWAN[name]) return Promise.resolve({ name: name, latitude: TAIWAN[name][0], longitude: TAIWAN[name][1] });

    // 同名的地方很多，選人口最多的。中文地名常常要補上「市」或「區」才找得到大的那個
    const chinese = /^[一-鿿]+$/.test(text);
    const names = chinese && !/[市縣區县区]$/.test(text) ? [text, text + "市", text + "區"] : [text];
    return Promise.all(names.map(name => get(SEARCH, { name: name, count: 10, language: "zh" }))).then(replies => {
        const found = [].concat.apply([], replies.map(reply => reply.results || []));
        if (!found.length) return null;
        const best = found.reduce((a, b) => (b.population || 0) > (a.population || 0) ? b : a);
        return { name: chinese || /[一-鿿]/.test(best.name) ? best.name : text, latitude: best.latitude, longitude: best.longitude };
    });
}

// 用網路 IP 推測在哪個城市。在 IP 看不出位置的網路上回傳 null
function detect() {
    return get(IP_LOCATION, {}).then(data => {
        if (Number(data.asn) === TANET || /TANet/.test(data.organization_name || "")) return null;
        const latitude = parseFloat(data.latitude), longitude = parseFloat(data.longitude), here = [latitude, longitude];
        if (!isFinite(latitude) || !isFinite(longitude)) throw new Error("no location for this network");
        const place = { name: data.city || data.region || data.country || "目前位置", latitude: latitude, longitude: longitude, detected: true };
        if (data.country_code === "TW") {
            // 回傳的是英文名稱，用最近的縣市換成中文
            place.name = Object.keys(TAIWAN).reduce((a, b) => distance(here, TAIWAN[b]) < distance(here, TAIWAN[a]) ? b : a);
            return place;
        }
        if (!data.city) return place;
        return locate(data.city).catch(() => null).then(known => {
            if (known && distance(here, [known.latitude, known.longitude]) < 100) place.name = known.name;
            return place;
        });
    });
}

function forecast(place) {
    return get(FORECAST, {
        latitude: place.latitude, longitude: place.longitude, timezone: "auto", forecast_days: 8,
        current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day",
        hourly: "temperature_2m,precipitation_probability,pressure_msl,dew_point_2m,cloud_cover,visibility,wind_direction_10m,wind_gusts_10m",
        daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max," +
            "precipitation_sum,sunshine_duration,daylight_duration,wind_direction_10m_dominant,wind_gusts_10m_max",
    }).then(data => {
        const current = data.current, hourly = data.hourly, daily = data.daily;
        return {
            offset: data.utc_offset_seconds,
            now: {
                time: current.time, temp: current.temperature_2m, feels: current.apparent_temperature,
                humidity: current.relative_humidity_2m, code: current.weather_code, wind: current.wind_speed_10m,
                night: !current.is_day,
            },
            hours: hourly.time.map((time, i) => ({
                time: time, temp: hourly.temperature_2m[i], rain: hourly.precipitation_probability[i],
                pressure: hourly.pressure_msl[i], dew: hourly.dew_point_2m[i], cloud: hourly.cloud_cover[i],
                visibility: hourly.visibility[i], direction: hourly.wind_direction_10m[i], gust: hourly.wind_gusts_10m[i],
            })).filter(hour => hour.temp !== null),
            days: daily.time.map((date, i) => ({
                date: date, code: daily.weather_code[i], high: daily.temperature_2m_max[i], low: daily.temperature_2m_min[i],
                rain: daily.precipitation_probability_max[i], uv: daily.uv_index_max[i],
                sunrise: daily.sunrise[i].slice(11), sunset: daily.sunset[i].slice(11),
                rainfall: daily.precipitation_sum[i], sunshine: daily.sunshine_duration[i], daylight: daily.daylight_duration[i],
                direction: daily.wind_direction_10m_dominant[i], gust: daily.wind_gusts_10m_max[i],
            })).filter(day => day.high !== null),
        };
    });
}

// ---- 文字 ----

function degrees(n) { return `${Math.round(n)}°`; }
function percent(n) { return n === null || n === undefined ? "—" : `${Math.round(n)}%`; }

// 風速（km/h）-> 蒲福風級
function windLevel(speed) {
    const limits = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
    const level = limits.findIndex(limit => speed < limit);
    return level < 0 ? 12 : level;
}

function uvLevel(uv) {
    return uv < 3 ? "低" : uv < 6 ? "中" : uv < 8 ? "高" : uv < 11 ? "很高" : "極高";
}

// 風從哪個方向吹來
function windFrom(degree) {
    return ["北", "東北", "東", "東南", "南", "西南", "西", "西北"][Math.round(degree / 45) % 8] + "風";
}

// 3600 秒 -> "1 小時 0 分"
function duration(seconds) {
    const minutes = Math.round(seconds / 60);
    return `${Math.floor(minutes / 60)} 小時 ${minutes % 60} 分`;
}

function average(values) {
    const known = values.filter(value => value !== null && value !== undefined);
    return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
}

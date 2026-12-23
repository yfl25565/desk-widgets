// 節日、節氣、農曆文字，和 Cinnamon 版的時鐘一樣
.pragma library
.import "lunar.js" as Lunar

// 二十四節氣：[名稱, 月份, 21 世紀的 C 值]。日期 = floor(Y × 0.2422 + C) − floor(L / 4)，
// Y 是年份後兩位；1、2 月的節氣 L = Y − 1，其他 L = Y。誤差最多一天
const TERMS = [["小寒", 1, 5.4055], ["大寒", 1, 20.12], ["立春", 2, 3.87], ["雨水", 2, 18.73],
    ["驚蟄", 3, 5.63], ["春分", 3, 20.646], ["清明", 4, 4.81], ["穀雨", 4, 20.1],
    ["立夏", 5, 5.52], ["小滿", 5, 21.04], ["芒種", 6, 5.678], ["夏至", 6, 21.37],
    ["小暑", 7, 7.108], ["大暑", 7, 22.83], ["立秋", 8, 7.5], ["處暑", 8, 23.13],
    ["白露", 9, 7.646], ["秋分", 9, 23.042], ["寒露", 10, 8.318], ["霜降", 10, 23.438],
    ["立冬", 11, 7.438], ["小雪", 11, 22.36], ["大雪", 12, 7.18], ["冬至", 12, 21.94]];
// 國曆節日："月-日": [名稱, 是否放假]。2025 年起教師節、光復節、行憲紀念日也放假
const SOLAR_DAYS = {
    "1-1": ["元旦", true], "2-14": ["情人節", false], "2-28": ["和平", true], "4-4": ["兒童節", true],
    "5-1": ["勞動節", true], "8-8": ["父親節", false], "9-28": ["教師節", true], "10-10": ["國慶", true],
    "10-25": ["光復", true], "12-25": ["聖誕", true],
};
// 農曆節日："月-日"（月份是 1–12）: [名稱, 是否放假]
const LUNAR_FESTIVALS = {
    "1-1": ["春節", true], "1-2": ["初二", true], "1-3": ["初三", true], "1-15": ["元宵", false],
    "5-5": ["端午", true], "7-7": ["七夕", false], "7-15": ["中元", false], "8-15": ["中秋", true], "9-9": ["重陽", false],
};
const FULL_NAMES = { "和平": "和平紀念日", "光復": "光復節", "國慶": "國慶日" };
const STEMS = "甲乙丙丁戊己庚辛壬癸";
const BRANCHES = "子丑寅卯辰巳午未申酉戌亥";
const ANIMALS = "鼠牛虎兔龍蛇馬羊猴雞狗豬";
const WEEKDAYS = "一二三四五六日";

function noon(year, month, day) {
    return new Date(year, month - 1, day, 12);
}

// 兩天相差幾天（b − a）
function daysBetween(a, b) {
    return Math.round((noon(b.getFullYear(), b.getMonth() + 1, b.getDate()) - noon(a.getFullYear(), a.getMonth() + 1, a.getDate())) / 86400000);
}

function key(year, month, day) {
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function weekday(date) {
    return WEEKDAYS[(date.getDay() + 6) % 7];
}

function termDay(year, month, c) {
    const y = year % 100;
    return Math.floor(y * 0.2422 + c) - Math.floor((month <= 2 ? y - 1 : y) / 4);
}

function termOn(year, name) {
    const term = TERMS.find(item => item[0] === name);
    return termDay(year, term[1], term[2]);
}

// 這一天的節日 [名稱, 是否放假]，沒有就是 null。放假的優先
function festival(year, month, day) {
    const found = [];
    if (SOLAR_DAYS[`${month}-${day}`]) found.push(SOLAR_DAYS[`${month}-${day}`]);
    if (month === 4 && day === termOn(year, "清明")) found.push(["清明", true]);
    if (month === 12 && day === termOn(year, "冬至")) found.push(["冬至", false]);
    // 母親節：五月第二個星期日
    if (month === 5 && noon(year, 5, day).getDay() === 0 && day > 7 && day <= 14) found.push(["母親節", false]);
    const lunar = Lunar.lunarDate(year, month, day);
    if (lunar && !lunar[2]) {
        if (LUNAR_FESTIVALS[`${lunar[0]}-${lunar[1]}`]) found.push(LUNAR_FESTIVALS[`${lunar[0]}-${lunar[1]}`]);
        // 除夕：明天是正月初一
        if (lunar[0] === 12) {
            const next = noon(year, month, day + 1);
            const tomorrow = Lunar.lunarDate(next.getFullYear(), next.getMonth() + 1, next.getDate());
            if (tomorrow && tomorrow[0] === 1 && tomorrow[1] === 1) found.push(["除夕", true]);
        }
    }
    return found.find(item => item[1]) || found[0] || null;
}

function fullName(name) {
    return FULL_NAMES[name] || name;
}

// 今天是冬至（放假）；或 下個節日：冬至 12月22日（明天）
function nextFestival(now) {
    for (let i = 0; i <= 120; i++) {
        const date = noon(now.getFullYear(), now.getMonth() + 1, now.getDate() + i);
        const found = festival(date.getFullYear(), date.getMonth() + 1, date.getDate());
        if (!found) continue;
        if (i === 0) return `今天是${fullName(found[0])}` + (found[1] ? "（放假）" : "");
        const when = i === 1 ? "明天" : `${i} 天後`;
        return `下個節日：${fullName(found[0])} ${date.getMonth() + 1}月${date.getDate()}日（${when}）`;
    }
    return "";
}

// 今天是冬至；或 下個節氣：冬至 12月22日（明天）
function nextTerm(now) {
    for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
        for (const [name, month, c] of TERMS) {
            const day = termDay(year, month, c);
            const diff = daysBetween(now, noon(year, month, day));
            if (diff < 0) continue;
            const when = diff === 0 ? "今天" : diff === 1 ? "明天" : `${diff} 天後`;
            return diff === 0 ? `今天是${name}` : `下個節氣：${name} ${month}月${day}日（${when}）`;
        }
    }
    return "";
}

// 農曆冬月十四 · 丙午馬年
function lunarText(now) {
    const month = now.getMonth() + 1, lunar = Lunar.lunarDate(now.getFullYear(), month, now.getDate());
    if (!lunar) return "";
    const year = now.getFullYear() - (lunar[0] > month + 1 ? 1 : 0);     // 一、二月可能還是去年的農曆年
    const n = ((year - 4) % 60 + 60) % 60;
    return `農曆${Lunar.monthName(lunar[0], lunar[2])}${Lunar.dayName(lunar[1])} · ${STEMS[n % 10]}${BRANCHES[n % 12]}${ANIMALS[n % 12]}年`;
}

// ISO 週數
function weekOfYear(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - day + 3);
    const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((d - firstThursday) / 86400000 - 3 + (firstThursday.getUTCDay() + 6) % 7) / 7);
}

function dayOfYear(date) {
    return daysBetween(new Date(date.getFullYear(), 0, 1), date) + 1;
}

function daysInYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
}

// 第 52 週 · 今年第 356 天，還有 9 天
function yearFacts(now) {
    const day = dayOfYear(now);
    return `第 ${weekOfYear(now)} 週 · 今年第 ${day} 天，還有 ${daysInYear(now.getFullYear()) - day} 天`;
}

// 今天、這週、這個月、今年各過了多少（0 到 1）
function progress(now) {
    const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const today = seconds / 86400, year = now.getFullYear(), month = now.getMonth() + 1;
    return [today, ((now.getDay() + 6) % 7 + today) / 7, (now.getDate() - 1 + today) / daysInMonth(year, month),
        (dayOfYear(now) - 1 + today) / daysInYear(year)];
}

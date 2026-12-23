#!/usr/bin/env python3
"""蒐集 Claude 用量，輸出一份 JSON 給 desklet.js。只用標準函式庫。

額度：GET https://api.anthropic.com/api/oauth/usage（Claude Code 自己用的端點，
      沒有公開文件，格式可能會變）。
Token：~/.claude/projects/**/*.jsonl（只有這台電腦上的 Claude Code）。

登入憑證只讀不寫，token 只會送到 api.anthropic.com，也不會出現在輸出或快取裡。
"""
import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

CLAUDE_DIR = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
CACHE_DIR = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "claude-usage-desklet"
CACHE_FILE = CACHE_DIR / "limits.json"
URL = "https://api.anthropic.com/api/oauth/usage"
MIN_INTERVAL = 60        # 兩次 API 查詢至少間隔（秒），手動更新也一樣
CLI_INTERVAL = 600       # 兩次呼叫 claude CLI 至少間隔（秒）
DAYS = 7


class UsageError(Exception):
    def __init__(self, message, retry_after=0, auth=False):
        super().__init__(message)
        self.retry_after = retry_after
        self.auth = auth


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """不跟隨轉址，避免把 token 帶到別的主機。"""
    def redirect_request(self, *args):
        return None


WARNING = 70      # 用到幾 % 變黃色


def read_token():
    try:
        oauth = json.loads((CLAUDE_DIR / ".credentials.json").read_text())["claudeAiOauth"]
        token, expires = oauth["accessToken"], oauth.get("expiresAt", 0) / 1000
    except (OSError, ValueError, KeyError, TypeError):
        raise UsageError("找不到登入資料，請在終端機執行 claude 登入", auth=True)
    if expires and expires < time.time() + 30:
        raise UsageError("登入已過期，請在終端機執行一次 claude", auth=True)
    return token


def fetch():
    request = urllib.request.Request(URL, headers={
        "Authorization": "Bearer " + read_token(),
        "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": "claude-usage-desklet/1.0",
    })
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=15) as response:
            return parse(json.load(response))
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise UsageError("登入已失效，請在終端機執行一次 claude", auth=True)
        if e.code == 429:
            try:
                wait = int(e.headers.get("retry-after") or 0)
            except ValueError:
                wait = 0
            raise UsageError("查詢太頻繁，稍後自動重試", retry_after=max(wait, 300))
        raise UsageError(f"API 回應錯誤 {e.code}")
    except OSError:
        raise UsageError("連不上 Anthropic API")
    except ValueError:
        raise UsageError("看不懂 API 的回應")


def scope_name(scope):
    """從 scope 取出模型名稱；它的格式沒有文件，所以寬鬆處理。"""
    if isinstance(scope, dict):
        for value in (scope.get("display_name"), scope.get("model"), scope.get("surface")):
            if name := scope_name(value):
                return name
    return scope if isinstance(scope, str) else None


def parse(data):
    limits = []
    for item in data.get("limits") or []:
        percent = item.get("percent")     # 和 Claude app 顯示的整數一致
        if percent is None:
            continue
        kind = item.get("kind")
        if kind == "session":
            label = "5 小時"
        elif kind == "weekly_all":
            label = "本週 · 全部模型"
        else:
            label = "本週 · " + (scope_name(item.get("scope")) or str(kind))
        limits.append({"kind": kind, "label": label, "percent": percent, "resets_at": item.get("resets_at")})
    if not limits:      # 沒有 limits 陣列時改用舊欄位
        for key, label in (("five_hour", "5 小時"), ("seven_day", "本週 · 全部模型"),
                           ("seven_day_opus", "本週 · Opus"), ("seven_day_sonnet", "本週 · Sonnet")):
            item = data.get(key)
            if item and item.get("utilization") is not None:
                limits.append({"kind": "session" if key == "five_hour" else key,
                               "label": label, "percent": item["utilization"],
                               "resets_at": item.get("resets_at")})
    if not limits:
        raise UsageError("API 沒有回傳額度資料")
    meter = data.get("meter") or {}
    # 黃色固定從 WARNING 開始，不用 API 給的 75
    return {"limits": limits, "warning": WARNING,
            "critical": meter.get("critical") or 90}


def cli_refresh():
    """請官方 CLI 更新它自己的登入。/usage 是本地指令，不會呼叫模型。"""
    claude = shutil.which("claude") or str(Path.home() / ".local/bin/claude")
    try:
        subprocess.run([claude, "-p", "/usage", "--no-session-persistence", "--strict-mcp-config"],
                       cwd=CACHE_DIR, timeout=60, stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        pass


def get_limits(max_age, use_cli):
    CACHE_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        cache = json.loads(CACHE_FILE.read_text())
    except (OSError, ValueError):
        cache = {}
    now = time.time()
    if now - cache.get("tried_at", 0) < max(max_age, MIN_INTERVAL) or now < cache.get("retry_at", 0):
        return cache

    cache["tried_at"] = now
    try:
        try:
            result = fetch()
        except UsageError as e:
            if not (e.auth and use_cli and now - cache.get("cli_at", 0) >= CLI_INTERVAL):
                raise
            cache["cli_at"] = now
            cli_refresh()
            result = fetch()
        cache.update(result, fetched_at=time.time(), error=None, retry_at=0)
    except UsageError as e:
        cache.update(error=str(e), retry_at=now + e.retry_after)
    tmp = CACHE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cache))
    tmp.replace(CACHE_FILE)
    return cache


FIELDS = {"input": "input_tokens", "cache_write": "cache_creation_input_tokens",
          "cache_read": "cache_read_input_tokens", "output": "output_tokens"}


def model_name(model):
    """claude-opus-5-5 -> Opus 5.5；認不出來的原樣顯示"""
    match = re.match(r"claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)", model or "")
    if not match:
        return model or "未知"
    family, major, minor = match.groups()
    return f"{family.capitalize()} {major}" + (f".{minor}" if minor else "")


def scratch_folder(cwd):
    """Claude 桌面版沒選資料夾時，會給每個對話一個暫存資料夾。回傳它的名稱，不是的話回傳 None"""
    match = re.search(r"/scratch-workspaces/(?:[^/]+/)*?(scratch-[^/]+)", cwd or "")
    return match and match[1]


def conversation_names(titles):
    """{暫存資料夾: (有沒有標題, 時間, 標題)} -> {暫存資料夾: 顯示的名稱}，同名的加上日期區分"""
    names = {}
    for folder in sorted(titles):
        name = titles[folder][2] or "未命名的對話"
        if name in names.values():
            date = re.match(r"scratch-\d+-(\d+)-(\d+)", folder)
            name += f"（{int(date[1])}/{int(date[2])}）" if date else ""
        base, n = name, 2
        while name in names.values():
            name, n = f"{base} {n}", n + 1
        names[folder] = name
    return names


def project_name(cwd):
    if not cwd:
        return "未知"
    return "家目錄" if Path(cwd) == Path.home() else Path(cwd).name or cwd


def summarize(messages):
    """這些回覆的總計，加上每小時、各模型、各專案的分布（不含快取讀取）。"""
    totals = dict.fromkeys(FIELDS, 0)
    hours, replies, models, projects = [0] * 24, [0] * 24, {}, {}
    for message in messages:
        for k, v in message["counts"].items():
            totals[k] += v
        tokens = sum(v for k, v in message["counts"].items() if k != "cache_read")
        hours[message["time"].hour] += tokens
        replies[message["time"].hour] += 1
        for group, name in ((models, message["model"]), (projects, message["project"])):
            group[name] = group.get(name, 0) + tokens

    def ranked(group):
        return [{"name": n, "tokens": v} for n, v in sorted(group.items(), key=lambda item: -item[1])]

    return {**totals, "hours": hours, "replies": replies,
            "sessions": len({m["session"] for m in messages}),
            "models": ranked(models), "projects": ranked(projects)}


def get_tokens():
    today = dt.date.today()
    dates = [today - dt.timedelta(days=n) for n in range(DAYS - 1, -1, -1)]
    start = dt.datetime.combine(dates[0], dt.time()).timestamp()
    # 同一則回應會寫成好幾行（串流、fork 出來的 session），用 message id 去重並取最大值
    messages, titles = {}, {}
    for path in (CLAUDE_DIR / "projects").rglob("*.jsonl"):
        try:
            modified = path.stat().st_mtime
            if modified < start:
                continue
            title, folders = None, set()
            with path.open(encoding="utf-8", errors="replace") as lines:
                for line in lines:
                    if '-title"' in line[:200]:     # 對話的名稱，改名後會再寫一次
                        try:
                            row = json.loads(line)
                            title = row.get("customTitle") or row.get("aiTitle") or title
                        except (ValueError, AttributeError):
                            pass
                        continue
                    if '"assistant"' not in line or '"usage"' not in line:
                        continue
                    try:
                        row = json.loads(line)
                        if row.get("type") != "assistant":
                            continue
                        message = row["message"]
                        usage = message["usage"]
                        when = dt.datetime.fromisoformat(row["timestamp"]).astimezone()
                        counts = {k: usage.get(f) or 0 for k, f in FIELDS.items()}
                        if not any(counts.values()):    # 有些列的總計是 0，數字在 iterations
                            counts = {k: sum(i.get(f) or 0 for i in usage.get("iterations") or [])
                                      for k, f in FIELDS.items()}
                        if not any(counts.values()):
                            continue
                        key = message["id"]
                    except (ValueError, KeyError, TypeError, AttributeError):
                        continue
                    folder = scratch_folder(row.get("cwd"))
                    if folder:
                        folders.add(folder)
                    old = messages.get(key)
                    if old:
                        for k, v in counts.items():
                            old["counts"][k] = max(v, old["counts"][k])
                        old["time"] = min(when, old["time"])
                    else:
                        messages[key] = {"time": when, "counts": counts, "session": row.get("sessionId"),
                                         "model": model_name(message.get("model")),
                                         "folder": folder, "project": project_name(row.get("cwd"))}
            for folder in folders:
                # 一個對話可能有好幾份紀錄，用最新而且有名稱的
                titles[folder] = max(titles.get(folder, (False, 0, None)), (bool(title), modified, title),
                                     key=lambda found: found[:2])
        except OSError:
            continue
    names = conversation_names(titles)
    for message in messages.values():
        if message["folder"]:
            message["project"] = names[message["folder"]]
    days = {d: [] for d in dates}
    for message in messages.values():
        if message["time"].date() in days:
            days[message["time"].date()].append(message)
    return {"days": [{"date": d.isoformat(), **summarize(found)} for d, found in days.items()],
            "week": summarize([m for found in days.values() for m in found])}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--max-age", type=int, default=0, help="快取幾秒內不重查 API")
    parser.add_argument("--no-cli", action="store_true", help="登入過期時不執行 claude")
    parser.add_argument("--no-tokens", action="store_true", help="不統計本機 token")
    args = parser.parse_args()
    out = dict(get_limits(args.max_age, not args.no_cli))
    out.update({"days": []} if args.no_tokens else get_tokens())
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()

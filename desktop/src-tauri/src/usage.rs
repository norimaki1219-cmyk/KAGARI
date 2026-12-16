// AI 使用枠（Codex・Claude Code）：この PC にある記録を読む。読む場所と読み方は旧版（ui/Usage.cs）と同じ。時刻はすべて 1970 年からのミリ秒（UTC）。
//   Codex       ：CODEX_HOME（なければ ~/.codex）の sessions/**/rollout-*.jsonl（新しい 24 個・末尾 1MB）の rate_limits
//   Claude Code ：CLAUDE_CONFIG_DIR（なければ ~）の .claude.json の cachedUsageUtilization と、
//                 KAGARI の実行の記録（history/<タスク>/<実行>/usage-five_hour.json・usage-seven_day.json・error.txt）
// Claude Code の控えは、ふつうの実行では新しくならない（実行の記録も 上限に近いときしか使用率が載らない）。
// そこで控えが REFRESH_AFTER より古いときだけ、Claude Code の /usage（AI の応答なし・0 ターン）で控えを新しくしてから読む（旧版の手動照会と同じ呼び方）。
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const LAST_SECOND: f64 = 253402300799.0; // 9999-12-31T23:59:59Z
const FROM_CODEX: &str = "Codex のセッション記録";
const FROM_CONFIG: &str = "Claude Code の控え（.claude.json）";
const FROM_RUN: &str = "KAGARI の実行の記録";
const FROM_NOTICE: &str = "KAGARI の実行の記録（上限の知らせ）";

#[derive(Clone, Debug, PartialEq)]
pub struct Window {
    pub name: String,
    pub percent: f64,
    pub minutes: f64,
    pub sample: i64,
    pub reset: i64, // 0 は未設定
    pub source: &'static str,
}
impl Window {
    pub fn expired(&self, now: i64) -> bool {
        if self.reset == 0 {
            now >= self.sample + (self.minutes * 60000.0) as i64
        } else {
            now >= self.reset
        }
    }
    // 見込み：［種類, 時刻］。種類は expired・unset・reached・pending・within・stale・eta
    pub fn forecast(&self, now: i64) -> (&'static str, i64) {
        if self.expired(now) {
            return ("expired", 0);
        }
        if self.reset == 0 {
            return ("unset", 0);
        }
        if self.percent >= 100.0 {
            return ("reached", self.reset);
        }
        if self.percent <= 0.0 || self.minutes <= 0.0 {
            return ("pending", 0);
        }
        let left = (self.reset - self.sample) as f64 / 60000.0;
        let elapsed = self.minutes - left;
        if elapsed <= 0.0 || self.sample >= self.reset {
            return ("pending", 0);
        }
        let remaining = elapsed * (100.0 - self.percent) / self.percent;
        if remaining >= left {
            return ("within", 0);
        }
        let eta = self.sample + (remaining * 60000.0) as i64;
        if eta <= now {
            ("stale", 0)
        } else {
            ("eta", eta)
        }
    }
}
fn whole(v: f64) -> String {
    if v.fract() == 0.0 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}
pub fn period(minutes: f64) -> String {
    if minutes % 1440.0 == 0.0 {
        whole(minutes / 1440.0) + "日枠"
    } else if minutes % 60.0 == 0.0 {
        whole(minutes / 60.0) + "時間枠"
    } else {
        whole(minutes) + "分枠"
    }
}
fn num(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => s.trim().parse().unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}
// 1970-01-01 からの日数（先発グレゴリオ暦）
fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}
// 2026-12-14T13:54:02.120Z・2026-12-14T17:40:00.212530+00:00 の形。時差がなければ UTC として読む。
pub fn stamp(text: &str) -> Option<i64> {
    let t = text.trim();
    let b = t.as_bytes();
    if b.len() < 19 || !t.is_ascii() || b[4] != b'-' || b[7] != b'-' || !matches!(b[10], b'T' | b't' | b' ') || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let n = |r: std::ops::Range<usize>| t[r].parse::<i64>().ok();
    let (y, mo, d, h, mi, s) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 60 {
        return None;
    }
    let mut rest = &t[19..];
    let mut ms = 0i64;
    if let Some(f) = rest.strip_prefix('.') {
        let end = f.find(|c: char| !c.is_ascii_digit()).unwrap_or(f.len());
        if end == 0 {
            return None;
        }
        let digits: String = f[..end].chars().chain("000".chars()).take(3).collect();
        ms = digits.parse().ok()?;
        rest = &f[end..];
    }
    let offset = match rest {
        "" | "Z" | "z" => 0,
        _ => {
            let sign = match rest.as_bytes()[0] {
                b'+' => 1,
                b'-' => -1,
                _ => return None,
            };
            let z = rest[1..].replace(':', "");
            if z.len() != 4 || !z.bytes().all(|c| c.is_ascii_digit()) {
                return None;
            }
            sign * (z[..2].parse::<i64>().ok()? * 60 + z[2..].parse::<i64>().ok()?)
        }
    };
    Some((days(y, mo, d) * 86400 + h * 3600 + mi * 60 + s - offset * 60) * 1000 + ms)
}
fn modified(meta: &fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

// ── Codex ──────────────────────────────────────────────
// 1つのセッション記録の末尾 1MB から、枠（limit_id/primary・secondary）ごとにいちばん新しい記録を取る。
pub fn codex_file(path: &Path) -> std::io::Result<BTreeMap<String, Window>> {
    let mut latest = BTreeMap::<String, Window>::new();
    let mut file = fs::File::open(path)?;
    let len = file.metadata()?.len();
    let start = len.saturating_sub(1024 * 1024);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes);
    let mut lines = text.lines();
    if start > 0 {
        lines.next();
    }
    for line in lines {
        if !line.contains("\"rate_limits\"") || !line.contains("\"token_count\"") {
            continue;
        }
        let Ok(record) = serde_json::from_str::<Value>(line) else { continue };
        let payload = &record["payload"];
        if payload["type"].as_str() != Some("token_count") {
            continue;
        }
        let limits = &payload["rate_limits"];
        if limits.is_null() {
            continue;
        }
        let Some(at) = record["timestamp"].as_str().and_then(stamp) else { continue };
        let id = limits["limit_id"].as_str().unwrap_or("codex");
        for key in ["primary", "secondary"] {
            let slot = &limits[key];
            let (usage, minutes, reset) = (num(&slot["used_percent"]), num(&slot["window_minutes"]), num(&slot["resets_at"]));
            if !((0.0..=100.0).contains(&usage) && minutes > 0.0 && reset > 0.0 && reset < LAST_SECOND) {
                continue;
            }
            let prefix = if id == "codex" { String::new() } else { format!("{} ", limits["limit_name"].as_str().unwrap_or(id)) };
            let slot_id = format!("{id}/{key}");
            if latest.get(&slot_id).is_some_and(|prior| prior.sample >= at) {
                continue;
            }
            latest.insert(slot_id, Window { name: prefix + &period(minutes), percent: usage, minutes, sample: at, reset: (reset * 1000.0) as i64, source: FROM_CODEX });
        }
    }
    Ok(latest)
}
fn rollouts(dir: &Path, found: &mut Vec<(PathBuf, i64, u64)>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            let _ = rollouts(&entry.path(), found);
        } else {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with("rollout-") && name.ends_with(".jsonl") {
                found.push((entry.path(), modified(&meta), meta.len()));
            }
        }
    }
    Ok(())
}
type Seen = HashMap<PathBuf, (i64, u64, BTreeMap<String, Window>)>;
static CODEX_SEEN: Mutex<Option<Seen>> = Mutex::new(None);
// 返すのは［枠の一覧, 読めなかった・出せない理由（なければ空）］。Err は記録のフォルダーを読めなかったとき。
pub fn codex_limits(home: &Path) -> Result<(Vec<Window>, String), String> {
    let root = home.join("sessions");
    if !root.is_dir() {
        return Ok((vec![], "Codex のセッション記録がまだありません".into()));
    }
    let mut files = Vec::new();
    rollouts(&root, &mut files).map_err(|e| format!("Codex のセッション記録を読み取れません：{e}"))?;
    files.sort_by(|a, b| b.1.cmp(&a.1));
    files.truncate(24);
    let mut seen = CODEX_SEEN.lock().map_err(|_| "使用枠の控えを使えません")?;
    let old = seen.take().unwrap_or_default();
    let mut active = Seen::new();
    let mut latest = BTreeMap::<String, Window>::new();
    let mut failed = 0;
    for (path, time, len) in &files {
        let limits = match old.get(path) {
            Some((t, l, limits)) if t == time && l == len => limits.clone(),
            _ => match codex_file(path) {
                Ok(v) => v,
                Err(_) => {
                    failed += 1;
                    continue;
                }
            },
        };
        for (key, window) in &limits {
            if latest.get(key).is_none_or(|prior| prior.sample < window.sample) {
                latest.insert(key.clone(), window.clone());
            }
        }
        active.insert(path.clone(), (*time, *len, limits));
    }
    *seen = Some(active);
    let rows: Vec<_> = latest.into_values().collect();
    let issue = if !rows.is_empty() {
        String::new()
    } else if files.is_empty() {
        "Codex のセッション記録がまだありません".into()
    } else if failed == files.len() {
        "Codex のセッション記録を読み取れません（ほかのプログラムが使っています）".into()
    } else {
        "新しいセッション記録に使用枠の記録がありません".into()
    };
    Ok((rows, issue))
}

// ── Claude Code ────────────────────────────────────────
// .claude.json の cachedUsageUtilization。Err は読めない・JSON として読めないとき。
pub fn claude_config(path: &Path) -> Result<(Vec<Window>, String), String> {
    let text = match fs::read_to_string(path) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((vec![], "Claude Code の控え（.claude.json）がありません".into())),
        Err(e) => return Err(format!("Claude Code の控え（.claude.json）を読み取れません：{e}")),
    };
    let config: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| "Claude Code の控え（.claude.json）を読み取れません（途中で切れているか、形がちがいます）")?;
    let cache = &config["cachedUsageUtilization"];
    let at = num(&cache["fetchedAtMs"]);
    let Some(limits) = cache["utilization"].as_object() else {
        return Ok((vec![], "Claude Code の控えに使用枠の記録がありません（Claude Code を一度使うと入ります）".into()));
    };
    if !(at > 0.0 && at < LAST_SECOND * 1000.0) {
        return Ok((vec![], "Claude Code の控えの取得時刻を読み取れません".into()));
    }
    let mut keys: Vec<_> = limits.keys().collect();
    keys.sort();
    let mut rows = Vec::new();
    for key in keys {
        let slot = &limits[key];
        let pct = num(&slot["utilization"]);
        if !(0.0..=100.0).contains(&pct) {
            continue;
        }
        let reset = slot["resets_at"].as_str().and_then(stamp);
        // まだ始まっていない 5時間枠（0%・リセットなし）は「実測 0%」として出す
        if reset.is_none() && !(key == "five_hour" && pct == 0.0 && slot["resets_at"].is_null()) {
            continue;
        }
        let minutes = if key == "five_hour" { 300.0 } else if key.starts_with("seven_day") { 10080.0 } else { 0.0 };
        let mut name = if minutes == 0.0 { key.clone() } else { period(minutes) };
        if let Some(scope) = key.strip_prefix("seven_day_") {
            name += &format!(" · {}", scope.replace('_', " "));
        }
        rows.push(Window { name, percent: pct, minutes, sample: at as i64, reset: reset.unwrap_or(0), source: FROM_CONFIG });
    }
    // モデルごとの週の枠（新しい形の limits。旧版にはない表示）
    for item in limits.get("limits").and_then(Value::as_array).into_iter().flatten() {
        let (pct, reset) = (num(&item["percent"]), item["resets_at"].as_str().and_then(stamp));
        let model = item["scope"]["model"]["display_name"].as_str().map(str::trim).unwrap_or("");
        if item["kind"].as_str() != Some("weekly_scoped") || model.is_empty() || model.chars().count() > 40 || !(0.0..=100.0).contains(&pct) {
            continue;
        }
        let name = format!("{} · {model}", period(10080.0));
        if let (Some(reset), false) = (reset, rows.iter().any(|r| r.name == name)) {
            rows.push(Window { name, percent: pct, minutes: 10080.0, sample: at as i64, reset, source: FROM_CONFIG });
        }
    }
    let issue = if rows.is_empty() { "Claude Code の控えに有効な使用枠がありません".into() } else { String::new() };
    Ok((rows, issue))
}
fn merge(rows: &mut Vec<Window>, sample: Window) {
    if let Some(i) = rows.iter().position(|r| r.name == sample.name) {
        if rows[i].sample >= sample.sample {
            return;
        }
        rows.remove(i);
    }
    rows.push(sample);
}
// 古い実行は、枠の記録の代わりに CLI の「上限に達した」知らせを error.txt に残している。
fn notice(line: &str, at: i64) -> Option<Window> {
    let re = regex::Regex::new(r"(?i)^You've hit your 5-hour limit · resets (\d{1,2}):(\d{2})([ap])m \(Etc/GMT([+-]\d{1,2})?\)$").ok()?;
    let m = re.captures(line)?;
    let (hour, minute): (i64, i64) = (m[1].parse().ok()?, m[2].parse().ok()?);
    if !(1..=12).contains(&hour) || minute > 59 {
        return None;
    }
    let clock = ((hour % 12) + if m[3].eq_ignore_ascii_case("p") { 12 } else { 0 }) * 3600_000 + minute * 60_000;
    // Etc/GMT+9 は UTC-9（符号が逆）
    let offset = m.get(4).map_or(Some(0), |v| v.as_str().parse::<i64>().ok().map(|n| -n))? * 3600_000;
    let mut reset = (at + offset).div_euclid(86_400_000) * 86_400_000 + clock - offset;
    if reset <= at {
        reset += 86_400_000;
    }
    (reset <= at + 5 * 3600_000).then(|| Window { name: period(300.0), percent: 100.0, minutes: 300.0, sample: at, reset, source: FROM_NOTICE })
}
fn run_samples(run: &Path, now: i64) -> Vec<Window> {
    let mut samples = Vec::new();
    for (key, minutes) in [("five_hour", 300.0), ("seven_day", 10080.0)] {
        let Ok(text) = fs::read_to_string(run.join(format!("usage-{key}.json"))) else { continue };
        let Ok(record) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) else { continue };
        let (pct, reset, sample) = (num(&record["percent"]), num(&record["reset"]), num(&record["sample"]));
        if (0.0..=100.0).contains(&pct) && reset > sample && reset < LAST_SECOND && sample > 0.0 {
            samples.push(Window { name: period(minutes), percent: pct, minutes, sample: (sample * 1000.0) as i64, reset: (reset * 1000.0) as i64, source: FROM_RUN });
        }
    }
    let error = run.join("error.txt");
    if let Ok(meta) = fs::metadata(&error) {
        let at = modified(&meta);
        if meta.len() <= 2048 && at >= now - 5 * 3600_000 && fs::read_to_string(run.join("meta.txt")).is_ok_and(|m| m.contains("Claude Code /")) {
            if let Some(w) = fs::read_to_string(&error).ok().and_then(|t| notice(t.lines().next().unwrap_or("").trim_start_matches('\u{feff}'), at)) {
                samples.push(w);
            }
        }
    }
    samples
}
// 控えの枠に、この 8 日の KAGARI の実行の記録を重ねる（同じ名前の枠は、記録の新しいほう）。
pub fn claude_limits(config: &Path, history: &Path, now: i64) -> Result<(Vec<Window>, String), String> {
    // 控えが読めなくても、実行の記録は読む（旧版と同じ）。読めなかった理由は、枠があっても添えて返す。
    let (mut rows, mut issue, broken) = match claude_config(config) {
        Ok((rows, issue)) => (rows, issue, false),
        Err(issue) => (vec![], issue, true),
    };
    for task in fs::read_dir(history).into_iter().flatten().flatten() {
        for run in fs::read_dir(task.path()).into_iter().flatten().flatten() {
            let Ok(meta) = run.metadata() else { continue };
            if !meta.is_dir() || modified(&meta) < now - 8 * 86_400_000 {
                continue;
            }
            for sample in run_samples(&run.path(), now) {
                merge(&mut rows, sample);
            }
        }
    }
    if broken && rows.is_empty() {
        return Err(issue);
    }
    if !broken && !rows.is_empty() {
        issue.clear();
    }
    Ok((rows, issue))
}

// ── Claude Code の控えを新しくする ─────────────────────
// 控えがこれより古ければ取り直す。取り直しを試すのも、この間隔に1回まで（失敗しても続けて試さない）。
pub const REFRESH_AFTER: i64 = 5 * 60_000;
// 「読み直す」ボタンの連打よけ
const MANUAL_GAP: i64 = 15_000;
static LAST_TRY: Mutex<i64> = Mutex::new(0);
// 控えの取得時刻（fetchedAtMs）。読めなければ None。
pub fn fetched_at(config: &Path) -> Option<i64> {
    let text = fs::read_to_string(config).ok()?;
    let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    let at = num(&value["cachedUsageUtilization"]["fetchedAtMs"]);
    (at > 0.0 && at < LAST_SECOND * 1000.0).then_some(at as i64)
}
// 取り直すか：手動は連打よけの間隔だけ見る。自動は控えが古く、前に試してから REFRESH_AFTER たったときだけ。
pub fn should_refresh(manual: bool, fetched: Option<i64>, last_try: i64, now: i64) -> bool {
    if manual {
        return now - last_try >= MANUAL_GAP;
    }
    fetched.is_none_or(|at| now - at >= REFRESH_AFTER) && now - last_try >= REFRESH_AFTER
}
// 取り直せなかった理由（成功・試さなかったときは空）
pub fn refresh_issue(code: i32) -> &'static str {
    match code {
        0 => "",
        1 => "Claude Code の控えを新しくできません（Claude Code の CLI が見つかりません）",
        3 => "Claude Code の控えを新しくできません（/usage が 25 秒で終わりませんでした）",
        _ => "Claude Code の控えを新しくできません（/usage が失敗しました。サインインを確かめてください）",
    }
}
// 必要なら /usage を動かす。ほかの読み直しが取り直し中なら待たずに今の控えを読む。返すのは理由（なければ空）。
fn refresh_if_stale(config: &Path, manual: bool, now: i64) -> &'static str {
    let Ok(mut last) = LAST_TRY.try_lock() else { return "" };
    if !should_refresh(manual, fetched_at(config), *last, now) {
        return "";
    }
    *last = now;
    let code = if std::env::var_os("KAGARI_AI_FIXTURE").is_some() { fixture_refresh(config, manual) } else { kagari_core::desktop_ops::refresh_claude_usage() };
    refresh_issue(code)
}
// 検証のとき：本物の CLI は動かさない。保存フォルダーの usage-refresh.log に auto・manual を1行ずつ残し、
// usage-refresh-code.txt の数（なければ 0）を返す。0 で usage-refresh-claude.json があれば、CLI が控えを新しくした代わりに写す。
fn fixture_refresh(config: &Path, manual: bool) -> i32 {
    use std::io::Write;
    let Ok(store) = super::home() else { return 2 };
    if let Ok(mut log) = fs::OpenOptions::new().create(true).append(true).open(store.join("usage-refresh.log")) {
        let _ = writeln!(log, "{}", if manual { "manual" } else { "auto" });
    }
    let code = fs::read_to_string(store.join("usage-refresh-code.txt")).ok().and_then(|t| t.trim().parse().ok()).unwrap_or(0);
    if code == 0 {
        if let Ok(next) = fs::read(store.join("usage-refresh-claude.json")) {
            let _ = fs::write(config, next);
        }
    }
    code
}

// ── 画面へ渡す形 ───────────────────────────────────────
#[derive(Serialize, Debug)]
pub struct Row {
    name: String,
    percent: f64,
    sample: i64,
    reset: i64,
    source: &'static str,
    expired: bool,
    valid: bool, // 判定に使う枠（記録が今より前で、期限が切れていない）
    high: bool,  // 有効で 95% 以上（改善提案の条件）
    state: &'static str,
    eta: i64,
}
#[derive(Serialize, Debug)]
pub struct Agent {
    agent: &'static str,
    failed: bool, // 記録を読めなかった
    issue: String,
    rows: Vec<Row>,
}
#[derive(Serialize, Debug)]
pub struct Usage {
    read: i64,
    agents: Vec<Agent>,
}
pub fn agent(name: &'static str, loaded: Result<(Vec<Window>, String), String>, now: i64) -> Agent {
    match loaded {
        Err(issue) => Agent { agent: name, failed: true, issue, rows: vec![] },
        Ok((windows, issue)) => Agent {
            agent: name,
            failed: false,
            issue,
            rows: windows
                .into_iter()
                .map(|w| {
                    let (expired, (state, eta)) = (w.expired(now), w.forecast(now));
                    let valid = w.sample <= now && !expired;
                    Row { high: valid && w.percent >= 95.0, valid, expired, state, eta, percent: w.percent, sample: w.sample, reset: w.reset, source: w.source, name: w.name }
                })
                .collect(),
        },
    }
}
fn codex_home() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).or_else(|| std::env::var_os("USERPROFILE").map(|v| PathBuf::from(v).join(".codex")))
}
fn claude_home() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()).or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}
fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
// 取り直せなかった理由は、読めた枠があってもなくても添える
fn with_issue(loaded: Result<(Vec<Window>, String), String>, extra: &str) -> Result<(Vec<Window>, String), String> {
    if extra.is_empty() {
        return loaded;
    }
    let join = |issue: String| if issue.is_empty() { extra.to_string() } else { format!("{issue}／{extra}") };
    match loaded {
        Ok((rows, issue)) => Ok((rows, join(issue))),
        Err(issue) => Err(join(issue)),
    }
}
// refresh：None＝読むだけ（改善提案）／Some(false)＝控えが古いときだけ取り直す（ホームの自動の読み直し）／Some(true)＝取り直す（ボタン）
fn read_all(refresh: Option<bool>) -> Usage {
    let codex = codex_home().ok_or("Codex の記録の場所が分かりません".to_string()).and_then(|home| codex_limits(&home));
    let mut extra = "";
    let claude = claude_home().ok_or("Claude Code の控えの場所が分かりません".to_string()).and_then(|home| Ok((home, super::home()?.join("history"))));
    if let (Some(manual), Ok((home, _))) = (refresh, &claude) {
        extra = refresh_if_stale(&home.join(".claude.json"), manual, now_ms());
    }
    let now = now_ms();
    let claude = with_issue(claude.and_then(|(home, history)| claude_limits(&home.join(".claude.json"), &history, now)), extra);
    Usage { read: now, agents: vec![agent("Codex", codex, now), agent("Claude Code", claude, now)] }
}
#[tauri::command]
pub async fn usage_limits(refresh: Option<bool>) -> Result<Usage, String> {
    tauri::async_runtime::spawn_blocking(move || read_all(refresh)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOW: i64 = 1_797_256_000_000; // 2026-12-14T13:46:40Z
    const H: i64 = 3_600_000;
    fn iso(ms: i64) -> String {
        // 検証用：NOW の日（2026-12-14）からの差だけを使う
        let s = ms / 1000 - days(2026, 12, 14) * 86400;
        let (d, s) = (s.div_euclid(86400), s.rem_euclid(86400));
        format!("2026-12-{:02}T{:02}:{:02}:{:02}.{:03}Z", 14 + d, s / 3600, s % 3600 / 60, s % 60, ms % 1000)
    }
    fn token(at: i64, limits: &str) -> String {
        format!(r#"{{"timestamp":"{}","type":"event_msg","payload":{{"type":"token_count","rate_limits":{limits}}}}}"#, iso(at))
    }
    fn slot(pct: f64, minutes: i64, reset: i64) -> String {
        format!(r#"{{"used_percent":{pct},"window_minutes":{minutes},"resets_at":{}}}"#, reset / 1000)
    }
    #[test]
    fn stamps_read_utc_fractions_and_offsets() {
        assert_eq!(stamp("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(stamp("2026-12-14T13:46:40.000Z"), Some(NOW));
        assert_eq!(stamp("2026-12-14T22:46:40.5+09:00"), Some(NOW + 500));
        assert_eq!(stamp("2026-12-14T13:46:40.212530+00:00"), Some(NOW + 212));
        assert_eq!(stamp("2026-12-14T13:46:40"), Some(NOW));
        assert_eq!(stamp("2024-02-29T00:00:00Z"), Some(days(2024, 3, 1) * 86_400_000 - 86_400_000));
        for bad in ["", "2026-12-14", "2026-13-14T00:00:00Z", "2026-12-14T13:46:40+9", "2026-12-14T13:46:40.Z", "きょう"] {
            assert_eq!(stamp(bad), None, "{bad}");
        }
    }
    #[test]
    fn period_names_match_the_old_version() {
        assert_eq!(period(300.0), "5時間枠");
        assert_eq!(period(10080.0), "7日枠");
        assert_eq!(period(90.0), "90分枠");
        assert_eq!(period(1440.0), "1日枠");
    }
    #[test]
    fn codex_keeps_the_newest_record_per_window_and_skips_broken_lines() {
        let dir = tempfile::tempdir().unwrap();
        let day = dir.path().join("sessions/2026/12/14");
        fs::create_dir_all(&day).unwrap();
        let limits = |a: f64, b: f64| format!(r#"{{"limit_id":"codex","limit_name":null,"primary":{},"secondary":{}}}"#, slot(a, 300, NOW + 2 * H), slot(b, 10080, NOW + 50 * H));
        fs::write(
            day.join("rollout-a.jsonl"),
            [
                token(NOW - 3 * H, &limits(10.0, 40.0)),
                "{\"rate_limits\" \"token_count\" 途中で切れた行".into(),
                token(NOW - H, &limits(94.0, 41.5)),
                token(NOW - 2 * H, &limits(50.0, 41.0)),
                // 形がちがう枠は捨てる（使用率が範囲の外・リセットなし）
                token(NOW, r#"{"limit_id":"codex","primary":{"used_percent":140,"window_minutes":300,"resets_at":1},"secondary":null}"#),
                r#"{"timestamp":"2026-12-14T13:00:00Z","payload":{"type":"other","rate_limits":{},"note":"token_count"}}"#.into(),
            ]
            .join("\n"),
        )
        .unwrap();
        // 別の種類の枠（名前つき）は、別の枠として並ぶ
        fs::write(
            day.join("rollout-b.jsonl"),
            token(NOW - 30 * 60_000, &format!(r#"{{"limit_id":"spark","limit_name":"Spark","primary":{},"secondary":null}}"#, slot(96.0, 300, NOW + H))),
        )
        .unwrap();
        fs::write(day.join("notes.jsonl"), "x").unwrap();
        let (rows, issue) = codex_limits(dir.path()).unwrap();
        assert_eq!(issue, "");
        let got: Vec<_> = rows.iter().map(|r| (r.name.as_str(), r.percent, r.sample, r.reset)).collect();
        assert_eq!(got, [("5時間枠", 94.0, NOW - H, NOW + 2 * H), ("7日枠", 41.5, NOW - H, NOW + 50 * H), ("Spark 5時間枠", 96.0, NOW - 30 * 60_000, NOW + H)]);
        // 同じファイルは控えから（中身は同じ）
        assert_eq!(codex_limits(dir.path()).unwrap().0, rows);
    }
    #[test]
    fn codex_says_why_there_is_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(codex_limits(dir.path()).unwrap(), (vec![], "Codex のセッション記録がまだありません".into()));
        fs::create_dir_all(dir.path().join("sessions")).unwrap();
        assert_eq!(codex_limits(dir.path()).unwrap().1, "Codex のセッション記録がまだありません");
        fs::write(dir.path().join("sessions/rollout-x.jsonl"), "{}\n").unwrap();
        assert_eq!(codex_limits(dir.path()).unwrap(), (vec![], "新しいセッション記録に使用枠の記録がありません".into()));
    }
    #[test]
    fn codex_reads_only_the_last_megabyte() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("sessions")).unwrap();
        let old = token(NOW - 2 * H, &format!(r#"{{"limit_id":"codex","primary":{},"secondary":null}}"#, slot(99.0, 10080, NOW + 9 * H)));
        let new = token(NOW - H, &format!(r#"{{"limit_id":"codex","primary":{},"secondary":null}}"#, slot(12.0, 300, NOW + H)));
        fs::write(dir.path().join("sessions/rollout-big.jsonl"), format!("{old}\n{}\n{new}\n", "x".repeat(1024 * 1024))).unwrap();
        let rows = codex_limits(dir.path()).unwrap().0;
        assert_eq!(rows.iter().map(|r| (r.name.as_str(), r.percent)).collect::<Vec<_>>(), [("5時間枠", 12.0)]);
    }
    fn config(dir: &Path, body: &str) -> PathBuf {
        let path = dir.join(".claude.json");
        fs::write(&path, body).unwrap();
        path
    }
    #[test]
    fn claude_config_reads_the_cached_windows() {
        let dir = tempfile::tempdir().unwrap();
        let none = dir.path().join("history");
        let body = format!(
            r#"{{"projects":{{"D:/x":{{}},"d:/x":{{}}}},"cachedUsageUtilization":{{"fetchedAtMs":{},"utilization":{{
            "five_hour":{{"utilization":0,"resets_at":null}},
            "seven_day":{{"utilization":34,"resets_at":"{}"}},
            "seven_day_opus":{{"utilization":97.5,"resets_at":"{}"}},
            "seven_day_sonnet":null,"extra_usage":{{"utilization":null}},"meter":{{"warning":75}},
            "tangelo":{{"utilization":150,"resets_at":"{}"}},
            "limits":[{{"kind":"session","percent":0,"resets_at":null}},
             {{"kind":"weekly_scoped","percent":48,"resets_at":"{}","scope":{{"model":{{"display_name":"Fable"}}}}}},
             {{"kind":"weekly_scoped","percent":5,"resets_at":"{}","scope":null}}]}}}}}}"#,
            NOW - 60_000,
            iso(NOW + 3 * H),
            iso(NOW + 3 * H),
            iso(NOW + 3 * H),
            iso(NOW + 4 * H),
            iso(NOW + 4 * H)
        );
        let (rows, issue) = claude_limits(&config(dir.path(), &body), &none, NOW).unwrap();
        assert_eq!(issue, "");
        let got: Vec<_> = rows.iter().map(|r| (r.name.as_str(), r.percent, r.reset, r.minutes)).collect();
        assert_eq!(got, [("5時間枠", 0.0, 0, 300.0), ("7日枠", 34.0, NOW + 3 * H, 10080.0), ("7日枠 · opus", 97.5, NOW + 3 * H, 10080.0), ("7日枠 · Fable", 48.0, NOW + 4 * H, 10080.0)]);
        assert!(rows.iter().all(|r| r.sample == NOW - 60_000 && r.source == FROM_CONFIG));
        // 実測 0%（まだ始まっていない枠）は「枠の開始待ち」で、有効な枠に数える
        let shown = agent("Claude Code", Ok((rows, issue)), NOW);
        assert_eq!(shown.rows.iter().map(|r| (r.state, r.valid, r.high)).collect::<Vec<_>>(), [("unset", true, false), ("within", true, false), ("within", true, true), ("within", true, false)]);
    }
    #[test]
    fn claude_says_why_the_config_gives_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let none = dir.path().join("history");
        assert_eq!(claude_limits(&dir.path().join(".claude.json"), &none, NOW).unwrap(), (vec![], "Claude Code の控え（.claude.json）がありません".into()));
        assert!(claude_limits(&config(dir.path(), "{\"cachedUsage"), &none, NOW).unwrap_err().contains("読み取れません"));
        assert!(claude_limits(&config(dir.path(), "{}"), &none, NOW).unwrap().1.contains("使用枠の記録がありません"));
        let empty = format!(r#"{{"cachedUsageUtilization":{{"fetchedAtMs":{NOW},"utilization":{{"seven_day":null}}}}}}"#);
        assert_eq!(claude_limits(&config(dir.path(), &empty), &none, NOW).unwrap().1, "Claude Code の控えに有効な使用枠がありません");
        let failed = agent("Claude Code", Err("読めない".into()), NOW);
        assert!(failed.failed && failed.rows.is_empty() && failed.issue == "読めない");
    }
    #[test]
    fn claude_runs_replace_older_cached_windows() {
        let dir = tempfile::tempdir().unwrap();
        let history = dir.path().join("history");
        let run = |name: &str| {
            let p = history.join("task").join(name);
            fs::create_dir_all(&p).unwrap();
            p
        };
        // 時刻は「今」（実行のフォルダーの更新日時で 8 日より古いものを外すため）
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64;
        let record = |pct: f64, sample: i64, reset: i64| format!(r#"{{"sample":{},"percent":{pct},"reset":{}}}"#, sample / 1000, reset / 1000);
        fs::write(run("001").join("usage-five_hour.json"), record(100.0, now - 30 * 60_000, now + H)).unwrap();
        fs::write(run("001").join("usage-seven_day.json"), record(20.0, now - 3 * H, now + 30 * H)).unwrap();
        fs::write(run("002").join("usage-five_hour.json"), record(60.0, now - 40 * 60_000, now + H)).unwrap();
        fs::write(run("003").join("usage-five_hour.json"), "{\"sample\":1,\"percent\":50,\"reset\":0}").unwrap();
        fs::write(run("004").join("usage-seven_day.json"), "こわれた記録").unwrap();
        let body = format!(
            r#"{{"cachedUsageUtilization":{{"fetchedAtMs":{},"utilization":{{"five_hour":{{"utilization":10,"resets_at":"2099-01-01T00:00:00Z"}},"seven_day":{{"utilization":34,"resets_at":"2099-01-01T00:00:00Z"}}}}}}}}"#,
            now - 2 * H
        );
        let (rows, _) = claude_limits(&config(dir.path(), &body), &history, now).unwrap();
        let five = rows.iter().find(|r| r.name == "5時間枠").unwrap();
        assert_eq!((five.percent, five.source), (100.0, FROM_RUN));
        // 控えのほうが新しい 7日枠は控えのまま
        let seven = rows.iter().find(|r| r.name == "7日枠").unwrap();
        assert_eq!((seven.percent, seven.source), (34.0, FROM_CONFIG));
        assert_eq!(rows.len(), 2);
        let shown = agent("Claude Code", Ok((rows, String::new())), now);
        let five = shown.rows.iter().find(|r| r.name == "5時間枠").unwrap();
        assert_eq!((five.state, five.high), ("reached", true));
        // 控えがこわれていても、実行の記録の枠は出す。読めなかった理由は添える
        let (rows, issue) = claude_limits(&config(dir.path(), "{\"cachedUsage"), &history, now).unwrap();
        assert_eq!(rows.iter().map(|r| (r.name.as_str(), r.percent)).collect::<Vec<_>>(), [("5時間枠", 100.0), ("7日枠", 20.0)]);
        assert!(issue.contains("読み取れません"));
    }
    #[test]
    fn limit_notices_from_old_runs_become_a_full_five_hour_window() {
        // 13:46:40Z に「resets 3:00pm (Etc/GMT)」→ 15:00Z
        let w = notice("You've hit your 5-hour limit · resets 3:00pm (Etc/GMT)", NOW).unwrap();
        assert_eq!((w.percent, w.reset, w.sample), (100.0, stamp("2026-12-14T15:00:00Z").unwrap(), NOW));
        // Etc/GMT-9 は日本時間。22:46 JST に「resets 12:10am」→ 翌日の 00:10 JST＝15:10Z
        let w = notice("You've hit your 5-hour limit · resets 12:10am (Etc/GMT-9)", NOW).unwrap();
        assert_eq!(w.reset, stamp("2026-12-14T15:10:00Z").unwrap());
        // 5時間より先は、この枠の知らせではない
        assert!(notice("You've hit your 5-hour limit · resets 1:00pm (Etc/GMT)", NOW).is_none());
        for other in ["", "You've hit your weekly limit · resets 3:00pm (Etc/GMT)", "You've hit your 5-hour limit · resets 13:00pm (Etc/GMT)"] {
            assert!(notice(other, NOW).is_none(), "{other}");
        }
    }
    #[test]
    fn stale_claude_cache_is_refreshed_at_most_every_five_minutes() {
        let fresh = Some(NOW - REFRESH_AFTER + 1);
        let stale = Some(NOW - REFRESH_AFTER);
        // 自動：控えが古く、前に試してから 5 分たったときだけ
        assert!(should_refresh(false, stale, 0, NOW));
        assert!(should_refresh(false, None, 0, NOW));
        assert!(!should_refresh(false, fresh, 0, NOW));
        assert!(!should_refresh(false, stale, NOW - REFRESH_AFTER + 1, NOW));
        assert!(should_refresh(false, stale, NOW - REFRESH_AFTER, NOW));
        // 手動：控えが新しくても取り直す。連打（15 秒以内）は試さない
        assert!(should_refresh(true, fresh, NOW - 15_000, NOW));
        assert!(!should_refresh(true, stale, NOW - 14_999, NOW));
    }
    #[test]
    fn fetched_time_comes_from_the_claude_cache() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(fetched_at(&dir.path().join(".claude.json")), None);
        assert_eq!(fetched_at(&config(dir.path(), "{\"cachedUsage")), None);
        assert_eq!(fetched_at(&config(dir.path(), "{}")), None);
        // 同じ名前の大文字小文字ちがいの鍵（D:/x と d:/x）があっても読める
        let body = format!("\u{feff}{{\"projects\":{{\"D:/x\":{{}},\"d:/x\":{{}}}},\"cachedUsageUtilization\":{{\"fetchedAtMs\":{NOW}}}}}");
        assert_eq!(fetched_at(&config(dir.path(), &body)), Some(NOW));
    }
    #[test]
    fn refresh_failures_are_added_to_the_claude_issue() {
        assert_eq!(refresh_issue(0), "");
        for code in [1, 2, 3] {
            assert!(refresh_issue(code).starts_with("Claude Code の控えを新しくできません"), "{code}");
        }
        let row = window(10.0, NOW, NOW + H);
        assert_eq!(with_issue(Ok((vec![row.clone()], String::new())), ""), Ok((vec![row.clone()], String::new())));
        assert_eq!(with_issue(Ok((vec![row.clone()], String::new())), "取れない"), Ok((vec![row], "取れない".into())));
        assert_eq!(with_issue(Err("読めない".into()), "取れない"), Err("読めない／取れない".into()));
    }
    fn window(pct: f64, sample: i64, reset: i64) -> Window {
        Window { name: period(300.0), percent: pct, minutes: 300.0, sample, reset, source: FROM_CODEX }
    }
    #[test]
    fn proposals_count_only_valid_windows_at_95_or_more() {
        let rows = vec![
            window(94.0, NOW - H, NOW + H),      // 94%：有効だが提案にしない
            window(95.0, NOW - H, NOW + H),      // 95%：提案
            window(99.0, NOW - 6 * H, NOW - H),  // 期限切れ：判定から外す
            window(99.0, NOW + H, NOW + 2 * H),  // 記録が今より後：判定から外す
            window(100.0, NOW - H, NOW + H),     // 上限
        ];
        let shown = agent("Codex", Ok((rows, String::new())), NOW);
        assert_eq!(shown.rows.iter().map(|r| (r.valid, r.high, r.expired)).collect::<Vec<_>>(), [(true, false, false), (true, true, false), (false, false, true), (false, false, false), (true, true, false)]);
        assert_eq!(shown.rows[4].state, "reached");
        assert_eq!(shown.rows[2].state, "expired");
    }
    #[test]
    fn forecasts_follow_the_pace_so_far() {
        // 5時間枠で 2時間たって 80% → あと 30分で上限（リセットは 3時間後）
        let w = window(80.0, NOW, NOW + 3 * H);
        assert_eq!(w.forecast(NOW), ("eta", NOW + 30 * 60_000));
        assert_eq!(w.forecast(NOW + H), ("stale", 0));
        // 2時間たって 20% → 枠内の見込み
        assert_eq!(window(20.0, NOW, NOW + 3 * H).forecast(NOW), ("within", 0));
        assert_eq!(window(0.0, NOW, NOW + 3 * H).forecast(NOW), ("pending", 0));
        // リセットなしは、記録から枠の長さがたつと期限切れ
        let unset = window(0.0, NOW, 0);
        assert_eq!(unset.forecast(NOW + H), ("unset", 0));
        assert!(unset.expired(NOW + 5 * H) && !unset.expired(NOW + 5 * H - 1));
    }
}

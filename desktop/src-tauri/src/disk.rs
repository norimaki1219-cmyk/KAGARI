// C ドライブの空きを保つ（ホームの「C ドライブの空き」）。
// 空きが目標を下回ったときだけ、作り直せる物（下の rules の5つ。古い物から）を、目標に届くまで消す。
// ここにない物は消さない。大きいフォルダーは調べて見せるだけ（消すかどうかは人が決める）。
// リンク（ジャンクションを含む）の先は、消さない・数えない。設定が読めないときは、自動では消さない。
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const GB: u64 = 1 << 30;
const HOUR: u64 = 60 * 60;
const DAY: u64 = 24 * HOUR;
const LOG_MAX: usize = 50;
// 「作り直せるキャッシュのフォルダー」の印（CACHEDIR.TAG の決まった書き出し。cargo のビルド先などが付ける）
const CACHE_TAG: &[u8] = b"Signature: 8a477f597d28d172789f06886806bc55";
// 印を探す深さ（一時フォルダーの直下が1）。作業フォルダーの中の apps/x/src-tauri/target まで届く
const CACHE_DEPTH: usize = 5;
static BUSY: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct Setting {
    target: u64, // GB
    auto: bool,
}
impl Default for Setting {
    fn default() -> Self {
        Setting { target: 50, auto: true }
    }
}
impl Setting {
    fn valid(&self) -> bool {
        (5..=2000).contains(&self.target)
    }
}
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Record {
    at: u64, // ミリ秒
    auto: bool,
    name: String,
    files: usize,
    bytes: u64,
    failed: usize,
}
#[derive(Serialize)]
pub struct Kind {
    name: &'static str,
    files: usize,
    bytes: u64,
}
#[derive(Serialize)]
pub struct State {
    free: u64,
    total: u64,
    target: u64,
    auto: bool,
    level: &'static str,
    kinds: Vec<Kind>,
    log: Vec<Record>,
    issue: String,
}
#[derive(Serialize, PartialEq, Debug)]
pub struct Big {
    name: String,
    bytes: u64,
    modified: u64,
}

pub struct Places {
    system: PathBuf,
    program_data: PathBuf,
    local: PathBuf,
    profile: PathBuf,
}
#[derive(Clone, Copy)]
enum Pick {
    Files,       // 直下のファイル
    Dumps,       // 直下の .dmp
    Installers,  // 32桁の16進のフォルダーの中の .exe
    Caches,      // CACHE_DEPTH までの、キャッシュの印のあるフォルダーを丸ごと
}
struct Rule {
    name: &'static str,
    dir: PathBuf,
    age: u64, // 秒。これより前の物を古いと決める
    pick: Pick,
}
struct Item {
    rule: &'static str,
    path: PathBuf,
    bytes: u64,
    files: usize,
    modified: SystemTime,
    whole: Option<u64>, // フォルダーを丸ごと消す物は、古いと決める秒数
}
fn rules(p: &Places) -> Vec<Rule> {
    vec![
        Rule { name: "NiceHash の計算キャッシュ", dir: p.system.join("NiceHash").join("NiceHash QuickMiner").join("dagcache"), age: 30 * DAY, pick: Pick::Files },
        Rule { name: "NVIDIA の古いインストーラー", dir: p.program_data.join("NVIDIA Corporation").join("Downloader"), age: 30 * DAY, pick: Pick::Installers },
        Rule { name: "アプリの異常終了の記録", dir: p.local.join("CrashDumps"), age: 14 * DAY, pick: Pick::Dumps },
        Rule { name: "古い一時ファイル", dir: p.local.join("Temp"), age: 7 * DAY, pick: Pick::Files },
        Rule { name: "古いビルドの中間物", dir: p.local.join("Temp"), age: 3 * HOUR, pick: Pick::Caches },
    ]
}
// 途中にリンクのない、ふつうのフォルダーか
fn plain_dir(dir: &Path) -> bool {
    dir.is_absolute() && dir.ancestors().all(|p| fs::symlink_metadata(p).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()))
}
fn has_ext(path: &Path, ext: &str) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case(ext))
}
fn old_files(dir: &Path, rule: &Rule, now: SystemTime, out: &mut Vec<Item>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else { continue };
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        let wanted = match rule.pick {
            Pick::Files => true,
            Pick::Dumps => has_ext(&path, "dmp"),
            Pick::Installers => has_ext(&path, "exe"),
            Pick::Caches => false,
        };
        // 日付が読めない・先の日付の物は、古いと決めない
        let Ok(modified) = meta.modified() else { continue };
        let old = now.duration_since(modified).is_ok_and(|age| age >= Duration::from_secs(rule.age));
        if wanted && old {
            out.push(Item { rule: rule.name, path, bytes: meta.len(), files: 1, modified, whole: None });
        }
    }
}
// キャッシュの印（CACHEDIR.TAG）のあるフォルダーか。印そのものがリンクなら、印と見ない。
// Python の実行環境（pyvenv.cfg）にも同じ印が付くが、ビルドの中間物ではなく、更新がなくても使っていることがあるので外す
fn tagged(dir: &Path) -> bool {
    if fs::symlink_metadata(dir.join("pyvenv.cfg")).is_ok() {
        return false;
    }
    let tag = dir.join("CACHEDIR.TAG");
    fs::symlink_metadata(&tag).is_ok_and(|m| m.is_file() && !m.file_type().is_symlink()) && fs::read(&tag).is_ok_and(|b| b.starts_with(CACHE_TAG))
}
// フォルダーの中身がすべて age 秒より前なら、大きさ・ファイル数・いちばん新しい日付。
// 新しい物・リンク・読めない物が1つでもあれば None（使っているかもしれないので、古いと決めない）
fn stale(dir: &Path, now: SystemTime, age: u64) -> Option<(u64, usize, SystemTime)> {
    let (mut bytes, mut files, mut newest, mut stack) = (0u64, 0usize, UNIX_EPOCH, vec![dir.to_path_buf()]);
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(dir).ok()? {
            let path = entry.ok()?.path();
            let meta = fs::symlink_metadata(&path).ok()?;
            if meta.file_type().is_symlink() {
                return None;
            }
            if meta.is_dir() {
                stack.push(path);
                continue;
            }
            let modified = meta.modified().ok()?;
            if !now.duration_since(modified).is_ok_and(|past| past >= Duration::from_secs(age)) {
                return None;
            }
            bytes += meta.len();
            files += 1;
            newest = newest.max(modified);
        }
    }
    Some((bytes, files, newest))
}
fn old_cache(dir: PathBuf, rule: &Rule, now: SystemTime, out: &mut Vec<Item>) {
    if let Some((bytes, files, modified)) = stale(&dir, now, rule.age) {
        out.push(Item { rule: rule.name, path: dir, bytes, files, modified, whole: Some(rule.age) });
    }
}
// 印のあるフォルダーを depth 段まで探す。印があればその中は探さない。リンクと、物の多い .git・node_modules には入らない
fn old_caches(dir: &Path, rule: &Rule, now: SystemTime, depth: usize, out: &mut Vec<Item>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
            continue;
        }
        if tagged(&path) {
            old_cache(path, rule, now, out);
        } else if depth > 1 && entry.file_name() != ".git" && entry.file_name() != "node_modules" {
            old_caches(&path, rule, now, depth - 1, out);
        }
    }
}
fn candidates(p: &Places, now: SystemTime) -> Vec<Item> {
    let mut out = vec![];
    for rule in rules(p) {
        if !plain_dir(&rule.dir) {
            continue;
        }
        match rule.pick {
            Pick::Files | Pick::Dumps => old_files(&rule.dir, &rule, now, &mut out),
            Pick::Caches => old_caches(&rule.dir, &rule, now, CACHE_DEPTH, &mut out),
            Pick::Installers => {
                for entry in fs::read_dir(&rule.dir).into_iter().flatten().flatten() {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if name.len() == 32 && name.bytes().all(|b| b.is_ascii_hexdigit()) && plain_dir(&entry.path()) {
                        old_files(&entry.path(), &rule, now, &mut out);
                    }
                }
            }
        }
    }
    out
}
fn kinds(p: &Places, now: SystemTime) -> Vec<Kind> {
    let items = candidates(p, now);
    rules(p).iter().map(|r| {
        let own = items.iter().filter(|i| i.rule == r.name);
        Kind { name: r.name, files: own.clone().map(|i| i.files).sum(), bytes: own.map(|i| i.bytes).sum() }
    }).filter(|k| k.files > 0).collect()
}
// フォルダーの中の物を、ほかのプログラムが1つも使っていないか。使用中の物があるまま消し始めると、一部だけ消えて壊れる。
// 書き込み用に、ほかと分け合わずに開けることで確かめる（動いているプログラムのファイルは開けない。開くだけで、書かない）
#[cfg(windows)]
fn unused(dir: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    fs::read_dir(dir).is_ok_and(|entries| {
        entries.into_iter().all(|entry| {
            let Ok(path) = entry.map(|e| e.path()) else { return false };
            match fs::symlink_metadata(&path) {
                Ok(m) if m.file_type().is_symlink() => false,
                Ok(m) if m.is_dir() => unused(&path),
                Ok(_) => fs::File::options().write(true).share_mode(0).open(&path).is_ok(),
                Err(_) => false,
            }
        })
    })
}
#[cfg(not(windows))]
fn unused(_: &Path) -> bool {
    true
}
// フォルダーは、消す直前にもう一度確かめる（調べたあとにビルドが始まっていたら残す）
fn remove(item: &Item, now: SystemTime) -> bool {
    match item.whole {
        Some(age) => stale(&item.path, now, age).is_some() && unused(&item.path) && fs::remove_dir_all(&item.path).is_ok(),
        None => fs::remove_file(&item.path).is_ok(),
    }
}
// 種類の順、その中は古い順に、need に届くまで消す。使用中などで消せない物は飛ばして数える。
fn sweep(p: &Places, now: SystemTime, need: u64, auto: bool) -> Vec<Record> {
    let at = now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let mut items = candidates(p, now);
    items.sort_by_key(|i| i.modified);
    let (mut done, mut records) = (0u64, vec![]);
    for rule in rules(p) {
        let mut r = Record { at, auto, name: rule.name.into(), files: 0, bytes: 0, failed: 0 };
        for item in items.iter().filter(|i| i.rule == rule.name) {
            if done >= need {
                break;
            }
            if remove(item, now) {
                done += item.bytes;
                r.files += item.files;
                r.bytes += item.bytes;
            } else {
                r.failed += 1;
            }
        }
        if r.files + r.failed > 0 {
            records.push(r);
        }
    }
    records
}
fn level(free: u64, target: u64) -> &'static str {
    if free >= target * GB {
        "ok"
    } else if free * 5 >= target * GB * 2 {
        "low"
    } else {
        "critical"
    }
}

fn setting_in(home: &Path) -> Result<Setting, String> {
    match fs::read_to_string(home.join("disk.json")) {
        Ok(s) => serde_json::from_str::<Setting>(s.trim_start_matches('\u{feff}')).ok().filter(Setting::valid)
            .ok_or("設定（disk.json）を読み取れないので、自動の片付けを止めています。目標を選び直すと直ります".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Setting::default()),
        Err(e) => Err(format!("設定を読み取れないので、自動の片付けを止めています：{e}")),
    }
}
fn log_in(home: &Path) -> Vec<Record> {
    fs::read_to_string(home.join("disk-log.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}
fn save(home: &Path, name: &str, value: &impl Serialize) -> Result<(), String> {
    let text = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    fs::create_dir_all(home).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(home).map_err(|e| e.to_string())?;
    temp.write_all(&text).map_err(|e| e.to_string())?;
    temp.persist(home.join(name)).map(|_| ()).map_err(|e| e.to_string())
}
fn remember(home: &Path, fresh: Vec<Record>) -> Result<(), String> {
    if fresh.is_empty() {
        return Ok(());
    }
    let mut log = log_in(home);
    log.extend(fresh);
    let skip = log.len().saturating_sub(LOG_MAX);
    save(home, "disk-log.json", &log[skip..].to_vec())
}
// 自動の片付け1回分。空きが目標以上・自動が切・設定が読めないときは、何も消さない。
fn upkeep(home: &Path, p: &Places, free: u64, now: SystemTime) -> Result<(), String> {
    let s = setting_in(home)?;
    let goal = s.target * GB;
    if !s.auto || free >= goal {
        return Ok(());
    }
    remember(home, sweep(p, now, goal - free, true))
}
fn state_in(home: &Path, p: &Places, (free, total): (u64, u64), now: SystemTime) -> State {
    let (s, issue) = match setting_in(home) {
        Ok(s) => (s, String::new()),
        Err(e) => (Setting { auto: false, ..Setting::default() }, e),
    };
    let mut log = log_in(home);
    log.reverse();
    State { free, total, target: s.target, auto: s.auto, level: level(free, s.target), kinds: kinds(p, now), log, issue }
}

// フォルダーの大きさ（リンクの先は数えない）と、中のいちばん新しい日付
fn measure(dir: &Path) -> (u64, u64) {
    let (mut bytes, mut newest, mut stack) = (0u64, 0u64, vec![dir.to_path_buf()]);
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let Ok(meta) = fs::symlink_metadata(entry.path()) else { continue };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else {
                bytes += meta.len();
                let at = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
                newest = newest.max(at);
            }
        }
    }
    (bytes, newest)
}
// AppData はアプリの中身、OneDrive は手元にないファイルを含むので外す
fn listed(name: &str) -> bool {
    !name.eq_ignore_ascii_case("AppData") && !name.to_lowercase().starts_with("onedrive")
}
fn big_in(profile: &Path, floor: u64) -> Vec<Big> {
    let mut out: Vec<Big> = fs::read_dir(profile).into_iter().flatten().flatten().filter_map(|e| {
        let name = e.file_name().into_string().ok()?;
        let meta = fs::symlink_metadata(e.path()).ok()?;
        if !listed(&name) || !meta.is_dir() || meta.file_type().is_symlink() {
            return None;
        }
        let (bytes, modified) = measure(&e.path());
        (bytes >= floor).then_some(Big { name, bytes, modified })
    }).collect();
    out.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    out.truncate(8);
    out
}
// 開いてよいのは、ユーザーのフォルダーの直下の名前だけ
fn child(profile: &Path, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':']) || !listed(name) {
        return Err("フォルダーの名前を確かめてください".into());
    }
    let path = profile.join(name);
    if !plain_dir(&path) {
        return Err("フォルダーが見つかりません。調べ直してください".into());
    }
    Ok(path)
}

#[cfg(windows)]
fn space_of(drive: &Path) -> Result<(u64, u64), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(dir: *const u16, free: *mut u64, total: *mut u64, all: *mut u64) -> i32;
    }
    let wide: Vec<u16> = drive.as_os_str().encode_wide().chain([0]).collect();
    let (mut free, mut total) = (0u64, 0u64);
    if unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, &mut total, std::ptr::null_mut()) } == 0 {
        return Err(format!("C ドライブの空きを読み取れません：{}", std::io::Error::last_os_error()));
    }
    Ok((free, total))
}
#[cfg(not(windows))]
fn space_of(_: &Path) -> Result<(u64, u64), String> {
    Err("Windows で使ってください".into())
}
fn fixture() -> bool {
    std::env::var_os("KAGARI_OPEN_FIXTURE").is_some()
}
fn folder(key: &str) -> Result<PathBuf, String> {
    std::env::var_os(key).map(PathBuf::from).filter(|p| p.is_absolute()).ok_or(format!("フォルダーの場所が分かりません（{key}）"))
}
// 検証（KAGARI_OPEN_FIXTURE）では、実際のドライブを見ない・消さない。保存フォルダーの disk-fixture の中だけを使う。
fn places(home: &Path) -> Result<Places, String> {
    if fixture() {
        let lab = home.join("disk-fixture");
        return Ok(Places { system: lab.join("system"), program_data: lab.join("programdata"), local: lab.join("local"), profile: lab.join("profile") });
    }
    // SystemDrive は「C:」。そのまま join すると「今のフォルダー」からの場所になるので、区切りを付ける
    let drive = std::env::var("SystemDrive").map_err(|_| "システムのドライブが分かりません")?;
    Ok(Places { system: PathBuf::from(format!("{drive}\\")), program_data: folder("ProgramData")?, local: folder("LOCALAPPDATA")?, profile: folder("USERPROFILE")? })
}
fn space(home: &Path, p: &Places) -> Result<(u64, u64), String> {
    if !fixture() {
        return space_of(&p.system);
    }
    // 「空き 全体」（GB）。なければ余裕のある値にして、ほかの検証の画面を変えない
    let text = fs::read_to_string(home.join("disk-fixture").join("space.txt")).unwrap_or("400 500".into());
    let mut n = text.split_whitespace().filter_map(|v| v.parse::<u64>().ok());
    Ok((n.next().unwrap_or(400) * GB, n.next().unwrap_or(500) * GB))
}
fn current() -> Result<State, String> {
    let home = super::home()?;
    let p = places(&home)?;
    let space = space(&home, &p)?;
    Ok(state_in(&home, &p, space, SystemTime::now()))
}
fn lock() -> std::sync::MutexGuard<'static, ()> {
    BUSY.lock().unwrap_or_else(|e| e.into_inner())
}
fn once() -> Result<(), String> {
    let _busy = lock();
    let home = super::home()?;
    let p = places(&home)?;
    let (free, _) = space(&home, &p)?;
    upkeep(&home, &p, free, SystemTime::now())
}
// KAGARI を開いている間、起動の1分後と、そのあと1時間ごとに見る。検証では動かさない（disk_watch で1回分を動かす）。
pub fn start() {
    if fixture() {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(60));
        loop {
            let _ = once();
            std::thread::sleep(Duration::from_secs(60 * 60));
        }
    });
}
fn from_main(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn disk_state() -> Result<State, String> {
    super::off_screen(current).await
}
#[tauri::command]
pub async fn disk_setting(window: tauri::WebviewWindow, target: u64, auto: bool) -> Result<State, String> {
    from_main(&window)?;
    super::off_screen(move || {
        let s = Setting { target, auto };
        if !s.valid() {
            return Err("目標は 5～2000 GB で選んでください".into());
        }
        save(&super::home()?, "disk.json", &s)?;
        current()
    }).await
}
// 自動の片付けを1回動かす（自動が入で、空きが目標を下回るときだけ消す）
#[tauri::command]
pub async fn disk_watch(window: tauri::WebviewWindow) -> Result<State, String> {
    from_main(&window)?;
    super::off_screen(|| {
        once()?;
        current()
    }).await
}
// 人が押したとき：対象の物を、目標に関係なくすべて消す
#[tauri::command]
pub async fn disk_clean(window: tauri::WebviewWindow) -> Result<State, String> {
    from_main(&window)?;
    super::off_screen(|| {
        {
            let _busy = lock();
            let home = super::home()?;
            remember(&home, sweep(&places(&home)?, SystemTime::now(), u64::MAX, false))?;
        }
        current()
    }).await
}
#[tauri::command]
pub async fn disk_big() -> Result<Vec<Big>, String> {
    super::off_screen(|| {
        let p = places(&super::home()?)?;
        Ok(big_in(&p.profile, if fixture() { 1 } else { GB }))
    }).await
}
#[tauri::command]
pub async fn disk_open(window: tauri::WebviewWindow, name: String) -> Result<(), String> {
    from_main(&window)?;
    super::off_screen(move || {
        let home = super::home()?;
        let path = child(&places(&home)?.profile, &name)?;
        if fixture() {
            return fs::write(home.join("opened-file.txt"), format!("disk\t{name}")).map_err(|e| e.to_string());
        }
        let explorer = folder("SystemRoot")?.join("explorer.exe");
        std::process::Command::new(explorer).arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Lab {
        _root: tempfile::TempDir,
        home: PathBuf,
        p: Places,
        now: SystemTime,
    }
    fn lab() -> Lab {
        let root = tempfile::tempdir().unwrap();
        // 一時フォルダーの途中に短い名前やリンクがあっても、確かめの場所はふつうの道にする
        let base = root.path().canonicalize().unwrap();
        let p = Places { system: base.join("c"), program_data: base.join("pd"), local: base.join("local"), profile: base.join("me") };
        let home = base.join("home");
        fs::create_dir_all(&home).unwrap();
        Lab { _root: root, home, p, now: SystemTime::now() }
    }
    fn put(l: &Lab, path: PathBuf, bytes: usize, days: u64) -> PathBuf {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, vec![0u8; bytes]).unwrap();
        fs::File::options().write(true).open(&path).unwrap().set_modified(l.now - Duration::from_secs(days * DAY + 60)).unwrap();
        path
    }
    fn dag(l: &Lab) -> PathBuf {
        l.p.system.join("NiceHash/NiceHash QuickMiner/dagcache")
    }

    #[test]
    fn only_old_files_of_the_four_kinds_are_removed() {
        let l = lab();
        let down = l.p.program_data.join("NVIDIA Corporation/Downloader");
        let hex = "772c02f95116cf8e45fbd36539eafbf5";
        let gone = [
            put(&l, dag(&l).join("0a"), 10, 31),
            put(&l, down.join(hex).join("610.88.exe"), 20, 31),
            put(&l, l.p.local.join("CrashDumps/a.DMP"), 30, 15),
            put(&l, l.p.local.join("Temp/x.tmp"), 40, 8),
        ];
        let kept = [
            put(&l, dag(&l).join("new"), 1, 29),
            put(&l, dag(&l).join("sub/deep"), 1, 99),
            put(&l, dag(&l).parent().unwrap().join("nhqm.conf"), 1, 999),
            put(&l, down.join(hex).join("status.json"), 1, 99),
            put(&l, down.join("config/setup.exe"), 1, 99),
            put(&l, down.join("status.json"), 1, 99),
            put(&l, l.p.local.join("CrashDumps/new.dmp"), 1, 13),
            put(&l, l.p.local.join("CrashDumps/note.txt"), 1, 99),
            put(&l, l.p.local.join("Temp/new.tmp"), 1, 6),
            put(&l, l.p.local.join("Temp/kgrun-1/old"), 1, 99),
            put(&l, l.p.profile.join("CHROMARCH/Source.zip"), 1, 999),
        ];
        assert_eq!(kinds(&l.p, l.now).iter().map(|k| (k.files, k.bytes)).collect::<Vec<_>>(), [(1, 10), (1, 20), (1, 30), (1, 40)]);
        let log = sweep(&l.p, l.now, u64::MAX, false);
        assert_eq!(log.iter().map(|r| (r.files, r.bytes, r.failed)).collect::<Vec<_>>(), [(1, 10, 0), (1, 20, 0), (1, 30, 0), (1, 40, 0)]);
        assert!(gone.iter().all(|p| !p.exists()));
        assert!(kept.iter().all(|p| p.exists()), "{:?}", kept.iter().filter(|p| !p.exists()).collect::<Vec<_>>());
    }
    fn tag(l: &Lab, dir: &Path, days: u64) -> PathBuf {
        let path = put(l, dir.join("CACHEDIR.TAG"), 0, days);
        fs::write(&path, [CACHE_TAG, b"\n# cargo"].concat()).unwrap();
        fs::File::options().write(true).open(&path).unwrap().set_modified(l.now - Duration::from_secs(days * DAY + 60)).unwrap();
        path
    }
    // ビルドの中間物：印のあるフォルダーを、中身がすべて3時間より前のときだけ丸ごと消す
    #[test]
    fn old_build_folders_are_removed_whole_only_when_nothing_inside_is_fresh() {
        let l = lab();
        let temp = l.p.local.join("Temp");
        let (top, nested) = (temp.join("a-target"), temp.join("work/target"));
        tag(&l, &top, 3);
        put(&l, top.join("debug/deps/x.rlib"), 100, 2);
        tag(&l, &nested, 9);
        put(&l, nested.join("release/app.exe"), 50, 9);
        let source = put(&l, temp.join("work/src/main.rs"), 7, 9);
        // 残す物：中に新しい物がある・印がない・印の中身がちがう・深すぎる・Python の実行環境・.git や node_modules の中
        let busy = temp.join("busy-target");
        tag(&l, &busy, 5);
        put(&l, busy.join("old.o"), 10, 5);
        let kept = [
            put(&l, busy.join("debug/new.o"), 10, 0),
            put(&l, temp.join("plain/old.bin"), 10, 99),
            put(&l, temp.join("fake/CACHEDIR.TAG"), 10, 99),
            put(&l, temp.join("fake/old.bin"), 10, 99),
            tag(&l, &temp.join("1/2/3/4/5/deep"), 99),
            tag(&l, &temp.join("w/node_modules/target"), 99),
            tag(&l, &temp.join("w/.git/target"), 99),
            tag(&l, &temp.join("venv"), 99),
            put(&l, temp.join("venv/pyvenv.cfg"), 1, 99),
            source,
        ];
        let tags = 2 * (CACHE_TAG.len() as u64 + 8);
        assert_eq!(kinds(&l.p, l.now).iter().map(|k| (k.name, k.files, k.bytes)).collect::<Vec<_>>(), [("古いビルドの中間物", 4, 150 + tags)]);
        let log = sweep(&l.p, l.now, u64::MAX, true);
        assert_eq!(log.iter().map(|r| (r.files, r.bytes, r.failed)).collect::<Vec<_>>(), [(4, 150 + tags, 0)]);
        assert!(!top.exists() && !nested.exists());
        assert!(kept.iter().all(|p| p.exists()), "{:?}", kept.iter().filter(|p| !p.exists()).collect::<Vec<_>>());
    }
    // 3時間を境にし、深い場所（作業フォルダーの apps/x/src-tauri/target など）も見つける
    #[test]
    fn build_folders_go_after_three_hours_even_when_deep() {
        let l = lab();
        let temp = l.p.local.join("Temp");
        let aged = |dir: &str, minutes: u64| {
            let dir = temp.join(dir);
            let file = tag(&l, &dir, 0);
            fs::File::options().write(true).open(file).unwrap().set_modified(l.now - Duration::from_secs(minutes * 60)).unwrap();
            dir
        };
        let gone = [aged("i/vt/versions-now", 181), aged("i/apps/x/src-tauri/target", 181)];
        let kept = [aged("j/target", 179), aged("a/b/c/d/e/target", 999)];
        assert_eq!(sweep(&l.p, l.now, u64::MAX, true).iter().map(|r| (r.files, r.failed)).collect::<Vec<_>>(), [(2, 0)]);
        assert!(gone.iter().all(|p| !p.exists()) && kept.iter().all(|p| p.exists()));
        assert!(temp.join("i/apps/x/src-tauri").exists());
        assert_eq!(fs::read_dir(temp.join("i/vt")).unwrap().count(), 0);
    }
    // 中のプログラムが動いているフォルダーは、一部も消さない
    #[cfg(windows)]
    #[test]
    fn a_build_folder_in_use_is_left_untouched() {
        let l = lab();
        let dir = l.p.local.join("Temp/t");
        tag(&l, &dir, 3);
        let other = put(&l, dir.join("a.o"), 10, 3);
        let exe = dir.join("debug/run.exe");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::copy(PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/ping.exe"), &exe).unwrap();
        fs::File::options().write(true).open(&exe).unwrap().set_modified(l.now - Duration::from_secs(DAY)).unwrap();
        let mut child = std::process::Command::new(&exe).args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let log = sweep(&l.p, l.now, u64::MAX, true);
        let untouched = other.exists() && exe.exists() && dir.join("CACHEDIR.TAG").exists();
        child.kill().unwrap();
        child.wait().unwrap();
        assert_eq!(log.iter().map(|r| (r.files, r.failed)).collect::<Vec<_>>(), [(0, 1)]);
        assert!(untouched);
    }
    // 調べたあとに新しい物ができたフォルダーは、消さない
    #[test]
    fn a_build_folder_that_turned_fresh_is_kept() {
        let l = lab();
        let dir = l.p.local.join("Temp/t");
        tag(&l, &dir, 3);
        let old = put(&l, dir.join("a"), 10, 3);
        let items = candidates(&l.p, l.now);
        assert_eq!(items.len(), 1);
        let fresh = put(&l, dir.join("b"), 10, 0);
        assert!(!remove(&items[0], l.now));
        assert!(old.exists() && fresh.exists());
        fs::remove_file(fresh).unwrap();
        assert!(remove(&items[0], l.now) && !dir.exists());
    }
    #[test]
    fn stops_when_enough_is_freed_oldest_first() {
        let l = lab();
        let [young, old, mid] = [("y", 31), ("o", 90), ("m", 60)].map(|(n, d)| put(&l, dag(&l).join(n), 100, d));
        let log = sweep(&l.p, l.now, 150, true);
        assert_eq!((log[0].files, log[0].bytes, log.len()), (2, 200, 1));
        assert!(!old.exists() && !mid.exists() && young.exists());
    }
    #[test]
    fn upkeep_acts_only_below_the_target_when_enabled_and_readable() {
        let l = lab();
        let file = put(&l, dag(&l).join("0a"), 10, 31);
        let run = |free: u64| upkeep(&l.home, &l.p, free, l.now);
        run(50 * GB).unwrap();
        assert!(file.exists(), "目標ちょうどは消さない");
        save(&l.home, "disk.json", &Setting { target: 50, auto: false }).unwrap();
        run(GB).unwrap();
        assert!(file.exists(), "自動が切");
        for broken in ["{ 壊れた", r#"{"target":0,"auto":true}"#, r#"{"target":50}"#] {
            fs::write(l.home.join("disk.json"), broken).unwrap();
            assert!(run(GB).is_err() && file.exists(), "{broken}");
            let s = state_in(&l.home, &l.p, (GB, 100 * GB), l.now);
            assert!(!s.auto && !s.issue.is_empty());
        }
        assert!(log_in(&l.home).is_empty());
        fs::remove_file(l.home.join("disk.json")).unwrap();
        run(50 * GB - 1).unwrap();
        assert!(!file.exists());
        let log = log_in(&l.home);
        assert_eq!((log.len(), log[0].bytes, log[0].auto), (1, 10, true));
        run(GB).unwrap();
        assert_eq!(log_in(&l.home).len(), 1, "消した物がない回は記録しない");
    }
    #[test]
    fn log_keeps_the_newest_records() {
        let l = lab();
        for i in 0..LOG_MAX as u64 + 5 {
            remember(&l.home, vec![Record { at: i, auto: true, name: "x".into(), files: 1, bytes: 1, failed: 0 }]).unwrap();
        }
        let s = state_in(&l.home, &l.p, (GB, GB), l.now);
        assert_eq!((s.log.len(), s.log[0].at), (LOG_MAX, LOG_MAX as u64 + 4));
    }
    #[test]
    fn levels_follow_the_target() {
        assert_eq!([50, 49, 20, 19].map(|f| level(f * GB, 50)), ["ok", "low", "low", "critical"]);
    }
    #[test]
    fn big_folders_are_listed_but_only_direct_children_open() {
        let l = lab();
        put(&l, l.p.profile.join("a/x/1"), 300, 1);
        put(&l, l.p.profile.join("b/1"), 500, 1);
        put(&l, l.p.profile.join("small/1"), 5, 1);
        put(&l, l.p.profile.join("AppData/1"), 900, 1);
        put(&l, l.p.profile.join("OneDrive - x/1"), 900, 1);
        assert_eq!(big_in(&l.p.profile, 100).into_iter().map(|b| (b.name, b.bytes)).collect::<Vec<_>>(), [("b".to_string(), 500), ("a".to_string(), 300)]);
        assert!(child(&l.p.profile, "a").is_ok());
        for bad in ["", ".", "..", "a/x", "a\\x", "C:", "AppData", "none"] {
            assert!(child(&l.p.profile, bad).is_err(), "{bad}");
        }
    }
    // リンクの先は、消さない・数えない・開かない（Windows ではジャンクション）
    #[test]
    fn links_are_not_followed() {
        let l = lab();
        let real = put(&l, l.p.profile.join("real/keep"), 700, 99);
        let link = |at: PathBuf| {
            fs::create_dir_all(at.parent().unwrap()).unwrap();
            #[cfg(unix)]
            std::os::unix::fs::symlink(real.parent().unwrap(), &at).unwrap();
            #[cfg(windows)]
            {
                let plain = |p: &Path| p.to_string_lossy().trim_start_matches(r"\\?\").replace('/', "\\");
                let ok = std::process::Command::new("cmd").args(["/c", "mklink", "/J", &plain(&at), &plain(real.parent().unwrap())]).output().unwrap().status.success();
                assert!(ok, "ジャンクションを作れません");
            }
        };
        link(dag(&l));
        link(l.p.local.join("Temp"));
        link(l.p.profile.join("linked"));
        // 印のあるフォルダーそのもの・その中にリンクがあるときも、丸ごと消さない
        let caches = l.p.program_data.join("caches");
        tag(&l, &caches.join("inside"), 9);
        link(caches.join("inside/linked"));
        link(caches.join("whole"));
        let mut found = vec![];
        old_caches(&caches, &Rule { name: "x", dir: caches.clone(), age: DAY, pick: Pick::Caches }, l.now, CACHE_DEPTH, &mut found);
        assert!(found.is_empty());
        assert!(candidates(&l.p, l.now).is_empty());
        assert!(sweep(&l.p, l.now, u64::MAX, true).is_empty());
        assert!(real.exists());
        assert_eq!(big_in(&l.p.profile, 1).len(), 1);
        assert!(child(&l.p.profile, "linked").is_err());
    }
}

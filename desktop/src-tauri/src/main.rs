#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
};
#[derive(Serialize)]
struct Task {
    docs: Vec<String>,
    key: String,
    project: String,
    title: String,
    parent: String,
    state: u32,
    followup: bool,
    agent: String,
    model: String,
    effort: String,
    note: String,
    pinned: bool,
    due: String,
    submitted: String,
    condition: String,
    improvement: bool,
    named: i32,
    linked: u32,
    folders: Vec<String>,
    proposal: String,
}
#[derive(Serialize)]
struct Link {
    source: String,
    target: String,
    direction: String,
    label: String,
    phase: String,
}
#[derive(Serialize, Default)]
struct Space {
    projects: Vec<String>,
    tasks: Vec<Task>,
    links: Vec<Link>,
}
fn home() -> Result<PathBuf, String> {
    std::env::var_os("LOCALAPPDATA")
        .map(|v| PathBuf::from(v).join("RustAIWorkspace"))
        .ok_or("作業フォルダーが見つかりません".into())
}
fn phase(s: &str) -> i32 {
    ["Plan", "Do", "Check", "Act"]
        .iter()
        .position(|p| *p == s)
        .map_or(-1, |v| v as i32)
}
fn named(s: &str) -> i32 {
    s.split_once(['｜', '|'])
        .and_then(|(p, _)| {
            ["計画", "実行", "チェック", "改善"]
                .iter()
                .position(|n| *n == p.trim())
        })
        .map_or(-1, |v| v as i32)
}
fn decode(s: &str) -> String {
    s.replace("%09", "\t")
        .replace("%0A", "\n")
        .replace("%0D", "\r")
        .replace("%25", "%")
}
fn segment(s: &str) -> bool {
    !s.is_empty() && s.len() < 65 && s.bytes().all(|b| b.is_ascii_digit() || b == b'-')
}
fn parse(text: &str) -> Result<Space, String> {
    let mut s = Space::default();
    let mut membership = HashMap::<String, u32>::new();
    for (i, line) in text.lines().enumerate() {
        let f: Vec<_> = line
            .trim_start_matches('\u{feff}')
            .split('\t')
            .map(decode)
            .collect();
        let val = |n: usize| f.get(n).cloned().unwrap_or_default();
        match f[0].as_str() {
            "P" => s.projects.push(val(1)),
            "T" => {
                if f.len() < 11 {
                    return Err(format!("{}行目のタスクを読み取れません", i + 1));
                }
                let title = val(2);
                let tag = named(&title);
                let mut key = val(20);
                if key.is_empty() {
                    key = format!("old-{i}");
                }
                s.tasks.push(Task {
                    docs: vec![val(8), val(9), val(10)],
                    key,
                    project: val(1),
                    title,
                    parent: val(21),
                    state: val(4).parse().map_err(|_| "作業状態が不明です")?,
                    followup: false,
                    agent: if val(3) == "1" {
                        "Claude Code"
                    } else {
                        "Codex"
                    }
                    .into(),
                    model: val(13),
                    effort: val(15),
                    note: val(16),
                    pinned: val(11) == "1",
                    due: val(5),
                    submitted: val(19),
                    folders: vec![val(12)],
                    condition: String::new(),
                    improvement: false,
                    named: tag,
                    linked: 0,
                    proposal: String::new(),
                });
            }
            "S" => {
                let key = val(8);
                if let Some(t) = s
                    .tasks
                    .iter_mut()
                    .rev()
                    .find(|t| key.is_empty() || t.key == key)
                {
                    t.folders.push(val(5));
                }
            }
            // 改善提案から作ったタスクの目印（提案元と題）
            "PK" => {
                if let Some(t) = s.tasks.last_mut() {
                    t.proposal = val(1)
                }
            }
            "KG" | "CC" => {
                if let Some(t) = s.tasks.last_mut() {
                    if f[0] == "CC" {
                        t.condition = val(1)
                    } else {
                        t.improvement = !val(1).is_empty()
                    }
                }
            }
            "PL" => {
                let target = val(1);
                let source = val(2);
                let dst = phase(&val(8));
                let view = val(3);
                let src = if view.starts_with("do/") {
                    1
                } else {
                    phase(view.rsplit('/').next().unwrap_or(""))
                };
                for (k, p) in [(&source, src), (&target, dst)] {
                    if !k.is_empty() && p >= 0 {
                        *membership.entry(k.clone()).or_default() |= 1 << p;
                    }
                }
                s.links.push(Link {
                    source,
                    target,
                    direction: val(7),
                    label: val(6),
                    phase: val(8),
                });
            }
            _ => {}
        }
    }
    for t in &mut s.tasks {
        t.linked = membership.get(&t.key).copied().unwrap_or(0);
    }
    Ok(s)
}
// 版の行（ホーム）に出す値。組み立てのときに build.rs が埋める。空は「取れなかった」
#[tauri::command]
fn build_info() -> serde_json::Value {
    serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "time": env!("KAGARI_BUILD_TIME").parse::<u64>().unwrap_or(0),
        "commit": env!("KAGARI_BUILD_COMMIT"),
        "dirty": env!("KAGARI_BUILD_DIRTY"),
    })
}#[tauri::command]
fn kpi_records() -> Result<Vec<String>, String> {
    let mut records = Vec::new();
    let entries = match fs::read_dir(home()?.join("kpi-history")) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(records),
        Err(e) => return Err(e.to_string()),
    };
    for entry in entries {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().and_then(|s| s.to_str()) == Some("json") {
            records.push(fs::read_to_string(path).map_err(|e| e.to_string())?);
        }
    }
    Ok(records)
}
#[tauri::command]
fn week_plan(project: String, monday: String) -> Result<Option<String>, String> {
    let file=week_file(&project,&monday)?;
    match fs::read_to_string(file) {
        Ok(xml)=>Ok(Some(xml)),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),Err(e)=>Err(e.to_string())
    }
}
fn week_file(project:&str,monday:&str)->Result<PathBuf,String>{
    use sha2::{Digest, Sha256};
    let bytes = monday.as_bytes();
    if bytes.len() != 10
        || !bytes.iter().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                *b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
    {
        return Err("日付を確認してください".into());
    }
    let scope = if project.is_empty() {
        "portfolio".to_string()
    } else {
        let path = if let Some(unc) = project.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{unc}")
        } else {
            project.strip_prefix(r"\\?\").unwrap_or(&project).to_owned()
        };
        format!(
            "{:X}",
            Sha256::digest(path.trim_end_matches('\\').to_uppercase().as_bytes())
        )
    };
    let file = home()?
        .join("cycle-plans")
        .join(scope)
        .join(format!("week-{monday}.xml"));
    Ok(file)
}
#[tauri::command]
fn workspace() -> Result<Space, String> {
    // 取り込めなくても一覧は出す（届いた物は受け箱に残り、次の読み直しでもう一度試す）
    let _ = kagari_core::desktop_ops::collect_inbox();
    match fs::read_to_string(home()?.join("workspace.tsv")) {
        Ok(v) => {
            let mut space=parse(&v)?;
            if space.tasks.iter().any(|t|t.key.starts_with("old-")){
                kagari_core::desktop_ops::migrate_task_ids()?;
                space=parse(&fs::read_to_string(home()?.join("workspace.tsv")).map_err(|e|e.to_string())?)?;
            }
            for task in &mut space.tasks {
                task.followup = kagari_core::desktop_ops::awaiting_followup(task.state as usize, &task.folders);
            }
            Ok(space)
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Space::default()),
        Err(e) => Err(e.to_string()),
    }
}
// いちばん新しい依頼の様子（一覧の札・見出しの数・詳細の途中経過）。自動の読み直しが決まった間隔で呼ぶ。
// 先に受け箱（回答からの分割登録など）を取り込む。届いていなければ台帳は書き換えない（番号のない旧版の形の移し替えもしない）。完了のタスクは見ない。
// stamp は台帳の更新時刻。変わっていたら、画面が台帳を読み直す。
#[derive(Serialize)]
struct Glance { key: String, run: String, kind: &'static str, started: u64, last: u64 }
#[derive(Serialize)]
struct Glances { stamp: u64, runs: Vec<Glance> }
#[tauri::command]
async fn run_glances() -> Result<Glances, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _ = kagari_core::desktop_ops::collect_inbox();
        let path = home()?.join("workspace.tsv");
        let text = match fs::read_to_string(&path) {
            Ok(v) => v,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Glances { stamp: 0, runs: vec![] }),
            Err(e) => return Err(e.to_string()),
        };
        let stamp = fs::metadata(&path).and_then(|m| m.modified()).ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        let runs = parse(&text)?.tasks.into_iter().filter(|t| t.state != 3).filter_map(|t| {
            let keys: Vec<String> = t.folders.into_iter().filter(|s| segment(s)).collect();
            kagari_core::desktop_ops::run_glance(&keys).map(|g| Glance { key: t.key, run: g.run, kind: g.kind, started: g.started, last: g.last })
        }).collect();
        Ok(Glances { stamp, runs })
    }).await.map_err(|e| e.to_string())?
}
// 回答の本文（一覧の札「あなたの回答待ち」の見分け用）。runs は run_glances が返した「フォルダー/回」。形の合わない名前と、回答のない回は飛ばす。読むだけ。
#[derive(Serialize)]
struct RunReply { run: String, text: String }
fn run_replies_in(base: &Path, runs: Vec<String>) -> Vec<RunReply> {
    runs.into_iter().filter_map(|run| {
        let (folder, stamp) = run.split_once('/')?;
        if !segment(folder) || !segment(stamp) { return None; }
        let text = message(&base.join(folder).join(stamp), "reply");
        (!text.is_empty()).then_some(RunReply { run, text })
    }).collect()
}
#[tauri::command]
async fn run_replies(runs: Vec<String>) -> Result<Vec<RunReply>, String> {
    off_screen(move || Ok(run_replies_in(&home()?.join("history"), runs))).await
}
// コマンドの承認（Issue #29）。タスクに付いた履歴のフォルダーのうち、実行中の回が待っている承認を返す。読むだけ。
#[derive(Serialize)]
struct PendingApproval { key: String, summary: String }
fn task_folders(key: &str) -> Result<Vec<String>, String> {
    let text = match fs::read_to_string(home()?.join("workspace.tsv")) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err("タスクが見つかりません".into()),
        Err(e) => return Err(e.to_string()),
    };
    let task = parse(&text)?.tasks.into_iter().find(|t| t.key == key).ok_or("タスクが見つかりません。一覧を更新してください")?;
    Ok(task.folders.into_iter().filter(|s| segment(s)).collect())
}
#[tauri::command]
async fn approvals(key: String) -> Result<Vec<PendingApproval>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let keys = task_folders(&key)?;
        Ok(kagari_core::desktop_ops::approvals(&keys).into_iter().map(|p| PendingApproval { key: p.key, summary: p.summary }).collect())
    }).await.map_err(|e| e.to_string())?
}
// 答えは「今回だけ許可」（allow=true）か「拒否」だけ。approval・summary は画面が見せていた承認と文で、ちがえば送らない。
#[tauri::command]
async fn answer_approval(window: tauri::WebviewWindow, key: String, approval: String, summary: String, allow: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let keys = task_folders(&key)?;
        kagari_core::desktop_ops::answer_approval(&keys, &approval, &summary, allow)
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
fn move_task(child:String,parent:Option<String>,expected:String)->Result<(),String>{
    kagari_core::desktop_ops::move_task(&child,parent.as_deref(),&expected)
}
// タスクのプロジェクトを変える（expected は画面が見ていたプロジェクト。ちがえば断る）。
#[tauri::command]
fn set_task_project(key:String,project:String,expected:String)->Result<(),String>{
    kagari_core::desktop_ops::set_project(&key,&project,&expected)
}
// 状態を変える（expected は画面が見ていた状態。ちがえば断る）。
#[tauri::command]
fn set_task_state(key:String,state:usize,expected:usize)->Result<(),String>{
    kagari_core::desktop_ops::set_status(&key,state,expected)
}
// タスクの編集（名前・期限・完了条件）。field は title・due・condition。expected は画面が見ていた値で、ちがえば断る。
#[tauri::command]
fn edit_task(key:String,field:String,value:String,expected:String)->Result<(),String>{
    kagari_core::desktop_ops::edit_task(&key,&field,&value,&expected)
}
#[tauri::command]
fn pin_task(key:String,pinned:bool,expected:bool)->Result<(),String>{
    kagari_core::desktop_ops::set_pin(&key,pinned,expected)
}
// まだ送っていない依頼本文（下書き）を保存する。AI には送らない。seen は画面が見ていた下書き。
#[tauri::command]
fn save_draft(key:String,body:String,seen:String)->Result<(),String>{
    kagari_core::desktop_ops::save_draft(&key,&body,&seen)
}
// プロジェクトの登録：フォルダーを選ぶ窓を出す（やめたら null）。登録はしない（register_project が行う）。
// 検証のとき（KAGARI_OPEN_FIXTURE）は窓を出さず、保存フォルダーの picked-folder.txt の中身を選んだ物にする（なければ、やめた扱い）。
#[tauri::command]
async fn pick_project_folder(window: tauri::WebviewWindow)->Result<Option<String>,String>{
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    if std::env::var_os("KAGARI_OPEN_FIXTURE").is_some() {
        return Ok(fs::read_to_string(home()?.join("picked-folder.txt")).ok().map(|v|v.trim().to_owned()));
    }
    let owner=window.hwnd().map_err(|e|e.to_string())?.0 as isize;
    tauri::async_runtime::spawn_blocking(move||kagari_core::desktop_ops::choose_folder(owner)).await.map_err(|e|e.to_string())
}
// 返すのは［登録した場所, 新しく足したか］。すでに登録してあれば何も書かない。
#[tauri::command]
fn register_project(window: tauri::WebviewWindow, folder:String)->Result<(String,bool),String>{
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    kagari_core::desktop_ops::register_project(&folder)
}
// タスクを削除する（台帳の行だけ。会話の履歴のフォルダーは残す）。@ai のスレッドとの結びも外す。
// 結びの記録が読めないときは、消してから結びが残らないように、先に断る。
#[tauri::command]
fn delete_task(window: tauri::WebviewWindow, key:String, expected:String)->Result<(),String>{
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    let links=ai_place::read_links()?;
    kagari_core::desktop_ops::delete_task(&key,&expected)?;
    if links.contains_key(&key){
        ai_place::write_links(&ai_place::forget(ai_place::read_links()?,&key)).map_err(|e|format!("タスクは削除しました。@ai との結びを外せませんでした：{e}"))?;
    }
    Ok(())
}
fn read(dir: &Path, name: &str, limit: u64) -> String {
    let mut b = vec![];
    if let Ok(f) = fs::File::open(dir.join(name)) {
        if f.take(limit).read_to_end(&mut b).is_ok() {
            return String::from_utf8_lossy(&b).into_owned();
        }
    }
    String::new()
}
fn message(dir: &Path, stem: &str) -> String {
    let n = format!("{stem}.md");
    if dir.join(&n).exists() {
        read(dir, &n, 1024 * 1024)
    } else {
        read(dir, &format!("{stem}.txt"), 1024 * 1024)
    }
}
#[derive(Serialize)]
struct Turn {
    work_note: String,
    result_note: String,
    outputs: Vec<String>,
    session: String,
    key: String,
    group: String,
    stamp: String,
    request: String,
    reply: String,
    failed: bool,
    // この回を実行した AI とモデル（回の記録 meta.txt から。例：Codex / CLIの既定）。タスクの今の担当とはちがうことがある。
    agent: String,
}
// 回の記録の1行（「日時　AI / モデル」）から、AI とモデルの所だけを取る。日時のない古い形は、そのまま。
fn run_agent(meta: &str) -> String {
    let m = meta.lines().next().unwrap_or("").trim();
    m.split_once('\u{3000}').map_or(m, |(_, rest)| rest).trim().chars().take(80).collect()
}
#[derive(Serialize)]
struct CheckReport {
    agent: String,
    body: String,
    has_error: bool,
    source: String,
}
// ファイルをたくさん読む・外のプログラムを待つコマンドは、画面のスレッドで動かさない（窓が「応答なし」になる）。
// async の付かないコマンドは画面のスレッドで動くので、重いものは async にして、中身をここへ渡す。
async fn off_screen<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn latest_check(key: String, source: Option<String>) -> Result<Option<CheckReport>, String> {
    off_screen(move || check_of(key, source)).await
}
fn check_of(key: String, source: Option<String>) -> Result<Option<CheckReport>, String> {
    if key.len() != 32 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(None);
    }
    let entries = match fs::read_dir(home()?.join("checks").join(key)) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut latest = None;
    for entry in entries {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(segment)
            && path.join("meta.txt").is_file()
            && source
                .as_ref()
                .is_none_or(|v| read(&path, "source-run.txt", 180).trim() == v)
            && latest.as_ref().is_none_or(|old| &path > old)
        {
            latest = Some(path)
        }
    }
    Ok(latest.map(|dir| {
        let error = read(&dir, "error.txt", 65536);
        CheckReport {
            agent: read(&dir, "meta.txt", 120).trim().to_owned(),
            has_error: !error.is_empty(),
            body: if error.is_empty() {
                message(&dir, "reply")
            } else {
                error
            },
            source: read(&dir, "source-run.txt", 180).trim().to_owned(),
        }
    }))
}
#[tauri::command]
async fn history(key: String) -> Result<Vec<Turn>, String> {
    off_screen(move || history_of(key)).await
}
fn history_of(key: String) -> Result<Vec<Turn>, String> {
    let task = workspace()?
        .tasks
        .into_iter()
        .find(|t| t.key == key)
        .ok_or("タスクが見つかりません")?;
    task_history(task, true)
}
#[derive(Serialize)]
struct SearchHit { source: String, task: String, run: String, kind: String, snippet: String }
#[tauri::command]
async fn search_records(query: String) -> Result<Vec<SearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let q=query.trim().to_lowercase(); let mut hits=Vec::new();
        if q.is_empty(){return Ok(hits)}
        let space=workspace()?;
        let files=global_files::catalog(&space)?;
        for task in space.tasks {
            let key=task.key.clone();
            let project=Path::new(&task.project).file_name().and_then(|s|s.to_str()).unwrap_or("");
            for (kind,value) in [("プロジェクト",project),("タスク",task.title.as_str()),("受入条件",task.condition.as_str()),("次の作業",task.note.as_str()),("担当",task.agent.as_str()),("期限",task.due.as_str()),("状態",["未着手","作業中","確認待ち","完了"].get(task.state as usize).copied().unwrap_or(""))] {
                if value.to_lowercase().contains(&q){hits.push(SearchHit{source:String::new(),task:key.clone(),run:String::new(),kind:kind.into(),snippet:value.into()})}
            }
            for turn in task_history(task, false)? {
                for(kind,value) in [("リクエスト",turn.request.as_str()),("セッション",turn.session.as_str()),("結果",turn.reply.as_str())]{
                    if value.to_lowercase().contains(&q){
                        let line=value.lines().find(|l|l.to_lowercase().contains(&q)).unwrap_or(value);
                        hits.push(SearchHit{source:String::new(),task:key.clone(),run:turn.key.clone(),kind:kind.into(),snippet:line.chars().take(150).collect()});
                    }
                }
            }
        }
        global_files::search(files,&q,&mut hits);
        Ok(hits)
    }).await.map_err(|e|e.to_string())?
}
fn task_history(task: Task, summaries: bool) -> Result<Vec<Turn>, String> {
    let base = home()?.join("history");
    let mut turns = vec![];
    let mut folders = HashSet::new();
    for folder in task.folders.into_iter().filter(|s| segment(s)) {
        if !folders.insert(folder.clone()) {
            continue;
        }
        let dir = base.join(&folder);
        if !dir.is_dir() {
            continue;
        }
        let mut runs: Vec<_> = fs::read_dir(&dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .filter(|e| {
                segment(&e.file_name().to_string_lossy()) && e.path().join("meta.txt").is_file()
            })
            .collect();
        runs.sort_by_key(|p| p.file_name());
        let mut roots = HashMap::<String, String>::new();
        let mut threads = HashMap::<String, String>::new();
        for run in runs {
            let dir = run.path();
            let stamp = run.file_name().to_string_lossy().into_owned();
            let key = format!("{folder}/{stamp}");
            let explicit = read(&dir, "request-group.id", 200);
            let retry = read(&dir, "request.id", 200);
            let parent = if explicit.trim().is_empty() && retry.trim() != key {
                retry.trim()
            } else {
                explicit.trim()
            };
            let sid = ["session-id.txt", "codex-child.txt", "codex-target.txt"]
                .iter()
                .map(|n| read(&dir, n, 200))
                .find(|s| !s.trim().is_empty())
                .unwrap_or_default();
            let group = if parent.is_empty() {
                threads
                    .get(sid.trim())
                    .cloned()
                    .unwrap_or_else(|| key.clone())
            } else {
                roots
                    .get(parent)
                    .cloned()
                    .unwrap_or_else(|| parent.to_string())
            };
            roots.insert(key.clone(), group.clone());
            if !sid.trim().is_empty() {
                threads.insert(sid.trim().into(), group.clone());
            }
            let reply = message(&dir, "reply");
            let materials:serde_json::Value=if summaries {serde_json::from_str(read(&dir,"task-materials.json",262144).trim_start_matches('\u{feff}')).unwrap_or_default()}else{serde_json::Value::Null};
            turns.push(Turn {
                outputs: materials["outputs"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned).collect(),
                work_note:materials["log"].as_str().unwrap_or_default().chars().take(1200).collect(),
                result_note:materials["result"].as_str().unwrap_or_default().chars().take(1200).collect(),
                group: { let assigned=read(&dir,"conversation-group.id",512); if assigned.trim().is_empty(){group}else{assigned.trim().to_owned()} },
                key,
                stamp,
                session: sid.trim().to_string(),
                request: message(&dir, "request"),
                failed: reply.is_empty() && dir.join("error.txt").is_file(),
                agent: run_agent(&read(&dir, "meta.txt", 240)),
                reply: if reply.is_empty() {
                    read(&dir, "error.txt", 65536)
                } else {
                    reply
                },
            });
        }
    }
    turns.sort_by(|a, b| a.stamp.cmp(&b.stamp));
    Ok(turns)
}
mod tools_view;
mod culture;
mod run_review;

#[tauri::command]
fn attachment(key: String, run: String, file: String) -> Result<tauri::ipc::Response, String> {
    let (folder, stamp) = run
        .split_once('/')
        .filter(|(f, r)| segment(f) && segment(r))
        .ok_or("履歴IDが不正です")?;
    let (number, ext) = file.rsplit_once('.').ok_or("添付名が不正です")?;
    if number.is_empty()
        || !number.bytes().all(|v| v.is_ascii_digit())
        || !matches!(ext, "png" | "jpg" | "webp" | "gif")
    {
        return Err("添付名が不正です".into());
    }
    let owns = workspace()?
        .tasks
        .into_iter()
        .any(|t| t.key == key && t.folders.iter().any(|v| v == folder));
    if !owns {
        return Err("対象の履歴がありません".into());
    }
    let root = home()?
        .join("history")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let expected = root.join(folder).join(stamp).join("images").join(file);
    let path = expected.canonicalize().map_err(|e| e.to_string())?;
    if path != expected {
        return Err("添付の場所を確認してください".into());
    }
    let mut bytes = vec![];
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(48 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 48 * 1024 * 1024 {
        return Err("添付は大きすぎます".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}
fn reply_dir(token: &str) -> Result<PathBuf, String> {
    if token.len() != 32 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("返信IDが不正です".into());
    }
    Ok(home()?.join("desktop-replies").join(token))
}
#[derive(serde::Deserialize)]
struct Picture {
    ext: String,
    data: String,
}
// 送るときは AI の CLI の版を確かめる（外のプログラムを待つ）ので、画面のスレッドでは動かさない。
#[tauri::command]
async fn submit_reply(
    token: String,
    key: String,
    expected: String,
    body: String,
    pictures: Vec<Picture>,
    draft: Option<String>,
    agent: Option<usize>,
    model: Option<String>,
    effort: Option<String>,
) -> Result<(), String> {
    off_screen(move || send_reply(token, key, expected, body, pictures, draft, agent, model, effort)).await
}
#[allow(clippy::too_many_arguments)]
fn send_reply(
    token: String,
    key: String,
    expected: String,
    body: String,
    pictures: Vec<Picture>,
    draft: Option<String>,
    agent: Option<usize>,
    model: Option<String>,
    effort: Option<String>,
) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let task = workspace()?
        .tasks
        .into_iter()
        .find(|t| t.key == key && !key.starts_with("old-"))
        .ok_or("対象がありません")?;
    if task.submitted != expected {
        return Err("タスクが更新されています。更新してください".into());
    }
    if body.trim().is_empty() && pictures.is_empty() {
        return Err("返信が空です".into());
    }
    let dir = reply_dir(&token)?;
    let io = |e: std::io::Error| e.to_string();
    fs::create_dir_all(dir.parent().unwrap()).map_err(io)?;
    fs::create_dir(&dir).map_err(io)?;
    let prepare = || -> Result<(), String> {
        fs::write(dir.join("task"), &key).map_err(io)?;
        fs::write(dir.join("expected"), &expected).map_err(io)?;
        fs::write(dir.join("body"), &body).map_err(io)?;
        for (i, p) in pictures.iter().enumerate() {
            if !matches!(p.ext.as_str(), "png" | "jpg" | "gif" | "webp") {
                return Err("画像形式を確認してください".into());
            }
            fs::write(
                dir.join(format!("image-{i:05}.{}", p.ext)),
                STANDARD.decode(&p.data).map_err(|e| e.to_string())?,
            )
            .map_err(io)?;
        }
        let mut images=Vec::new();
        for i in 0..pictures.len(){ images.push(dir.join(format!("image-{i:05}.{}",pictures[i].ext))); }
        // 画面で選んだ AI・モデル・エフォート（空は既定）。AI の指定がなければ、タスクに記録されたまま。エフォートの指定がなければ、エフォートだけ記録のまま。
        let choice=agent.map(|a|(a,model.as_deref().unwrap_or(""),effort.as_deref()));
        kagari_core::desktop_ops::reply(&key,&expected,draft.as_deref().unwrap_or(""),&body,images,choice)?;
        fs::write(dir.join("result"),"ok").map_err(io)?;
        Ok(())
    };
    let result = prepare();
    if result.is_err() {
        let _ = fs::remove_dir_all(dir);
    }
    result
}
#[tauri::command]
fn reply_receipt(token: String) -> Result<String, String> {
    match fs::read_to_string(reply_dir(&token)?.join("result")) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}
fn companion() -> Result<PathBuf, String> {
    Ok(std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("KAGARI.Feeds.exe"))
}
fn main() {
    // Scheduled jobs, notifications and existing command-line integrations keep their entry point.
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if matches!(args.first().and_then(|v| v.to_str()),Some("--jobs-patrol"|"--news-patrol"|"--news-receive")) {
        // Existing scheduled collection jobs have no interactive window.
        let code=companion().ok().and_then(|p|Command::new(p).args(&args).status().ok()).and_then(|s|s.code()).unwrap_or(1);
        std::process::exit(code);
    }
    tools_view::put_activation(args.iter().filter_map(|v|v.to_str()).collect());
    use tauri::Manager;
    // Keep an isolated UI test from activating the user's running instance.
    // Only opt in for a synthetic workspace and a separate WebView profile.
    let mut context = tauri::generate_context!();
    let isolated = ["KAGARI_OPEN_FIXTURE", "KAGARI_AI_FIXTURE", "KAGARI_REPLY_FIXTURE"]
        .iter().all(|key| std::env::var(*key).as_deref() == Ok("1"))
        && std::env::var_os("LOCALAPPDATA").is_some_and(|dir| {
            let local = PathBuf::from(dir);
            local.is_absolute() && local.ends_with("local")
                && local.join("RustAIWorkspace/.isolated-ui-test").is_file()
        })
        && std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")
            .is_some_and(|dir| Path::new(&dir).is_absolute());
    if isolated {
        context.config_mut().identifier.push_str(".fixture");
    }
    disk::start();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            tools_view::put_activation(argv.iter().skip(1).map(String::as_str).collect());
            use tauri::Emitter; let _=app.emit("activate-task",());
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .on_window_event(|window,event|{if window.label()=="main" && matches!(event,tauri::WindowEvent::CloseRequested{..}|tauri::WindowEvent::Destroyed){model_pane::release();browser::release()}})
        .invoke_handler(tauri::generate_handler![
            workspace,build_info,run_glances,run_replies,approvals,answer_approval,move_task,set_task_project,set_task_state,delete_task,edit_task,pin_task,save_draft,pick_project_folder,register_project,
            week_plan,
            kpi_records,
            submit_reply,
            choices::agent_choices,choices::recommend_choice,
            reply_receipt,
            history,
            search_records,
            global_files::locate_source,
            latest_check,
            run_review::inspect_run,
            run_review::save_review,
            run_review::move_conversation,
            browser::browser_open,browser::browser_bounds,browser::browser_act,browser::browser_leave,browser::browser_close,browser::browser_outside,
            model_pane::model_bounds,tools_view::feed_action,tools_view::take_activation,tools_view::tool_records,tools_view::guard_task,tools_view::create_task,tools_view::attach_task,
            usage::usage_limits,
            chromarch::open_chromarch,disk::disk_state,disk::disk_setting,disk::disk_watch,disk::disk_clean,disk::disk_big,disk::disk_open,
            proposals::proposal_facts,proposals::propose_task,materials::task_materials,materials::material_candidates,materials::material_text,materials::material_open,materials::open_cad,
            ai_place::open_ai,ai_place::ai_counts,ai_place::ai_threads,ai_place::ai_messages,ai_place::ai_links,ai_place::ai_link,ai_place::ai_unlink,ai_place::ai_check,ai_place::ai_post,ai_place::ai_read,ai_place::ai_template,ai_place::ai_note_rest,ai_place::ai_ask,
            document_map::document_map,tools_view::save_period,tools_view::task_files,tools_view::start_shell,tools_view::project_graph,tools_view::project_document,tools_view::save_graph,
            attachment
        ])
        .run(context)
        .expect("KAGARI startup");
}

mod ai_place;
mod browser;
mod choices;
mod proposals;
mod usage;
mod chromarch;
mod disk;
mod materials;
mod global_files;
mod document_map;
mod model_pane;

#[test]
fn run_replies_reads_only_answered_runs_by_valid_name() {
    let root = tempfile::tempdir().unwrap();
    for (run, file) in [("100-01/1", "reply.md"), ("100-01/2", "reply.txt"), ("100-01/3", "error.txt")] {
        fs::create_dir_all(root.path().join(run)).unwrap();
        fs::write(root.path().join(run).join(file), run).unwrap();
    }
    let ask = ["100-01/1", "100-01/2", "100-01/3", "100-01/9", "100-01", "../100-01/1", "100-01/../100-01/1"].map(String::from).to_vec();
    let got: Vec<_> = run_replies_in(root.path(), ask).into_iter().map(|r| (r.run, r.text)).collect();
    assert_eq!(got, [("100-01/1".into(), "100-01/1".into()), ("100-01/2".into(), "100-01/2".into())]);
}

#[test]
#[ignore = "Run in an isolated LOCALAPPDATA with KAGARI_FOLLOWUP_TEST set to that directory"]
fn followup_workspace_matches_counts() {
    let root = home().unwrap();
    assert_eq!(root.parent().unwrap(), Path::new(&std::env::var_os("KAGARI_FOLLOWUP_TEST").unwrap()));
    fs::create_dir(&root).unwrap(); // never reuse an existing workspace
    let mut data = String::from("P\tkagari\n");
    for (i, (title, state)) in [
        ("未着手", "0"), ("回答受領", "0"), ("別セッション", "0"),
        ("最新がエラー", "0"), ("作業中", "1"), ("確認待ち", "2"), ("完了", "3"),
    ].iter().enumerate() {
        let key = format!("{:032x}", i+1);
        let folder = (i+1).to_string();
        let mut row = vec![""; 22];
        row[..5].copy_from_slice(&["T","kagari",title,"0",state]);
        row[12] = &folder;
        row[20] = &key;
        data.push_str(&format!("{}\n",row.join("\t")));
        if i == 2 { data.push_str(&format!("S\t0\tother\tbranch\t\t88\t\t\t{key}\n")); }
    }
    let ledger = root.join("workspace.tsv");
    fs::write(&ledger, &data).unwrap();
    let run = |folder: &str, id: &str, error: bool| {
        let dir = root.join("history").join(folder).join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("meta.txt"), "test").unwrap();
        fs::write(dir.join("reply.md"), "ok").unwrap();
        if error { fs::write(dir.join("error.txt"), "failed").unwrap(); }
    };
    for key in ["2","88","4","5","6","7"] { run(key,"10",false); }
    run("4","20",true);
    let check = |expected: [usize;5]| {
        let before = fs::read(&ledger).unwrap();
        let space = workspace().unwrap();
        assert_eq!(fs::read(&ledger).unwrap(), before);
        let mut counts = [0usize;5];
        for t in &space.tasks { counts[if t.followup {4} else {t.state as usize}] += 1; }
        assert_eq!(counts, expected);
        assert_eq!(counts, kagari_core::desktop_ops::proposal_facts("kagari").unwrap().counts);
        // proposal_facts can append progress history. The stored states must stay unchanged.
        assert_eq!(space.tasks.iter().map(|t| t.state).collect::<Vec<_>>(), [0,0,0,0,1,2,3]);
        space
    };
    let space = check([2,1,1,1,2]);
    assert_eq!(space.tasks.iter().map(|t|t.followup).collect::<Vec<_>>(),[false,true,true,false,false,false,false]);
    fs::write(root.join("display.json"),serde_json::to_vec_pretty(&space).unwrap()).unwrap();
    run("3","30",true);
    check([3,1,1,1,1]);
    run("3","40",false);
    check([2,1,1,1,2]);
}

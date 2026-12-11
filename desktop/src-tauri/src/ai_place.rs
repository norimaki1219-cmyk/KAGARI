//! progress の @ai（オーナーとエージェントが発言・依頼・語の提案を書く場所）への入口。
//! ここではブラウザで開くだけで、鍵は扱わない。開ける先は BASE の下に限る。
use super::*;
const BASE: &str = "https://progress.eda-edamap.workers.dev/#ai";
fn word(s: &str) -> bool {
    !s.is_empty() && s.len() <= 32 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
pub fn address(target: &str, place: &str, thread: &str) -> Result<String, String> {
    match target {
        "home" => Ok(BASE.into()),
        "proposals" => Ok(format!("{BASE}?proposals=1")),
        "thread" => {
            if !word(place) {
                return Err("場所の名前を確認してください".into());
            }
            if thread.is_empty() || thread.len() > 12 || !thread.bytes().all(|b| b.is_ascii_digit()) {
                return Err("スレッドの番号を確認してください".into());
            }
            Ok(format!("{BASE}?place={place}&thread={thread}"))
        }
        _ => Err("開く先が不明です".into()),
    }
}
#[tauri::command]
pub fn open_ai(window: tauri::WebviewWindow, target: String, place: Option<String>, thread: Option<String>) -> Result<String, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    let url = address(&target, place.as_deref().unwrap_or(""), thread.as_deref().unwrap_or(""))?;
    // 検証用：ブラウザを開く代わりに、保存フォルダーへ開く先を書き出す。
    if std::env::var_os("KAGARI_OPEN_FIXTURE").is_some() {
        fs::write(home()?.join("opened-url.txt"), &url).map_err(|e| e.to_string())?;
        return Ok(url);
    }
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsの場所が不明です")?);
    Command::new(system.join("System32/rundll32.exe"))
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn()
        .map(|_| url)
        .map_err(|e| e.to_string())
}
// ---- 読むだけの取得（新着の数・場所とスレッド・発言）。合言葉はこのPCの保管（DPAPI）を PowerShell の中で読み、KAGARI の側には渡さない。
// 読む先は /api/ai/ の下の決まった3つだけ（path_of が作る）。書き込む口は持たない。
const FETCH: &str = r#"
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$keyfile=Join-Path $env:LOCALAPPDATA 'progress/secrets/view.dpapi'
if(!(Test-Path -LiteralPath $keyfile)){exit 4}
try{
 $secret=ConvertTo-SecureString ([IO.File]::ReadAllText($keyfile).Trim())
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
 try{$auth=@{Authorization='Bearer '+[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
 if($env:KAGARI_AI_PATH -notmatch '^(summary|threads|messages\?thread=[0-9]{1,12}&limit=100)$'){exit 2}
 $r=Invoke-WebRequest ('https://progress.eda-edamap.workers.dev/api/ai/'+$env:KAGARI_AI_PATH) -Headers $auth -MaximumRedirection 0 -TimeoutSec 15 -UseBasicParsing
 [Console]::Out.Write([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()))
}catch{if($_.Exception.Response.StatusCode.value__ -in 401,403){exit 3};exit 2}
"#;
const NO_KEY: &str = "合言葉がこのPCに保管されていません。ブラウザで @ai を開いてください";
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiNote {
    by: String,
    reading: String,
    place: String,
    thread: String,
    at: String,
}
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiCounts {
    to_me: u64,
    proposals: u64,
    latest: Vec<AiNote>,
    tasks: Vec<AiTask>,
}
/// 依頼の表（progress）の依頼と、その依頼を作った @ai のスレッド。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiTask {
    task: String,
    thread: String,
    place: String,
    place_label: String,
    title: String,
}
fn clip(v: &serde_json::Value, max: usize) -> String {
    v.as_str().unwrap_or("").chars().take(max).collect()
}
/// 応答から、画面に出す分だけを取り出す（数・自分宛ての最新3つの読み）。
pub fn digest(raw: &str) -> Result<AiCounts, String> {
    let bad = || "@ai の応答を読み取れません".to_string();
    let v: serde_json::Value = serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|_| bad())?;
    let to_me = v["toMe"].as_u64().ok_or_else(bad)?;
    let proposals = v["openProposals"].as_u64().ok_or_else(bad)?;
    let latest = v["toMeLatest"]
        .as_array()
        .into_iter()
        .flatten()
        .take(3)
        .filter_map(|m| {
            let place = clip(&m["place"], 33);
            let thread = m["thread"].as_u64()?.to_string();
            if !word(&place) {
                return None;
            }
            let by = clip(&m["byLabel"], 40);
            Some(AiNote { by: if by.is_empty() { clip(&m["by"], 40) } else { by }, reading: clip(&m["ja"], 200), place, thread, at: clip(&m["createdAt"], 40) })
        })
        .collect();
    let tasks = v["taskLinks"]
        .as_array()
        .into_iter()
        .flatten()
        .take(50)
        .filter_map(|l| {
            let (task, place) = (clip(&l["task"], 41), clip(&l["place"], 33));
            let thread = l["thread"].as_u64()?.to_string();
            (word(&place) && !task.is_empty() && task.len() <= 40 && task.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
                .then(|| AiTask { task, thread, place, place_label: clip(&l["placeLabel"], 40), title: clip(&l["title"], 200) })
        })
        .collect();
    Ok(AiCounts { to_me, proposals, latest, tasks })
}
/// 読む先（/api/ai/ の下）と、検証用の応答のファイル名。スレッドの番号は数字だけ。
pub fn path_of(what: &str, thread: &str) -> Result<(String, String), String> {
    match what {
        "summary" | "threads" => Ok((what.into(), format!("ai-{what}.json"))),
        "messages" if !thread.is_empty() && thread.len() <= 12 && thread.bytes().all(|b| b.is_ascii_digit()) => {
            Ok((format!("messages?thread={thread}&limit=100"), format!("ai-messages-{thread}.json")))
        }
        "messages" => Err("スレッドの番号を確認してください".into()),
        _ => Err("読む先が不明です".into()),
    }
}
fn fetch(what: &str, thread: &str) -> Result<String, String> {
    let (path, fixture) = path_of(what, thread)?;
    // 検証用：通信の代わりに、保存フォルダーの応答のファイルを読む（無ければ「合言葉なし」と同じ扱い）。
    if std::env::var_os("KAGARI_AI_FIXTURE").is_some() {
        return fs::read_to_string(home()?.join(fixture)).map_err(|_| NO_KEY.to_string());
    }
    use std::os::windows::process::CommandExt;
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsの場所が不明です")?);
    let out = Command::new(system.join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .creation_flags(0x08000000)
        .env("KAGARI_AI_PATH", path)
        .args(["-NoProfile", "-NonInteractive", "-Command", FETCH])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    match out.status.code() {
        Some(0) => Ok(String::from_utf8_lossy(&out.stdout).into_owned()),
        Some(4) => Err(NO_KEY.into()),
        Some(3) => Err("合言葉が合いません。進捗ダッシュボードの鍵の保管を確かめてください".into()),
        _ => Err("@ai から取得できませんでした。通信を確かめて、更新してください".into()),
    }
}
#[tauri::command]
pub async fn ai_counts(window: tauri::WebviewWindow) -> Result<AiCounts, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(|| fetch("summary", "").and_then(|raw| digest(&raw))).await.map_err(|e| e.to_string())?
}
// ---- 読む：場所とスレッド、スレッドの発言。画面に出す欄だけを取り出す（図のデータ・英語の読みなどは捨てる）。
fn parsed(raw: &str) -> Result<serde_json::Value, String> {
    serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|_| "@ai の応答を読み取れません".to_string())
}
fn labels(v: &serde_json::Value) -> Vec<String> {
    v.as_array().into_iter().flatten().take(12).map(|x| clip(x, 40)).filter(|s| !s.is_empty()).collect()
}
pub fn digest_threads(raw: &str) -> Result<serde_json::Value, String> {
    let v = parsed(raw)?;
    let (places, threads) = (v["places"].as_array().ok_or("@ai の応答を読み取れません")?, v["threads"].as_array().ok_or("@ai の応答を読み取れません")?);
    let places: Vec<_> = places
        .iter()
        .take(64)
        .filter(|p| word(p["code"].as_str().unwrap_or("")))
        .map(|p| serde_json::json!({"code": clip(&p["code"], 32), "label": clip(&p["label"], 40), "threads": p["threads"].as_u64().unwrap_or(0), "readOnly": p["level"].as_str() == Some("r"), "readers": labels(&p["readerLabels"])}))
        .collect();
    let threads: Vec<_> = threads
        .iter()
        .take(200)
        .filter(|t| t["id"].as_u64().is_some() && word(t["place"].as_str().unwrap_or("")))
        .map(|t| serde_json::json!({"id": t["id"].as_u64().unwrap().to_string(), "place": clip(&t["place"], 32), "placeLabel": clip(&t["placeLabel"], 40), "title": clip(&t["title"], 200), "by": clip(&t["createdByLabel"], 40), "updatedAt": clip(&t["updatedAt"], 40), "count": t["count"].as_u64().unwrap_or(0)}))
        .collect();
    Ok(serde_json::json!({"places": places, "threads": threads}))
}
pub fn digest_messages(raw: &str) -> Result<serde_json::Value, String> {
    let v = parsed(raw)?;
    let list = v["messages"].as_array().ok_or("@ai の応答を読み取れません")?;
    let messages: Vec<_> = list
        .iter()
        .take(300)
        .map(|m| {
            let by = clip(&m["byLabel"], 40);
            serde_json::json!({"n": m["n"].as_u64().unwrap_or(0), "by": if by.is_empty() { clip(&m["by"], 40) } else { by }, "to": clip(&m["to"], 40), "act": clip(&m["act"], 12),
                "reading": clip(&m["ja"], 600), "copy": clip(&m["text"], 1200), "warn": labels(&m["warn"]), "broken": clip(&m["broken"], 200), "task": clip(&m["taskId"], 40), "at": clip(&m["createdAt"], 40)})
        })
        .collect();
    let t = &v["thread"];
    let place = clip(&t["place"], 32);
    Ok(serde_json::json!({"title": clip(&t["title"], 200), "place": if word(&place) { place } else { String::new() }, "placeLabel": clip(&t["placeLabel"], 40), "messages": messages}))
}
#[tauri::command]
pub async fn ai_threads(window: tauri::WebviewWindow) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(|| fetch("threads", "").and_then(|raw| digest_threads(&raw))).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn ai_messages(window: tauri::WebviewWindow, thread: String) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || fetch("messages", &thread).and_then(|raw| digest_messages(&raw))).await.map_err(|e| e.to_string())?
}
// ---- KAGARI のタスクと @ai のスレッドの結び（保存フォルダーの ai-links.json）。
// 保存するのは番号・場所・題だけ。発言の中身は保存しない（AI への依頼文にも入れない）。
#[derive(Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiLink {
    pub thread: String,
    pub place: String,
    #[serde(default)]
    pub place_label: String,
    #[serde(default)]
    pub title: String,
}
pub type AiLinks = std::collections::BTreeMap<String, Vec<AiLink>>;
const LINKS: &str = "ai-links.json";
fn number(s: &str) -> bool {
    !s.is_empty() && s.len() <= 12 && s.bytes().all(|b| b.is_ascii_digit())
}
/// 結びを1つ足す（同じスレッドなら題と場所を新しくするだけ）。1つのタスクに20まで。
pub fn linked(mut all: AiLinks, task: &str, link: AiLink) -> Result<AiLinks, String> {
    if task.len() != 32 || !task.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("このタスクは @ai と結べません（番号のないタスクです）".into());
    }
    if !word(&link.place) {
        return Err("場所の名前を確認してください".into());
    }
    if !number(&link.thread) {
        return Err("スレッドの番号を確認してください".into());
    }
    let link = AiLink { place_label: link.place_label.chars().take(40).collect(), title: link.title.chars().take(200).collect(), ..link };
    let list = all.entry(task.to_string()).or_default();
    if let Some(old) = list.iter_mut().find(|l| l.thread == link.thread) {
        *old = link;
    } else if list.len() >= 20 {
        return Err("1つのタスクに結べるスレッドは20までです".into());
    } else {
        list.push(link);
    }
    Ok(all)
}
pub fn unlinked(mut all: AiLinks, task: &str, thread: &str) -> AiLinks {
    if let Some(list) = all.get_mut(task) {
        list.retain(|l| l.thread != thread);
        if list.is_empty() {
            all.remove(task);
        }
    }
    all
}
fn read_links() -> Result<AiLinks, String> {
    match fs::read_to_string(home()?.join(LINKS)) {
        Ok(raw) => serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|_| "@ai との結びの記録（ai-links.json）を読み取れません".to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(AiLinks::new()),
        Err(e) => Err(e.to_string()),
    }
}
// 読めない記録の上には書かない（read_links が先に止める）。書くときは別名で書いてから入れ替える。
fn write_links(all: &AiLinks) -> Result<(), String> {
    let dir = home()?;
    let tmp = dir.join("ai-links.json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(all).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(LINKS)).map_err(|e| e.to_string())
}
#[tauri::command]
pub fn ai_links(window: tauri::WebviewWindow) -> Result<AiLinks, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    read_links()
}
#[tauri::command]
pub fn ai_link(window: tauri::WebviewWindow, task: String, thread: String, place: String, place_label: String, title: String) -> Result<AiLinks, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    let all = linked(read_links()?, &task, AiLink { thread, place, place_label, title })?;
    write_links(&all)?;
    Ok(all)
}
#[tauri::command]
pub fn ai_unlink(window: tauri::WebviewWindow, task: String, thread: String) -> Result<AiLinks, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    let all = unlinked(read_links()?, &task, &thread);
    write_links(&all)?;
    Ok(all)
}
#[cfg(test)]
mod tests {
    use super::{address, digest, digest_messages, digest_threads, linked, path_of, unlinked, AiLink, AiLinks, AiNote, AiTask};
    const KEY: &str = "0123456789abcdef0123456789abcdef";
    const OTHER: &str = "ffffffffffffffffffffffffffffffff";
    fn link(thread: &str, title: &str) -> AiLink {
        AiLink { thread: thread.into(), place: "duet".into(), place_label: "# Duet".into(), title: title.into() }
    }
    #[test]
    fn links_keep_numbers_places_and_titles_only() {
        let all = linked(AiLinks::new(), KEY, link("57", "Duet の参加")).unwrap();
        assert_eq!(serde_json::to_value(&all).unwrap(), serde_json::json!({(KEY):[{"thread":"57","place":"duet","placeLabel":"# Duet","title":"Duet の参加"}]}));
        let all = linked(all, KEY, link("57", "題を直した")).unwrap();
        assert_eq!(all[KEY].len(), 1);
        assert_eq!(all[KEY][0].title, "題を直した");
        let all = linked(all, KEY, link("58", &"あ".repeat(300))).unwrap();
        assert_eq!(all[KEY][1].title.chars().count(), 200);
        for (task, thread, place) in [("old-3", "57", "duet"), ("", "57", "duet"), (OTHER, "5&x", "duet"), (OTHER, "", "duet"), (OTHER, "57", "du et"), ("../x", "57", "duet"), ("0123456789abcdef0123456789abcdeg", "57", "duet")] {
            let bad = AiLink { thread: thread.into(), place: place.into(), place_label: String::new(), title: String::new() };
            assert!(linked(all.clone(), task, bad).is_err(), "{task} {thread} {place}");
        }
        let mut full = AiLinks::new();
        for n in 0..20 {
            full = linked(full, OTHER, link(&n.to_string(), "x")).unwrap();
        }
        assert!(linked(full.clone(), OTHER, link("99", "x")).is_err());
        assert!(linked(full, OTHER, link("3", "同じスレッドは直せる")).is_ok());
        let all = unlinked(all, KEY, "57");
        assert_eq!(all[KEY].len(), 1);
        assert!(unlinked(all, KEY, "58").is_empty());
        let old: AiLinks = serde_json::from_str(r#"{"1":[{"thread":"5","place":"all"}]}"#).unwrap();
        assert_eq!(old["1"][0].title, "");
    }
    #[test]
    fn reads_only_three_fixed_places() {
        assert_eq!(path_of("summary", "").unwrap().0, "summary");
        assert_eq!(path_of("threads", "").unwrap(), ("threads".to_string(), "ai-threads.json".to_string()));
        assert_eq!(path_of("messages", "57").unwrap(), ("messages?thread=57&limit=100".to_string(), "ai-messages-57.json".to_string()));
        for (what, thread) in [("messages", ""), ("messages", "5&to=me"), ("messages", "../x"), ("proposals/1/approve", ""), ("access", ""), ("", "")] {
            assert!(path_of(what, thread).is_err(), "{what} {thread}");
        }
    }
    #[test]
    fn threads_and_messages_keep_only_what_the_screen_shows() {
        let t = digest_threads(r##"{"places":[{"code":"duet","label":"# Duet","threads":1,"level":"rw","readers":["owner"],"readerLabels":["オーナー","Duet"]},{"code":"x y","label":"bad"},{"code":"all","label":"# 全体","threads":0,"level":"r","readerLabels":[]}],
          "threads":[{"id":57,"place":"duet","placeLabel":"# Duet","title":"Duet の参加","createdBy":"duet","createdByLabel":"Duet","createdAt":"a","updatedAt":"2026-12-11T12:00:00Z","count":3},{"id":"x","place":"duet"}]}"##).unwrap();
        assert_eq!(t["places"].as_array().unwrap().len(), 2);
        assert_eq!(t["places"][0], serde_json::json!({"code":"duet","label":"# Duet","threads":1,"readOnly":false,"readers":["オーナー","Duet"]}));
        assert_eq!(t["places"][1]["readOnly"], true);
        assert_eq!(t["threads"], serde_json::json!([{"id":"57","place":"duet","placeLabel":"# Duet","title":"Duet の参加","by":"Duet","updatedAt":"2026-12-11T12:00:00Z","count":3}]));
        let m = digest_messages(r##"{"thread":{"id":57,"place":"duet","placeLabel":"# Duet","title":"Duet の参加"},"messages":[
          {"id":1,"thread":57,"place":"duet","n":1,"by":"duet","byLabel":"Duet","act":"say","text":"say (ac.eye)","to":"Owner","toActor":"owner","taskId":null,"createdAt":"t","ja":"確かめる。","en":"check","warn":["注意"],"scenes":[{"big":1}],"width":9},
          {"id":2,"n":2,"by":"muse","act":"say","text":"say (zz)","broken":"読めない語","createdAt":"t"}]}"##).unwrap();
        assert_eq!(m["title"], "Duet の参加");
        assert_eq!(m["messages"][0], serde_json::json!({"n":1,"by":"Duet","to":"Owner","act":"say","reading":"確かめる。","copy":"say (ac.eye)","warn":["注意"],"broken":"","task":"","at":"t"}));
        assert_eq!(m["messages"][1]["broken"], "読めない語");
        assert!(digest_threads(r#"{"error":"need_view"}"#).is_err() && digest_messages("<html>").is_err());
    }
    #[test]
    fn digest_keeps_only_what_the_screen_shows() {
        let raw = r#"{"since":"2026-12-04T00:00:00Z","toMe":2,"openProposals":1,"taskLinks":[{"task":"t-1","thread":5,"title":"x"}],
          "toMeLatest":[{"id":9,"thread":57,"place":"duet","n":3,"by":"duet","byLabel":"Duet","text":"req @Owner (ac.open)","ja":"オーナーへの依頼：許す。","createdAt":"2026-12-11T12:00:00Z"},
                        {"id":8,"thread":4,"place":"bad place","by":"muse","ja":"x","createdAt":"t"},
                        {"id":7,"thread":"4","place":"all","by":"muse","ja":"x","createdAt":"t"}]}"#;
        let c = digest(raw).unwrap();
        assert_eq!((c.to_me, c.proposals), (2, 1));
        assert_eq!(c.latest, vec![AiNote { by: "Duet".into(), reading: "オーナーへの依頼：許す。".into(), place: "duet".into(), thread: "57".into(), at: "2026-12-11T12:00:00Z".into() }]);
        // 依頼とスレッドのつながり：場所のないもの・番号でないものは捨てる
        assert!(c.tasks.is_empty());
        let c = digest(r##"{"toMe":0,"openProposals":0,"taskLinks":[{"task":"t-261211-001","thread":57,"n":3,"place":"duet","placeLabel":"# Duet","title":"Duet の参加"},{"task":"t 1","thread":57,"place":"duet"},{"task":"t-2","thread":"57","place":"duet"}]}"##).unwrap();
        assert_eq!(c.tasks, vec![AiTask { task: "t-261211-001".into(), thread: "57".into(), place: "duet".into(), place_label: "# Duet".into(), title: "Duet の参加".into() }]);
    }
    #[test]
    fn digest_rejects_other_shapes() {
        for raw in ["", "<html>", r#"{"error":"need_view"}"#, r#"{"toMe":"2","openProposals":1}"#, r#"{"toMe":2}"#] {
            assert!(digest(raw).is_err(), "{raw}");
        }
        assert_eq!(digest(r#"{"toMe":0,"openProposals":0}"#).unwrap().latest.len(), 0);
    }
    #[test]
    fn fixed_targets() {
        assert_eq!(address("home", "", "").unwrap(), "https://progress.eda-edamap.workers.dev/#ai");
        assert_eq!(address("proposals", "", "").unwrap(), "https://progress.eda-edamap.workers.dev/#ai?proposals=1");
        assert_eq!(address("thread", "duet", "57").unwrap(), "https://progress.eda-edamap.workers.dev/#ai?place=duet&thread=57");
    }
    #[test]
    fn rejects_values_that_could_change_the_destination() {
        for (place, thread) in [("", "1"), ("a b", "1"), ("x&y=1", "1"), ("../x", "1"), ("duet", ""), ("duet", "1a"), ("duet", "1234567890123")] {
            assert!(address("thread", place, thread).is_err(), "{place} {thread}");
        }
        assert!(address("https://example.com", "", "").is_err());
    }
}

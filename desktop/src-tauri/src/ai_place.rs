//! progress の @ai（オーナーとエージェントが発言・依頼・語の提案を書く場所）への入口。
//! ここではブラウザで開くだけで、鍵は扱わない。開ける先は BASE の下に限る。
use super::*;
#[path = "ai_send.rs"]
mod ai_send;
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
// 読む先は /api/ai/ の下の決まった3つだけ（path_of が作る）。書くほうは下の「書く」（検査と発言だけ）。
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
    /// 発言の id（読んだ印を付けるときに送る番号。無い・数字でない応答は空＝「読んだ」を出さない）
    id: String,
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
    /// 自分宛てで、まだ読んだ印のない発言の数（7日の区切りはない）。赤い数はこれと proposals の合計（2026-12-16 オーナー決定）。
    unread: u64,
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
/// 発言の読みと写しは切らない。主張ごとの根拠（［試して確かめた・100%］［未確認］など）は文の後ろに付くので、途中で切ると根拠だけが消える。
/// 長さは @ai の側で決まっている（写しは 2000 文字まで）。
fn full(v: &serde_json::Value) -> String {
    v.as_str().unwrap_or("").to_string()
}
/// 応答から、画面に出す分だけを取り出す（数・自分宛ての最新3つの読み）。
pub fn digest(raw: &str) -> Result<AiCounts, String> {
    let bad = || "@ai の応答を読み取れません".to_string();
    let v: serde_json::Value = serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|_| bad())?;
    let to_me = v["toMe"].as_u64().ok_or_else(bad)?;
    let unread = v["unread"].as_u64().ok_or_else(bad)?;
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
            Some(AiNote { id: m["id"].as_u64().map(|n| n.to_string()).unwrap_or_default(), by: if by.is_empty() { clip(&m["by"], 40) } else { by }, reading: full(&m["ja"]), place, thread, at: clip(&m["createdAt"], 40) })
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
    Ok(AiCounts { to_me, unread, proposals, latest, tasks })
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
/// 依頼の宛先にできるエージェント（@ai の応答の readers の写し → 写しの @名前）。オーナー（KAGARI が書くときの自分）は入れない。
const AGENTS: &[(&str, &str)] = &[("claude_code", "Claude"), ("muse", "Muse"), ("dots", "Dots"), ("duet", "Duet")];
fn agents_of(readers: &serde_json::Value) -> Vec<&'static str> {
    readers.as_array().into_iter().flatten().filter_map(|a| AGENTS.iter().find(|(code, _)| a.as_str() == Some(code)).map(|(_, name)| *name)).collect()
}
pub fn digest_threads(raw: &str) -> Result<serde_json::Value, String> {
    let v = parsed(raw)?;
    let (places, threads) = (v["places"].as_array().ok_or("@ai の応答を読み取れません")?, v["threads"].as_array().ok_or("@ai の応答を読み取れません")?);
    let places: Vec<_> = places
        .iter()
        .take(64)
        .filter(|p| word(p["code"].as_str().unwrap_or("")))
        .map(|p| serde_json::json!({"code": clip(&p["code"], 32), "label": clip(&p["label"], 40), "threads": p["threads"].as_u64().unwrap_or(0), "readOnly": p["level"].as_str() == Some("r"), "readers": labels(&p["readerLabels"]), "agents": agents_of(&p["readers"])}))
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
                "reading": full(&m["ja"]), "copy": full(&m["text"]), "warn": labels(&m["warn"]), "broken": clip(&m["broken"], 200), "task": clip(&m["taskId"], 40), "at": clip(&m["createdAt"], 40)})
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
// ---- 書く：写しを検査して日本語の読みを確かめてから、今あるスレッドへ（または、タスクから新しいスレッドで）送る。
// 送る先は /api/ai/check（保存しない）と /api/ai/messages（発言）、依頼に付ける画像の /api/ai/images（上げる・付かなかった分を消す）、読んだ印の /api/ai/mentions/read（自分の未読の発言の id だけ）だけ。提案を認める/断る・場所の権限を変える・依頼の表を直す口は持たない。
// 合言葉で送るので、発言はオーナーの名前になる。送るのは画面の「この読みで送る」を押したときだけで、
// ai_post は検査をやり直し、画面に見せた読みと同じときだけ送る（読みを見ていない写しは送らない）。
// 検査するのは送る本文そのもの（写し・スレッドか場所と題・画像）。返った照合の値を付けて送るので、確かめてから送るまでに
// 依頼の状態・読める相手などが変わっていれば、@ai の側が保存せずに断る（progress の公開 Issue #129。2026-12-29 オーナー決定）。
const SEND: &str = r#"
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$keyfile=Join-Path $env:LOCALAPPDATA 'progress/secrets/view.dpapi'
if(!(Test-Path -LiteralPath $keyfile)){exit 4}
if($env:KAGARI_AI_PATH -notmatch '^(check|messages|mentions/read)$'){exit 2}
try{
 $secret=ConvertTo-SecureString ([IO.File]::ReadAllText($keyfile).Trim())
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
 try{$auth=@{Authorization='Bearer '+[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
 $body=[Text.Encoding]::UTF8.GetBytes($env:KAGARI_AI_BODY)
 $r=Invoke-WebRequest ('https://progress.eda-edamap.workers.dev/api/ai/'+$env:KAGARI_AI_PATH) -Method Post -Body $body -ContentType 'application/json; charset=utf-8' -Headers $auth -MaximumRedirection 0 -TimeoutSec 20 -UseBasicParsing
 [Console]::Out.Write([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()))
}catch{
 $res=$_.Exception.Response
 if(!$res){exit 2}
 $code=$res.StatusCode.value__
 if($code -eq 401){exit 3}
 if($code -lt 400 -or $code -ge 500){exit 2}
 try{
  $stream=$res.GetResponseStream();try{$stream.Position=0}catch{}
  [Console]::Out.Write((New-Object IO.StreamReader($stream,[Text.Encoding]::UTF8)).ReadToEnd())
 }catch{}
 exit 5
}
"#;
/// 写しは 1〜2000文字。頭の「#番号」を省いた写しには #1 を付ける（番号は @ai の側が付け直す）。
fn copy_of(text: &str) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("写しを入れてください".into());
    }
    let numbered = if text.starts_with('#') { text.to_string() } else { format!("#1 {text}") };
    if numbered.chars().count() > 2000 {
        return Err("写しは 2000文字までです".into());
    }
    Ok(numbered)
}
/// 送る本文（JSON）。スレッドは番号だけ。
pub fn body_of(what: &str, thread: &str, text: &str) -> Result<String, String> {
    let numbered = copy_of(text)?;
    let text = numbered.as_str();
    match what {
        "check" => Ok(serde_json::json!({ "text": text }).to_string()),
        "messages" if number(thread) => Ok(serde_json::json!({ "thread": thread.parse::<u64>().map_err(|_| "スレッドの番号を確認してください")?, "text": text }).to_string()),
        "messages" => Err("スレッドの番号を確認してください".into()),
        _ => Err("送る先が不明です".into()),
    }
}
// ---- 新しいスレッドで依頼する（改善の依頼 L15）。送る本文は { place, title, text } で、thread を付けない＝@ai の側で新しいスレッドができる。
/// スレッドの題：前後の空白を除いて 1〜100文字（@ai の決まり）。改行・制御文字は入れない。
pub fn thread_title(title: &str) -> Result<String, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("スレッドの題を入れてください".into());
    }
    if title.chars().any(char::is_control) {
        return Err("スレッドの題に改行・制御文字は入れられません".into());
    }
    if title.chars().count() > 100 {
        return Err("スレッドの題は 100文字までです".into());
    }
    Ok(title.to_string())
}
/// images は、先に上げた画像の番号（0〜3個）。なければ項目ごと付けない（今までの本文と同じ）。
pub fn new_thread_body(place: &str, title: &str, text: &str, images: &[u64]) -> Result<String, String> {
    if !word(place) {
        return Err("場所の名前を確認してください".into());
    }
    let title = thread_title(title)?;
    if images.len() > MAX_PICTURES {
        return Err(TOO_MANY.into());
    }
    let mut body = serde_json::json!({ "place": place, "title": title, "text": copy_of(text)? });
    if !images.is_empty() {
        body["images"] = serde_json::json!(images);
    }
    Ok(body.to_string())
}
// ---- 依頼に付ける画像（2026-12-14〜）。@ai の決まり：1つの発言に3枚・1枚 1MB・PNG／JPEG／GIF／WebP。写しには入れず、発言に付く物。
// 先に1枚ずつ上げて番号をもらい（POST /api/ai/images。本文＝画像そのまま）、発言の images に番号を入れる。
// 大きい画像を縮めるのは画面の側（送る前）。ここでは大きさと種類を確かめるだけで、合わなければ何も送らない。
pub const MAX_PICTURES: usize = 3;
pub const MAX_PICTURE_BYTES: usize = 1024 * 1024;
const TOO_MANY: &str = "依頼に付けられる画像は3枚までです。外してから送ってください";
#[derive(serde::Deserialize)]
pub struct AskPicture {
    data: String,
}
/// 中身の頭のバイトから種類を見分ける（@ai の側と同じ見分け方）。
pub fn picture_type(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}
/// 画面から来た画像（base64）を、送れる形（種類とバイト列）にする。枚数・大きさ・種類が合わなければ全体を断る。
pub fn pictures_of(list: &[AskPicture]) -> Result<Vec<(&'static str, Vec<u8>)>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    if list.len() > MAX_PICTURES {
        return Err(TOO_MANY.into());
    }
    list.iter()
        .enumerate()
        .map(|(i, p)| {
            // base64 は元の 4/3 倍。読む前に大きさで断る
            if p.data.len() > MAX_PICTURE_BYTES / 3 * 4 + 8 {
                return Err(format!("{}枚目の画像が 1MB を超えています。小さくしてから送ってください", i + 1));
            }
            let bytes = STANDARD.decode(&p.data).map_err(|_| format!("{}枚目の画像を読み取れません", i + 1))?;
            if bytes.len() > MAX_PICTURE_BYTES {
                return Err(format!("{}枚目の画像が 1MB を超えています。小さくしてから送ってください", i + 1));
            }
            let kind = picture_type(&bytes).ok_or_else(|| format!("{}枚目の画像は PNG・JPEG・GIF・WebP のどれでもありません", i + 1))?;
            Ok((kind, bytes))
        })
        .collect()
}
const PICTURE: &str = r#"
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$keyfile=Join-Path $env:LOCALAPPDATA 'progress/secrets/view.dpapi'
if(!(Test-Path -LiteralPath $keyfile)){exit 4}
$path=$env:KAGARI_AI_PATH
$up=$path -ceq 'images'
if($up){if($env:KAGARI_AI_TYPE -cnotmatch '^image/(png|jpeg|gif|webp)$' -or !(Test-Path -LiteralPath $env:KAGARI_AI_FILE -PathType Leaf)){exit 2}}
elseif($path -cnotmatch '^images/[0-9]{1,12}$'){exit 2}
try{
 $secret=ConvertTo-SecureString ([IO.File]::ReadAllText($keyfile).Trim())
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
 try{$auth=@{Authorization='Bearer '+[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
 $url='https://progress.eda-edamap.workers.dev/api/ai/'+$path
 if($up){$r=Invoke-WebRequest $url -Method Post -InFile $env:KAGARI_AI_FILE -ContentType $env:KAGARI_AI_TYPE -Headers $auth -MaximumRedirection 0 -TimeoutSec 60 -UseBasicParsing}
 else{$r=Invoke-WebRequest $url -Method Delete -Headers $auth -MaximumRedirection 0 -TimeoutSec 20 -UseBasicParsing}
 [Console]::Out.Write([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()))
}catch{
 $res=$_.Exception.Response
 if(!$res){exit 2}
 $code=$res.StatusCode.value__
 if($code -eq 401){exit 3}
 if($code -lt 400 -or $code -ge 500){exit 2}
 try{
  $stream=$res.GetResponseStream();try{$stream.Position=0}catch{}
  [Console]::Out.Write((New-Object IO.StreamReader($stream,[Text.Encoding]::UTF8)).ReadToEnd())
 }catch{}
 exit 5
}
"#;
/// 画像の口（上げる＝file あり・消す＝file なし）を1回呼ぶ。送る先は /api/ai/images と /api/ai/images/<番号> だけ。
fn picture_call(path: &str, kind: &str, file: Option<&Path>) -> Result<String, Fail> {
    use std::os::windows::process::CommandExt;
    let other = |e: String| Fail::Other(e);
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or_else(|| other("Windowsの場所が不明です".into()))?);
    let mut cmd = Command::new(system.join("System32/WindowsPowerShell/v1.0/powershell.exe"));
    cmd.creation_flags(0x08000000).env("KAGARI_AI_PATH", path).env("KAGARI_AI_TYPE", kind);
    if let Some(file) = file {
        cmd.env("KAGARI_AI_FILE", file);
    }
    let out = cmd
        .args(["-NoProfile", "-NonInteractive", "-Command", PICTURE])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .map_err(|e| other(e.to_string()))?;
    match out.status.code() {
        Some(0) => Ok(String::from_utf8_lossy(&out.stdout).into_owned()),
        Some(4) => Err(other(NO_KEY.into())),
        Some(3) => Err(other("合言葉が合いません。進捗ダッシュボードの鍵の保管を確かめてください".into())),
        Some(5) => Err(Fail::Refused(refusal(&String::from_utf8_lossy(&out.stdout)))),
        _ => Err(other("画像を送れませんでした。通信を確かめて、もう一度押してください".into())),
    }
}
/// 上げた結果の番号。
pub fn uploaded_id(raw: &str) -> Result<u64, String> {
    parsed(raw)?["id"].as_u64().filter(|n| *n > 0).ok_or_else(|| "画像を上げましたが、番号を読み取れません。もう一度押してください".to_string())
}
/// 画像を1枚上げて番号を返す。
/// 検証用：通信の代わりに ai-image.json を読む（並びなら、これまでに上げた回数の番目。足りなければ最後の物）。error のある応答は「断られた」。
/// 上げた種類と大きさは ai-sent.jsonl に書き足す（中身は書かない）。
fn upload(kind: &str, bytes: &[u8]) -> Result<u64, Fail> {
    let other = |e: String| Fail::Other(e);
    if std::env::var_os("KAGARI_AI_FIXTURE").is_some() {
        let dir = home().map_err(other)?;
        let before = fs::read_to_string(dir.join("ai-sent.jsonl")).unwrap_or_default().lines().filter(|l| l.contains(r#""path":"images""#)).count();
        fixture_log(&serde_json::json!({ "path": "images", "type": kind, "bytes": bytes.len() })).map_err(other)?;
        let raw = fs::read_to_string(dir.join("ai-image.json")).map_err(|_| other("画像を送れませんでした。通信を確かめて、もう一度押してください".into()))?;
        let v = parsed(&raw).map_err(other)?;
        let one = match v.as_array() {
            Some(list) => list.get(before.min(list.len().saturating_sub(1))).cloned().unwrap_or_default(),
            None => v,
        };
        if one.get("error").is_some() {
            return Err(Fail::Refused(refusal(&one.to_string())));
        }
        return uploaded_id(&one.to_string()).map_err(other);
    }
    let dir = tempfile::tempdir().map_err(|e| other(e.to_string()))?;
    let file = dir.path().join("picture");
    fs::write(&file, bytes).map_err(|e| other(e.to_string()))?;
    uploaded_id(&picture_call("images", kind, Some(&file))?).map_err(other)
}
/// 発言に付かなかった画像を消す（うまくいかなくても先へ進む。付かない画像は @ai の側でも1日で消える）。
fn discard(ids: &[u64]) {
    for id in ids {
        if std::env::var_os("KAGARI_AI_FIXTURE").is_some() {
            let _ = fixture_log(&serde_json::json!({ "path": format!("images/{id}"), "method": "delete" }));
        } else {
            let _ = picture_call(&format!("images/{id}"), "", None);
        }
    }
}
fn fixture_log(line: &serde_json::Value) -> Result<(), String> {
    use std::io::Write;
    let mut log = fs::OpenOptions::new().create(true).append(true).open(home()?.join("ai-sent.jsonl")).map_err(|e| e.to_string())?;
    writeln!(log, "{line}").map_err(|e| e.to_string())
}
/// 送れなかったわけ：@ai が断った（保存されていないと分かる）か、それ以外（通信など。送れたか分からない場合を含む）。
pub enum Fail {
    Refused(String),
    Other(String),
}
impl Fail {
    fn text(self) -> String {
        match self {
            Fail::Refused(s) | Fail::Other(s) => s,
        }
    }
}
/// タスクの題を th"…" の中に入れられる形にする：" は ”、改行・制御文字は空白、続く空白は1つ、160文字まで（@ai の値の決まり）。
/// 鍵らしい英数字の並びはそのまま残す（@ai の検査が断り、写しを直してから送る）。
pub fn quoted(title: &str) -> String {
    let cleaned: String = title.chars().map(|c| if c == '"' { '”' } else if c.is_control() { ' ' } else { c }).collect();
    let joined: String = cleaned.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect();
    let joined = joined.trim_end().to_string();
    if joined.is_empty() { "（題なし）".into() } else { joined }
}
/// 写しの最初の型：「〈宛先〉への依頼：〈タスクの題〉を終える」。宛先は AGENTS の名前だけ。
/// 題は種類つきの値 th.take"…"（タスク）、添える文（返信の欄の文）は訳していない文 txt"…" で「〜について」（on:）に入れる
/// （2026-12-14 の @ai の文法の改訂 G1・G9。th"…" は名前・番号・場所・コマンド用で、文を入れると @ai の検査が勧めを出す）。
/// 1つなら on:txt"…"、2〜6つなら on:(and(txt"…"; txt"…"))。
pub fn ask_template(to: &str, title: &str, note: &str) -> Result<String, String> {
    if !AGENTS.iter().any(|(_, name)| *name == to) {
        return Err("宛先を選んでください".into());
    }
    let (parts, _) = note_parts(note);
    let on = match parts.len() {
        0 => String::new(),
        1 => format!(" on:txt\"{}\"", parts[0]),
        _ => format!(" on:(and({}))", parts.iter().map(|p| format!("txt\"{p}\"")).collect::<Vec<_>>().join("; ")),
    };
    Ok(format!("req @{to} (ac.halt+fit th:th.take\"{}\"{on})", quoted(title)))
}
/// 添える文を th"…" に入れられる形に分ける：" は ”、改行・制御文字は空白、続く空白は1つ。1つ 160文字まで・6つまで（@ai の決まり）。
/// 切れ目は、後ろ半分に「。！？」か空白があればその後ろ。返すのは（分けた文、入りきらなかった文字数）。
pub fn note_parts(note: &str) -> (Vec<String>, usize) {
    const PART: usize = 160;
    const PARTS: usize = 6;
    let cleaned: String = note.chars().map(|c| if c == '"' { '”' } else if c.is_control() { ' ' } else { c }).collect();
    let mut rest: Vec<char> = cleaned.split_whitespace().collect::<Vec<_>>().join(" ").chars().collect();
    let mut parts = Vec::new();
    while !rest.is_empty() && parts.len() < PARTS {
        let cut = if rest.len() <= PART {
            rest.len()
        } else {
            (PART / 2..PART).rev().find(|&i| matches!(rest[i], '。' | '！' | '？' | ' ')).map_or(PART, |i| i + 1)
        };
        let part: String = rest.drain(..cut).collect::<String>().trim().to_string();
        while rest.first() == Some(&' ') {
            rest.remove(0);
        }
        if !part.is_empty() {
            parts.push(part);
        }
    }
    (parts, rest.len())
}
/// 前の発言を指す ^n（引用の中は数えない）。新しいスレッドには前の発言がないので送らない
/// （@ai はスレッドを作ってから ^n を確かめるため、送ると空のスレッドだけが残る）。
pub fn points_back(copy: &str) -> bool {
    let mut quote = false;
    let cs: Vec<char> = copy.chars().collect();
    cs.iter().enumerate().any(|(i, &c)| {
        if c == '"' {
            quote = !quote;
        }
        !quote && c == '^' && cs.get(i + 1).is_some_and(char::is_ascii_digit)
    })
}
/// 送った結果のスレッド（番号・場所・場所の名前・題）。タスクとの結びに使う。
pub fn posted_thread(raw: &str) -> Result<AiLink, String> {
    let v = parsed(raw)?;
    let t = &v["thread"];
    let link = AiLink { thread: t["id"].as_u64().map(|n| n.to_string()).unwrap_or_default(), place: clip(&t["place"], 32), place_label: clip(&t["placeLabel"], 40), title: clip(&t["title"], 200) };
    if number(&link.thread) && word(&link.place) {
        Ok(link)
    } else {
        Err("送りましたが、できたスレッドを読み取れません。@ai のページで確かめて、手で結んでください".into())
    }
}
/// @ai が断ったときの説明（応答の message）。読めなければ決まった文。
pub fn refusal(raw: &str) -> String {
    let said = parsed(raw).ok().map(|v| clip(&v["message"], 300)).unwrap_or_default();
    if said.is_empty() { "@ai に断られました。写しと場所を確かめてください".into() } else { said }
}
fn send(what: &str, body: String) -> Result<String, String> {
    send_raw(what, body).map_err(Fail::text)
}
fn send_raw(what: &str, body: String) -> Result<String, Fail> {
    let other = |e: String| Fail::Other(e);
    let unsure = || Fail::Other(if what == "messages" { "送れたか分かりません。「スレッドを更新」で確かめてから、送り直してください".to_string() } else if what == READ { "読んだ印を付けられたか分かりません。「新着を更新」で確かめてください".to_string() } else { "@ai で確かめられませんでした。通信を確かめて、もう一度押してください".to_string() });
    // 検証用：通信の代わりに、保存フォルダーの応答のファイルを読む。送る本文は ai-sent.jsonl に書き足す。error のある応答は「断られた」として扱う。
    if std::env::var_os("KAGARI_AI_FIXTURE").is_some() {
        let dir = home().map_err(other)?;
        fixture_log(&serde_json::json!({ "path": what, "body": serde_json::from_str::<serde_json::Value>(&body).map_err(|e| other(e.to_string()))? })).map_err(other)?;
        let raw = fs::read_to_string(dir.join(match what { "check" => "ai-check.json", READ => "ai-read.json", _ => "ai-post.json" })).map_err(|_| unsure())?;
        return if parsed(&raw).map(|v| v.get("error").is_some()).unwrap_or(false) { Err(Fail::Refused(refusal(&raw))) } else { Ok(raw) };
    }
    use std::os::windows::process::CommandExt;
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or_else(|| other("Windowsの場所が不明です".into()))?);
    let out = Command::new(system.join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .creation_flags(0x08000000)
        .env("KAGARI_AI_PATH", what)
        .env("KAGARI_AI_BODY", body)
        .args(["-NoProfile", "-NonInteractive", "-Command", SEND])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .map_err(|e| other(e.to_string()))?;
    match out.status.code() {
        Some(0) => Ok(String::from_utf8_lossy(&out.stdout).into_owned()),
        Some(4) => Err(other(NO_KEY.into())),
        Some(3) => Err(other("合言葉が合いません。進捗ダッシュボードの鍵の保管を確かめてください".into())),
        Some(5) => Err(Fail::Refused(refusal(&String::from_utf8_lossy(&out.stdout)))),
        _ => Err(unsure()),
    }
}
/// 検査の結果から、画面に出す分だけを取り出す。発言が1つでなければ送れない。
#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AiDraft {
    ok: bool,
    reason: String,
    text: String,
    reading: String,
    warn: Vec<String>,
    notes: Vec<String>,
    effect: String,
    /// 書き方の勧め（th"…" に文が入っている・引用の中に時がある など。断られてはいない）
    advice: Vec<String>,
    /// 文の入った引用ごとの手がかり（時の値・辞書の語・形の目印）
    hints: Vec<AiHint>,
    /// 読めなかった写しを @ai が機械で直せたときの、直しの写しとその読み（自動では使わない。欄に入れて、もう一度確かめる）
    suggest: Option<AiFix>,
}
#[derive(Serialize, Debug, PartialEq, Default)]
pub struct AiHint {
    quote: String,
    time: Vec<String>,
    words: Vec<String>,
    forms: Vec<String>,
}
#[derive(Serialize, Debug, PartialEq, Default)]
pub struct AiFix {
    text: String,
    reading: String,
}
/// 文字の並び（勧め・手がかり）：n 個まで・1つ max 文字まで。文字でないもの・空は捨てる。
fn lines(v: &serde_json::Value, n: usize, max: usize) -> Vec<String> {
    v.as_array().into_iter().flatten().map(|x| clip(x, max)).filter(|s| !s.is_empty()).take(n).collect()
}
fn hints_of(v: &serde_json::Value) -> Vec<AiHint> {
    v.as_array()
        .into_iter()
        .flatten()
        .take(6)
        .map(|h| AiHint { quote: clip(&h["quote"], 200), time: lines(&h["time"], 6, 120), words: lines(&h["words"], 12, 120), forms: lines(&h["forms"], 6, 200) })
        .filter(|h| !h.quote.is_empty() && !(h.time.is_empty() && h.words.is_empty() && h.forms.is_empty()))
        .collect()
}
/// 直しの写し：写しと読みの両方があるときだけ（読みのない直しは見せない）。
fn fix_of(v: &serde_json::Value) -> Option<AiFix> {
    let fix = AiFix { text: clip(&v["text"], 2100), reading: lines(&v["ja"], usize::MAX, usize::MAX).join(" ") };
    (!fix.text.is_empty() && !fix.reading.is_empty()).then_some(fix)
}
/// 送ると起きること（発言のほかに、依頼の表・登録の提案が動く場合）。
pub fn effect(act: &str, canon: &str) -> &'static str {
    if canon.contains(" def ") {
        "語の登録の提案としても出ます（認める・断るはオーナーがブラウザで決めます）。"
    } else if act == "req" {
        "依頼です。送ると、進捗ダッシュボードの依頼の表に、宛先への依頼ができます。"
    } else if act == "will" || act == "cxl" {
        "前の依頼を指していれば、その依頼の状態（受けた・取り消し）が変わります。"
    } else if canon.contains("th:^") {
        "前の依頼を指していれば、その依頼の状態（済み・できなかった・止まっている）が変わることがあります。"
    } else {
        ""
    }
}
pub fn digest_check(raw: &str) -> Result<AiDraft, String> {
    let v = parsed(raw)?;
    match v["ok"].as_bool() {
        Some(false) => Ok(AiDraft { reason: clip(&v["reason"], 600), suggest: fix_of(&v["suggest"]), ..Default::default() }),
        Some(true) => {
            let list = v["utterances"].as_array().ok_or("@ai の応答を読み取れません")?;
            if list.len() != 1 {
                return Ok(AiDraft { reason: "1回に送る発言は1つです".into(), ..Default::default() });
            }
            let (u, text) = (&list[0], clip(&v["text"], 2100));
            let reading = full(&u["ja"]);
            if reading.is_empty() || text.is_empty() {
                return Err("@ai の応答を読み取れません".into());
            }
            Ok(AiDraft { ok: true, reason: String::new(), effect: effect(u["act"].as_str().unwrap_or(""), &text).into(), text, reading, warn: labels(&u["warn"]), notes: labels(&v["notes"]), advice: lines(&v["advice"], 8, 400), hints: hints_of(&v["hints"]), suggest: None })
        }
        None => Err("@ai の応答を読み取れません".into()),
    }
}
/// 送った結果：発言の番号と、できた依頼の番号（あれば）。
pub fn digest_posted(raw: &str) -> Result<serde_json::Value, String> {
    let v = parsed(raw)?;
    let n = v["message"]["n"].as_u64().ok_or("送りましたが、応答を読み取れません。「スレッドを更新」で確かめてください")?;
    Ok(serde_json::json!({ "n": n, "task": clip(&v["task"]["id"], 40), "proposal": v["proposal"].is_object() }))
}
// ---- 読んだ印（2026-12-24 オーナー決定 D2）。送るのは画面の「読んだ」を押した発言の id 1つだけ。スレッドごとの印（thread）は送らない。
const READ: &str = "mentions/read";
pub fn read_body(id: &str) -> Result<String, String> {
    let bad = "発言の番号を確認してください";
    if !number(id) {
        return Err(bad.into());
    }
    Ok(serde_json::json!({ "ids": [id.parse::<u64>().map_err(|_| bad)?] }).to_string())
}
/// 印の結果：消えた未読の数（0 なら、もう印が付いていた）と、残りの未読。
pub fn digest_read(raw: &str) -> Result<serde_json::Value, String> {
    let v = parsed(raw)?;
    match (v["read"].as_u64(), v["unread"].as_u64()) {
        (Some(read), Some(unread)) => Ok(serde_json::json!({ "read": read, "unread": unread })),
        _ => Err("読んだ印の応答を読み取れません。「新着を更新」で確かめてください".into()),
    }
}
#[tauri::command]
pub async fn ai_read(window: tauri::WebviewWindow, id: String) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || digest_read(&send(READ, read_body(&id)?)?)).await.map_err(|e| e.to_string())?
}
/// 検査の応答にある照合の値を、送る本文に付ける（digest → expect、effectsKey → expectEffects）。
/// 送れない状態のときは effectsKey が返らない。ないまま送り、断られたわけは @ai の答えで見せる（送り直しは、前の発言が返る）。
pub fn sealed(body: &str, checked: &str) -> Result<String, String> {
    let (mut body, checked) = (parsed(body)?, parsed(checked)?);
    for (from, to) in [("digest", "expect"), ("effectsKey", "expectEffects")] {
        if let Some(v) = checked[from].as_str().filter(|v| !v.is_empty()) {
            body[to] = v.into();
        }
    }
    Ok(body.to_string())
}
/// 送る本文を検査する。画面に見せた読みと同じときだけ、（検査の結果、照合の値を付けた本文）を返す。
fn recheck(body: &str, reading: &str) -> Result<(AiDraft, String), String> {
    let raw = send("check", body.to_string())?;
    let now = digest_check(&raw)?;
    if !now.ok || reading.is_empty() || now.reading != reading {
        return Err("検査の結果が、確かめたときと違います。もう一度「読みを確かめる」を押してください".to_string());
    }
    let body = sealed(body, &raw)?;
    Ok((now, body))
}
#[tauri::command]
pub async fn ai_check(window: tauri::WebviewWindow, text: String) -> Result<AiDraft, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || send("check", body_of("check", "", &text)?).and_then(|raw| digest_check(&raw))).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn ai_post(window: tauri::WebviewWindow, thread: String, text: String, reading: String) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let (_, body) = recheck(&body_of("messages", &thread, &text)?, &reading)?;
        let print = ai_send::print_of(&[b"post", thread.as_bytes(), copy_of(&text)?.as_bytes()]);
        let (raw, again) = ai_send::deliver(&print, &[], &body).map_err(Fail::text)?;
        let mut done = digest_posted(&raw)?;
        done["repeated"] = again.into();
        Ok(done)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn ai_template(to: String, title: String, note: Option<String>) -> Result<String, String> {
    ask_template(&to, &title, note.as_deref().unwrap_or(""))
}
/// 添える文のうち、写しに入りきらなかった文字数（0 ならすべて入った）。
#[tauri::command]
pub fn ai_note_rest(note: String) -> usize {
    note_parts(&note).1
}
/// タスクから新しいスレッドで依頼する。守りは ai_post と同じ（送る直前に検査をやり直し、見せた読みと同じときだけ送る）。
/// 結べないタスク（番号なし・結びが20・記録が読めない）なら送らない。送れたら、できたスレッドをそのタスクに結ぶ（番号・場所・題だけ）。
#[tauri::command]
pub async fn ai_ask(window: tauri::WebviewWindow, task: String, place: String, title: String, text: String, reading: String, pictures: Option<Vec<AskPicture>>) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // 画像は、ほかの確かめ（題・場所・結び・読み）がすべて通ってから上げる。合わない画像が1枚でもあれば、何も送らない。
        let pictures = pictures_of(&pictures.unwrap_or_default())?;
        let plain = new_thread_body(&place, &title, &text, &[])?;
        linked(read_links()?, &task, AiLink { thread: "0".into(), place: place.clone(), place_label: String::new(), title: String::new() })?;
        let (now, mut body) = recheck(&plain, &reading)?;
        if points_back(&now.text) {
            return Err("新しいスレッドには前の発言がないので、^n（前の発言を指す書き方）は使えません".to_string());
        }
        // 1枚ずつ上げる。途中で止まったら、そこまでに上げた分を消して、発言は送らない。
        // 前に「送れたか分からない」で終わった同じ依頼の送り直しなら、そのとき上げた画像をそのまま使う。
        let (place_title, copy) = (thread_title(&title)?, copy_of(&text)?);
        let mut parts: Vec<&[u8]> = vec![b"ask", task.as_bytes(), place.as_bytes(), place_title.as_bytes(), copy.as_bytes()];
        parts.extend(pictures.iter().map(|(_, bytes)| bytes.as_slice()));
        let print = ai_send::print_of(&parts);
        let before = ai_send::images_of(&print);
        let mut ids = before.clone().unwrap_or_default();
        for (i, (kind, bytes)) in pictures.iter().enumerate().filter(|_| before.is_none()) {
            match upload(kind, bytes) {
                Ok(id) => ids.push(id),
                Err(e) => {
                    discard(&ids);
                    return Err(format!("{}枚目の画像を送れなかったので、依頼は送っていません：{}", i + 1, e.text()));
                }
            }
        }
        // 画像の番号も照合の値に入るので、付けた本文でもう一度確かめる。合わなければ送らず、いま上げた分を消す
        // （送り直しのときは消さない。前の送信で付いているかもしれない）。
        if !ids.is_empty() {
            body = match recheck(&new_thread_body(&place, &title, &text, &ids)?, &reading) {
                Ok((_, sealed)) => sealed,
                Err(e) => {
                    if before.is_none() {
                        discard(&ids);
                    }
                    return Err(e);
                }
            };
        }
        let (raw, again) = match ai_send::deliver(&print, &ids, &body) {
            Ok(sent) => sent,
            // 断られた＝発言は保存されていないので、上げた画像を消す。送れたか分からないときは消さない（付いているかもしれない）。
            Err(Fail::Refused(e)) => {
                discard(&ids);
                return Err(e);
            }
            Err(Fail::Other(e)) => return Err(e),
        };
        let mut done = digest_posted(&raw)?;
        done["images"] = ids.len().into();
        done["repeated"] = again.into();
        let tied = posted_thread(&raw).and_then(|link| {
            let all = linked(read_links()?, &task, link.clone())?;
            write_links(&all)?;
            Ok((link, all))
        });
        match tied {
            Ok((link, all)) => {
                done["thread"] = serde_json::json!(link);
                done["links"] = serde_json::json!(all);
            }
            Err(e) => done["linkError"] = e.into(),
        }
        Ok(done)
    })
    .await
    .map_err(|e| e.to_string())?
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
/// 削除したタスクの結びを、まとめて外す。
pub fn forget(mut all: AiLinks, task: &str) -> AiLinks {
    all.remove(task);
    all
}
pub(crate) fn read_links() -> Result<AiLinks, String> {
    match fs::read_to_string(home()?.join(LINKS)) {
        Ok(raw) => serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|_| "@ai との結びの記録（ai-links.json）を読み取れません".to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(AiLinks::new()),
        Err(e) => Err(e.to_string()),
    }
}
// 読めない記録の上には書かない（read_links が先に止める）。書くときは別名で書いてから入れ替える。
pub(crate) fn write_links(all: &AiLinks) -> Result<(), String> {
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
    use super::{picture_type, pictures_of, uploaded_id, AskPicture, MAX_PICTURE_BYTES, address, ask_template, note_parts, body_of, digest, digest_check, digest_messages, digest_posted, digest_threads, effect, forget, linked, new_thread_body, path_of, points_back, posted_thread, quoted, refusal, sealed, thread_title, unlinked, AiLink, AiLinks, AiNote, AiTask};
    #[test]
    fn check_passes_advice_hints_and_a_suggested_fix() {
        // 読めた写し：勧めと、引用ごとの手がかり（中身のない手がかり・文字でない値は捨てる）
        let d = digest_check(r##"{"ok":true,"text":"#1 req @Dots (ac.eye th:th\"8時54分までに止める\")","utterances":[{"act":"req","ja":"Dots への依頼：8時54分までに止めるを確かめる。","warn":[]}],"notes":[],
          "advice":["#1：th\"…\" は文に見える",7,""],
          "hints":[{"n":1,"quote":"th\"8時54分までに止める\"","time":["by:tm\"08:54\""],"words":["止める → ac.halt"],"forms":[]},{"n":1,"quote":"th\"x\"","time":[],"words":[],"forms":[]},{"n":1,"time":["by:tm\"08:54\""]}]}"##).unwrap();
        assert!(d.ok && d.suggest.is_none());
        assert_eq!(d.advice, vec!["#1：th\"…\" は文に見える".to_string()]);
        assert_eq!(serde_json::to_value(&d.hints).unwrap(), serde_json::json!([{"quote":"th\"8時54分までに止める\"","time":["by:tm\"08:54\""],"words":["止める → ac.halt"],"forms":[]}]));
        // 勧め・手がかりのない応答（前の版の @ai）も読める
        let old = digest_check(r##"{"ok":true,"text":"#1 say (ac.eye)","utterances":[{"act":"say","ja":"確かめる。"}]}"##).unwrap();
        assert!(old.ok && old.advice.is_empty() && old.hints.is_empty());
        // 読めなかった写し：直しの写しは、読みが付いているときだけ出す
        let no = digest_check(r##"{"ok":false,"reason":"#1：時の値は決まった形で書く","suggest":{"text":"#1 req @Dots (ac.eye by:tm\"08:54\")","ja":["Dots への依頼：08:54 までに確かめる。"],"en":["x"]}}"##).unwrap();
        assert!(!no.ok && no.advice.is_empty());
        assert_eq!(serde_json::to_value(&no.suggest).unwrap(), serde_json::json!({"text":"#1 req @Dots (ac.eye by:tm\"08:54\")","reading":"Dots への依頼：08:54 までに確かめる。"}));
        for raw in [r##"{"ok":false,"reason":"x"}"##, r##"{"ok":false,"reason":"x","suggest":{"text":"#1 say (ac.eye)","ja":[]}}"##, r##"{"ok":false,"reason":"x","suggest":{"ja":["読み"]}}"##] {
            assert!(digest_check(raw).unwrap().suggest.is_none(), "{raw}");
        }
    }
    #[test]
    fn asks_in_a_new_thread_with_place_title_and_copy_only() {
        let body: serde_json::Value = serde_json::from_str(&new_thread_body("os", "  KAGARI の見積もり  ", "req @Claude (ac.eye)", &[]).unwrap()).unwrap();
        assert_eq!(body, serde_json::json!({"place":"os","title":"KAGARI の見積もり","text":"#1 req @Claude (ac.eye)"}));
        assert!(body.get("thread").is_none(), "thread を付けない＝新しいスレッド");
        for (place, title, text, why) in [
            ("", "題", "req @Claude (ac.eye)", "場所の名前を確認してください"),
            ("os&thread=1", "題", "req @Claude (ac.eye)", "場所の名前を確認してください"),
            ("os", "   ", "req @Claude (ac.eye)", "スレッドの題を入れてください"),
            ("os", "一行目\n二行目", "req @Claude (ac.eye)", "スレッドの題に改行・制御文字は入れられません"),
            ("os", &"題".repeat(101), "req @Claude (ac.eye)", "スレッドの題は 100文字までです"),
            ("os", "題", "  ", "写しを入れてください"),
        ] {
            assert_eq!(new_thread_body(place, title, text, &[]).unwrap_err(), why, "{place} {title}");
        }
        assert_eq!(thread_title(&"題".repeat(100)).unwrap().chars().count(), 100);
    }
    #[test]
    fn pictures_go_as_numbers_and_only_when_small_and_known() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let body: serde_json::Value = serde_json::from_str(&new_thread_body("os", "題", "req @Dots (ac.eye)", &[71, 72]).unwrap()).unwrap();
        assert_eq!(body, serde_json::json!({"place":"os","title":"題","text":"#1 req @Dots (ac.eye)","images":[71,72]}));
        assert!(new_thread_body("os", "題", "req @Dots (ac.eye)", &[1, 2, 3, 4]).is_err());
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0];
        let pic = |b: &[u8]| AskPicture { data: STANDARD.encode(b) };
        assert_eq!(picture_type(&png), Some("image/png"));
        assert_eq!(picture_type(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(picture_type(b"GIF89a.."), Some("image/gif"));
        assert_eq!(picture_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(picture_type(b"<svg xmlns"), None);
        let ok = pictures_of(&[pic(&png), pic(&[0xFF, 0xD8, 0xFF, 0xE0])]).unwrap();
        assert_eq!((ok[0].0, ok[0].1.len(), ok[1].0), ("image/png", 10, "image/jpeg"));
        assert!(pictures_of(&[]).unwrap().is_empty());
        // ちょうど 1MB は通る。1バイトでも超えたら断る。4枚・知らない種類・base64 でない物も断る
        let mut big = png.to_vec();
        big.resize(MAX_PICTURE_BYTES, 0);
        assert!(pictures_of(&[pic(&big)]).is_ok());
        big.push(0);
        assert_eq!(pictures_of(&[pic(&png), pic(&big)]).unwrap_err(), "2枚目の画像が 1MB を超えています。小さくしてから送ってください");
        assert_eq!(pictures_of(&[pic(&png), pic(&png), pic(&png), pic(&png)]).unwrap_err(), "依頼に付けられる画像は3枚までです。外してから送ってください");
        assert_eq!(pictures_of(&[pic(b"<svg xmlns='x'/>")]).unwrap_err(), "1枚目の画像は PNG・JPEG・GIF・WebP のどれでもありません");
        assert_eq!(pictures_of(&[AskPicture { data: "＊".into() }]).unwrap_err(), "1枚目の画像を読み取れません");
        assert_eq!(uploaded_id(r#"{"ok":true,"id":71,"type":"image/png","bytes":10}"#).unwrap(), 71);
        assert!(uploaded_id(r#"{"ok":true}"#).is_err() && uploaded_id(r#"{"id":0}"#).is_err() && uploaded_id("<html>").is_err());
    }
    #[test]
    fn template_carries_the_note_in_parts() {
        assert_eq!(ask_template("Dots", "題", "一行目\n二行目の \"文\"").unwrap(), r#"req @Dots (ac.halt+fit th:th.take"題" on:txt"一行目 二行目の ”文”")"#);
        // 160文字を超えたら分ける。後ろ半分に「。」があればその後ろで切る
        let long = format!("{}。{}", "あ".repeat(99), "い".repeat(100));
        let (parts, rest) = note_parts(&long);
        assert_eq!((parts.len(), rest), (2, 0));
        assert_eq!(parts[0].chars().count(), 100);
        assert_eq!(ask_template("Muse", "題", &long).unwrap(), format!(r#"req @Muse (ac.halt+fit th:th.take"題" on:(and(txt"{}"; txt"{}")))"#, parts[0], parts[1]));
        // 切れ目がなければ 160文字ちょうどで切る。6つまで。入りきらない分は文字数で返す
        let (parts, rest) = note_parts(&"う".repeat(1000));
        assert_eq!((parts.len(), rest), (6, 40));
        assert!(parts.iter().all(|p| p.chars().count() == 160));
        assert!(ask_template("Duet", &"題".repeat(200), &"う".repeat(1000)).unwrap().chars().count() < 1990, "写しの上限 2000 文字に収まる");
        assert_eq!(note_parts("  \n\t "), (vec![], 0));
    }
    #[test]
    fn template_quotes_the_task_title_safely() {
        assert_eq!(ask_template("Claude", "見積もりを出す", "").unwrap(), r#"req @Claude (ac.halt+fit th:th.take"見積もりを出す")"#);
        assert_eq!(ask_template("Duet", "「A\"B」を\t直す\n 明日", " \n ").unwrap(), r#"req @Duet (ac.halt+fit th:th.take"「A”B」を 直す 明日")"#);
        assert_eq!(quoted(&"あ".repeat(170)).chars().count(), 160);
        assert_eq!(quoted(" \n\" "), "”");
        assert_eq!(quoted("  \n "), "（題なし）");
        for to in ["", "Owner", "Codex", "Claude)", "@Claude"] {
            assert!(ask_template(to, "x", "").is_err(), "{to}");
        }
    }
    #[test]
    fn new_thread_refuses_references_and_reads_the_made_thread() {
        assert!(points_back("#1 say (ac.halt+fit th:^1)") && points_back("#1 ans re:^2.1 yes"));
        assert!(!points_back(r#"#1 req @Claude (ac.halt+fit th:th"^1 の件")"#) && !points_back("#1 req @Claude (ac.eye)"));
        let link = posted_thread(r##"{"ok":true,"message":{"n":1},"thread":{"id":61,"place":"os","placeLabel":"os（KAGARI）","title":"見積もり","createdBy":"owner"},"task":{"id":"t-261214-003"}}"##).unwrap();
        assert_eq!(link, AiLink { thread: "61".into(), place: "os".into(), place_label: "os（KAGARI）".into(), title: "見積もり".into() });
        for raw in [r#"{"ok":true,"message":{"n":1}}"#, r#"{"thread":{"id":"61","place":"os"}}"#, r#"{"thread":{"id":61,"place":"o s"}}"#, "<html>"] {
            assert!(posted_thread(raw).is_err(), "{raw}");
        }
    }
    #[test]
    fn writes_only_a_checked_copy_to_an_existing_thread() {
        assert_eq!(body_of("check", "", "  say (ac.eye)  ").unwrap(), r##"{"text":"#1 say (ac.eye)"}"##);
        assert_eq!(body_of("messages", "57", "#3 say (ac.eye)").unwrap(), r##"{"text":"#3 say (ac.eye)","thread":57}"##);
        // 照合の値：返った分だけ付ける。ほかの項目は変えない
        let seal = |raw: &str| serde_json::from_str::<serde_json::Value>(&sealed(r##"{"text":"#1 req @Dots (ac.eye)","thread":57}"##, raw).unwrap()).unwrap();
        assert_eq!(seal(r#"{"ok":true,"digest":"pv1-a","effectsKey":"ef2-b"}"#), serde_json::json!({"text":"#1 req @Dots (ac.eye)","thread":57,"expect":"pv1-a","expectEffects":"ef2-b"}));
        assert_eq!(seal(r#"{"ok":true,"digest":"pv1-a","effectsKey":null}"#), serde_json::json!({"text":"#1 req @Dots (ac.eye)","thread":57,"expect":"pv1-a"}));
        assert_eq!(seal(r#"{"ok":true}"#), serde_json::json!({"text":"#1 req @Dots (ac.eye)","thread":57}));
        assert!(sealed("{}", "<html>").is_err());
        for (what, thread, text) in [("check", "", "  "), ("messages", "", "say (ac.eye)"), ("messages", "5&place=all", "say (ac.eye)"), ("threads", "", "x"), ("proposals/1/approve", "", "x"), ("access", "", "x")] {
            assert!(body_of(what, thread, text).is_err(), "{what} {thread}");
        }
        assert!(body_of("check", "", &"あ".repeat(1998)).is_err() && body_of("check", "", &"あ".repeat(1997)).is_ok());
        let d = digest_check(r##"{"ok":true,"text":"#1 req @Duet (ac.eye)","utterances":[{"text":"req @Duet (ac.eye)","act":"req","ja":"Duet への依頼：確かめる。","en":"x","warn":["注意1"]}],"scenes":[{"big":1}],"notes":["置き換えた"],"roundTrip":true}"##).unwrap();
        assert!(d.ok);
        assert_eq!((d.text.as_str(), d.reading.as_str()), ("#1 req @Duet (ac.eye)", "Duet への依頼：確かめる。"));
        assert_eq!((d.warn, d.notes), (vec!["注意1".to_string()], vec!["置き換えた".to_string()]));
        assert!(d.effect.starts_with("依頼です"));
        let no = digest_check(r#"{"ok":false,"reason":"1行目：語が読めません"}"#).unwrap();
        assert_eq!((no.ok, no.reason.as_str()), (false, "1行目：語が読めません"));
        let two = digest_check(r#"{"ok":true,"text":"x","utterances":[{"ja":"a"},{"ja":"b"}]}"#).unwrap();
        assert_eq!((two.ok, two.reason.as_str()), (false, "1回に送る発言は1つです"));
        assert!(digest_check("<html>").is_err() && digest_check(r#"{"error":"need_view"}"#).is_err() && digest_check(r#"{"ok":true,"text":"x","utterances":[{"ja":""}]}"#).is_err());
        assert_eq!(effect("say", "#1 say (ac.eye)"), "");
        assert!(effect("say", "#2 say (ac.halt+fit th:^1)").contains("済み"));
        assert!(effect("will", "#2 will re:^1").contains("受けた"));
        assert!(effect("say", "#1 def ac.x ja\"a\" en\"b\" : (ac.eye)").contains("登録の提案"));
        assert_eq!(digest_posted(r#"{"ok":true,"message":{"n":6,"ja":"x"},"thread":{"id":57},"task":{"id":"t-261211-002","title":"秘密"},"proposal":null}"#).unwrap(), serde_json::json!({"n":6,"task":"t-261211-002","proposal":false}));
        assert_eq!(digest_posted(r#"{"ok":true,"message":{"n":7},"task":null,"proposal":{"id":3}}"#).unwrap(), serde_json::json!({"n":7,"task":"","proposal":true}));
        assert!(digest_posted(r#"{"ok":true}"#).is_err());
        assert_eq!(refusal(r#"{"error":"read_only","message":"この場所は読むだけです"}"#), "この場所は読むだけです");
        assert_eq!(refusal("<html>"), "@ai に断られました。写しと場所を確かめてください");
    }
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
        // 削除したタスクの結びは、ほかのタスクの結びを残して外す
        let both = linked(linked(AiLinks::new(), KEY, link("57", "a")).unwrap(), OTHER, link("58", "b")).unwrap();
        let rest = forget(both, KEY);
        assert!(!rest.contains_key(KEY));
        assert_eq!(rest[OTHER].len(), 1);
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
        assert_eq!(t["places"][0], serde_json::json!({"code":"duet","label":"# Duet","threads":1,"readOnly":false,"readers":["オーナー","Duet"],"agents":[]}));
        let p = digest_threads(r#"{"places":[{"code":"os","label":"os","level":"rw","readers":["owner","claude_code","muse","dots","duet","someone"]}],"threads":[]}"#).unwrap();
        assert_eq!(p["places"][0]["agents"], serde_json::json!(["Claude","Muse","Dots","Duet"]));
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
    fn readings_and_copies_are_never_cut() {
        // 根拠は主張の後ろに付く。長い発言でも、最後の主張の根拠まで残ること（600文字で切れて消えていた。2026-12-25）
        let ja = format!("次の両方：1. {}［試して確かめた・100%］　2. {}［未確認］。", "架空の装置".repeat(200), "架空の部品".repeat(200));
        let text = format!("#1 say and({} !test %100; ac.eye !unk)", "ac.eye ".repeat(280));
        assert!(ja.chars().count() > 2000 && text.chars().count() > 1900);
        let m = digest_messages(&serde_json::json!({"thread":{},"messages":[{"n":1,"by":"duet","ja":ja,"text":text}]}).to_string()).unwrap();
        assert_eq!((m["messages"][0]["reading"].as_str(), m["messages"][0]["copy"].as_str()), (Some(ja.as_str()), Some(text.as_str())));
        let c = digest(&serde_json::json!({"toMe":1,"unread":1,"openProposals":0,"toMeLatest":[{"thread":57,"place":"duet","by":"duet","ja":ja}]}).to_string()).unwrap();
        assert_eq!(c.latest[0].reading, ja);
        // 送る前の確かめ：見せる読みも、送る直前に比べる読みも、最後まで
        let d = digest_check(&serde_json::json!({"ok":true,"text":text,"utterances":[{"act":"say","ja":ja}]}).to_string()).unwrap();
        assert_eq!(d.reading, ja);
        let fix = digest_check(&serde_json::json!({"ok":false,"reason":"x","suggest":{"text":text,"ja":[ja]}}).to_string()).unwrap().suggest.unwrap();
        assert_eq!(fix.reading, ja);
    }
    #[test]
    fn digest_keeps_only_what_the_screen_shows() {
        let raw = r#"{"since":"2026-12-04T00:00:00Z","toMe":2,"unread":5,"openProposals":1,"taskLinks":[{"task":"t-1","thread":5,"title":"x"}],
          "toMeLatest":[{"id":9,"thread":57,"place":"duet","n":3,"by":"duet","byLabel":"Duet","text":"req @Owner (ac.open)","ja":"オーナーへの依頼：許す。","createdAt":"2026-12-11T12:00:00Z"},
                        {"id":8,"thread":4,"place":"bad place","by":"muse","ja":"x","createdAt":"t"},
                        {"id":7,"thread":"4","place":"all","by":"muse","ja":"x","createdAt":"t"}]}"#;
        let c = digest(raw).unwrap();
        assert_eq!((c.to_me, c.unread, c.proposals), (2, 5, 1));
        assert_eq!(c.latest, vec![AiNote { id: "9".into(), by: "Duet".into(), reading: "オーナーへの依頼：許す。".into(), place: "duet".into(), thread: "57".into(), at: "2026-12-11T12:00:00Z".into() }]);
        // 依頼とスレッドのつながり：場所のないもの・番号でないものは捨てる
        assert!(c.tasks.is_empty());
        let c = digest(r##"{"toMe":0,"unread":0,"openProposals":0,"taskLinks":[{"task":"t-261211-001","thread":57,"n":3,"place":"duet","placeLabel":"# Duet","title":"Duet の参加"},{"task":"t 1","thread":57,"place":"duet"},{"task":"t-2","thread":"57","place":"duet"}]}"##).unwrap();
        assert_eq!(c.tasks, vec![AiTask { task: "t-261211-001".into(), thread: "57".into(), place: "duet".into(), place_label: "# Duet".into(), title: "Duet の参加".into() }]);
    }
    #[test]
    fn read_mark_sends_one_message_id_only() {
        use super::{digest_read, read_body, SEND};
        assert_eq!(read_body("9").unwrap(), r#"{"ids":[9]}"#);
        for id in ["", "x", "-1", "9,10", "9 ", "1234567890123"] {
            assert!(read_body(id).is_err(), "{id}");
        }
        assert_eq!(digest_read(r#"{"ok":true,"read":1,"unread":3}"#).unwrap(), serde_json::json!({"read":1,"unread":3}));
        assert!(digest_read(r#"{"ok":true}"#).is_err() && digest_read("<html>").is_err());
        assert!(SEND.contains("'^(check|messages|mentions/read)$'"));
    }
    #[test]
    fn digest_rejects_other_shapes() {
        for raw in ["", "<html>", r#"{"error":"need_view"}"#, r#"{"toMe":"2","unread":0,"openProposals":1}"#, r#"{"toMe":2}"#, r#"{"toMe":2,"openProposals":1}"#, r#"{"toMe":2,"unread":"1","openProposals":1}"#] {
            assert!(digest(raw).is_err(), "{raw}");
        }
        assert_eq!(digest(r#"{"toMe":0,"unread":0,"openProposals":0}"#).unwrap().latest.len(), 0);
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

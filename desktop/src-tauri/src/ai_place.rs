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
// ---- 新着の数（読むだけ）。合言葉はこのPCの保管（DPAPI）を PowerShell の中で読み、KAGARI の側には渡さない。
const SUMMARY: &str = r#"
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$keyfile=Join-Path $env:LOCALAPPDATA 'progress/secrets/view.dpapi'
if(!(Test-Path -LiteralPath $keyfile)){exit 4}
try{
 $secret=ConvertTo-SecureString ([IO.File]::ReadAllText($keyfile).Trim())
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
 try{$auth=@{Authorization='Bearer '+[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
 $r=Invoke-WebRequest 'https://progress.eda-edamap.workers.dev/api/ai/summary' -Headers $auth -MaximumRedirection 0 -TimeoutSec 15 -UseBasicParsing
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
    Ok(AiCounts { to_me, proposals, latest })
}
fn summary() -> Result<String, String> {
    // 検証用：通信の代わりに、保存フォルダーの ai-summary.json を読む（無ければ「合言葉なし」と同じ扱い）。
    if std::env::var_os("KAGARI_AI_FIXTURE").is_some() {
        return fs::read_to_string(home()?.join("ai-summary.json")).map_err(|_| NO_KEY.to_string());
    }
    use std::os::windows::process::CommandExt;
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsの場所が不明です")?);
    let out = Command::new(system.join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .creation_flags(0x08000000)
        .args(["-NoProfile", "-NonInteractive", "-Command", SUMMARY])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    match out.status.code() {
        Some(0) => Ok(String::from_utf8_lossy(&out.stdout).into_owned()),
        Some(4) => Err(NO_KEY.into()),
        Some(3) => Err("合言葉が合いません。進捗ダッシュボードの鍵の保管を確かめてください".into()),
        _ => Err("@ai の新着を取得できませんでした。通信を確かめて、更新してください".into()),
    }
}
#[tauri::command]
pub async fn ai_counts(window: tauri::WebviewWindow) -> Result<AiCounts, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    tauri::async_runtime::spawn_blocking(|| summary().and_then(|raw| digest(&raw))).await.map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::{address, digest, AiNote};
    #[test]
    fn digest_keeps_only_what_the_screen_shows() {
        let raw = r#"{"since":"2026-12-04T00:00:00Z","toMe":2,"openProposals":1,"taskLinks":[{"task":"t-1","thread":5,"title":"x"}],
          "toMeLatest":[{"id":9,"thread":57,"place":"duet","n":3,"by":"duet","byLabel":"Duet","text":"req @Owner (ac.open)","ja":"オーナーへの依頼：許す。","createdAt":"2026-12-11T12:00:00Z"},
                        {"id":8,"thread":4,"place":"bad place","by":"muse","ja":"x","createdAt":"t"},
                        {"id":7,"thread":"4","place":"all","by":"muse","ja":"x","createdAt":"t"}]}"#;
        let c = digest(raw).unwrap();
        assert_eq!((c.to_me, c.proposals), (2, 1));
        assert_eq!(c.latest, vec![AiNote { by: "Duet".into(), reading: "オーナーへの依頼：許す。".into(), place: "duet".into(), thread: "57".into(), at: "2026-12-11T12:00:00Z".into() }]);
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

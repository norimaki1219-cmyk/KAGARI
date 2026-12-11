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
#[cfg(test)]
mod tests {
    use super::address;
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

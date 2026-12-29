//! @ai への発言に付ける送信の番号（sendId）。progress の公開 Issue #4（2026-12-24〜）。
//! 返事が欠けて「送れたか分からない」とき：自分では送り直さず、番号で結果を引く（GET /api/ai/sends/<番号>。読むだけ）。
//! それでも分からなければ番号を覚えておき、人が同じ内容を送り直したときに同じ番号で送る。
//! @ai の側は、同じ番号・同じ内容なら保存を増やさず、前の発言を repeated: true で返す。
//! 覚えるのは KAGARI が動いているあいだだけ（保存フォルダーには書かない）。覚えるのは内容の指紋・番号・上げた画像の番号で、写しは持たない。
use super::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard};

#[derive(Clone, Debug, PartialEq)]
struct Held {
    id: String,
    images: Vec<u64>,
}
static HELD: Mutex<BTreeMap<String, Held>> = Mutex::new(BTreeMap::new());
fn held() -> MutexGuard<'static, BTreeMap<String, Held>> {
    HELD.lock().unwrap_or_else(|e| e.into_inner())
}
fn hex(h: Sha256) -> String {
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}
/// 内容の指紋。区切りがずれて別の内容と同じにならないよう、長さを添えて混ぜる。
pub fn print_of(parts: &[&[u8]]) -> String {
    let mut h = Sha256::new();
    for p in parts {
        h.update((p.len() as u64).to_le_bytes());
        h.update(p);
    }
    hex(h)
}
/// 新しい番号（英数字32字）。RandomState の種は OS の乱数で、作るたびに変わる。時刻も混ぜる。
fn fresh() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut h = Sha256::new();
    for n in 0..4u8 {
        let mut r = std::collections::hash_map::RandomState::new().build_hasher();
        r.write_u8(n);
        h.update(r.finish().to_le_bytes());
    }
    h.update(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0).to_le_bytes());
    h.update(std::process::id().to_le_bytes());
    hex(h)[..32].to_string()
}
/// 前に「送れたか分からない」で終わった同じ内容の送信で、もう上げてある画像の番号（送り直しでは上げ直さない。番号が変わると別の内容になるため）。
pub fn images_of(print: &str) -> Option<Vec<u64>> {
    held().get(print).map(|h| h.images.clone())
}
fn with_id(body: &str, id: &str) -> Result<String, Fail> {
    let mut v: serde_json::Value = serde_json::from_str(body).map_err(|e| Fail::Other(e.to_string()))?;
    v["sendId"] = id.into();
    Ok(v.to_string())
}
/// 番号で引いた結果。
enum Look {
    Saved(String),
    Missing,
    Unknown,
}
const NOT_SAVED: &str = "@ai に届いていませんでした（保存されていません）。もう一度「この読みで送る」を押してください";
/// 発言を1回だけ送る。返すのは（応答、前の送信で届いていたか）。
/// 送れたと分かった・断られた（保存されていない）ときは番号を忘れる。分からない・届いていないときは覚えておく。
pub fn deliver(print: &str, images: &[u64], body: &str) -> Result<(String, bool), Fail> {
    deliver_by(print, images, body, |b| send_raw("messages", b), look)
}
fn deliver_by(print: &str, images: &[u64], body: &str, send: impl Fn(String) -> Result<String, Fail>, look: impl Fn(&str) -> Look) -> Result<(String, bool), Fail> {
    let id = held().entry(print.into()).or_insert_with(|| Held { id: fresh(), images: images.to_vec() }).id.clone();
    let readable = |raw: &str| digest_posted(raw).is_ok();
    let failed = match send(with_id(body, &id)?) {
        Ok(raw) if readable(&raw) => {
            held().remove(print);
            let again = parsed(&raw).is_ok_and(|v| v["repeated"].as_bool() == Some(true));
            return Ok((raw, again));
        }
        // 送れたが応答を読めない：下で番号を引く
        Ok(raw) => digest_posted(&raw).err().unwrap_or_default(),
        Err(Fail::Refused(e)) => {
            held().remove(print);
            return Err(Fail::Refused(e));
        }
        Err(Fail::Other(e)) => e,
    };
    match look(&id) {
        Look::Saved(raw) if readable(&raw) => {
            held().remove(print);
            Ok((raw, false))
        }
        Look::Missing => Err(Fail::Other(NOT_SAVED.into())),
        _ => Err(Fail::Other(failed)),
    }
}
/// 番号で結果を引く（読むだけ）。引く先は /api/ai/sends/<番号> だけ。
const LOOK: &str = r#"
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$keyfile=Join-Path $env:LOCALAPPDATA 'progress/secrets/view.dpapi'
if(!(Test-Path -LiteralPath $keyfile)){exit 4}
if($env:KAGARI_AI_SEND -cnotmatch '^[0-9a-f]{32}$'){exit 2}
try{
 $secret=ConvertTo-SecureString ([IO.File]::ReadAllText($keyfile).Trim())
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
 try{$auth=@{Authorization='Bearer '+[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
 $r=Invoke-WebRequest ('https://progress.eda-edamap.workers.dev/api/ai/sends/'+$env:KAGARI_AI_SEND) -Headers $auth -MaximumRedirection 0 -TimeoutSec 15 -UseBasicParsing
 [Console]::Out.Write([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()))
}catch{if($_.Exception.Response.StatusCode.value__ -eq 404){exit 6};exit 2}
"#;
fn look(id: &str) -> Look {
    // 検証用：通信の代わりに ai-sends.json を読む（無ければ「引けない」。error のある応答は「保存されていない」）。
    if std::env::var_os("KAGARI_AI_FIXTURE").is_some() {
        let _ = fixture_log(&serde_json::json!({ "path": "sends", "id": id }));
        return match home().ok().and_then(|d| fs::read_to_string(d.join("ai-sends.json")).ok()) {
            Some(raw) if parsed(&raw).is_ok_and(|v| v.get("error").is_some()) => Look::Missing,
            Some(raw) => Look::Saved(raw),
            None => Look::Unknown,
        };
    }
    use std::os::windows::process::CommandExt;
    let Some(root) = std::env::var_os("SystemRoot") else { return Look::Unknown };
    let out = Command::new(PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .creation_flags(0x08000000)
        .env("KAGARI_AI_SEND", id)
        .args(["-NoProfile", "-NonInteractive", "-Command", LOOK])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    match out {
        Ok(o) if o.status.code() == Some(0) => Look::Saved(String::from_utf8_lossy(&o.stdout).into_owned()),
        Ok(o) if o.status.code() == Some(6) => Look::Missing,
        _ => Look::Unknown,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    const OK: &str = r#"{"ok":true,"message":{"n":3},"thread":{"id":57,"place":"os"},"task":null,"proposal":null,"repeated":false}"#;
    const AGAIN: &str = r#"{"ok":true,"message":{"n":3},"thread":{"id":57,"place":"os"},"task":null,"proposal":null,"repeated":true}"#;
    const BODY: &str = r##"{"text":"#1 say (ac.eye)","thread":57}"##;
    /// 1回送り、送った番号と結果を返す。
    fn once(print: &str, images: &[u64], reply: Result<&str, Fail>, found: Look) -> (String, Result<(String, bool), String>) {
        let (sent, reply, found) = (RefCell::new(Vec::new()), RefCell::new(Some(reply)), RefCell::new(Some(found)));
        let got = deliver_by(
            print,
            images,
            BODY,
            |b| {
                sent.borrow_mut().push(b);
                reply.borrow_mut().take().expect("送るのは1回だけ").map(String::from)
            },
            |_| found.borrow_mut().take().expect("引くのは1回だけ"),
        );
        let sent = sent.into_inner();
        assert_eq!(sent.len(), 1, "自分では送り直さない");
        let v: serde_json::Value = serde_json::from_str(&sent[0]).unwrap();
        assert_eq!((v["text"].as_str(), v["thread"].as_u64()), (Some("#1 say (ac.eye)"), Some(57)), "本文はそのまま");
        let id = v["sendId"].as_str().unwrap().to_string();
        assert!(id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()));
        (id, got.map_err(Fail::text))
    }
    fn lost() -> Result<&'static str, Fail> {
        Err(Fail::Other("送れたか分かりません".into()))
    }
    #[test]
    fn an_unknown_send_keeps_its_number_until_it_is_settled() {
        let p = "t-unknown";
        let (a, r) = once(p, &[71, 72], lost(), Look::Unknown);
        assert_eq!(r.unwrap_err(), "送れたか分かりません");
        assert_eq!(images_of(p), Some(vec![71, 72]), "上げた画像の番号も覚える");
        let (b, r) = once(p, &[71, 72], lost(), Look::Missing);
        assert_eq!((b.as_str(), r.unwrap_err().as_str()), (a.as_str(), NOT_SAVED));
        // 人が送り直したら前の送信で届いていた
        let (c, r) = once(p, &[71, 72], Ok(AGAIN), Look::Unknown);
        assert_eq!((c, r.unwrap()), (a.clone(), (AGAIN.to_string(), true)));
        assert_eq!(images_of(p), None);
        // 届いたと分かったあとの同じ内容は、新しい発言（わざと2回書くことはできる）
        let (d, r) = once(p, &[], Ok(OK), Look::Unknown);
        assert!(d != a && !r.unwrap().1);
    }
    #[test]
    fn a_lost_reply_is_settled_by_looking_up_the_number() {
        let (a, r) = once("t-found", &[], lost(), Look::Saved(OK.into()));
        assert_eq!(r.unwrap(), (OK.to_string(), false));
        // 応答が途中で切れて読めないときも引く
        let (b, r) = once("t-found", &[], Ok(r#"{"ok":tr"#), Look::Saved(OK.into()));
        assert!(r.is_ok() && a != b, "決まったら番号を忘れる");
        let (c, r) = once("t-found", &[], Ok("<html>"), Look::Saved("<html>".into()));
        assert!(r.is_err());
        let (d, _) = once("t-found", &[], Ok(OK), Look::Unknown);
        assert_eq!(c, d, "引いた結果も読めなければ覚えておく");
    }
    #[test]
    fn a_refused_send_forgets_its_number() {
        let (a, r) = once("t-refused", &[5], Err(Fail::Refused("読むだけです".into())), Look::Unknown);
        assert_eq!((r.unwrap_err().as_str(), images_of("t-refused")), ("読むだけです", None));
        assert_ne!(a, once("t-refused", &[], Ok(OK), Look::Unknown).0);
    }
    #[test]
    fn different_contents_have_different_prints() {
        assert_eq!(print_of(&[b"a", b"b"]), print_of(&[b"a", b"b"]));
        assert_ne!(print_of(&[b"ab", b""]), print_of(&[b"a", b"b"]));
        let (a, _) = once(&print_of(&[b"x"]), &[], lost(), Look::Unknown);
        let (b, _) = once(&print_of(&[b"y"]), &[], lost(), Look::Unknown);
        assert_ne!(a, b);
    }
}

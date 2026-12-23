use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
// 組み立てのたびに、版の行に出す値（元のコミット・未コミットの変更の有無・組み立てた時刻）を埋める。
// git が無い・取れないときは「不明」にして、組み立ては止めない（改善の依頼 L13）。
fn git(args: &[&str]) -> Option<String> {
    let out = Command::new("git").args(args).current_dir(env!("CARGO_MANIFEST_DIR")).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}
fn main() {
    let commit = git(&["rev-parse", "--short=7", "HEAD"]).filter(|s| !s.is_empty());
    let dirty = match (&commit, git(&["status", "--porcelain", "--untracked-files=no"])) {
        (Some(_), Some(s)) => if s.is_empty() { "0" } else { "1" },
        _ => "",
    };
    let time = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    println!("cargo:rustc-env=KAGARI_BUILD_COMMIT={}", commit.unwrap_or_default());
    println!("cargo:rustc-env=KAGARI_BUILD_DIRTY={dirty}");
    println!("cargo:rustc-env=KAGARI_BUILD_TIME={time}");
    // 無いファイルを見張ると、cargo は毎回この build.rs を動かす（時刻とコミットを毎回取り直す）
    println!("cargo:rerun-if-changed=.kagari-build-info-always");
    tauri_build::build()
}
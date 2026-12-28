// ゲーム「CHROMARCH」のショートカット。Dots のビルドの出力先のうち、いちばん新しい本編を別の窓で起動する。
// 退避（PlayerMcpBefore…）・検証用（Candidate・QA・Diagnostic）は新しくても選ばない。
use std::{
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::Mutex,
    time::SystemTime,
};

const OUTPUTS: [&str; 2] = ["PlayerMcp", "Frontline"];
static STARTED: Mutex<Option<Child>> = Mutex::new(None);

fn builds(from: &Path) -> Option<PathBuf> {
    from.ancestors().map(|p| p.join("dots/game_creator/Builds")).find(|p| p.is_dir())
}
// exe は組み直しても日付が変わらないことがあるので、ゲームのコードの日付も見る
fn stamp(exe: &Path) -> Option<SystemTime> {
    let at = |p: &Path| p.metadata().ok().filter(|m| m.is_file())?.modified().ok();
    let own = at(exe)?;
    let code = at(&exe.with_file_name("CHROMARCH_Data").join("Managed/Assembly-CSharp.dll"))?;
    Some(own.max(code))
}
fn newest(builds: &Path) -> Option<PathBuf> {
    OUTPUTS
        .iter()
        .map(|n| builds.join(n).join("CHROMARCH.exe"))
        .filter_map(|p| stamp(&p).map(|t| (t, p)))
        .max()
        .map(|(_, p)| p)
}
fn start() -> Result<String, String> {
    let mut started = STARTED.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(child) = started.as_mut() {
        if child.try_wait().map_err(|e| e.to_string())?.is_none() {
            return Ok("CHROMARCH はもう起動しています".into());
        }
    }
    let here = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe = builds(&here).and_then(|b| newest(&b)).ok_or("CHROMARCH のビルドが見つかりません（dots/game_creator/Builds）")?;
    // 検証用：起動する代わりに、保存フォルダーへ選んだ exe を書き出す。
    if std::env::var_os("KAGARI_OPEN_FIXTURE").is_some() {
        std::fs::write(super::home()?.join("opened-file.txt"), format!("chromarch\t{}", exe.display())).map_err(|e| e.to_string())?;
        return Ok("CHROMARCH を起動しました（検証）".into());
    }
    let folder = exe.parent().ok_or("CHROMARCH のフォルダーが見つかりません")?;
    *started = Some(Command::new(&exe).current_dir(folder).spawn().map_err(|e| format!("CHROMARCH を起動できません：{e}"))?);
    Ok(format!("CHROMARCH を起動しました（{}）", folder.file_name().unwrap_or_default().to_string_lossy()))
}
#[tauri::command]
pub async fn open_chromarch(window: tauri::WebviewWindow) -> Result<String, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    super::off_screen(start).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, time::Duration};
    fn put(builds: &Path, name: &str, exe: u64, code: Option<u64>) {
        let dir = builds.join(name);
        fs::create_dir_all(dir.join("CHROMARCH_Data/Managed")).unwrap();
        let set = |p: PathBuf, s: u64| fs::File::create(p).unwrap().set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(s)).unwrap();
        set(dir.join("CHROMARCH.exe"), exe);
        if let Some(s) = code {
            set(dir.join("CHROMARCH_Data/Managed/Assembly-CSharp.dll"), s);
        }
    }
    #[test]
    fn newest_main_build_only() {
        let root = std::env::temp_dir().join(format!("kg-chromarch-{}", std::process::id()));
        let b = root.join("dots/game_creator/Builds");
        fs::create_dir_all(&b).unwrap();
        assert_eq!(newest(&b), None);
        put(&b, "PlayerMcp", 2000, Some(2000));
        put(&b, "Frontline", 1000, Some(1500));
        put(&b, "PlayerMcpBeforeCities", 9000, Some(9000));
        put(&b, "PlayerMcpCandidate", 9000, Some(9000));
        assert_eq!(newest(&b), Some(b.join("PlayerMcp/CHROMARCH.exe")));
        put(&b, "Frontline", 1000, Some(3000));
        assert_eq!(newest(&b), Some(b.join("Frontline/CHROMARCH.exe")));
        put(&b, "Frontline", 5000, None);
        fs::remove_file(b.join("Frontline/CHROMARCH_Data/Managed/Assembly-CSharp.dll")).unwrap();
        assert_eq!(newest(&b), Some(b.join("PlayerMcp/CHROMARCH.exe")));
        assert_eq!(builds(&root.join("os/kagari/KAGARI.exe")), Some(b.clone()));
        fs::remove_dir_all(&root).unwrap();
    }
    #[test]
    #[ignore = "このPCの実際のビルドを読む"]
    fn real_build() {
        println!("{:?}", newest(&builds(Path::new(r"D:\.company\os\kagari\KAGARI.exe")).unwrap()));
    }
}

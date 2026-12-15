// タスクの資料（旧版の「タスク資料」の移し替え。改善点の整理 B2）。
// 読むだけ。見せる・開くのは「そのタスクに記録されている資料」と「その移動先の候補」だけで、画面から道筋は受け取らない。
// 参照できる範囲は、プロジェクトの上にある .company（なければプロジェクト）の中。範囲の外は開かず、候補も探さない。
use super::*;
use serde::Serialize;
use std::path::Component;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Material {
    kind: String,            // 仕様書・作業ログ・成果物・入力資料
    label: String,           // 記録されているとおりの名前（プロジェクトからの相対パス）
    state: &'static str,     // ok・missing・outside・unreadable
    path: String,            // 解決した場所（表示用）
    findable: bool,          // 「移動先を探す」ができるか（見つからない・ファイルの場所の書き方である）。探すのは押したときだけ
    openable: bool,          // 「原本を開く」ができる種類か（文書・画像・表だけ。実行される種類は開かない）
    cad: bool,               // 「CAD の画面で開く」ができる種類か（同梱の 3D CAD「KATACHI」の設計と STEP）
}
fn scope_of(project: &Path) -> PathBuf {
    project.ancestors().find(|p| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case(".company"))).unwrap_or(project).to_owned()
}
// まだ無いファイルの場所を、.. を畳んで決める（範囲の外へ出る書き方を見分けるため）。
fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}
// 資料の場所と状態。root は canonicalize 済みのプロジェクト。
pub fn place(root: &Path, label: &str) -> (&'static str, PathBuf) {
    let scope = shown(&scope_of(root)).to_lowercase();
    let inside = |p: &Path| {
        let p = shown(p).to_lowercase();
        p == scope || p.strip_prefix(&scope).is_some_and(|rest| rest.starts_with('\\'))
    };
    // \\?\ で始まる場所では「/」が区切りにならず「..」も畳まれないので、先にそろえてから確かめる
    let raw = lexical(&root.join(label.replace('/', "\\")));
    match raw.canonicalize() {
        Ok(p) if !inside(&p) => ("outside", p),
        Ok(p) if p.is_file() => ("ok", p),
        Ok(p) => ("missing", p),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if inside(&raw) { ("missing", raw) } else { ("outside", raw) }
        }
        Err(_) => ("unreadable", raw),
    }
}
// 移動先を探す名前か。AI が入力資料に書く「ファイルの場所でない書き方」（%LOCALAPPDATA%\… のような環境変数・
// ファイル名に使えない字を含む説明）は、プロジェクトの中に同じ名前があっても移動先ではないので探さない。
pub fn searchable(label: &str) -> bool {
    !label.starts_with('%')
        && !label.chars().any(|c| c.is_control() || matches!(c, '<' | '>' | '"' | '|' | '?' | '*'))
        && !label.char_indices().any(|(i, c)| c == ':' && i != 1)
}
// 同じ名前のファイルをプロジェクトの中から探す（移動先の候補）。深さ・数に上限を置く。
// 探すのは、画面で「移動先を探す」を押した資料だけ（一覧を出すときは探さない。プロジェクトの中をたどるので時間がかかる）。
// 名前がいくつあっても、たどるのは1回だけ（見つからない資料1件ごとにたどり直すと、その数だけ待ち時間が延びる）。
// 戻り値は、小文字にした名前 → 候補（プロジェクトからの相対パス。1つの名前に20件まで）。
pub fn candidates(root: &Path, names: &[String]) -> HashMap<String, Vec<String>> {
    fn walk(dir: &Path, root: &Path, depth: usize, budget: &mut usize, found: &mut HashMap<String, Vec<String>>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            if *budget == 0 || found.values().all(|v| v.len() >= 20) {
                return;
            }
            *budget -= 1;
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            let file = entry.file_name().to_string_lossy().into_owned();
            if kind.is_dir() {
                // 取り込んだ外のソース（vendor）と、ほかの枝の作業フォルダー（.worktrees）は、数が多く移動先でもないので入らない
                if depth < 8 && !matches!(file.as_str(), "node_modules" | ".git" | "target" | "dist" | "bin" | "obj" | ".venv" | "EBWebView" | "vendor" | ".worktrees") {
                    walk(&entry.path(), root, depth + 1, budget, found)
                }
            } else if let Some(list) = found.get_mut(&file.to_ascii_lowercase()) {
                if list.len() < 20 {
                    if let Ok(rel) = entry.path().strip_prefix(root) {
                        list.push(rel.to_string_lossy().into_owned())
                    }
                }
            }
        }
    }
    let mut found: HashMap<String, Vec<String>> = names.iter().filter(|n| !n.is_empty()).map(|n| (n.to_ascii_lowercase(), Vec::new())).collect();
    let mut budget = 20000;
    if !found.is_empty() {
        walk(root, root, 0, &mut budget, &mut found);
    }
    for list in found.values_mut() {
        list.sort();
    }
    found
}
pub fn openable(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        matches!(e.to_ascii_lowercase().as_str(), "md" | "markdown" | "txt" | "csv" | "tsv" | "json" | "pdf" | "png" | "jpg" | "jpeg" | "gif" | "webp" | "xlsx" | "docx" | "pptx")
    })
}
// 同梱の 3D CAD「KATACHI」の画面（katachi.exe。build-katachi-desktop.ps1 が KAGARI.exe の隣に置く）で開く種類。
pub fn cad_file(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "sc" | "step" | "stp"))
}
fn cad_app() -> Option<PathBuf> {
    let beside = std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.join("katachi.exe")));
    let dedicated = home().ok().map(|dir| dir.join("katachi").join("katachi.exe"));
    beside.into_iter().chain(dedicated).find(|path| path.is_file())
}
fn shown(path: &Path) -> String {
    let s = path.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_owned()
}
// そのタスクの資料：台帳の3つ（仕様書・作業ログ・成果物）と、実行記録にある入力資料・成果物（新しい実行から）。
// ここでは移動先の候補は探さない（ファイルの有無を見るだけ。プロジェクトの中はたどらない）。
pub fn list(project: &str, docs: &[String], reported: &[(&'static str, String)]) -> Vec<Material> {
    let root = Path::new(project).canonicalize();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let named = docs.iter().zip(["仕様書", "作業ログ", "成果物"]).map(|(d, k)| (k, d.clone()));
    for (kind, label) in named.chain(reported.iter().cloned()) {
        let label = label.trim().to_owned();
        if label.is_empty() || label.chars().count() > 400 || out.len() >= 60 || !seen.insert((kind, label.to_lowercase())) {
            continue;
        }
        let (state, path) = match &root {
            Ok(root) => place(root, &label),
            Err(_) => ("unreadable", Path::new(project).join(&label)),
        };
        out.push(Material { kind: kind.into(), openable: state == "ok" && openable(&path), cad: state == "ok" && cad_file(&path), path: shown(&path), findable: state == "missing" && searchable(&label), label, state });
    }
    out
}
// 見つからない資料1件の、移動先の候補（プロジェクトからの相対パス）。
pub fn candidates_of(root: &Path, item: &Material) -> Vec<String> {
    let name = Path::new(&item.label).file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if !item.findable || name.is_empty() {
        return Vec::new();
    }
    candidates(root, std::slice::from_ref(&name)).remove(&name).unwrap_or_default()
}
fn reported(task: &Task) -> Result<Vec<(&'static str, String)>, String> {
    let base = home()?.join("history");
    let mut runs = Vec::new();
    for folder in task.folders.iter().filter(|f| segment(f)) {
        for run in fs::read_dir(base.join(folder)).into_iter().flatten().flatten() {
            if segment(&run.file_name().to_string_lossy()) {
                runs.push((run.file_name(), run.path()))
            }
        }
    }
    runs.sort_by(|a, b| b.0.cmp(&a.0));
    let mut out = Vec::new();
    for (_, dir) in runs.into_iter().take(20) {
        let record = read(&dir, "task-materials.json", 1048576);
        let Ok(json) = serde_json::from_str::<serde_json::Value>(record.trim_start_matches('\u{feff}')) else { continue };
        for (key, kind) in [("inputs", "入力資料"), ("outputs", "成果物")] {
            for v in json[key].as_array().into_iter().flatten().filter_map(|v| v.as_str()) {
                out.push((kind, v.to_owned()))
            }
        }
    }
    Ok(out)
}
fn of_task(key: &str) -> Result<(PathBuf, Vec<Material>), String> {
    let task = workspace()?.tasks.into_iter().find(|t| t.key == key).ok_or("タスクが見つかりません")?;
    let items = list(&task.project, &task.docs, &reported(&task)?);
    Ok((PathBuf::from(&task.project), items))
}
// 資料の一覧・移動先の候補・プレビュー・開く は、ファイルを読み、プロジェクトの中をたどるので、画面のスレッドでは動かさない（off_screen）。
#[tauri::command]
pub async fn task_materials(key: String) -> Result<Vec<Material>, String> {
    off_screen(move || Ok(of_task(&key)?.1)).await
}
// 「移動先を探す」：画面が選んだ資料（種類と名前）1件だけ、同じ名前のファイルをプロジェクトの中から探す。
#[tauri::command]
pub async fn material_candidates(key: String, kind: String, label: String) -> Result<Vec<String>, String> {
    off_screen(move || {
        let (project, items) = of_task(&key)?;
        let item = items.into_iter().find(|m| m.kind == kind && m.label == label).ok_or("このタスクの資料ではありません")?;
        let root = project.canonicalize().map_err(|_| "プロジェクトの場所を確認できません")?;
        Ok(candidates_of(&root, &item))
    })
    .await
}
// 画面が選んだ資料（種類と名前）を、もう一度そのタスクの記録から探して場所を決める。候補は、その資料の候補の一覧にあるものだけ
// （画面から来た候補は信じず、その資料の候補を探し直して確かめる）。候補を選んでいないとき（資料そのものを開く）は探さない。
fn chosen(key: &str, kind: &str, label: &str, candidate: Option<&str>) -> Result<PathBuf, String> {
    let (project, items) = of_task(key)?;
    let item = items.into_iter().find(|m| m.kind == kind && m.label == label).ok_or("このタスクの資料ではありません")?;
    let root = project.canonicalize().map_err(|_| "プロジェクトの場所を確認できません")?;
    let target = match candidate {
        Some(c) => {
            if !candidates_of(&root, &item).iter().any(|v| v == c) {
                return Err("この資料の候補ではありません".into());
            }
            c.to_owned()
        }
        None => item.label,
    };
    match place(&root, &target) {
        ("ok", path) => Ok(path),
        ("outside", _) => Err("この資料は、このプロジェクトで参照できる範囲の外にあります。開きません。".into()),
        ("missing", _) => Err("ファイルが見つかりません。".into()),
        _ => Err("読み込めません。保存先と読み取り権限を確認してください。".into()),
    }
}
pub fn read_text(path: &Path) -> (&'static str, String) {
    let Ok(file) = fs::File::open(path) else { return ("unavailable", String::new()) };
    let mut bytes = Vec::new();
    if file.take(512 * 1024 + 1).read_to_end(&mut bytes).is_err() {
        return ("unavailable", String::new());
    }
    if bytes.len() > 512 * 1024 {
        return ("failed", String::new());
    }
    match String::from_utf8(bytes) {
        Ok(body) => {
            let body = body.strip_prefix('\u{feff}').unwrap_or(&body);
            if body.trim().is_empty() { ("empty", String::new()) } else { ("loaded", body.to_owned()) }
        }
        Err(_) => ("failed", String::new()),
    }
}
// 読み取り専用のプレビュー（UTF-8・512 KiB まで）。
#[tauri::command]
pub async fn material_text(key: String, kind: String, label: String, candidate: Option<String>) -> Result<serde_json::Value, String> {
    off_screen(move || {
        let path = chosen(&key, &kind, &label, candidate.as_deref())?;
        let (status, body) = read_text(&path);
        Ok(serde_json::json!({ "status": status, "body": body, "path": shown(&path) }))
    })
    .await
}
// 左の欄の「KATACHI（3D CAD）」：同梱の 3D CAD の画面を、ファイルを渡さずに起動する。
#[tauri::command]
pub fn open_cad(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    // 検証用：起動する代わりに、保存フォルダーへ開く先を書き出す。
    if std::env::var_os("KAGARI_OPEN_FIXTURE").is_some() {
        return fs::write(home()?.join("opened-file.txt"), "cad\t").map_err(|e| e.to_string());
    }
    let app = cad_app().ok_or("CAD の画面（katachi.exe）が見つかりません。KAGARI のフォルダーで build-katachi-desktop.ps1 を実行して組み立ててください")?;
    Command::new(app).spawn().map(|_| ()).map_err(|e| e.to_string())
}
// 「原本を開く」（既定のアプリ。文書・画像・表だけ）と「保存場所を開く」。
#[tauri::command]
pub async fn material_open(window: tauri::WebviewWindow, key: String, kind: String, label: String, candidate: Option<String>, how: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    off_screen(move || open_chosen(key, kind, label, candidate, how)).await
}
fn open_chosen(key: String, kind: String, label: String, candidate: Option<String>, how: String) -> Result<(), String> {
    let path = chosen(&key, &kind, &label, candidate.as_deref())?;
    let plain = shown(&path);
    let args = match how.as_str() {
        "original" if openable(&path) => vec![plain.clone()],
        "original" => return Err("この種類のファイルは、KAGARI からは開きません（保存場所を開いて確かめてください）".into()),
        "folder" => vec![format!("/select,{plain}")],
        "cad" if cad_file(&path) => vec![plain.clone()],
        "cad" => return Err("この種類のファイルは、CAD の画面では開きません".into()),
        _ => return Err("開き方が不明です".into()),
    };
    // 検証用：開く代わりに、保存フォルダーへ開く先を書き出す。
    if std::env::var_os("KAGARI_OPEN_FIXTURE").is_some() {
        return fs::write(home()?.join("opened-file.txt"), format!("{how}\t{plain}")).map_err(|e| e.to_string());
    }
    // 「CAD の画面で開く」：同梱の KATACHI の画面に、そのファイルを渡して起動する。
    if how == "cad" {
        let app = cad_app().ok_or("CAD の画面（katachi.exe）が見つかりません。KAGARI のフォルダーで build-katachi-desktop.ps1 を実行して組み立ててください")?;
        return Command::new(app).args(args).spawn().map(|_| ()).map_err(|e| e.to_string());
    }
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsの場所が不明です")?);
    Command::new(system.join("explorer.exe")).args(args).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tree() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        for d in ["out", "archive/2026", "node_modules/x"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        for (f, body) in [("spec.md", "# 仕様"), ("out/spec.md", "# 結果"), ("archive/2026/log.md", "記録"), ("node_modules/x/log.md", "x"), ("empty.md", "  \n"), ("tool.exe", "x"), ("../outside.md", "外")] {
            fs::write(root.join(f), body).unwrap();
        }
        let root = root.canonicalize().unwrap();
        (dir, root)
    }
    #[test]
    fn materials_tell_same_names_missing_outside_and_candidates_apart() {
        let (_keep, root) = tree();
        let project = root.to_string_lossy().into_owned();
        let docs = ["spec.md".to_string(), "moved/log.md".to_string(), "out/spec.md".to_string()];
        let reported = [("入力資料", "..\\outside.md".to_string()), ("成果物", "gone.md".to_string()), ("成果物", "tool.exe".to_string()), ("成果物", "out/spec.md".to_string()), ("入力資料", "../never/x.md".to_string())];
        let items = list(&project, &docs, &reported);
        // 一覧では移動先を探さない。候補は、押した資料1件だけ探す
        let row =|i: usize| (items[i].kind.as_str(), items[i].label.as_str(), items[i].state, items[i].openable, candidates_of(&root, &items[i]));
        assert_eq!(items.len(), 7); // 同じ種類・同じ名前の重なり（成果物 out/spec.md）は1つ
        assert_eq!(row(0), ("仕様書", "spec.md", "ok", true, vec![]));
        assert_eq!(row(1), ("作業ログ", "moved/log.md", "missing", false, vec!["archive\\2026\\log.md".to_string()])); // node_modules の中は候補にしない
        assert_eq!(row(2), ("成果物", "out/spec.md", "ok", true, vec![]));
        assert!(items[0].path.ends_with("project\\spec.md") && items[2].path.ends_with("out\\spec.md") && !items[0].path.starts_with(r"\\?\"));
        assert_eq!(row(3), ("入力資料", "..\\outside.md", "outside", false, vec![])); // あっても範囲の外は開かない・候補も探さない
        assert_eq!(row(4), ("成果物", "gone.md", "missing", false, vec![]));
        assert_eq!(row(5), ("成果物", "tool.exe", "ok", false, vec![])); // 実行される種類は「原本を開く」にしない
        assert_eq!(row(6).2, "outside"); // 無いファイルでも、範囲の外へ出る書き方は外
        assert_eq!(list("Z:\\no\\such\\project", &docs, &[])[0].state, "unreadable");
        // 「移動先を探す」ができるのは、見つからない資料だけ（ある・範囲の外・読めない は探さない）
        assert_eq!(items.iter().map(|m| m.findable).collect::<Vec<_>>(), [false, true, false, false, true, false, false]);
        assert!(!list("Z:\\no\\such\\project", &docs, &[])[0].findable);
    }
    #[test]
    fn candidates_are_found_in_one_pass_and_skip_what_is_not_a_place() {
        let (_keep, root) = tree();
        for d in ["vendor/lib", ".worktrees/other/archive", "deep/a"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        for f in ["vendor/lib/log.md", ".worktrees/other/archive/log.md", "deep/a/Note.MD", "deep/workspace.tsv"] {
            fs::write(root.join(f), "x").unwrap();
        }
        // 名前が2つでも1回でたどる。大文字小文字は区別しない。vendor・.worktrees・node_modules の中は候補にしない
        let found = candidates(&root, &["LOG.md".to_string(), "note.md".to_string(), "none.md".to_string(), String::new()]);
        assert_eq!(found.len(), 3);
        assert_eq!(found["log.md"], vec!["archive\\2026\\log.md".to_string()]);
        assert_eq!(found["note.md"], vec!["deep\\a\\Note.MD".to_string()]);
        assert!(found["none.md"].is_empty());
        // ファイルの場所でない書き方（環境変数・使えない字・説明の中のコロン）は、同じ名前があっても探さない
        for (label, yes) in [("moved/log.md", true), ("C:\\x\\log.md", true), ("%LOCALAPPDATA%\\RustAIWorkspace\\workspace.tsv", false), ("workspace.tsv の行: P", false), ("what?.md", false), ("a|b", false)] {
            assert_eq!(searchable(label), yes, "{label}");
        }
        let project = root.to_string_lossy().into_owned();
        let reported = [("入力資料", "%LOCALAPPDATA%\\RustAIWorkspace\\workspace.tsv".to_string()), ("入力資料", "old/workspace.tsv".to_string()), ("成果物", "moved/note.md".to_string())];
        let items = list(&project, &[], &reported);
        assert_eq!((items[0].state, items[0].findable, candidates_of(&root, &items[0]).len()), ("missing", false, 0));
        assert_eq!(candidates_of(&root, &items[1]), vec!["deep\\workspace.tsv".to_string()]);
        assert_eq!(candidates_of(&root, &items[2]), vec!["deep\\a\\Note.MD".to_string()]);
    }
    #[test]
    fn preview_reads_utf8_text_up_to_the_limit() {
        let (_keep, root) = tree();
        assert_eq!(read_text(&root.join("spec.md")), ("loaded", "# 仕様".to_string()));
        assert_eq!(read_text(&root.join("empty.md")).0, "empty");
        assert_eq!(read_text(&root.join("nothing.md")).0, "unavailable");
        fs::write(root.join("big.md"), "a".repeat(512 * 1024 + 1)).unwrap();
        fs::write(root.join("bin.md"), [0xff, 0xfe, 0x00]).unwrap();
        fs::write(root.join("bom.md"), "\u{feff}本文").unwrap();
        assert_eq!(read_text(&root.join("big.md")).0, "failed");
        assert_eq!(read_text(&root.join("bin.md")).0, "failed");
        assert_eq!(read_text(&root.join("bom.md")), ("loaded", "本文".to_string()));
        for (name, yes) in [("a.sc", true), ("a.STEP", true), ("a.stp", true), ("a.stl", false), ("a.exe", false), ("a", false)] {
            assert_eq!(cad_file(Path::new(name)), yes, "{name}");
        }
        for (name, yes) in [("a.md", true), ("a.PDF", true), ("a.xlsx", true), ("a.exe", false), ("a.ps1", false), ("a.html", false), ("a.lnk", false), ("a", false)] {
            assert_eq!(openable(Path::new(name)), yes, "{name}");
        }
    }
}

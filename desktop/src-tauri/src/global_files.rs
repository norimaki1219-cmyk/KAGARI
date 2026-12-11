use super::*;
use std::io::{BufRead, BufReader};
use std::sync::{Mutex, OnceLock};

type Files = HashMap<PathBuf, String>;
static FOUND: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn category(top: &str) -> &str {
    match top {
        "cycle-plans" => "期間計画",
        "kpi-history" => "KPI",
        "history" => "作業記録",
        "checks" => "品質チェック",
        "document-history" => "資料履歴",
        "skills" => "スキル",
        "draft-images" => "下書き画像",
        "queue-inbox" => "キュー",
        "news.json" => "ニュース",
        "jobs.json" => "案件",
        "project-context" => "プロジェクト資料",
        "workspace.tsv" => "作業台帳",
        _ => "保存記録",
    }
}
fn walk(dir: &Path, kind: &str, files: &mut Files) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(t) = entry.file_type() else { continue };
        if t.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if t.is_dir() {
            if !matches!(name.as_str(), "EBWebView" | "node_modules" | ".git" | "cli") {
                walk(&path, kind, files)
            }
        } else if t.is_file() {
            files.entry(path).or_insert_with(|| kind.to_owned());
        }
    }
}
pub(super) fn catalog(space: &Space) -> Result<Files, String> {
    let mut files = Files::new();
    let base = home()?;
    for e in fs::read_dir(&base).map_err(|e| e.to_string())?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let path = e.path();
        let Ok(t) = e.file_type() else { continue };
        if t.is_symlink() {
            continue;
        }
        if t.is_dir() {
            if name != "cli" {
                walk(&path, category(&name), &mut files)
            }
        } else if t.is_file() {
            files.insert(path, category(&name).into());
        }
    }
    for root in &space.projects {
        let p = Path::new(root);
        walk(&p.join(".kagari"), "プロジェクト設定", &mut files);
        walk(&p.join("docs"), "プロジェクト資料", &mut files);
        for e in fs::read_dir(p).into_iter().flatten().flatten() {
            let path = e.path();
            if path
                .extension()
                .is_some_and(|v| v.eq_ignore_ascii_case("md"))
            {
                files.entry(path).or_insert("プロジェクト資料".into());
            }
        }
    }
    for t in &space.tasks {
        let root = Path::new(&t.project);
        for (doc, kind) in t.docs.iter().zip(["仕様書", "作業ログ", "成果物"]) {
            if !doc.is_empty() {
                let p = root.join(doc);
                if p.is_file() {
                    files.insert(p, kind.into());
                }
            }
        }
        for folder in &t.folders {
            if !segment(folder) {
                continue;
            }
            for run in fs::read_dir(base.join("history").join(folder))
                .into_iter()
                .flatten()
                .flatten()
            {
                let record = read(&run.path(), "task-materials.json", 1048576);
                if let Ok(json) =
                    serde_json::from_str::<serde_json::Value>(record.trim_start_matches('\u{feff}'))
                {
                    for (key, kind) in [("inputs", "入力資料"), ("outputs", "成果物")] {
                        for v in json[key]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|v| v.as_str())
                        {
                            let path = root.join(v);
                            if path.starts_with(root) && path.is_file() {
                                files.entry(path).or_insert(kind.into());
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(files)
}
fn excerpt(line: &str, q: &str) -> Option<String> {
    let folded = line.to_lowercase();
    let at = folded.find(q)?;
    let offset = folded[..at].chars().count().saturating_sub(38);
    Some(line.chars().skip(offset).take(200).collect())
}
fn match_text(p: &Path, q: &str) -> Option<String> {
    let mut f = BufReader::new(fs::File::open(p).ok()?);
    let prefix = f.fill_buf().ok()?;
    if prefix.starts_with(&[0xff, 0xfe]) || prefix.starts_with(&[0xfe, 0xff]) {
        let little = prefix[0] == 0xff;
        let mut raw = Vec::new();
        f.read_to_end(&mut raw).ok()?;
        let units = raw[2..]
            .chunks_exact(2)
            .map(|c| {
                if little {
                    u16::from_le_bytes([c[0], c[1]])
                } else {
                    u16::from_be_bytes([c[0], c[1]])
                }
            })
            .collect::<Vec<_>>();
        return String::from_utf16_lossy(&units)
            .lines()
            .find_map(|s| excerpt(s, q));
    }
    if prefix.contains(&0) {
        return None;
    }
    let mut line = Vec::new();
    loop {
        line.clear();
        if f.read_until(b'\n', &mut line).ok()? == 0 {
            return None;
        }
        if let Some(hit) = excerpt(String::from_utf8_lossy(&line).trim(), q) {
            return Some(hit);
        }
    }
}
pub(super) fn search(files: Files, q: &str, hits: &mut Vec<SearchHit>) {
    let mut files: Vec<_> = files.into_iter().collect();
    files.sort_by(|a, b| a.0.cmp(&b.0));
    let mut found = Vec::new();
    for (p, kind) in files {
        let source = p.to_string_lossy().into_owned();
        let name = p.file_name().unwrap_or_default().to_string_lossy();
        let matched = source.to_lowercase().contains(q) || kind.to_lowercase().contains(q);
        let snippet = match_text(&p, q).or_else(|| matched.then(|| name.into_owned()));
        if let Some(snippet) = snippet {
            found.push(source.clone());
            hits.push(SearchHit {
                task: String::new(),
                run: String::new(),
                kind,
                source,
                snippet,
            });
        }
    }
    if let Ok(mut allowed) = FOUND.get_or_init(Default::default).lock() {
        allowed.extend(found)
    }
}
#[tauri::command]
pub(super) fn locate_source(source: String) -> Result<(), String> {
    if !FOUND
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?
        .contains(&source)
        || !Path::new(&source).is_file()
    {
        return Err("ファイルを確認できません".into());
    }
    let path = source.strip_prefix(r"\\?\").unwrap_or(&source);
    Command::new("explorer.exe")
        .arg(format!("/select,{path}"))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

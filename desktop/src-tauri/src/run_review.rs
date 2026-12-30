use super::*;
use sha2::{Digest, Sha256};
use std::io::{Seek, SeekFrom};
#[derive(Serialize, serde::Deserialize)]
pub struct Review {
    verdict: String,
    note: String,
    revision: String,
}
fn run_dir(key: &str, run: &str) -> Result<PathBuf, String> {
    let (folder, stamp) = run
        .split_once('/')
        .filter(|(a, b)| segment(a) && segment(b))
        .ok_or("履歴IDが不正です")?;
    if !workspace()?
        .tasks
        .iter()
        .any(|t| t.key == key && t.folders.iter().any(|f| f == folder))
    {
        return Err("タスクと履歴が一致しません".into());
    }
    let base = home()?
        .join("history")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let p = base.join(folder).join(stamp);
    if p.canonicalize().map_err(|e| e.to_string())? != p || !p.join("meta.txt").is_file() {
        return Err("履歴を確認できません".into());
    }
    Ok(p)
}
fn revision(dir: &Path) -> Result<String, String> {
    let mut path = dir.join("reply.md");
    if !path.exists() {
        path = dir.join("reply.txt")
    }
    if !path.is_file() || dir.join("error.txt").is_file() {
        return Ok(String::new());
    }
    let mut hash = Sha256::new();
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let n = std::io::copy(&mut f, &mut hash).map_err(|e| e.to_string())?;
    Ok(if n == 0 {
        String::new()
    } else {
        format!("{:x}", hash.finalize())
    })
}
fn log_tail(dir: &Path) -> Result<String, String> {
    let mut f = match fs::File::open(dir.join("partial.txt")) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
        Err(e) => return Err(e.to_string()),
    };
    let start = f
        .metadata()
        .map_err(|e| e.to_string())?
        .len()
        .saturating_sub(65536);
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let mut b = vec![];
    f.take(65536)
        .read_to_end(&mut b)
        .map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&b).into_owned())
}
fn operations(dir: &Path) -> Result<Vec<(String,String)>,String> {
    use std::io::{BufRead,BufReader};
    let file=match fs::File::open(dir.join("partial.txt")) {
        Ok(f)=>f, Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(vec![]), Err(e)=>return Err(e.to_string())
    };
    let mut rows=Vec::new();
    for line in BufReader::new(file).split(b'\n') {
        let bytes=line.map_err(|e|e.to_string())?;
        let line=String::from_utf8_lossy(&bytes);
        let Some((kind,body))=line.split_once('　') else {continue};
        let label=match kind {
            "AI"=>"AIの報告","file_change"=>"ファイル変更","web_search"=>"ウェブ検索","mcp_tool_call"=>"ツール呼び出し","collab_tool_call"=>"他のAIへ依頼","ツールエラー"|"ツール結果"=>kind,
            k if k.starts_with("コマンド終了（終了コード ") && k.ends_with('）')=>k,_=>continue
        };
        let detail=if kind=="AI" {body.trim().chars().take(140).collect()} else {String::new()};
        rows.push((label.to_string(),detail));
    }
    Ok(rows)
}
#[derive(Serialize)]
pub struct Inspection {
    operations: Vec<(String,String)>,
    stage: String,
    tool: String,
    latest: String,
    question: String,
    log: String,
    plan: String,
    output: String,
    revision: String,
    review: Option<Review>,
    check: Option<CheckReport>,
}
#[tauri::command]
pub async fn inspect_run(key: String, run: String) -> Result<Inspection, String> {
    off_screen(move || inspect(key, run)).await
}
fn inspect(key: String, run: String) -> Result<Inspection, String> {
    let dir = run_dir(&key, &run)?;
    let revision = revision(&dir)?;
    let review = match fs::read(dir.join("quality-review.json")) {
        Ok(bytes) => Some(serde_json::from_slice::<Review>(&bytes).map_err(|e| e.to_string())?)
            .filter(|v| v.revision == revision),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    Ok(Inspection {
        operations: operations(&dir)?,
        tool: read(&dir, "last-tool.txt", 2048),
        latest: read(&dir, "latest-event.txt", 2048),
        question: read(&dir, "question.txt", 65536),
        stage: read(&dir, "activity.txt", 2048),
        log: log_tail(&dir)?,
        plan: read(&dir, "execution-plan.md", 65536),
        output: message(&dir, "reply"),
        revision,
        review,
        check: check_of(key, Some(run))?,
    })
}
#[tauri::command]
pub fn save_review(
    key: String,
    run: String,
    expected: String,
    verdict: String,
    note: String,
) -> Result<(), String> {
    if !matches!(verdict.as_str(), "合格" | "要修正")
        || verdict == "要修正" && note.trim().is_empty()
    {
        return Err("修正点を入力してください".into());
    }
    let dir = run_dir(&key, &run)?;
    let revision = revision(&dir)?;
    if revision.is_empty() || revision != expected {
        return Err("成果が更新されています。再読込してください".into());
    }
    let bytes = serde_json::to_vec(&Review {
        verdict,
        note,
        revision,
    })
    .map_err(|e| e.to_string())?;
    let tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    use std::io::Write;
    tmp.as_file().write_all(&bytes).map_err(|e| e.to_string())?;
    tmp.persist(dir.join("quality-review.json"))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn move_conversation(key: String, run: String, target: String) -> Result<String,String> {
    use std::io::Write;
    let dir = run_dir(&key, &run)?;
    let turns = history_of(key)?;
    let group = if target == "new" {
        format!("manual-{}-{}", run, std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e|e.to_string())?.as_nanos())
    } else {
        turns.iter().find(|v| v.group == target).ok_or("移動先の依頼が見つかりません")?.group.clone()
    };
    let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    tmp.write_all(group.as_bytes()).map_err(|e| e.to_string())?;
    tmp.persist(dir.join("conversation-group.id")).map_err(|e| e.to_string())?;
    Ok(group)
}

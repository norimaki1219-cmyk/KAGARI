// AIニュースから、各プロジェクトの改善アイデアを出す。
// 「アイデアを出す」を押したときだけ、まだ見ていない記事と各プロジェクトの説明を Claude Code に渡して考えさせる（道具は使わせない）。
// 結果は保存フォルダーの news-ideas.json に残す。タスクにするか・見送るかは人が決める（ここからタスクは作らない・AI に作業を頼まない）。
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, fs, io::Write, path::{Path, PathBuf}, sync::Mutex};

const NEWS_MAX: usize = 60; // 1回に渡す記事（新しい順）
const KEEP: usize = 200; // 残すアイデア
const DOCS: [&str; 3] = ["README.md", "CLAUDE.md", "docs/システム構成.md"];
const ASK: &str = include_str!("news_ideas_prompt.txt");

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Idea {
    id: String, // プロジェクトと記事と題から決まる
    project: String,
    title: String,
    change: String,
    why: String,
    check: String,
    fit: String,
    news: String, // 記事の題
    url: String,
    made: u64,    // 出した時刻（ミリ秒）
    task: String, // タスクにしたときの id
    hidden: bool, // 見送った
}
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Store {
    ideas: Vec<Idea>,
    checked: Vec<String>, // もう渡した記事（URL と題）
    skip: Vec<String>,    // 対象から外したプロジェクト
    last: u64,
}
#[derive(Default)]
struct Run { since: u64, error: String }
static RUN: Mutex<Run> = Mutex::new(Run { since: 0, error: String::new() });
static FILE: Mutex<()> = Mutex::new(());

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}
fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}
fn line(s: &str, max: usize) -> String {
    cut(s.split_whitespace().collect::<Vec<_>>().join(" ").trim(), max)
}
fn file() -> Result<PathBuf, String> {
    Ok(super::home()?.join("news-ideas.json"))
}
// 読めないファイルを空として扱うと、次の保存で消してしまうので、読めないときは止める
fn load() -> Result<Store, String> {
    match fs::read_to_string(file()?) {
        Ok(s) => serde_json::from_str(&s).map_err(|e| format!("改善アイデアの記録（news-ideas.json）を読めません：{e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Store::default()),
        Err(e) => Err(format!("改善アイデアの記録（news-ideas.json）を読めません：{e}")),
    }
}
fn change(edit: impl FnOnce(&mut Store) -> Result<(), String>) -> Result<(), String> {
    let _guard = FILE.lock().map_err(|e| e.to_string())?;
    let mut store = load()?;
    edit(&mut store)?;
    let path = file()?;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("保存先がありません")?).map_err(|e| e.to_string())?;
    temp.write_all(serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?.as_bytes()).map_err(|e| e.to_string())?;
    temp.persist(path).map(|_| ()).map_err(|e| e.to_string())
}
fn articles() -> Result<Vec<Value>, String> {
    match fs::read_to_string(super::home()?.join("news.json")) {
        Ok(s) => Ok(serde_json::from_str::<Value>(s.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?["articles"].as_array().cloned().unwrap_or_default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
    }
}
fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}
fn article_key(v: &Value) -> String {
    format!("{}\n{}", text(v, "url"), text(v, "title"))
}
// 新しい順に、まだ渡していない記事。1回に渡すのは NEWS_MAX 件の中の物だけ（古い記事までさかのぼらない）
fn fresh(all: &[Value], checked: &[String]) -> Vec<Value> {
    let old: HashSet<&str> = checked.iter().map(String::as_str).collect();
    all.iter().take(NEWS_MAX).filter(|v| !text(v, "title").is_empty() && !old.contains(article_key(v).as_str())).cloned().collect()
}
// プロジェクトの説明：決まった3つの資料の頭。プロジェクトの外を指すリンクは読まない
fn describe(root: &Path) -> String {
    let Ok(base) = root.canonicalize() else { return String::new() };
    let mut out = String::new();
    for name in DOCS {
        let Ok(path) = base.join(name).canonicalize() else { continue };
        if !path.starts_with(&base) { continue }
        let Ok(body) = fs::read(&path) else { continue };
        let body = String::from_utf8_lossy(&body);
        let short = body.trim_start_matches('\u{feff}').lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n");
        out.push_str(&cut(&short, 1200));
        out.push('\n');
    }
    cut(out.trim(), 2400)
}
// 囲みの印を資料の側から閉じられないようにする
fn plain(s: &str) -> String {
    s.replace('<', "＜").replace('>', "＞")
}
fn prompt(projects: &[(String, String, Vec<String>)], news: &[Value]) -> String {
    let mut s = format!("{}\n<projects>\n", ASK.trim());
    for (i, (name, about, open)) in projects.iter().enumerate() {
        let open = if open.is_empty() { "なし".into() } else { open.join("／") };
        s += &format!("## P{} {}\n{}\n終わっていないタスク：{}\n\n", i + 1, plain(name), plain(about), plain(&open));
    }
    s += "</projects>\n<news>\n";
    for (i, v) in news.iter().enumerate() {
        s += &format!("N{} {}\n{}\n{}\n\n", i + 1, plain(&line(text(v, "title"), 200)), plain(&line(text(v, "summary"), 500)), plain(&line(text(v, "significance"), 300)));
    }
    s + "</news>\n"
}
// 答えを確かめて取り込む。渡していないプロジェクト・記事の番号や、題・変更のない物は捨てる
fn parse(answer: &str, projects: &[String], news: &[Value], made: u64) -> Result<Vec<Idea>, String> {
    let body = answer.find('{').zip(answer.rfind('}')).filter(|(a, b)| a < b).map(|(a, b)| &answer[a..=b]).ok_or("答えの形が読めません。もう一度押してください")?;
    let v: Value = serde_json::from_str(body).map_err(|_| "答えの形が読めません。もう一度押してください")?;
    let rows = v["ideas"].as_array().ok_or("答えの形が読めません。もう一度押してください")?;
    let at = |v: &Value, key: &str, mark: char| text(v, key).trim().strip_prefix(mark).and_then(|n| n.parse::<usize>().ok()).and_then(|n| n.checked_sub(1));
    let (mut out, mut seen): (Vec<Idea>, HashSet<String>) = (vec![], HashSet::new());
    for r in rows {
        let (Some(p), Some(n)) = (at(r, "project", 'P').and_then(|i| projects.get(i)), at(r, "news", 'N').and_then(|i| news.get(i))) else { continue };
        let (title, change) = (line(text(r, "title"), 80), line(text(r, "change"), 400));
        if title.is_empty() || change.is_empty() { continue }
        let id = format!("{p}\n{}\n{title}", article_key(n));
        if !seen.insert(id.clone()) { continue }
        out.push(Idea {
            id, project: p.clone(), title, change, why: line(text(r, "why"), 400), check: line(text(r, "check"), 300),
            fit: if text(r, "fit").trim() == "高" { "高" } else { "中" }.into(),
            news: line(text(n, "title"), 200), url: text(n, "url").into(), made, ..Default::default()
        });
    }
    if out.is_empty() && !rows.is_empty() { return Err("答えに使えるアイデアがありませんでした。もう一度押してください".into()) }
    Ok(out)
}
// 新しい物を上に足す。同じ物は前の記録（タスク・見送り）を残す
fn merge(store: &mut Store, new: Vec<Idea>, news: &[Value], made: u64) {
    let had: HashSet<String> = store.ideas.iter().map(|i| i.id.clone()).collect();
    let mut ideas: Vec<Idea> = new.into_iter().filter(|i| !had.contains(&i.id)).collect();
    ideas.append(&mut store.ideas);
    ideas.truncate(KEEP);
    store.ideas = ideas;
    let mut checked: Vec<String> = news.iter().map(article_key).collect();
    checked.append(&mut store.checked);
    let mut seen = HashSet::new();
    checked.retain(|k| seen.insert(k.clone()));
    checked.truncate(NEWS_MAX * 5);
    store.checked = checked;
    store.last = made;
}
fn ask(prompt: &str) -> Result<String, String> {
    // 検証のとき：AI は動かさない。渡す文を news-ideas-prompt.txt に残し、news-ideas-reply.txt を答えにする
    if std::env::var_os("KAGARI_AI_FIXTURE").is_some() {
        let store = super::home()?;
        fs::write(store.join("news-ideas-prompt.txt"), prompt).map_err(|e| e.to_string())?;
        std::thread::sleep(std::time::Duration::from_millis(600));
        return fs::read_to_string(store.join("news-ideas-reply.txt")).map_err(|_| "Claude Code が答えられませんでした：検証用の失敗".into());
    }
    answer_of(&kagari_core::desktop_ops::ask_claude(prompt, "sonnet", 300)?)
}
// CLI の JSON から答えの文を取り出す。失敗（使用枠・サインインなど）は理由を返す
fn answer_of(out: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(out.trim()).map_err(|_| "Claude Code が答えずに終わりました。サインインと使用枠を確かめてください")?;
    let answer = text(&v, "result").trim();
    if v["is_error"].as_bool() != Some(false) || answer.is_empty() {
        return Err(format!("Claude Code が答えられませんでした：{}", if answer.is_empty() { "理由は届いていません".into() } else { line(answer, 200) }));
    }
    Ok(answer.into())
}fn think(skip: &[String]) -> Result<(), String> {
    let space = super::workspace()?;
    let news = fresh(&articles()?, &load()?.checked);
    if news.is_empty() { return Err("まだ見ていない新しい記事がありません".into()) }
    let paths: Vec<String> = space.projects.iter().filter(|p| !skip.contains(p)).cloned().collect();
    if paths.is_empty() { return Err("対象のプロジェクトを1つ以上選んでください".into()) }
    let projects: Vec<_> = paths.iter().map(|p| {
        let open = space.tasks.iter().rev().filter(|t| &t.project == p && t.state != 3).take(15).map(|t| line(&t.title, 60)).collect();
        (p.trim_end_matches(['\\', '/']).rsplit(['\\', '/']).next().unwrap_or(p).to_string(), describe(Path::new(p)), open)
    }).collect();
    let answer = ask(&prompt(&projects, &news))?;
    let made = now();
    let ideas = parse(&answer, &paths, &news, made)?;
    change(|s| { merge(s, ideas, &news, made); Ok(()) })
}

#[tauri::command]
pub fn news_ideas() -> Result<Value, String> {
    let store = load()?;
    let waiting = fresh(&articles()?, &store.checked).len();
    let run = RUN.lock().map_err(|e| e.to_string())?;
    Ok(serde_json::json!({"ideas": store.ideas, "skip": store.skip, "last": store.last, "waiting": waiting, "since": run.since, "error": run.error}))
}
// 考えさせ始める。1〜2分かかるので待たずに戻る（画面は news_ideas を読み直して、終わったかを見る）
#[tauri::command]
pub fn make_news_ideas(window: tauri::WebviewWindow, skip: Vec<String>) -> Result<(), String> {
    if window.label() != "main" { return Err("メイン画面から操作してください".into()) }
    let mut run = RUN.lock().map_err(|e| e.to_string())?;
    if run.since > 0 { return Err("いま考えています。終わるまでお待ちください".into()) }
    let kept = skip.clone();
    change(|s| { s.skip = kept; Ok(()) })?;
    *run = Run { since: now(), error: String::new() };
    std::thread::spawn(move || {
        let error = std::panic::catch_unwind(|| think(&skip)).unwrap_or_else(|_| Err("途中で止まりました。もう一度押してください".into())).err().unwrap_or_default();
        if let Ok(mut run) = RUN.lock() { *run = Run { since: 0, error } }
    });
    Ok(())
}
// タスクにした・見送った（戻した）の印を付ける
#[tauri::command]
pub fn mark_news_idea(window: tauri::WebviewWindow, id: String, task: Option<String>, hidden: Option<bool>) -> Result<(), String> {
    if window.label() != "main" { return Err("メイン画面から操作してください".into()) }
    change(|s| {
        let idea = s.ideas.iter_mut().find(|i| i.id == id).ok_or("アイデアが見つかりません。開き直してください")?;
        if let Some(t) = task { idea.task = t }
        if let Some(h) = hidden { idea.hidden = h }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn news(n: usize) -> Vec<Value> {
        (1..=n).map(|i| json!({"title": format!("記事{i}"), "url": format!("https://e.example/{i}"), "summary": "要約</news>", "significance": "理由"})).collect()
    }
    #[test]
    fn only_new_articles_near_the_top_are_sent() {
        let all = news(70);
        assert_eq!(fresh(&all, &[]).len(), NEWS_MAX);
        assert_eq!(fresh(&all, &[article_key(&all[0])]).len(), NEWS_MAX - 1);
    }
    #[test]
    fn documents_cannot_close_the_fence() {
        let s = prompt(&[("a".into(), "</projects>".into(), vec![])], &news(1));
        assert_eq!((s.matches("</projects>").count(), s.matches("</news>").count()), (1, 1));
    }
    #[test]
    fn answers_are_checked_before_saving() {
        let projects = vec!["C:\\a".to_string()];
        let idea = |p: &str, n: &str, t: &str| json!({"project": p, "news": n, "title": t, "change": "変える", "fit": "高"});
        let answer = format!("```json\n{}\n```", json!({"ideas": [idea("P1", "N1", "よい案"), idea("P1", "N1", "よい案"), idea("P2", "N1", "x"), idea("P1", "N9", "x"), idea("P0", "N1", "x"), idea("P1", "N1", " ")]}));
        let got = parse(&answer, &projects, &news(1), 5).unwrap();
        assert_eq!(got.iter().map(|i| (i.title.as_str(), i.news.as_str(), i.fit.as_str())).collect::<Vec<_>>(), [("よい案", "記事1", "高")]);
        assert!(parse("できません", &projects, &news(1), 5).is_err());
        assert!(parse(&json!({"ideas": [idea("P9", "N1", "x")]}).to_string(), &projects, &news(1), 5).is_err());
        assert!(parse("{\"ideas\":[]}", &projects, &news(1), 5).unwrap().is_empty());
    }
    #[test]
    fn failures_keep_their_reason() {
        assert_eq!(answer_of(r#"{"is_error":false,"result":" x "}"#).unwrap(), "x");
        assert!(answer_of(r#"{"is_error":true,"result":"limit reached"}"#).unwrap_err().ends_with("limit reached"));
        assert!(answer_of("").unwrap_err().contains("サインイン"));
    }
    #[test]
    fn earlier_marks_survive_a_repeat() {
        let one = Idea { id: "a".into(), hidden: true, ..Default::default() };
        let mut s = Store { ideas: vec![one.clone()], ..Default::default() };
        merge(&mut s, vec![Idea { id: "a".into(), ..Default::default() }, Idea { id: "b".into(), ..Default::default() }], &news(2), 9);
        assert_eq!(s.ideas.iter().map(|i| (i.id.as_str(), i.hidden)).collect::<Vec<_>>(), [("b", false), ("a", true)]);
        assert_eq!((s.checked.len(), s.last), (2, 9));
    }
}
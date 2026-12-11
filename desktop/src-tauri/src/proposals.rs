// 改善提案（旧版の「改善提案 → 下書き → AI に依頼」の移し替え。改善点の整理 B3）。
// 件数を読むことと、提案を「下書きのタスク」にすることだけを行う。ここからは AI に送らない（送るのはタスクの画面の「送信」）。
use serde::Serialize;

#[derive(Serialize)]
pub struct Facts {
    root: String,
    counts: [usize; 5],
    baseline: Option<[usize; 4]>,
}
#[tauri::command]
pub fn proposal_facts(project: String) -> Result<Facts, String> {
    let f = kagari_core::desktop_ops::proposal_facts(&project)?;
    Ok(Facts { root: f.root, counts: f.counts, baseline: f.baseline })
}
// 下書きにできる長さか（題は1行・200字まで、本文は4000字まで）。
pub fn fits(title: &str, body: &str) -> bool {
    let t = title.trim();
    !t.is_empty() && t.chars().count() <= 200 && !t.contains(['\n', '\r', '\t']) && !body.trim().is_empty() && body.chars().count() <= 4000
}
#[tauri::command]
pub fn propose_task(window: tauri::WebviewWindow, source: String, title: String, body: String) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("メイン画面から操作してください".into());
    }
    if !fits(&title, &body) {
        return Err("改善案の題か本文を確かめてください（題は1行で200字まで、本文は4000字まで）".into());
    }
    let (key, created) = kagari_core::desktop_ops::propose(&source, &title, &body)?;
    Ok(serde_json::json!({ "key": key, "created": created }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn proposals_take_one_line_titles_and_bounded_bodies() {
        assert!(fits("確認待ちを続けてレビューできる画面を追加する", "根拠　x"));
        for (title, body) in [("", "x"), ("  ", "x"), ("a\nb", "x"), ("a\tb", "x"), ("a", ""), ("a", "  ")] {
            assert!(!fits(title, body), "{title:?} {body:?}");
        }
        assert!(!fits(&"あ".repeat(201), "x"));
        assert!(fits(&"あ".repeat(200), &"あ".repeat(4000)));
        assert!(!fits("a", &"あ".repeat(4001)));
    }
}

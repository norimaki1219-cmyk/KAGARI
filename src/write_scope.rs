//! Preflight for explicit file destinations in the user's message. This is a
//! usability check, not a replacement for either agent's filesystem policy.
use super::{execution_dir, Path, PathBuf, Result, Task};
use std::path::Component;

fn normal(path: &Path) -> PathBuf {
    // Windows verbatim paths otherwise keep ".." and treat "/" literally.
    let text = path.to_string_lossy().replace('/', "\\");
    let plain = if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
    };
    let mut out = PathBuf::new();
    for part in Path::new(&plain).components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            _ => out.push(part),
        }
    }
    out
}

fn inside(path: &Path, root: &Path) -> bool {
    let mut parts = path.components();
    root.is_absolute()
        && root.components().all(|r| {
            parts
                .next()
                .is_some_and(|p| p.as_os_str().eq_ignore_ascii_case(r.as_os_str()))
        })
}

struct Scope<'a> {
    project: PathBuf,
    cwd: PathBuf,
    projects: &'a [String],
}

impl Scope<'_> {
    fn destination(&self, raw: &str) -> Option<PathBuf> {
        let token = raw.replace('/', "\\");
        let path = Path::new(&token);
        if path.is_absolute() {
            return Some(normal(path));
        }
        if path.has_root() {
            return Some(normal(&self.cwd.join(path)));
        }
        if token.contains(':') {
            return None;
        }
        // Company-relative department names are common in task descriptions.
        // An explicit .\ always selects the working directory.
        if let Some(company) = self.project.ancestors().find(|p| {
            p.file_name()
                .is_some_and(|n| n.eq_ignore_ascii_case(".company"))
        }) {
            let (first, rest) = token.split_once('\\').unwrap_or((&token, ""));
            if first == "秘書室" || first.eq_ignore_ascii_case("secretary") {
                return Some(normal(&company.join("secretary").join(rest)));
            }
            if !rest.is_empty() && !first.starts_with('.') {
                let target = normal(&company.join(path));
                if self.projects.iter().any(|p| {
                    let other = normal(Path::new(p));
                    other != company && inside(&other, company) && inside(&target, &other)
                }) && !self.cwd.join(first).exists()
                {
                    return Some(target);
                }
            }
        }
        token.contains('\\').then(|| normal(&self.cwd.join(path)))
    }
}

#[rustfmt::skip]
const WRITES: &[&str] = &[
    "追記", "書き込", "書きこ", "書込", "書いて", "書く", "書き足", "保存", "作成", "編集",
    "修正", "変更", "更新", "追加", "記録", "上書き", "置換", "削除", "出力", "コピー",
    "移動", "作って", "直して", "足す", "反映", "書き出", "置いて",
];

#[rustfmt::skip]
const NON_REQUESTS: &[&str] = &[
    "しない", "せず", "不要", "禁止", "済", "した", "しました", "され", "でき", "拒否",
    "まない", "まず", "んだ", "み拒否", "みの拒否", "みを拒否", "履歴", "日時", "内容",
    "結果", "の有無", "はしない", "は不要", "は禁止", "みはしない", "み禁止", "みは不要",
    "いた", "状況", "を確認", "を参照", "を読", "を調べ", "がある", "の確認", "の調査",
];

fn write_after(text: &str) -> bool {
    let text = text.trim_start_matches(['`', '"', '\'', '」', '）', ')', ' ', '\t']);
    let Some((pos, verb)) = WRITES
        .iter()
        .filter_map(|v| text.find(v).map(|pos| (pos, *v)))
        .min_by_key(|m| m.0)
    else {
        return false;
    };
    let before = &text[..pos];
    let after = &text[pos + verb.len()..];
    // Read/copy sources often precede a local destination in the same sentence.
    // A note in parentheses can itself cite a different source or date.
    let lead = before.split(['（', '(']).next().unwrap_or_default();
    let reads = [
        "読",
        "参照",
        "確認",
        "調査",
        "から",
        "比較",
        "見て",
        "対象外",
        "禁止",
    ];
    before.chars().count() <= 80
        && !reads.iter().any(|s| lead.contains(s))
        && !NON_REQUESTS.iter().any(|s| after.starts_with(s))
}

#[rustfmt::skip]
const PREFIXES: &[&str] = &[
    "書き込み先", "追記先", "保存先", "出力先", "編集対象", "更新対象", "作成先",
    "write to", "write", "append to", "save to", "create", "update", "edit", "delete",
    "set-content", "add-content", "out-file", ">",
];

fn write_before(text: &str) -> bool {
    let tail = &text[text.char_indices().rev().nth(40).map_or(0, |p| p.0)..];
    let prefix = tail
        .trim_end_matches(['`', '"', '\'', '「', '（', '(', ' ', '\t', ':', '：'])
        .to_ascii_lowercase();
    PREFIXES.iter().any(|v| {
        prefix.strip_suffix(v).is_some_and(|s| {
            !v.is_ascii()
                || *v == ">"
                || s.is_empty()
                || (s.ends_with(char::is_whitespace)
                    && !s.ends_with("not ")
                    && !s.ends_with("don't "))
        })
    })
}

fn path_like(token: &str) -> bool {
    // A date such as 11/21 in a description must not break the destination/verb pair.
    token == "秘書室"
        || token.eq_ignore_ascii_case("secretary")
        || (token.contains(['/', '\\'])
            && !token.contains("://")
            && !token.bytes().all(|c| c.is_ascii_digit() || c == b'/'))
}

// Keep quoted paths with spaces intact. Split bare paths at Japanese particles
// so a request like "…/a.mdを読み…/b.mdに追記" has two independent targets.
fn candidates(line: &str) -> Vec<(usize, usize)> {
    let mut result = Vec::new();
    let mut cursor = 0;
    while cursor < line.len() {
        let rest = &line[cursor..];
        let c = rest.chars().next().unwrap();
        let quoted = match c {
            '`' | '"' | '\'' => Some(c),
            '「' => Some('」'),
            _ => None,
        };
        let start = cursor;
        if let Some(end) = quoted {
            cursor += c.len_utf8();
            if let Some(n) = line[cursor..].find(end) {
                let value = &line[cursor..cursor + n];
                if path_like(value) {
                    result.push((cursor, cursor + n));
                }
                cursor += n + end.len_utf8();
            }
            continue;
        }
        if rest.starts_with("秘書室") {
            cursor += "秘書室".len();
        } else if c.is_ascii_alphanumeric() || ".\\/_-".contains(c) {
            let mut path = false;
            for ch in rest.chars() {
                if ch.is_whitespace()
                    || "`\"'「」()（）<>、,：・[]".contains(ch)
                    || (!ch.is_ascii() && (!path || "にへをとのでかは".contains(ch)))
                {
                    break;
                }
                path |= matches!(ch, '/' | '\\');
                cursor += ch.len_utf8();
            }
        } else {
            cursor += c.len_utf8();
            continue;
        }
        if path_like(&line[start..cursor]) {
            result.push((start, cursor));
        }
    }
    result
}

// Headings the desktop puts above a task that the user does themselves: done,
// not yet (asking how), or reporting its result. The bullets right below quote
// that task and do not ask the agent to write. Kept in step with
// desktop/src/next-step.js by check-next-step.cjs.
const USER_STEPS: &[&str] = &[
    "次のことを済ませました。続きを進めてください。",
    "次のことは、まだ済んでいません。やり方を教えてください。",
    "次のことについて、結果・答えを知らせます。",
];

// Answers the desktop builds for the AI's questions start with a copy of the
// question: "D8（os/other を直してよいか）：許可する" or "「…」への返事：はい".
// That copy is the agent's own wording, not a request from the user, so only
// the answer after it is checked. Kept in step with desktop/src/next-step.js.
fn answer_part(line: &str) -> &str {
    const REPLY: &str = "」への返事：";
    if let Some(p) = line.strip_prefix('「').and_then(|rest| rest.find(REPLY)) {
        return &line['「'.len_utf8() + p + REPLY.len()..];
    }
    let Some(open) = line.find('（') else {
        return line;
    };
    let id = &line[..open];
    if !(2..=8).contains(&id.len())
        || !id.starts_with(|c: char| c.is_ascii_uppercase())
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return line;
    }
    let mut depth = 0;
    for (i, c) in line[open..].char_indices() {
        match c {
            '（' => depth += 1,
            '）' => {
                depth -= 1;
                if depth == 0 {
                    let rest = &line[open + i + c.len_utf8()..];
                    return if rest.starts_with(['：', 'は']) { rest } else { line };
                }
            }
            _ => {}
        }
    }
    line
}

pub(super) fn check(task: &Task, agent: usize, projects: &[String], request: &str) -> Result<()> {
    let scope = Scope {
        project: normal(Path::new(&task.project)),
        cwd: normal(execution_dir(task, agent)),
        projects,
    };
    // Codex's workspace starts at its working directory. Claude's Edit rule
    // names the project even when the session was opened in a parent folder.
    let root = if agent == 0 && inside(&scope.cwd, &scope.project) {
        &scope.cwd
    } else {
        &scope.project
    };
    if !root.is_absolute() {
        return Ok(());
    }
    let mut user_step = false;
    for line in request.lines().map(str::trim) {
        if USER_STEPS.contains(&line) {
            user_step = true;
            continue;
        }
        if user_step && line.starts_with('・') {
            continue;
        }
        user_step = false;
        for clause in answer_part(line).split(['。', '！', '？', ';', '；']) {
            let spans = candidates(clause);
            // Walk back over a list such as "X と Y に追記" without treating
            // "X を参照して Y に追記" as two writes.
            let mut next = clause.len();
            let mut list_write = false;
            for &(start, end) in spans.iter().rev() {
                let between = &clause[end..next];
                let join = between.trim_matches(['`', '"', '\'', '「', '」', ' ', '\t']);
                list_write = write_after(between)
                    || (list_write && matches!(join, "と" | "、" | "," | "・" | "および" | "及び"));
                next = start;
                if !list_write && !write_before(&clause[..start]) {
                    continue;
                }
                let Some(target) = scope.destination(&clause[start..end]) else {
                    continue;
                };
                if !inside(&target, root) {
                    return Err(format!(
                        "作業範囲外への書き込みを検知したため、送信を止めました。\n\
                         止まった行：{}\n\
                         書き込み先：{}\n現在の作業範囲：{}\n\
                         対象のプロジェクトで依頼するか、書き込み先を作業範囲内に変更してください。\
                         読むだけの場合はパスの後に「を参照」と明記してください。",
                        // The desktop offers to drop exactly this line and send the rest
                        // (desktop/src/composer.js), so keep it whole and on one line.
                        line,
                        target.display(),
                        root.display()
                    ));
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::{unique_dir, App, Ask, DEFAULT};
    use super::*;
    use std::fs;

    fn task() -> Task {
        Task {
            project: r"\\?\C:\.company\demo".into(),
            ..Default::default()
        }
    }

    #[test]
    fn blocks_explicit_external_writes_for_both_agents() {
        let projects = [
            r"\\?\C:\.company".into(),
            r"\\?\C:\.company\os\kagari".into(),
        ];
        for body in [
            "普通のセッションで秘書が secretary/notes/2000-01-23-decisions.md に A1〜A3（A2〜A3 は 01/23 09:00 の報告から写す）と B1・B2 を追記し、secretary/todos に A2・A3 の TODO を足す。",
            "secretary/notes/a.md に A1〜A3（01/23 の報告から写す）を追記",
            r"\archive\output.txt に保存",
            "secretary/notes/2000-01-23-decisions.md に A1〜A3 を追記してください",
            "`secretary/todos/2000-02-03.md`に「項目 A2」を書いてください",
            "秘書室に決定を記録する",
            r"結果をC:\.company\secretary\notes\新規.mdに保存",
            r"`\\?\C:\.company\demo-old\file.md`を更新",
            r"docs/../../secretary/todo.mdを編集",
            r"..\secretary\a.mdとdocs/b.mdに追記",
            r"出力先：D:\archive\new.txt",
            r#"Write to "D:\My Files\new.txt""#,
            r"\\server\share\report.mdを削除",
            "os/kagari/src/ask.rs を修正",
            "次の作業を進めてください。\n・secretary/todos/2000-02-03.md に追加",
            "次のことは、まだ済んでいません。やり方を教えてください。\n・画面を開く\nsecretary/notes/a.mdに追記",
            "次のことについて、結果・答えを知らせます。\n・画面を開く\n結果・答え：secretary/notes/a.mdに追記してください",
        ] {
            for agent in [0, 1] {
                let err = check(&task(), agent, &projects, body).expect_err(body);
                assert!(
                    err.contains("送信を止めました") && err.contains(r"C:\.company\demo"),
                    "{body}: {err}"
                );
                // The desktop drops this exact line, so it must be one whole line of the request.
                let shown = err.lines().find_map(|l| l.strip_prefix("止まった行：")).expect(&err);
                assert!(body.lines().any(|l| l.trim() == shown), "{body}: {shown}");
            }
        }
        // Dropping the reported line leaves the rest sendable.
        let body = "まず画面を確かめてください\nsecretary/notes/a.md に追記\ndocs/b.md に追記";
        let err = check(&task(), 1, &projects, body).unwrap_err();
        let shown = err.lines().find_map(|l| l.strip_prefix("止まった行：")).unwrap();
        assert_eq!(shown, "secretary/notes/a.md に追記");
        let rest: Vec<_> = body.lines().filter(|l| l.trim() != shown).collect();
        assert_eq!(check(&task(), 1, &projects, &rest.join("\n")), Ok(()));
    }

    #[test]
    fn permits_local_writes_reads_and_completed_actions() {
        for body in [
            r"c:/.COMPANY/DEMO/notes/a.mdに追記",
            r"docs\..\new.md に保存",
            r".\secretary\sample.md に記録",
            "secretary/notes/a.mdを読んでdocs/b.mdに追記",
            "`secretary/notes/a.md` から `docs/b.md` にコピー",
            "秘書室への書き込み拒否を調査して",
            "秘書室の記録を確認する",
            "Do not edit C:/other/file.md",
            "secretary/notes/a.mdに追記されているか確認する",
            "secretary/notes/a.md に書き込まないでください",
            "secretary/notes/a.md は更新せず、内容を確認",
            "次のことを済ませました。続きを進めてください。\n・secretary/notes/a.mdに追記",
            "次のことは、まだ済んでいません。やり方を教えてください。\n・secretary/notes/a.mdに追記\nどの画面を開き、何を押す（入力する）かを、順番に、専門用語を使わずに書いてください。",
            "次のことについて、結果・答えを知らせます。\n・secretary/notes/a.mdに追記\n結果・答え：青にします",
            "https://example.org/secretary/notes/ に追加",
            "この依頼の続きを進めてください",
            "",
        ] {
            assert_eq!(check(&task(), 0, &[], body), Ok(()), "{body}");
        }
    }

    #[test]
    fn checks_only_the_answer_after_a_quoted_question() {
        let projects = [
            r"\\?\C:\.company".into(),
            r"\\?\C:\.company\os\kagari".into(),
        ];
        for body in [
            "D1（マージしてよいか）：マージする（理由）\nD2（os/kagari を直してよいか）：許可する（理由）\nD3（この作業で直してよいか）：許可する",
            "Q12（os/kagari/src/ask.rs を修正してよいか）は「許可する」でお願いします。",
            "R3（secretary/notes/a.md に追記するか（任意））：しない",
            "「secretary/notes/a.md に追記してよいですか」への返事：はい、お願いします。",
        ] {
            for agent in [0, 1] {
                assert_eq!(check(&task(), agent, &projects, body), Ok(()), "{body}");
            }
        }
        for body in [
            // The answer itself still asks for an outside write.
            "D8（直す場所）：os/kagari/src/ask.rs を修正",
            "「どこに書くか」への返事：secretary/notes/a.md に追記",
            // Not the desktop's answer form: no ID, or no answer after the copy.
            "メモ（os/kagari を直して）：許可する",
            "D8（os/kagari/src/ask.rs を修正）",
            "os/kagari を直してよいか：許可する",
        ] {
            for agent in [0, 1] {
                assert!(check(&task(), agent, &projects, body).is_err(), "{body}");
            }
        }
    }

    #[test]
    fn respects_execution_directory_and_unc_boundaries() {
        let nested = Task {
            cwd: r"\\?\C:\.company\demo\docs".into(),
            ..task()
        };
        assert!(check(&nested, 0, &[], "../a.mdを編集").is_err());
        assert!(check(&nested, 1, &[], "../a.mdを編集").is_ok());
        let share = Task {
            project: r"\\?\UNC\host\share\app".into(),
            ..task()
        };
        assert!(check(&share, 1, &[], r"\\HOST\share\app\a.mdに保存").is_ok());
        assert!(check(&share, 1, &[], r"\\host\share\app2\a.mdに保存").is_err());
    }

    #[test]
    fn rejection_retains_draft_images_and_retry_without_new_run() {
        let body = "secretary/notes/2000-01-23-decisions.mdに追記";
        let draft = Task {
            next_action: body.into(),
            draft_images: vec!["image.png".into()],
            ..task()
        };
        let mut app = App::default();
        app.tasks.push(draft.clone());
        let err = Ask::start_registered(&mut app, 0).unwrap_err();
        assert!(err.contains(r"C:\.company\secretary\notes\2000-01-23-decisions.md"));
        assert!(Ask::desktop_reply(
            &mut app,
            0,
            body,
            draft.draft_images.clone(),
            Some((1, "", None))
        )
        .unwrap_err()
        .contains("作業範囲外"));
        assert!(app.tasks[0] == draft);

        let root = unique_dir(&std::env::temp_dir()).unwrap();
        let folder = root.join("123");
        fs::create_dir_all(folder.join("456")).unwrap();
        fs::write(folder.join("456/error.txt"), "previous failure").unwrap();
        let mut retry = Task {
            submitted_action_run: "123/456".into(),
            ..draft.clone()
        };
        let mut ask = Ask {
            folder: Some(folder.clone()),
            images: draft.draft_images.clone(),
            ..Default::default()
        };
        ask.track_submission(&retry);
        let err = ask
            .dispatch(
                &mut app,
                &mut Some(0),
                &mut retry,
                true,
                false,
                body,
                0,
                DEFAULT,
                DEFAULT,
                false,
            )
            .unwrap_err();
        assert!(err.contains("作業範囲外"));
        assert_eq!(ask.images, draft.draft_images);
        assert_eq!(ask.submitted_run(body), Some("123/456"));
        assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
        assert!(app.tasks[0] == draft);
        fs::remove_dir_all(root).unwrap();
    }
}

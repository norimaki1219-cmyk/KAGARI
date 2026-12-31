// 親タスクへの依頼で、その下の子タスクも進められるようにする。
// 依頼文に未完了の子の一覧と進め方を付け、回答の末尾の kagari-children を queue_result.ps1 が読んで子の状態を反映する。
// 状態の反映は Set-TaskStatus.ps1 と同じ受け箱（.status）を通る。送ったあとに人が変えた状態は上書きしない。
use super::*;

pub(super) const LIST_FILE: &str = "children.tsv";
const SHOWN: usize = 24;

pub(super) struct Children {
    // 実行フォルダーに置く表。queue_result.ps1 は、ここにある ID だけを受け付ける
    pub(super) list: String,
    pub(super) hint: String,
}

// 下の階層をたどり、それ以上子のないタスクだけを台帳の順に返す（中間の親の状態は人が決める）。
fn leaves<'a>(tasks: &'a [Task], root: &Task) -> Vec<&'a Task> {
    let mut under = std::collections::HashSet::from([root.id]);
    loop {
        let before = under.len();
        for t in tasks {
            if t.parent.is_some_and(|p| under.contains(&p)) { under.insert(t.id); }
        }
        if under.len() == before { break; }
    }
    let parents: std::collections::HashSet<_> = tasks.iter().filter_map(|t| t.parent).collect();
    tasks.iter().filter(|t| t.id != root.id && under.contains(&t.id) && !parents.contains(&t.id)
        && t.project.eq_ignore_ascii_case(&root.project)).collect()
}

fn cell(s: &str) -> String { s.split_whitespace().collect::<Vec<_>>().join(" ") }

pub(super) fn plan(tasks: &[Task], root: &Task, busy: impl Fn(&Task) -> bool) -> Option<Children> {
    use std::fmt::Write;
    let all = leaves(tasks, root);
    // ほかの AI が実行中の子は渡さない（同じ作業を二重に進めないため）
    let (running, mut open): (Vec<_>, Vec<_>) = all.iter().copied().filter(|t| t.status != 3).partition(|t| busy(t));
    if open.is_empty() { return None; }
    // 手を付けた物から先に。同じ状態の中は台帳の順のまま
    open.sort_by_key(|t| match t.status { 1 => 0, 0 => 1, _ => 2 });
    let title_of = |t: &Task| tasks.iter().find(|p| Some(p.id) == t.parent && p.id != root.id).map(|p| cell(&p.title)).unwrap_or_default();
    let mut list = String::new();
    let mut lines = String::new();
    for (n, t) in open.iter().enumerate() {
        let (group, title) = (title_of(t), cell(&t.title));
        let _ = writeln!(list, "{}\t{}\t{group}\t{title}\t{}", t.id, t.status, cell(&t.completion_condition));
        if n < SHOWN {
            let _ = write!(lines, "\n- {}｜{}｜{}{title}", t.id, STATES[t.status], if group.is_empty() { String::new() } else { format!("{group} / ") });
        }
    }
    let done = all.iter().filter(|t| t.status == 3).count();
    let mut hint = format!("\n\n# 子タスク\nこのタスクの下の作業は{}件（完了{done}・未完了{}", all.len(), all.len() - done);
    if !running.is_empty() { let _ = write!(hint, "。うち{}件は別の依頼が実行中なので触らない", running.len()); }
    let _ = write!(hint, "）。親だけの作業で終わらせず、未完了の子を順に進めてください。
- 依頼に対象の指定があればそれを先に、なければ一覧の上から。1件済んだら次へ移り、この回で済むところまで続ける。
- 時間帯・本人の操作・ほかの処理を待つ子は、待たずに理由を記録して次の子へ移る。待つのは、今できる子がなくなってから。
- 「次にすること」には、次に進める子タスクの名前を入れる。
- 状態が変わる子だけ、回答の末尾に次の形で書く（KAGARI が反映する。台帳は直接編集しない）。state は working（着手）・review（人の確認待ち）・done。done は元の作業票の全条件を実測か保存済みの成果物で確かめた子だけにし、evidence にその根拠を書く。
```kagari-children
[{{\"id\":\"一覧の32桁のID\",\"state\":\"working\",\"evidence\":\"根拠の要点とファイル\"}}]
```
未完了の一覧（ID｜状態｜作業）{lines}");
    if open.len() > SHOWN { let _ = write!(hint, "\nほか{}件。全件は、この回の実行フォルダーの {LIST_FILE}（ID・状態の番号・上の作業・作業・完了条件）：{{LIST}}", open.len() - SHOWN); }
    Some(Children { list, hint })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(id: u128, parent: Option<u128>, status: usize, title: &str) -> Task {
        Task { id: TaskId(id), parent: parent.map(TaskId), project: "p".into(), title: title.into(), status, ..Default::default() }
    }

    #[test]
    fn a_parent_request_carries_its_unfinished_leaf_tasks() {
        let mut tasks = vec![task(1, None, 1, "親"), task(2, Some(1), 1, "街A"), task(3, Some(2), 0, "まだ\tの物"),
            task(4, Some(2), 1, "途中の物"), task(5, Some(2), 3, "済んだ物"), task(6, None, 0, "無関係"), task(7, Some(1), 0, "直下の物")];
        tasks[2].completion_condition = "条件\nあり".into();
        let c = plan(&tasks, &tasks[0], |_| false).unwrap();
        let rows: Vec<Vec<&str>> = c.list.lines().map(|l| l.split('\t').collect()).collect();
        assert_eq!(rows.iter().map(|r| r[3]).collect::<Vec<_>>(), ["途中の物", "まだ の物", "直下の物"]);
        assert_eq!(rows[1], [&TaskId(3).to_string(), "0", "街A", "まだ の物", "条件 あり"]);
        assert!(rows.iter().all(|r| r.len() == 5));
        assert!(c.hint.contains("4件（完了1・未完了3）") && c.hint.contains("街A / 途中の物") && c.hint.contains("```kagari-children"));
        assert!(!c.hint.contains("済んだ物") && !c.hint.contains("無関係") && !c.hint.contains("全件は"));
    }

    #[test]
    fn tasks_without_open_children_get_nothing_and_running_children_are_left_alone() {
        let tasks = vec![task(1, None, 1, "親"), task(2, Some(1), 3, "済"), task(3, None, 0, "子なし")];
        assert!(plan(&tasks, &tasks[0], |_| false).is_none());
        assert!(plan(&tasks, &tasks[2], |_| false).is_none());
        let tasks = vec![task(1, None, 1, "親"), task(2, Some(1), 1, "実行中の子"), task(3, Some(1), 0, "空いている子")];
        let c = plan(&tasks, &tasks[0], |t| t.id == TaskId(2)).unwrap();
        assert!(!c.list.contains("実行中の子") && c.list.contains("空いている子") && c.hint.contains("1件は別の依頼が実行中"));
        assert!(plan(&tasks, &tasks[0], |_| true).is_none());
    }

    #[test]
    fn a_long_list_is_cut_in_the_request_but_kept_whole_in_the_file() {
        let mut tasks = vec![task(1, None, 1, "親")];
        tasks.extend((0..192).map(|n| task(100 + n, Some(1), 0, &format!("作業{n}"))));
        let c = plan(&tasks, &tasks[0], |_| false).unwrap();
        assert_eq!(c.list.lines().count(), 192);
        assert_eq!(c.hint.lines().filter(|l| l.contains("｜未着手｜")).count(), SHOWN);
        assert!(c.hint.contains("ほか168件") && c.hint.contains("{LIST}"));
        assert!(c.hint.chars().count() < 2600, "{}", c.hint.chars().count());
    }
}

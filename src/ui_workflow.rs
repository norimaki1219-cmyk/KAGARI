use super::Task;

pub(super) fn first_in_review_order(rows:impl IntoIterator<Item=usize>,mut reviewable:impl FnMut(usize)->bool)->(usize,Option<usize>){
    let mut count=0;
    let mut first=None;
    for i in rows {
        if reviewable(i) { if first.is_none(){first=Some(i);} count+=1; }
    }
    (count,first)
}

#[cfg(test)]
#[test]
fn review_recommendation_preserves_order_and_can_exclude_running_tasks(){
    assert_eq!(first_in_review_order([7,4,2,0],|i|i==4 || i==0),(2,Some(4)));
    assert_eq!(first_in_review_order([7,4,2,0],|_|false),(0,None));
    assert_eq!(first_in_review_order([7],|_|true),(1,Some(7)));
}

pub(super) fn review_selection_matches(task:&Task,key:&str,spec:&str)->bool{
    !key.is_empty() && task.id.to_string()==key && task.docs[0]==spec
}

#[cfg(test)]
#[test]
fn review_selection_rejects_changed_task_or_document_including_missing_spec(){
    let mut task=Task::default();
    let key=task.id.to_string();
    assert!(review_selection_matches(&task,&key,""));
    assert!(!review_selection_matches(&task,"other",""));
    task.docs[0]="docs/spec.md".into();
    assert!(!review_selection_matches(&task,&key,""));
    assert!(!review_selection_matches(&task,&key,"docs/old.md"));
    assert!(review_selection_matches(&task,&key,"docs/spec.md"));
}

pub(super) fn register_improvement(tasks:&mut Vec<Task>,project:&str,title:&str,review:&str,goal:&str,action:&str)->(usize,bool) {
    if let Some(i)=tasks.iter().position(|t|t.project.eq_ignore_ascii_case(project) && t.kpi_goal==goal) {
        return (i,false);
    }
    let i=tasks.len();
    tasks.push(Task{project:project.into(),title:title.into(),check:review.into(),kpi_goal:goal.into(),next_action:action.into(),..Default::default()});
    (i,true)
}

#[cfg(test)]
#[test]
fn improvement_reregistration_reuses_task_and_preserves_edited_draft() {
    let mut tasks=Vec::new();
    assert_eq!(register_improvement(&mut tasks,"D:/sales","改善","2026-12-04","snapshot-a","first draft"),(0,true));
    let id=tasks[0].id;
    tasks[0].next_action="edited draft".into();
    assert_eq!(register_improvement(&mut tasks,"D:/Sales","別タイトル","2026-12-04","snapshot-a","rewrite"),(0,false));
    assert_eq!(tasks[0].id,id);
    assert_eq!(tasks[0].title,"改善");
    assert_eq!(tasks[0].next_action,"edited draft");
    assert_eq!(register_improvement(&mut tasks,"D:/other","改善","2026-12-04","snapshot-a","draft"),(1,true));
    assert_eq!(register_improvement(&mut tasks,"D:/sales","改善","2026-12-04","snapshot-b","draft"),(2,true));
    assert_eq!(tasks.len(),3);
}


use super::*;

#[derive(Clone, PartialEq)]
pub(super) struct Link {
    pub(super) target: TaskId,
    pub(super) source: Option<TaskId>,
    view: String, anchor: String, run: String, label: String,
    direction: String, phase: String, target_view: String,
}
impl Link {
    pub(super) fn row(&self)->String {
        ["PL".into(),self.target.to_string(),self.source.map(|id|id.to_string()).unwrap_or_default(),
         self.view.clone(),self.anchor.clone(),self.run.clone(),self.label.clone(),self.direction.clone(),self.phase.clone(),self.target_view.clone()]
         .iter().map(|v|escape(v)).collect::<Vec<_>>().join("\t")
    }
    pub(super) fn parse(f:&[String])->Result<Self>{
        if f.len()!=10 || !matches!(f[7].as_str(),"prev"|"next") || !matches!(f[8].as_str(),"Plan"|"Do"|"Check"|"Act"){
            return Err("フェーズ関連の形式が不正です".into());
        }
        Ok(Self{target:TaskId::parse(&f[1])?,source:if f[2].is_empty(){None}else{Some(TaskId::parse(&f[2])?)},
            view:f[3].clone(),anchor:f[4].clone(),run:f[5].clone(),label:f[6].clone(),direction:f[7].clone(),phase:f[8].clone(),target_view:f[9].clone()})
    }
}
pub(super) fn attach(app:&mut App,create:i32,input:&str)->Result<TaskId>{
    let f=input.split('\n').map(str::to_owned).collect::<Vec<_>>();
    if f.len()!=12 || !matches!(create,0|1){return Err("関連付けの指定が不正です".into());}
    let link=Link::parse(&f[..10])?;
    if link.view.is_empty() || link.anchor.is_empty() || link.target_view.is_empty(){return Err("関連元を選んでください".into());}
    if link.source==Some(link.target){return Err("同じタスクは指定できません".into());}
    if link.source.is_some_and(|key|app.task_row(key).is_none()){return Err("関連元のタスクが削除されています".into());}
    let target=link.target;
    if create==1{
        let project=app.projects.iter().find(|p|p.eq_ignore_ascii_case(&f[10])).ok_or("作成先プロジェクトが見つかりません")?;
        let title=f[11].trim();if title.is_empty(){return Err("タスク名を入力してください".into());}
        if let Some(i)=app.task_row(target){
            if &app.tasks[i].project!=project || app.tasks[i].title!=title{return Err("作成先のタスクIDが使用されています".into());}
        }else{app.tasks.push(Task{id:target,project:project.clone(),title:title.into(),..Default::default()});}
    }else if app.task_row(target).is_none(){return Err("選択したタスクは削除されています".into());}
    if !app.phase_links.iter().any(|l|l.target==target && l.view==link.view && l.anchor==link.anchor && l.direction==link.direction && l.target_view==link.target_view){
        app.phase_links.push(link);
    }
    Ok(target)
}
pub(super) fn list(app:&App)->String{
    use std::fmt::Write;
    let mut out=String::from("<links>");
    for l in &app.phase_links{
        let Some(i)=app.task_row(l.target) else{continue};
        let _=write!(out,r#"<link target="{}" source="{}" view="{}" anchor="{}" run="{}" label="{}" direction="{}" phase="{}" targetView="{}" title="{}" project="{}"/>"#,
            l.target,l.source.map(|id|id.to_string()).unwrap_or_default(),xml(&l.view),xml(&l.anchor),xml(&l.run),xml(&l.label),xml(&l.direction),xml(&l.phase),xml(&l.target_view),xml(&app.tasks[i].title),xml(&app.tasks[i].project));
    }
    out.push_str("</links>");out
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn create_link_retry_reopen_and_remove(){
        let mut app=App::default();
        app.projects.push("P".into());
        let source=TaskId::default();let target=TaskId::default();
        app.tasks.push(Task{id:source,title:"元".into(),project:"P".into(),..Default::default()});
        let packet=format!("PL\n{target}\n{source}\ndo/{source}\nanchor\nrun\n調査\nnext\nCheck\nperiod/Check\nP\n検証");
        attach(&mut app,1,&packet).unwrap();attach(&mut app,1,&packet).unwrap();attach(&mut app,0,&packet).unwrap();
        assert_eq!(app.tasks.len(),2);assert_eq!(app.phase_links.len(),1);
        let file=std::env::temp_dir().join(format!("kagari-phase-link-{target}.tsv"));
        app.save_to(&file).unwrap();let mut restored=App::load_from(&file).unwrap();
        assert!(list(&restored).contains(&format!("target=\"{target}\"")));
        assert!(attach(&mut restored,0,&packet.replace(&target.to_string(),&source.to_string())).is_err());
        restored.remove_task_row(0);assert!(restored.phase_links.is_empty());
        fs::remove_file(file).unwrap();
    }
}

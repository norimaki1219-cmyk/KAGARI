use super::*;
use std::sync::Mutex;
static WRITE: Mutex<()> = Mutex::new(());
fn change<T>(f:impl FnOnce(&mut App)->Result<T>)->Result<T>{
    let _guard=WRITE.lock().map_err(|_|"台帳を更新できません")?;
    let mut app=App::load()?;
    f(&mut app)
}
pub fn add_task(project:&str,title:&str,note:&str)->Result<String>{
    change(|app|{
        if !app.projects.iter().any(|p|p==project) || title.trim().is_empty(){return Err("プロジェクトとタスク名を選択してください".into())}
        let t=Task{project:project.into(),title:title.trim().into(),next_action:note.into(),..Default::default()};
        let key=t.id.to_string();app.tasks.push(t);app.save()?;Ok(key)
    })
}
pub fn relate(source:&str,target:&str,phase:&str,direction:&str)->Result<()>{
    change(|app|{
        let i=["Plan","Do","Check","Act"].iter().position(|v|*v==phase).ok_or("フェーズが不正です")?;
        let adjacent=match direction{"prev"=>(i+3)%4,"next"=>(i+1)%4,_=>return Err("方向が不正です".into())};
        let dest=["Plan","Do","Check","Act"][adjacent];
        let s=app.task_row(TaskId::parse(source)?).ok_or("依頼元が見つかりません")?;
        let view=if phase=="Do"{format!("do/{source}")}else{format!("period/{phase}")};
        let packet=format!("PL\n{target}\n{source}\n{view}\ntask/{source}\n\n{}\n{direction}\n{dest}\nperiod/{dest}\n\n",app.tasks[s].title.replace(['\n','\r']," "));
        phase_links::attach(app,0,&packet)?;app.save()
    })
}
pub fn reply(key:&str,expected:&str,body:&str,images:Vec<PathBuf>)->Result<()>{
    change(|app|{
        let i=app.task_row(TaskId::parse(key)?).ok_or("タスクが見つかりません")?;
        let t=&app.tasks[i];
        if t.submitted_action_run!=expected{return Err("タスクが更新されています".into())}
        if expected.is_empty()&&(!t.draft_images.is_empty()||!t.next_action.is_empty()&&t.next_action!=body){return Err("保存済みの下書きがあります".into())}
        ask::Ask::desktop_reply(app,i,body,images)
    })
}

pub fn migrate_task_ids()->Result<()>{change(|_|Ok(()))}

pub fn move_task(child:&str,parent:Option<&str>,expected:&str)->Result<()>{
    change(|app|{
        let find=|key:&str|app.task_row(TaskId::parse(key)?).ok_or_else(||"タスクが見つかりません".to_string());
        let index=find(child)?;
        let previous=app.tasks[index].parent.map(|id|id.to_string()).unwrap_or_default();
        if expected!=previous{return Err("親が変更されています。一覧を更新してください".into())}
        let target=parent.map(find).transpose()?;
        app.set_parent(index,target)?;
        app.save()
    })
}

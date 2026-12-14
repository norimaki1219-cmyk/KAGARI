use super::*;
use std::sync::Mutex;
static WRITE: Mutex<()> = Mutex::new(());
fn change<T>(f:impl FnOnce(&mut App)->Result<T>)->Result<T>{
    let _guard=WRITE.lock().map_err(|_|"台帳を更新できません")?;
    let mut app=App::load()?;
    f(&mut app)
}
// parent は親にするタスク（なければ最上位）。登録と親の設定は1回の保存で行う（登録だけ成功して親が付かない、を作らない）。
// 親は「親タスクを変更」と同じ決まり（同じプロジェクトのタスク）。合わなければ何も足さない。
pub fn add_task(project:&str,title:&str,note:&str,parent:Option<&str>)->Result<String>{
    change(|app|{
        let key=push_task(app,project,title,note,parent)?;
        app.save()?;Ok(key)
    })
}
fn push_task(app:&mut App,project:&str,title:&str,note:&str,parent:Option<&str>)->Result<String>{
    if !app.projects.iter().any(|p|p==project) || title.trim().is_empty(){return Err("プロジェクトとタスク名を選択してください".into())}
    let target=match parent.filter(|p|!p.is_empty()){
        Some(p)=>Some(app.task_row(own_task(p)?).ok_or("親にするタスクが見つかりません。一覧を更新してください")?),
        None=>None,
    };
    let t=Task{project:project.into(),title:title.trim().into(),next_action:note.into(),..Default::default()};
    let key=t.id.to_string();app.tasks.push(t);
    let child=app.tasks.len()-1;
    if let Err(e)=app.set_parent(child,target){app.tasks.pop();return Err(e)}
    Ok(key)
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
// seen は、画面が「依頼本文」として見せていた下書き。まだ送っていない下書きは、それと同じときだけ書き換えて送れる
// （画面が知らない下書き・下書きの画像は、これまでどおり守る）。
// 新版の画面の「AI」「モデル」の選択肢。AI の並びは台帳の番号（0＝Codex・1＝Claude Code）。モデルは既定を除いた名前。
pub fn agent_choices()->Vec<(&'static str,Vec<&'static str>)>{
    AGENTS.iter().enumerate().map(|(i,name)|(*name,ask::model_names(i)[1..].to_vec())).collect()
}
// エフォートの決まった一覧（AI の番号の順。既定を除く）。モデルごとの一覧が分からないときに画面が使う。
pub fn agent_efforts()->Vec<Vec<&'static str>>{
    (0..AGENTS.len()).map(|i|ask::efforts(i)[1..].to_vec()).collect()
}
// モデル・エフォートの名前として受ける形（CLI の引数になるので、英数字と . _ - : [ ] だけ・64字まで）。空は既定。
pub fn plain_choice(s:&str)->bool{
    s.len()<=64&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b".-_:[]".contains(&b))
}
// choice は画面で選んだ（AI の番号・モデル・エフォート）。モデルの空は既定。エフォートの None はタスクに記録されたまま、空は既定。
// choice が None なら、タスクに記録された AI・モデル・エフォートのまま。
pub fn reply(key:&str,expected:&str,seen:&str,body:&str,images:Vec<PathBuf>,choice:Option<(usize,&str,Option<&str>)>)->Result<()>{
    if let Some((agent,model,effort))=choice{
        if agent>=AGENTS.len(){return Err("AI を選択してください".into())}
        if !plain_choice(model.trim()){return Err("モデルの名前を確かめてください".into())}
        if !effort.is_none_or(|e|plain_choice(e.trim())){return Err("エフォートの名前を確かめてください".into())}
    }
    change(|app|{
        let i=app.task_row(TaskId::parse(key)?).ok_or("タスクが見つかりません")?;
        let t=&app.tasks[i];
        if t.submitted_action_run!=expected{return Err("タスクが更新されています".into())}
        if expected.is_empty()&&(!t.draft_images.is_empty()||!t.next_action.is_empty()&&t.next_action!=body&&t.next_action!=seen){return Err("保存済みの下書きがあります".into())}
        ask::Ask::desktop_reply(app,i,body,images,choice)
    })
}

// 検知の調査タスク（旧版の「作業キューで調査」＝ bridge の 764 と同じ決まり）。SHIRANUI のプロジェクトに下書きのタスクを作る（送らない）。
// タスクの id は検知の番号から決まるので、同じ検知は作り直さずにそのタスクを返す。SHIRANUI の記録・設定には書かない。
pub fn investigate(alert:u64,name:&str,evidence:&str)->Result<(String,bool)>{
    change(|app|{
        if alert==0{return Err("検知IDを取得できません".into())}
        let project=app.projects.iter().find(|p|Path::new(p).file_name().is_some_and(|n|n.eq_ignore_ascii_case("SHIRANUI"))).cloned()
            .ok_or("SHIRANUIプロジェクトが登録されていません")?;
        let id=TaskId((u64::from_be_bytes(*b"SHIRANUI") as u128)<<64|alert as u128);
        let key=id.to_string();
        if app.tasks.iter().any(|t|t.id==id){return Ok((key,false))}
        app.tasks.push(Task{id,project,title:format!("検知 #{alert}　{}",name.trim()),
            next_action:format!("SHIRANUIの検知 #{alert} を調査してください。以下は検知記録です。\n\n{evidence}"),..Default::default()});
        app.save()?;Ok((key,true))
    })
}

// ── 改善提案（旧版の ui/ImprovementProposals.cs・sessions::improve_with と同じ決まり） ──
// KAGARI 自身のソースの場所。改善提案のタスクはここに作る。
fn own_root()->Result<String>{
    let exe=std::env::current_exe().map_err(|e|e.to_string())?;
    exe.ancestors().skip(1)
        .find(|p|p.join("src/ask.rs").is_file()&&p.join("ui.rc").is_file()&&p.join("Cargo.toml").is_file())
        .and_then(|p|p.canonicalize().ok()).and_then(|p|p.to_str().map(str::to_owned))
        .ok_or_else(||"KAGARI のソース一式が見つかりません（ソースと同じ場所から起動してください）".to_string())
}
pub struct ProposalFacts{
    pub root:String,                 // KAGARI 自身のプロジェクト（見つからなければ空）
    pub counts:[usize;5],            // 未着手・作業中・確認待ち・完了・次の作業依頼待ち
    pub baseline:Option<[usize;4]>,  // 7日前の時点の 未着手・作業中・確認待ち・完了（記録がなければ None）
}
// 提案の元になる件数を読む。台帳は書き換えない。
pub fn proposal_facts(project:&str)->Result<ProposalFacts>{
    let _guard=WRITE.lock().map_err(|_|"台帳を読めません")?;
    let app=App::load()?;
    if !app.projects.iter().any(|p|p==project){return Err("プロジェクトが見つかりません".into())}
    let counts=task_counts::task_counts(&app.tasks).0.get(project).copied().unwrap_or_default();
    let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    let (cutoff,key)=(now.saturating_sub(7*24*60*60*1000),project.to_lowercase());
    // 記録は変化したときだけ残るので、7日前より前の最後の1点がその時点の状態
    let baseline=app.progress_history.iter().filter(|p|p.series==0&&p.project==key&&p.millis<=cutoff).max_by_key(|p|p.millis).map(|p|p.counts);
    Ok(ProposalFacts{root:own_root().unwrap_or_default(),counts,baseline})
}
// 提案を下書きのタスクにする（送らない）。同じ提案のタスクがあれば作らずにそれを返す（下書きは書き換えない）。
// 戻り値は（タスクの id, 新しく作ったか）。
pub fn propose(source:&str,title:&str,body:&str)->Result<(String,bool)>{
    change(|app|{
        let title=title.trim();
        if title.is_empty()||title.contains(['\n','\r','\t'])||body.trim().is_empty(){return Err("改善案がありません".into())}
        let source=source.to_lowercase();
        if source!="shared"&&!app.projects.iter().any(|p|p.to_lowercase()==source){return Err("提案元がありません".into())}
        let found=own_root()?;
        let root=app.projects.iter().find(|p|p.eq_ignore_ascii_case(&found)).cloned().unwrap_or(found);
        let (name,key)=(format!("KAGARI改修　{title}"),format!("{source}\n{title}"));
        let owner=app.tasks.iter().position(|t|t.project==root&&t.proposal_key==key)
            .or_else(||app.tasks.iter().position(|t|t.project==root&&t.proposal_key.is_empty()
                &&(t.title==name||t.session_title==name&&t.next_action==body)));
        if let Some(i)=owner{
            if app.tasks[i].proposal_key.is_empty(){app.tasks[i].proposal_key=key;app.save()?;}
            return Ok((app.tasks[i].id.to_string(),false))
        }
        if !app.projects.contains(&root){app.projects.push(root.clone())}
        let t=Task{project:root,title:name.clone(),session_title:name,proposal_key:key,next_action:body.into(),..Default::default()};
        let id=t.id.to_string();app.tasks.push(t);app.save()?;Ok((id,true))
    })
}

pub fn migrate_task_ids()->Result<()>{change(|_|Ok(()))}

// ── タスクの状態の変更・削除（新版の一覧の行のメニューと、詳細の見出しから） ──
// 旧版の形のタスク（番号のない行。画面の key が old- で始まる）は、どちらも断る（返信と同じ扱い）。
fn own_task(key:&str)->Result<TaskId>{
    if key.starts_with("old-"){return Err("番号のない旧版の形のタスクは、ここでは変えられません。一覧を更新してください".into())}
    TaskId::parse(key)
}
// expected は画面が見ていた状態。ちがえば断る（ほかの所で変わったのに、古い表示から上書きしないため）。
pub fn set_status(key:&str,status:usize,expected:usize)->Result<()>{
    let id=own_task(key)?;
    if status>=STATES.len(){return Err("状態が不正です".into())}
    change(|app|{
        let i=app.task_row(id).ok_or("タスクが見つかりません")?;
        if app.tasks[i].status!=expected{return Err("状態が変更されています。一覧を更新してください".into())}
        if status==expected{return Ok(())}
        app.tasks[i].status=status;app.save()
    })
}
// 削除を断る理由（なければ None）。子タスクのあるタスク・AI が依頼を実行中のタスクは消さない。
fn delete_refusal(app:&App,i:usize,running:impl Fn(&Task)->bool)->Option<String>{
    let t=&app.tasks[i];
    let children=app.tasks.iter().filter(|c|c.parent==Some(t.id)).count();
    if children>0{return Some(format!("子タスクが{children}件あるので削除できません。先に子タスクを移すか消してください"))}
    if running(t){return Some("AI が依頼を実行中なので削除できません。終わってから削除してください（状態は変えられます）".into())}
    None
}
// 台帳の行だけを消す（会話の履歴のフォルダーは残す。戻せるように）。expected は確かめの画面で見せていたタスク名。
pub fn delete_task(key:&str,expected:&str)->Result<()>{
    let id=own_task(key)?;
    change(|app|{
        let i=app.task_row(id).ok_or("タスクが見つかりません")?;
        if app.tasks[i].title!=expected{return Err("タスクが更新されています。一覧を更新してください".into())}
        if let Some(reason)=delete_refusal(app,i,ask::request_running){return Err(reason)}
        app.remove_task_row(i);app.save()
    })
}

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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delete_refuses_children_running_and_old_rows() {
        let parent=Task{project:"p".into(),title:"親".into(),..Default::default()};
        let child=Task{project:"p".into(),title:"子".into(),parent:Some(parent.id),..Default::default()};
        let app=App{tasks:vec![parent,child],..Default::default()};
        assert!(delete_refusal(&app,0,|_|false).unwrap().contains("子タスクが1件"));
        assert_eq!(delete_refusal(&app,1,|_|false),None);
        assert!(delete_refusal(&app,1,|_|true).unwrap().contains("実行中"));
        assert!(own_task("old-3").unwrap_err().contains("旧版の形"));
        assert!(own_task(&"a".repeat(32)).is_ok());
    }
    #[test]
    fn a_task_is_added_under_a_parent_of_the_same_project_or_not_at_all() {
        let parent=Task{project:"p".into(),title:"親".into(),..Default::default()};
        let other=Task{project:"q".into(),title:"よその".into(),..Default::default()};
        let (pk,ok)=(parent.id.to_string(),other.id.to_string());
        let mut app=App{projects:vec!["p".into(),"q".into()],tasks:vec![parent,other],..Default::default()};
        let top=push_task(&mut app,"p","  上の作業  ","下書き",None).unwrap();
        let made=app.tasks.iter().find(|t|t.id.to_string()==top).unwrap();
        assert_eq!((made.title.as_str(),made.next_action.as_str(),made.parent.is_none(),made.status),("上の作業","下書き",true,0));
        let child=push_task(&mut app,"p","子の作業","",Some(&pk)).unwrap();
        assert_eq!(app.tasks.iter().find(|t|t.id.to_string()==child).unwrap().parent.map(|id|id.to_string()),Some(pk.clone()));
        let loose=push_task(&mut app,"p","空の親は最上位","",Some("")).unwrap();
        assert!(app.tasks.iter().find(|t|t.id.to_string()==loose).unwrap().parent.is_none());
        // 断るとき（よそのプロジェクトの親・ない親・旧版の形の親・名前なし・ないプロジェクト）は1件も増えない
        let before=app.tasks.len();
        assert!(push_task(&mut app,"p","x","",Some(&ok)).unwrap_err().contains("同じプロジェクト"));
        assert!(push_task(&mut app,"p","x","",Some(&"9".repeat(32))).unwrap_err().contains("親にするタスクが見つかりません"));
        assert!(push_task(&mut app,"p","x","",Some("old-3")).unwrap_err().contains("旧版の形"));
        assert!(push_task(&mut app,"p","   ","",None).is_err()&&push_task(&mut app,"z","x","",None).is_err());
        assert_eq!(app.tasks.len(),before);
    }
}

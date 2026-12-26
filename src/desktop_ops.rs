use super::*;
use std::sync::Mutex;
static WRITE: Mutex<()> = Mutex::new(());
fn change<T>(f:impl FnOnce(&mut App)->Result<T>)->Result<T>{
    let _guard=WRITE.lock().map_err(|_|"台帳を更新できません")?;
    let mut app=App::load()?;
    f(&mut app)
}
// Claude Code の `/usage` を AI の応答なし（0 ターン）で動かし、CLI 自身の控え（.claude.json の cachedUsageUtilization）を新しくする。
// 控えは通常の実行では新しくならない（2026-12-16 に確かめた：実行が続いても前日の値のまま）。
// 返す値：0＝成功／1＝CLI が見つからない／2＝起動できない・失敗で終わった／3＝25秒で終わらず止めた（旧版 ui/Usage.cs と同じ）
pub fn refresh_claude_usage()->i32{
    use std::{process::Stdio,time::{Duration,Instant}};
    let Ok(cli)=client::find(1) else{return 1};
    let Ok(mut child)=Command::new(cli)
        .args(["-p","/usage","--output-format","json","--no-session-persistence","--tools","","--max-turns","0"])
        .current_dir(std::env::temp_dir()).creation_flags(0x08000000)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else{return 2};
    let start=Instant::now();
    loop {
        match child.try_wait(){
            Ok(Some(status))=>return if status.success(){0}else{2},
            Ok(None) if start.elapsed()<Duration::from_secs(25)=>std::thread::sleep(Duration::from_millis(100)),
            _=>{let _=child.kill();let _=child.wait();return 3;}
        }
    }
}
// Claude Code に文を1つ渡して、答え（CLI の JSON のまま）をもらう（タスクも履歴も作らない）。道具・MCP・設定は使わせないので、読み書きや実行はできない。
// 答えが来ない・失敗のときは、画面に出す理由を返す。
pub fn ask_claude(prompt:&str,model:&str,seconds:u64)->std::result::Result<String,String>{
    use std::{io::{Read,Write},process::Stdio,time::{Duration,Instant}};
    let cli=client::find(1).map_err(|_|"Claude Code の CLI が見つかりません")?;
    let mut child=Command::new(cli)
        .args(["-p","--output-format","json","--no-session-persistence","--tools","","--strict-mcp-config","--setting-sources","","--model",model])
        .current_dir(std::env::temp_dir()).creation_flags(0x08000000)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e|format!("Claude Code を起動できません：{e}"))?;
    // 書き込みと読み取りは別の流れで行う（片方の管が詰まって止まらないように）
    let (mut stdin,mut stdout)=(child.stdin.take().ok_or("Claude Code に渡せません")?,child.stdout.take().ok_or("Claude Code から読めません")?);
    let text=prompt.to_string();
    std::thread::spawn(move||{let _=stdin.write_all(text.as_bytes());});
    let reader=std::thread::spawn(move||{let mut out=Vec::new();let _=stdout.read_to_end(&mut out);out});
    let start=Instant::now();
    loop {
        match child.try_wait(){
            Ok(Some(_))=>break,
            Ok(None) if start.elapsed()<Duration::from_secs(seconds)=>std::thread::sleep(Duration::from_millis(100)),
            _=>{let _=child.kill();let _=child.wait();return Err(format!("Claude Code の答えが {seconds} 秒で届きませんでした"));}
        }
    }
    let out=reader.join().map_err(|_|"Claude Code の答えを読めません")?;
    Ok(String::from_utf8_lossy(&out).into_owned())
}
// parent は親にするタスク（なければ最上位）。登録と親の設定は1回の保存で行う（登録だけ成功して親が付かない、を作らない）。
// 親は「親タスクを変更」と同じ決まり（同じプロジェクトのタスク）。合わなければ何も足さない。
// more は登録のときに入れる（期限・完了条件・ピン）。形の決まりは編集（edit_task・set_pin）と同じで、合わなければ何も足さない。
pub fn add_task(project:&str,title:&str,note:&str,parent:Option<&str>,more:Option<(&str,&str,bool)>)->Result<String>{
    change(|app|{
        let key=push_with(app,project,title,note,parent,more)?;
        app.save()?;Ok(key)
    })
}
fn push_with(app:&mut App,project:&str,title:&str,note:&str,parent:Option<&str>,more:Option<(&str,&str,bool)>)->Result<String>{
    let (due,condition,pinned)=more.unwrap_or(("","",false));
    let (due,condition)=(clean_due(due)?,clean_condition(condition)?);
    if pinned{pin_room(app)?}
    let key=push_task(app,project,title,note,parent)?;
    let t=app.tasks.last_mut().ok_or("タスクを足せませんでした")?;
    t.due=due;t.completion_condition=condition;t.pinned=pinned;
    Ok(key)
}
// ── タスクの編集（新版の詳細の見出しから。改善の依頼 L18） ──
// 形の決まりは本体の今の決まりのまま：期限は YYYY-MM-DD（空は期限なし）、完了条件は240文字以内の1行、名前は空にできない1行。
fn clean_title(v:&str)->Result<String>{
    let v=v.trim();
    if v.is_empty(){return Err("タスク名を入れてください".into())}
    if v.chars().any(char::is_control){return Err("タスク名は1行で入力してください".into())}
    Ok(v.into())
}
fn clean_due(v:&str)->Result<String>{
    let v=v.trim();
    if !v.is_empty()&&parse_date(v).is_none(){return Err("期限は YYYY-MM-DD で入力してください".into())}
    Ok(v.into())
}
fn clean_condition(v:&str)->Result<String>{
    let v=v.trim();
    if v.chars().count()>240||v.chars().any(char::is_control){return Err("完了条件は240文字以内の1行で入力してください".into())}
    Ok(v.into())
}
// ピン留めは、終わっていないタスクで7件まで（改善の依頼 L18 の受入条件。旧版のタスクのピンには上限がない）。
pub const PIN_LIMIT:usize=7;
fn pin_room(app:&App)->Result<()>{
    if app.tasks.iter().filter(|t|t.pinned&&t.status!=3).count()>=PIN_LIMIT{
        return Err(format!("ピン留めは{PIN_LIMIT}件までです。ほかのタスクのピンを外してから付けてください"))
    }
    Ok(())
}
const CHANGED:&str="ほかの所で変更されています。一覧を更新してください";
fn edit_in(app:&mut App,id:TaskId,field:&str,value:&str,expected:&str)->Result<bool>{
    let i=app.task_row(id).ok_or("タスクが見つかりません")?;
    let t=&mut app.tasks[i];
    let (slot,next)=match field{
        "title"=>(&mut t.title,clean_title(value)?),
        "due"=>(&mut t.due,clean_due(value)?),
        "condition"=>(&mut t.completion_condition,clean_condition(value)?),
        _=>return Err("直す項目が不正です".into()),
    };
    // expected は画面が見ていた値。ちがえば断る（ほかの所で変わったのに、古い表示から上書きしないため）
    if slot.as_str()!=expected{return Err(CHANGED.into())}
    if *slot==next{return Ok(false)}
    *slot=next;Ok(true)
}
pub fn edit_task(key:&str,field:&str,value:&str,expected:&str)->Result<()>{
    let id=own_task(key)?;
    change(|app|{if edit_in(app,id,field,value,expected)?{app.save()?}Ok(())})
}
fn pin_in(app:&mut App,id:TaskId,pinned:bool,expected:bool)->Result<bool>{
    let i=app.task_row(id).ok_or("タスクが見つかりません")?;
    if app.tasks[i].pinned!=expected{return Err(CHANGED.into())}
    if pinned==expected{return Ok(false)}
    if pinned{pin_room(app)?}
    app.tasks[i].pinned=pinned;Ok(true)
}
pub fn set_pin(key:&str,pinned:bool,expected:bool)->Result<()>{
    let id=own_task(key)?;
    change(|app|{if pin_in(app,id,pinned,expected)?{app.save()?}Ok(())})
}
// まだ送っていない依頼本文（下書き）を台帳に残す。AI には送らない。seen は画面が見ていた下書き。
// 送ったあとの依頼・下書きに画像のあるタスク（旧版で作った下書き）は書き換えない。
fn draft_in(app:&mut App,id:TaskId,body:&str,seen:&str)->Result<bool>{
    let i=app.task_row(id).ok_or("タスクが見つかりません")?;
    let t=&mut app.tasks[i];
    if !t.submitted_action_run.is_empty(){return Err("送ったあとの依頼は書き換えられません。返信として送ってください".into())}
    if !t.draft_images.is_empty(){return Err("画像つきの下書きがあるので、ここでは書き換えられません".into())}
    if t.next_action!=seen{return Err(CHANGED.into())}
    if t.next_action==body{return Ok(false)}
    t.next_action=body.into();Ok(true)
}
pub fn save_draft(key:&str,body:&str,seen:&str)->Result<()>{
    let id=own_task(key)?;
    change(|app|{if draft_in(app,id,body,seen)?{app.save()?}Ok(())})
}
// ── プロジェクトの登録（新版のプロジェクトの欄から。改善の依頼 L18） ──
// 決まりは本体の登録（register）のまま：フォルダーの実際の場所にそろえ、移した先の決まり（migrated_path）と
// 根の決まり（project_root＝.company の下は、いちばん上の子か、決めてある入れ子のプロジェクト）を通す。
// 返すのは（登録した場所, 新しく足したか）。すでに登録してあれば何も書かない。
// 自動で見つけただけのプロジェクト（タスクがなく、台帳に書かれていない）は、ここで台帳に書く物にする。
fn register_in(app:&mut App,folder:&str)->Result<(String,bool)>{
    let folder=folder.trim();
    if folder.is_empty(){return Err("フォルダーを選択してください".into())}
    let p=Path::new(folder).canonicalize().map_err(|_|"フォルダーが見つかりません")?;
    if !p.is_dir(){return Err("フォルダーを選択してください".into())}
    let current=migrated_path(&p);
    let s=project_root(current.to_str().ok_or("パス変換エラー")?).to_owned();
    if let Some(had)=app.projects.iter().find(|x|x.eq_ignore_ascii_case(&s)).cloned(){
        let unsaved=app.discovered.iter().position(|d|d==&had).filter(|_|!app.tasks.iter().any(|t|t.project==had));
        if let Some(i)=unsaved{app.discovered.remove(i);}
        return Ok((had,unsaved.is_some()))
    }
    app.projects.push(s.clone());
    app.discover_departments();
    Ok((s,true))
}
pub fn register_project(folder:&str)->Result<(String,bool)>{
    change(|app|{let done=register_in(app,folder)?;if done.1{app.save()?}Ok(done)})
}
// フォルダーを選ぶ窓（本体と同じ物）。やめたら None。
pub fn choose_folder(owner:isize)->Option<String>{picker::folder(owner)}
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
        // 提案元は、プロジェクト・共有KPI（shared）・この PC の稼働状況（os）
        if source!="shared"&&source!="os"&&!app.projects.iter().any(|p|p.to_lowercase()==source){return Err("提案元がありません".into())}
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

pub fn awaiting_followup(status: usize, folders: &[String]) -> bool {
    if status != 0 || folders.iter().all(String::is_empty) { return false; }
    let keys = folders.iter().filter(|k| k.len() <= 64 && k.bytes().all(|c| c.is_ascii_digit() || c == b'-'));
    state_path().is_ok_and(|p| ask::followup_for_keys(status, &p.with_file_name("history"), keys).is_some())
}

// ── いちばん新しい依頼の様子（新版の一覧の札・詳細の途中経過。読むだけで、台帳も履歴も書き換えない） ──
pub struct RunGlance{
    pub run:String,          // 回（「履歴のフォルダー/回」。新版の画面の会話の key と同じ形）
    pub kind:&'static str,   // running・stopped・answered・error・limit
    pub started:u64,         // 始まった時刻（1970 年からのミリ秒。分からなければ 0）
    pub last:u64,            // 最後の記録の時刻
}
// keys はタスクに付いた履歴のフォルダー名（呼ぶ側が、名前として正しいものだけを渡す）。履歴がなければ None。
pub fn run_glance(keys:&[String])->Option<RunGlance>{
    ask::run_glance(keys).map(|(run,kind,started,last)|RunGlance{run,kind,started,last})
}
// ── コマンドの承認（新版の詳細の途中経過から。改善の依頼 L16・Issue #29） ──
// 決まりは旧版と同じ：答えは「今回だけ許可」か「拒否」だけ。何を承認なしで通すかは変えない。
// 答えは本体の Approval::respond が、依頼の実行プロセス（worker.id の番号）が開いた口にだけ送る。
pub struct PendingApproval{
    pub key:String,      // 「履歴のフォルダー~承認の番号」
    pub summary:String,  // 実行先・ツール・コマンド（AI の側が書いた、見せる文のまま）
}
// keys はタスクに付いた履歴のフォルダー名。読むだけで、何も書かない。
pub fn approvals(keys:&[String])->Vec<PendingApproval>{
    ask::approvals_in(keys).into_iter().map(|(key,p)|PendingApproval{key,summary:p.summary}).collect()
}
// この画面で答えた承認（同じ承認に2回答えない。実行の側が印を消すまでのあいだに押し直されても送らない）
static ANSWERED:Mutex<Vec<String>>=Mutex::new(Vec::new());
fn claim(list:&mut Vec<String>,key:&str)->Result<()>{
    if list.iter().any(|k|k==key){return Err("この承認にはもう答えました".into())}
    if list.len()>=256{list.remove(0);}
    list.push(key.into());Ok(())
}
// wanted は画面が見せていた承認（approvals の key）、shown はそのとき見せていた文。どちらかがちがえば送らない。
pub fn answer_approval(keys:&[String],wanted:&str,shown:&str,allow:bool)->Result<()>{
    let found=ask::approvals_in(keys).into_iter().find(|(key,_)|key==wanted);
    let Some((_,prompt))=found else{return Err("この承認要求は変更または終了しました。画面を読み直してください".into())};
    if prompt.summary!=shown{return Err("承認の内容が変わりました。画面を読み直してください".into())}
    let mut list=ANSWERED.lock().map_err(|_|"承認に答えられません")?;
    claim(&mut list,wanted)?;
    if let Err(e)=prompt.respond(allow){list.retain(|k|k!=wanted);return Err(e)}
    Ok(())
}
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
        app.move_to_parent(index,target)?;
        app.save()
    })
}

// ── タスクのプロジェクトを変える（新版の一覧の行のメニューから） ──
// 依頼の書き込み先（Claude の編集の許可）はタスクのプロジェクトで決まるので、登録先をまちがえたタスクは、ここで直す。
// 会話は消さない。Claude Code・Codex とも、会話は別のフォルダーからでも続けられる（2026-12-23 に CLI 2.1.355 で確かめた）。
// expected は画面が見ていたプロジェクト。ちがえば断る。
fn project_in(app:&mut App,id:TaskId,project:&str,expected:&str,running:impl Fn(&Task)->bool)->Result<bool>{
    let i=app.task_row(id).ok_or("タスクが見つかりません")?;
    if app.tasks[i].project!=expected{return Err(CHANGED.into())}
    let next=app.projects.iter().find(|p|p.eq_ignore_ascii_case(project)).cloned().ok_or("プロジェクトが見つかりません。一覧を更新してください")?;
    if next==expected{return Ok(false)}
    let children=app.tasks.iter().filter(|c|c.parent==Some(id)).count();
    if children>0{return Err(format!("子タスクが{children}件あるので変えられません（親子は同じプロジェクトに置きます）。先に子タスクを移してください"))}
    if running(&app.tasks[i]){return Err("AI が依頼を実行中なので変えられません。終わってから変えてください".into())}
    // 資料はプロジェクトからの相対の場所で持つ。新しいプロジェクトの中にある物だけ書き直し、外になる物があれば変えない
    let mut docs=app.tasks[i].docs.clone();
    for doc in docs.iter_mut().filter(|d|!d.is_empty()){
        let full=Path::new(expected).join(&*doc);
        *doc=full.strip_prefix(&next).map_err(|_|format!("資料「{doc}」が新しいプロジェクトの外になるので変えられません。先に資料の登録を外してください"))?.to_string_lossy().into_owned();
    }
    let t=&mut app.tasks[i];
    t.docs=docs;t.parent=None;
    // 前のプロジェクトで開いた会話の作業フォルダーが残ると、次の依頼がそこで動く。新しいプロジェクトの中でなければ空（＝プロジェクト）にする
    for cwd in std::iter::once(&mut t.cwd).chain(t.other_sessions.iter_mut().map(|s|&mut s.cwd)){
        if !Path::new(cwd.as_str()).starts_with(&next){cwd.clear()}
    }
    t.project=next;Ok(true)
}
pub fn set_project(key:&str,project:&str,expected:&str)->Result<()>{
    let id=own_task(key)?;
    change(|app|{if project_in(app,id,project,expected,ask::request_running)?{app.save()?}Ok(())})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_approval_is_answered_only_once() {
        let mut list=Vec::new();
        assert_eq!(claim(&mut list,"a~1"),Ok(()));
        assert_eq!(claim(&mut list,"a~1").unwrap_err(),"この承認にはもう答えました");
        assert_eq!(claim(&mut list,"a~2"),Ok(()));
        // 覚えておく数には上限がある（古い物から忘れる）
        for n in 0..300{let _=claim(&mut list,&format!("b~{n}"));}
        assert_eq!(list.len(),256);
        assert!(claim(&mut list,"b~299").is_err());
        // 待っている承認がなければ、何も送らずに断る
        assert!(answer_approval(&["no-such-history-folder".into()],"no-such-history-folder~0123456789abcdef0123456789abcdef","x",true).unwrap_err().contains("変更または終了"));
    }
    #[test]
    fn a_task_changes_project_only_when_nothing_is_left_behind() {
        let (old,new,inner)=(r"D:\c\one",r"D:\c\two",r"D:\c\one\part");
        let session=TaskSession{agent:1,cwd:old.into(),history_key:"2".into(),..Default::default()};
        let t=Task{project:old.into(),title:"登録先ちがい".into(),cwd:old.into(),history_key:"1".into(),session:"s".into(),other_sessions:vec![session],next_action:"下書き".into(),..Default::default()};
        let (id,parent)=(t.id,Task{project:old.into(),title:"親".into(),..Default::default()});
        let pid=parent.id;
        let mut app=App{projects:vec![old.into(),new.into(),inner.into()],tasks:vec![Task{parent:Some(pid),..t},parent],..Default::default()};
        // 断る：実行中・ないプロジェクト・画面が古い・子タスクあり。どれも何も変えない
        assert!(project_in(&mut app,id,new,old,|_|true).unwrap_err().contains("実行中"));
        assert!(project_in(&mut app,id,r"D:\c\none",old,|_|false).unwrap_err().contains("見つかりません"));
        assert_eq!(project_in(&mut app,id,new,new,|_|false).unwrap_err(),CHANGED);
        assert!(project_in(&mut app,pid,new,old,|_|false).unwrap_err().contains("子タスクが1件"));
        assert!(app.tasks.iter().all(|t|t.project==old)&&app.tasks[0].parent==Some(pid));
        assert_eq!(project_in(&mut app,id,old,old,|_|false),Ok(false));
        // 変える：会話・履歴・下書きは残り、親からは外れ、作業フォルダーは新しいプロジェクトになる
        assert_eq!(project_in(&mut app,id,new,old,|_|false),Ok(true));
        let t=&app.tasks[0];
        assert_eq!((t.project.as_str(),t.working_dir(),t.parent),(new,new,None));
        assert_eq!((t.session.as_str(),t.history_key.as_str(),t.next_action.as_str()),("s","1","下書き"));
        assert_eq!((t.other_sessions[0].history_key.as_str(),t.other_sessions[0].cwd.as_str()),("2",""));
        // 資料：新しいプロジェクトの外になるなら変えない。中にある物は場所を書き直す
        app.tasks[0].project=old.into();app.tasks[0].docs[0]=r"docs\spec.md".into();
        assert!(project_in(&mut app,id,inner,old,|_|false).unwrap_err().contains(r"docs\spec.md"));
        assert_eq!(app.tasks[0].project,old);
        app.tasks[0].docs[0]=r"part\docs\spec.md".into();
        assert_eq!(project_in(&mut app,id,inner,old,|_|false),Ok(true));
        assert_eq!(app.tasks[0].docs[0],r"docs\spec.md");
    }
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
    #[test]
    fn edits_keep_the_shapes_and_refuse_stale_screens() {
        let t=Task{project:"p".into(),title:"古い名前".into(),due:"2026-12-20".into(),..Default::default()};
        let id=t.id;
        let mut app=App{projects:vec!["p".into()],tasks:vec![t],..Default::default()};
        // 名前：前後の空白を除く・空と改行は断る・画面が見ていた値とちがえば断る・同じなら保存しない
        assert_eq!(edit_in(&mut app,id,"title","  新しい名前 ","古い名前"),Ok(true));
        assert_eq!(app.tasks[0].title,"新しい名前");
        assert_eq!(edit_in(&mut app,id,"title","新しい名前","新しい名前"),Ok(false));
        assert_eq!(edit_in(&mut app,id,"title","別の名前","古い名前").unwrap_err(),CHANGED);
        assert!(edit_in(&mut app,id,"title","  ","新しい名前").unwrap_err().contains("タスク名を入れて"));
        assert!(edit_in(&mut app,id,"title","一行目\n二行目","新しい名前").unwrap_err().contains("1行"));
        // 期限：YYYY-MM-DD だけ。空は期限なし
        assert_eq!(edit_in(&mut app,id,"due","2027-01-09","2026-12-20"),Ok(true));
        for bad in ["2027/01/09","2027-1-9","2027-02-30","あした"]{assert!(edit_in(&mut app,id,"due",bad,"2027-01-09").unwrap_err().contains("YYYY-MM-DD"),"{bad}")}
        assert_eq!(edit_in(&mut app,id,"due","","2027-01-09"),Ok(true));
        assert_eq!(app.tasks[0].due,"");
        // 完了条件：240文字以内の1行
        assert_eq!(edit_in(&mut app,id,"condition",&"あ".repeat(240),""),Ok(true));
        assert!(edit_in(&mut app,id,"condition",&"あ".repeat(241),&"あ".repeat(240)).unwrap_err().contains("240文字"));
        assert!(edit_in(&mut app,id,"condition","a\nb",&"あ".repeat(240)).is_err());
        assert!(edit_in(&mut app,id,"status","1","0").unwrap_err().contains("項目"));
        assert_eq!(app.tasks[0].title,"新しい名前");
    }
    #[test]
    fn a_project_is_registered_once_by_its_real_folder() {
        let dir=std::env::temp_dir().join(format!("kagari-register-{}",std::process::id()));
        let sub=dir.join("sub");fs::create_dir_all(&sub).unwrap();
        let file=dir.join("note.txt");fs::write(&file,"x").unwrap();
        let mut app=App::default();
        let (path,added)=register_in(&mut app,dir.to_str().unwrap()).unwrap();
        assert!(added);assert!(app.projects.contains(&path));
        assert_eq!(Path::new(&path),dir.canonicalize().unwrap());
        // 同じフォルダー（大文字小文字ちがい・末尾の区切り）は足さない
        let count=app.projects.len();
        assert_eq!(register_in(&mut app,&format!("{}\\",dir.to_str().unwrap().to_uppercase())),Ok((path.clone(),false)));
        assert_eq!(app.projects.len(),count);
        // 自動で見つけただけの物は、台帳に書く物にする（1回だけ）
        let found=sub.canonicalize().unwrap().to_str().unwrap().to_owned();
        app.projects.push(found.clone());app.discovered.push(found.clone());
        assert_eq!(register_in(&mut app,sub.to_str().unwrap()),Ok((found.clone(),true)));
        assert!(!app.discovered.contains(&found));
        assert_eq!(register_in(&mut app,sub.to_str().unwrap()),Ok((found,false)));
        // ファイル・ない場所・空は断る
        assert_eq!(register_in(&mut app,file.to_str().unwrap()).unwrap_err(),"フォルダーを選択してください");
        assert_eq!(register_in(&mut app,dir.join("none").to_str().unwrap()).unwrap_err(),"フォルダーが見つかりません");
        assert_eq!(register_in(&mut app,"  ").unwrap_err(),"フォルダーを選択してください");
        let _=fs::remove_dir_all(&dir);
    }
    #[test]
    fn pins_stop_at_the_limit_and_drafts_stay_unsent() {
        let mut tasks:Vec<Task>=(0..PIN_LIMIT).map(|n|Task{project:"p".into(),title:format!("ピン{n}"),pinned:true,..Default::default()}).collect();
        tasks.push(Task{project:"p".into(),title:"まだ".into(),..Default::default()});
        let (first,last)=(tasks[0].id,tasks[PIN_LIMIT].id);
        let mut app=App{projects:vec!["p".into()],tasks,..Default::default()};
        assert!(pin_in(&mut app,last,true,false).unwrap_err().contains("7件まで"));
        assert_eq!(pin_in(&mut app,last,true,true).unwrap_err(),CHANGED);
        // 外すのはいつでもできる。完了したタスクのピンは数えない
        assert_eq!(pin_in(&mut app,first,false,true),Ok(true));
        assert_eq!(pin_in(&mut app,last,true,false),Ok(true));
        app.tasks[1].status=3;
        assert_eq!(pin_in(&mut app,first,true,false),Ok(true));
        // 登録のときのピンも同じ上限。断ったら1件も増えない
        let before=app.tasks.len();
        assert!(push_with(&mut app,"p","足す","",None,Some(("","",true))).unwrap_err().contains("7件まで"));
        assert!(push_with(&mut app,"p","足す","",None,Some(("12/20","",false))).unwrap_err().contains("YYYY-MM-DD"));
        assert_eq!(app.tasks.len(),before);
        let key=push_with(&mut app,"p","足す","",None,Some((" 2026-12-20 "," 動くこと ",false))).unwrap();
        let made=app.tasks.iter().find(|t|t.id.to_string()==key).unwrap();
        assert_eq!((made.due.as_str(),made.completion_condition.as_str(),made.pinned),("2026-12-20","動くこと",false));
        // 下書き：送っていないタスクだけ。画面が見ていた下書きとちがえば断る
        assert_eq!(draft_in(&mut app,last,"直した文",""),Ok(true));
        assert_eq!(draft_in(&mut app,last,"直した文","直した文"),Ok(false));
        assert_eq!(draft_in(&mut app,last,"上書き","").unwrap_err(),CHANGED);
        let i=app.task_row(last).unwrap();
        app.tasks[i].submitted_action_run="20261214-090000".into();
        assert!(draft_in(&mut app,last,"x","直した文").unwrap_err().contains("送ったあと"));
        assert_eq!(app.tasks[i].next_action,"直した文");
    }
}

use super::*;
use std::fmt::Write;
#[link(name = "user32")]
extern "system" {
    fn CreateDialogParamW(inst: H, t: Ptr, parent: H, proc: Dialog, param: H) -> H;
    fn DestroyWindow(h: H) -> i32;
}
thread_local! {static XML:RefCell<Vec<u16>>=const{RefCell::new(Vec::new())};}
fn response(s: String) -> Ptr {
    XML.with(|v| {
        *v.borrow_mut() = wide(&s);
        v.borrow().as_ptr()
    })
}
fn candidate_pending(reply:&str,draft:&str)->String {
    let questions=decisions::parse(reply);
    let answered=decisions::Form::answered(&questions,draft);
    let pending=action_summary::overview(reply,&questions,&answered).pending;
    if pending.is_empty() {"未決事項の記載なし".into()} else {pending.join("\n")}
}
fn candidate_version(task:&Task,path:&Path)->String {
    use std::hash::{Hash,Hasher};
    let mut hash=std::collections::hash_map::DefaultHasher::new();
    (path,&task.next_action).hash(&mut hash);
    format!("{:016x}",hash.finish())
}
#[no_mangle]
pub extern "system" fn kagari_proposal_cli(agent: usize) -> Ptr {
    response(client::find(agent).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default())
}
// /usage refreshes the signed-in CLI's local utilization cache without an AI turn.
#[no_mangle]
pub extern "system" fn kagari_refresh_claude_usage()->i32 {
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
fn next_review(a:&App)->(usize,Option<usize>){
    first_in_review_order(a.scope(),|i|{
        let task=&a.tasks[i];
        task.status==2 && ask::queue_filter(task)==QueueFilter::REVIEWING
    })
}

fn write_next_review(out:&mut String,a:&App){
    let (count,first)=next_review(a);
    if let Some(i)=first {
        let t=&a.tasks[i];
        let reason=priority(t,today()).1;
        let _=write!(out,r#"<nextReview count="{count}" key="{}" title="{}" project="{}" spec="{}" reason="{}" pinned="{}"/>"#,
            t.id,xml(&t.title),xml(&t.project),xml(&t.docs[0]),xml(reason),t.pinned);
    } else {
        let _=write!(out,r#"<nextReview count="0"/>"#);
    }
}

#[no_mangle]
pub extern "system" fn kagari_open(parent: H) -> H {
    native::controls();
    unsafe {
        LoadLibraryW(wide("Msftedit.dll").as_ptr());
    }
    if let Err(error) = App::load() {
        notice(parent, &error);
        return 0;
    }
    unsafe {
        let h = CreateDialogParamW(
            GetModuleHandleW(std::ptr::null()),
            100 as Ptr,
            parent,
            dialog,
            0,
        );
        ShowWindow(h, 0);
        h
    }
}
#[no_mangle]
pub extern "system" fn kagari_close(h: H) {
    unsafe {
        DestroyWindow(h);
    }
}
#[no_mangle]
pub extern "system" fn kagari_action(h: H, id: i32, index: i32, input: Ptr) -> Ptr {
    workspace_action(h,id,index,input,-1,&Default::default())
}
#[no_mangle]
pub extern "system" fn kagari_phase_action(h:H,id:i32,index:i32,input:Ptr,phase:i32,members:Ptr)->Ptr{
    let mut n=0;
    let list=unsafe{
        while *members.add(n)!=0 {n+=1;}
        String::from_utf16_lossy(std::slice::from_raw_parts(members,n))
    };
    let keys=list.lines().filter_map(|s|TaskId::parse(s).ok()).collect();
    workspace_action(h,id,index,input,phase,&keys)
}
fn named_task_phase(title:&str)->Option<i32>{
    let (label,_) = title.split_once(['｜','|'])?;
    ["計画","実行","チェック","改善"].iter().position(|&name|name==label.trim()).map(|i|i as i32)
}
fn workspace_action(h:H,id:i32,index:i32,input:Ptr,phase:i32,keys:&std::collections::HashSet<TaskId>)->Ptr{
    let text = if input.is_null() {
        String::new()
    } else {
        unsafe {
            let mut n = 0;
            while n < 32768 && *input.add(n) != 0 {
                n += 1
            }
            String::from_utf16_lossy(std::slice::from_raw_parts(input, n))
        }
    };
    let result=APP.with(|cell|->Result<String>{
 let mut a=cell.try_borrow_mut().map_err(|_|"処理中です")?;
 let mut initial_request_error=None;
 match id{
  0=>{queue_import::collect(&mut a)?;},
 780=>return Ok(phase_links::list(&a)),
 781=>{
    let mut next=a.clone();
    let target=phase_links::attach(&mut next,index,&text)?;
    next.save()?;*a=next;
    return Ok(format!(r#"<linked key="{}"/>"#,target));
 },
 774=>{
    let (key,run)=text.split_once('\n').ok_or("チェック記録が不明です")?;
    let task=&a.tasks[a.task_row(TaskId::parse(key)?).ok_or("タスクが見つかりません")?];
    ask::check_status(task,run)?;
    return Ok("<status/>".into());
 },
 773=>{
    let key=TaskId::parse(&text)?;
    let task=&a.tasks[a.task_row(key).ok_or("タスクが見つかりません")?];
    let dir=ask::start_manual_check(task)?;
    return Ok(format!(r#"<check path="{}"/>"#,xml(&dir.to_string_lossy())));
 },
 771=>{
    let key=TaskId::parse(&text)?;
    let task=&a.tasks[a.task_row(key).ok_or("タスクが見つかりません")?];
    let mut out=String::from("<history>");
    for (agent,id,title,key) in std::iter::once((task.agent,&task.session,&task.session_title,&task.history_key))
        .chain(task.other_sessions.iter().map(|s|(s.agent,&s.id,&s.title,&s.history_key))){
        if id.is_empty() && key.is_empty(){continue;}
        let _=write!(out,r#"<session agent="{}" id="{}" title="{}" folder="{}">"#,AGENTS[agent],xml(id),xml(title),xml(key));
        for dir in ask::session_runs(key){
            let read=|stem|fs::read_to_string(ask::message_path(&dir,stem)).unwrap_or_default();
            let stamp=dir.file_name().and_then(|n|n.to_str()).unwrap_or_default();
            let millis=stamp.split('-').next().and_then(|s|s.parse::<u128>().ok()).map(|v|v/1_000_000);
            let date=millis.and_then(editor::local_datetime).unwrap_or_default();
            let sid=ask::recorded_id(&dir).unwrap_or_else(||id.clone());
            let reply=read("reply");let error=fs::read_to_string(dir.join("error.txt")).unwrap_or_default();
            let _=write!(out,r#"<run id="{}" stamp="{}" date="{}"><request>{}</request><reply>{}</reply><error>{}</error>"#,xml(&sid),xml(stamp),xml(&date),xml(&read("request")),xml(&reply),xml(&error));
            if let Ok(group)=fs::read_to_string(dir.join("request-group.id")){
                let _=write!(out,"<requestGroup>{}</requestGroup>",xml(group.trim()));
            }else if let Ok(id)=fs::read_to_string(dir.join("request.id")){
                let _=write!(out,"<requestId>{}</requestId>",xml(id.trim()));
            }
            for q in decisions::parse(&reply){let _=write!(out,"<question>{}</question>",xml(&q.title));}
            if let Ok(plan)=fs::read_to_string(dir.join("execution-plan.md")){let _=write!(out,"<plan>{}</plan>",xml(&plan));}
            if dir.join("execution-plan-error.txt").is_file(){out.push_str("<planError/>");}
            let log=dir.join("partial.txt");
            if log.is_file(){let _=write!(out,"<activityLog>{}</activityLog>",xml(&log.to_string_lossy()));}
            let mut decisions=fs::read_dir(&dir).into_iter().flatten().flatten()
                .filter(|e|e.file_name().to_str().is_some_and(|n|n.starts_with("human-decision-") && n.ends_with(".txt"))).collect::<Vec<_>>();
            decisions.sort_by_key(|e|e.file_name());
            for entry in decisions{
                if let Ok(record)=fs::read_to_string(entry.path()){
                    if let Some((label,summary))=record.split_once('\n'){
                        let _=write!(out,r#"<decision label="{}">{}</decision>"#,xml(label),xml(summary));
                    }
                }
            }
            out.push_str("</run>");
        }
        out.push_str("</session>");
    }
    for run in ask::check_runs(task)?{
        let read=|name|fs::read_to_string(run.join(name)).unwrap_or_default();
        let stamp=run.file_name().and_then(|s|s.to_str()).unwrap_or("");
        let date=stamp.split('-').next().and_then(|n|n.parse::<u128>().ok()).and_then(|n|editor::local_datetime(n/1_000_000)).unwrap_or_default();
        let _=write!(out,r#"<session agent="{}（チェック）" kind="check" source="{}" id="" title="手動チェック" folder="{}"><run id="" stamp="{}" date="{}"><request>{}</request><reply>{}</reply><error>{}</error></run></session>"#,xml(&read("meta.txt")),xml(&read("source-run.txt")),xml(stamp),xml(stamp),xml(&date),xml(&read("request.md")),xml(&read("reply.md")),xml(&read("error.txt")));
    }
    out.push_str("</history>");return Ok(out);
 },
 719=>{
    if queue_import::collect(&mut a)? { return Ok("<statuses changed=\"1\"/>".into()); }
    let mut out=String::from("<statuses>");
    for i in a.indices(){
        let (label,detail)=ask::queue_status(&a.tasks[i]);
        let detail = xml(&detail).replace("\r\n", "\n").replace('\n', "&#10;");
        let _=write!(out,r#"<status id="{i}" label="{}" detail="{detail}"/>"#,xml(&label));
    }
    if index == 1 {
        write_next_review(&mut out,&a);
        let (counts, _) = task_counts::task_counts(&a.tasks);
        for (i, project) in a.projects.iter().enumerate() {
            let [unstarted, _, _, _, followup] = counts.get(project.as_str()).copied().unwrap_or_default();
            let _ = write!(out, r#"<progress id="{i}" a="{unstarted}" e="{followup}"/>"#);
        }
    }
    out.push_str("</statuses>");return Ok(out);
 },
 760|761|762=>{
    let mut out=String::from("<approvals>");
    let (wanted,shown)=text.split_once('\n').unwrap_or(("", ""));
    for task in &a.tasks {
        for (key,prompt) in ask::task_approvals(task) {
            if id==760 {
                let summary=xml(&prompt.summary).replace('\r',"&#13;");
                let _=write!(out,r#"<approval key="{}" task="{}">{summary}</approval>"#,xml(&key),xml(&task.title));
            } else if key==wanted && prompt.summary==shown {
                prompt.respond(id==761)?;
                return Ok("<ok/>".into());
            }
        }
    }
    if id!=760 {return Err("この承認要求は変更または終了しました。".into());}
    out.push_str("</approvals>");return Ok(out);
 },
 768=>{
    let mut out=String::from("<candidates>");
    let selected=Path::new(a.root()?);
    for task in &a.tasks {
        let project=Path::new(&task.project);
        if project!=selected && !(selected.file_name().is_some_and(|n|n.eq_ignore_ascii_case(".company")) &&
            project.ancestors().any(|p|p.as_os_str().eq_ignore_ascii_case(selected.as_os_str()))) {continue;}
        let Some(path)=ask::followup_reply(task) else {continue;};
        let pending=match fs::read_to_string(&path) {
            Ok(reply)=>candidate_pending(&reply,&task.next_action),
            Err(e)=>format!("最新回答を読み込めません：{e}"),
        };
        let token=candidate_version(task,&path);
        let _=write!(out,r#"<candidate key="{}" version="{token}" title="{}"><pending>{}</pending><draft>{}</draft></candidate>"#,
            task.id,xml(&task.title),xml(&pending),xml(&task.next_action).replace('\r',"&#13;"));
    }
    out.push_str("</candidates>");
    return Ok(out);
 },
 769=>{
    let mut parts=text.splitn(3,'\n');
    let key=TaskId::parse(parts.next().unwrap_or_default())?;
    let version=parts.next().ok_or("下書きの版がありません")?;
    let draft=parts.next().ok_or("依頼文がありません")?;
    let mut next=a.clone();
    let task=next.tasks.iter_mut().find(|t|t.id==key).ok_or("対象のタスクがありません")?;
    let path=ask::followup_reply(task).ok_or("タスクは次の作業依頼待ちではありません")?;
    if candidate_version(task,&path)!=version {return Err("回答または下書きが更新されました。一覧を開き直してください。".into());}
    if task.next_action!=draft {
        task.next_action=draft.into();
        task.submitted_action_run.clear();
    }
    let token=candidate_version(task,&path);
    let pending=fs::read_to_string(&path).map(|r|candidate_pending(&r,draft)).unwrap_or_else(|e|format!("最新回答を読み込めません：{e}"));
    next.save()?;
    *a=next;
    return Ok(format!(r#"<saved version="{token}">{}</saved>"#,xml(&pending)));
 },
 765=>{
    let (key,value)=text.split_once('\n').ok_or("完了条件の対象を確認できません")?;
    let key=TaskId::parse(key)?;
    let value=value.trim();
    if value.chars().count()>240 || value.chars().any(char::is_control){return Err("完了条件は240文字以内の1行で入力してください".into())}
    let mut next=a.clone();
    next.tasks.iter_mut().find(|t|t.id==key).ok_or("タスクが見つかりません")?.completion_condition=value.into();
    next.save()?;*a=next;
 },
  766=>{
    let (key,spec)=text.split_once('\n').ok_or("確認する作業を指定してください。")?;
    let (_,first)=next_review(&a);
    let task=first.map(|i|&a.tasks[i]).filter(|t|ui_workflow::review_selection_matches(t,key,spec));
    let Some(task)=task else {return Ok("<reviewChanged/>".into());};
    if spec.is_empty() {return Ok("<reviewTask/>".into());}
    let path=doc_path(&task.project,spec)?.canonicalize()
        .map_err(|e|format!("登録済みの仕様書を開けません。{e}"))?;
    let root=Path::new(&task.project).canonicalize().map_err(|e|e.to_string())?;
    if !path.starts_with(&root) && !external_task_doc(&task.project,&path) {
        return Err("この仕様書はプロジェクトの参照範囲外です。".into());
    }
    let mut body=String::new();
    fs::File::open(&path).map_err(|e|e.to_string())?.take(512*1024+1)
        .read_to_string(&mut body).map_err(|e|format!("仕様書を読み込めません。{e}"))?;
    if body.len()>512*1024 {return Err("文書の表示上限は512 KiBです。".into());}
    let rtf=markdown_preview::Preview::document(&body,640).rtf;
    return Ok(format!(r#"<reviewSpec empty="{}">{}</reviewSpec>"#,body.trim().is_empty(),xml(&rtf)));
  },
  767=>{
    let returning=a.metric==2 && a.queue_filter==QueueFilter::REVIEWING;
    if !returning {a.query.clear();set(h,182,"");}
    a.metric=2;a.queue_filter=QueueFilter::REVIEWING;
    let visible=a.indices();
    a.task=a.task.filter(|i|returning && visible.contains(i)).or_else(||visible.first().copied());
    refresh(h,&a);render(h,&a);
  },
 764=>{
    let project=a.projects.iter().position(|p|Path::new(p).file_name().is_some_and(|n|n.eq_ignore_ascii_case("SHIRANUI")))
        .ok_or("SHIRANUIプロジェクトが登録されていません")?;
    let mut fields=text.splitn(3,'\n');
    let alert=fields.next().and_then(|v|v.parse::<u64>().ok()).filter(|n|*n>0).ok_or("検知IDを取得できません")?;
    let name=fields.next().unwrap_or("").trim();
    let evidence=fields.next().unwrap_or("");
    let id=TaskId((u64::from_be_bytes(*b"SHIRANUI") as u128)<<64 | alert as u128);
    let mut next=a.clone();
    let i=if let Some(i)=next.tasks.iter().position(|t|t.id==id){i}else{
        next.tasks.push(Task{id,project:next.projects[project].clone(),title:format!("検知 #{alert}　{name}"),
            next_action:format!("SHIRANUIの検知 #{alert} を調査してください。以下は検知記録です。\n\n{evidence}"),..Default::default()});
        next.tasks.len()-1
    };
    next.project=project;next.task=Some(i);next.metric=0;next.agent_filter=0;next.query.clear();next.queue_filter=QueueFilter::ALL;
    next.save()?;*a=next;set(h,182,"");msg(h,125,0x14e,0,0);refresh(h,&a);render(h,&a);
 },
 763=>{
    let project=a.projects.get(index as usize).ok_or("登録先を選んでください")?.clone();
    let mut fields=text.splitn(4,'\n');
    let title=fields.next().unwrap_or("").trim();
    let review=fields.next().unwrap_or("");
    let goal=fields.next().unwrap_or("");
    let action=fields.next().unwrap_or("");
    if title.is_empty() || parse_date(review).is_none() || goal.is_empty(){return Err("改善タスクの入力を確認してください".into());}
    let mut next=a.clone();
    let (selected,created)=register_improvement(&mut next.tasks,&project,title,review,goal,action);
    next.project=index as usize;next.task=Some(selected);
    next.metric=0;next.agent_filter=0;next.query.clear();next.queue_filter=QueueFilter::ALL;
    if created {next.save()?;}
    *a=next;set(h,182,"");msg(h,125,0x14e,0,0);refresh(h,&a);render(h,&a);
 },
 779=>{
    let series=match text.as_str() {"Plan"|"Check"=>0,"Do"=>1,"Act"=>2,_=>return Err("フェーズが不正です".into())};
    let scope=if index<0 {None} else {Some(Path::new(a.projects.get(index as usize).ok_or("プロジェクトが見つかりません")?))};
    let paths:std::collections::HashSet<_>=a.projects.iter().filter(|path|scope.is_none_or(|root|{
        Path::new(path)==root || (text=="Do" && root.file_name().is_some_and(|v|v.eq_ignore_ascii_case(".company")) && Path::new(path).starts_with(root))
    })).map(|p|p.to_lowercase()).collect();
    let mut out=String::from("<history>");
    for point in a.progress_history.iter().filter(|p|p.series==series && paths.contains(&p.project)){
        let [a,b,c,d]=point.counts;
        let _=write!(out,r#"<point project="{}" time="{}" a="{a}" b="{b}" c="{c}" d="{d}"/>"#,xml(&point.project),point.millis);
    }
    out.push_str("</history>");return Ok(out);
 },
 716=>{
    let project=a.projects.get(index as usize).ok_or("プロジェクトが見つかりません")?.to_lowercase();
    let mut out=String::from("<history>");
    for point in a.progress_history.iter().filter(|p|p.series==0 && p.project==project) {
        let [a,b,c,d]=point.counts;
        let _=write!(out,r#"<point time="{}" a="{a}" b="{b}" c="{c}" d="{d}"/>"#,point.millis);
    }
    out.push_str("</history>");return Ok(out);
 },
 701=>{let i=index as usize;if i>=a.projects.len(){return Err("プロジェクトが見つかりません".into())}a.project=i;
    if Path::new(&a.projects[i]).file_name().is_some_and(|name|name.eq_ignore_ascii_case(".company")) {
         a.metric=0; a.agent_filter=0; a.query.clear(); a.queue_filter=QueueFilter::ALL; set(h,182,""); msg(h,125,0x14e,0,0);
    }
    a.task=a.indices().first().copied();refresh(h,&a);render(h,&a);},
 702=>{let i=index as usize;if a.indices().contains(&i){a.task=Some(i);render(h,&a);}},
 703=>{set(h,182,&text);run(h,&mut a,182,0x300)?;},
 704=>{doc_path(a.document_root()?,&text)?;set(h,118,&text);preview(h,&a);attach_state(h,&a);},
 717=>{
    let root=a.projects.get(index as usize).ok_or("プロジェクトが見つかりません")?;
    let path=doc_path(root,&text)?;
    set(h,118,"");display_document(h,Ok(path));
 },
 705=>{set(h,123,&text);run(h,&mut a,122,0)?;},
 707=>{a.agent_filter=index.clamp(0,2) as usize;a.task=a.indices().first().copied();refresh(h,&a);render(h,&a);},
  723=>{
     a.queue_filter = if text == "mask" && (0..=31).contains(&index) { QueueFilter(index as u8) } else { match index {
         0 => QueueFilter::ALL,
         1 => QueueFilter::WORKING,
         2 => QueueFilter::AI_RUNNING,
         3 => QueueFilter::REVIEWING,
         _ => return Err("作業キューの条件が不正です".into()),
     }};
     let visible = a.indices();
     a.task = a.task.filter(|i| visible.contains(i)).or_else(|| visible.first().copied());
     refresh(h, &a);
     render(h, &a);
  },
 782 => {
    let query=text.trim().to_lowercase();
    let mut out=String::from("<tasks>");
    for t in a.tasks.iter().filter(|t| !query.is_empty() && t.title.to_lowercase().contains(&query)) {
        let _=write!(out,r#"<task key="{}" title="{}" project="{}" state="{}"/>"#,t.id,xml(&t.title),xml(&t.project),t.status);
    }
    out.push_str("</tasks>");
    return Ok(out);
 },
 745 => {
    let project=a.projects.get(index as usize).ok_or("プロジェクトが見つかりません")?;
    let mut out=String::from("<tasks>");
    for t in a.tasks.iter().filter(|t|t.project.eq_ignore_ascii_case(project)) {
        let _=write!(out,r#"<task key="{}" parent="{}" title="{}" state="{}" due="{}" namedPhase="{}">"#,t.id,t.parent.map(|p|p.to_string()).unwrap_or_default(),xml(&t.title),t.status,xml(&t.due),named_task_phase(&t.title).unwrap_or(-1));
        let sessions=std::iter::once((t.agent,&t.session,&t.session_title))
            .chain(t.other_sessions.iter().map(|s|(s.agent,&s.id,&s.title)));
        for (agent,id,title) in sessions {
            if let Some(name)=AGENTS.get(agent).filter(|_| !id.is_empty()) {
                let _=write!(out,r#"<session agent="{name}" id="{}" title="{}"/>"#,xml(id),xml(title));
            }
        }
        for (kind,path) in ["仕様書","作業ログ","結果"].iter().zip(&t.docs) {
            if !path.is_empty(){let _=write!(out,r#"<doc kind="{kind}">{}</doc>"#,xml(path));}
        }
        out.push_str("</task>");
    }
    out.push_str("</tasks>");return Ok(out);
 },
 715 | 746 => {
    let i=if id==746 && index==1 {
        let (key,spec)=text.split_once('\n').ok_or("確認する作業を指定してください。")?;
        next_review(&a).1.filter(|i|ui_workflow::review_selection_matches(&a.tasks[*i],key,spec))
            .ok_or("確認する作業か資料が更新されました。ホームの表示を更新してください。").map(Some)?
    } else if id==746 {a.tasks.iter().position(|t|t.id.to_string()==text)} else {a.notification_row(&text)}
        .ok_or("通知元のタスクは削除されたか、見つかりません。")?;
    a.project=a.projects.iter().position(|p|p==&a.tasks[i].project).ok_or("プロジェクトが見つかりません")?;
     a.metric=0; a.query.clear(); a.agent_filter=0; a.queue_filter=QueueFilter::ALL; a.task=Some(i);
    set(h,182,""); msg(h,125,0x14e,0,0); refresh(h,&a);render(h,&a);
 },
 778 => {
    let (parent,title)=text.split_once('\n').ok_or("タスク名を入力してください")?;
    let (title,note)=title.split_once('\n').unwrap_or((title,""));
    let title=title.trim();
    if title.is_empty(){return Err("タスク名を入力してください".into());}
    if !(0..=2).contains(&index){return Err("作業エージェントが不正です".into());}
    let dispatch_agent=index.checked_sub(1).and_then(|n|usize::try_from(n).ok());
    let mut next=a.clone();
    let (project,agent,parent)=if parent.is_empty(){
        (next.root()?.to_string(),next.agent_filter.saturating_sub(1),None)
    }else{
        let id=TaskId::parse(parent)?;
        let task=next.tasks.iter().find(|t|t.id==id).ok_or("親タスクが見つかりません")?;
        (task.project.clone(),task.agent,Some(id))
    };
    let agent=dispatch_agent.unwrap_or(agent);
    let note=if dispatch_agent.is_some() && note.trim().is_empty(){title}else{note.trim()};
    next.tasks.push(Task{project,agent,parent,title:title.into(),next_action:note.trim().into(),..Default::default()});
    let index=next.tasks.len()-1;
    if (parent.is_some() || dispatch_agent.is_some()) && !next.indices().contains(&index){
        next.query.clear();next.metric=0;next.agent_filter=0;next.queue_filter=QueueFilter::ALL;
    }
    if next.indices().contains(&index){next.task=Some(index);}
    next.save()?;*a=next;
    if dispatch_agent.is_some(){initial_request_error=ask::Ask::start_registered(&mut a,index).err();}
    refresh(h,&a);render(h,&a);
 },
 720 => { editor::open_with_parent(h,&mut a,true,false,Some(index as usize))?; },
 721 => {
    let parent=if text=="root"{None}else{Some(text.parse::<usize>().map_err(|_|"親タスクが不正です")?)};
    let mut next=a.clone();next.set_parent(index as usize,parent)?;next.save()?;*a=next;
 },
 722 => {
    let mut out=String::from("<parents>");
    for (p,t) in a.tasks.iter().enumerate().filter(|(p,_)|a.can_parent(index as usize,*p)){
        let _=write!(out,"<parent id=\"{p}\">{}</parent>",xml(&t.title));
    }
    out.push_str("</parents>");return Ok(out);
 },
 741 | 742 => {
    let mut next=a.clone();
    if id==741 {
        let undo=bulk_edit::apply(&mut next,&text)?;
        next.save()?;
        next.bulk_undo=Some((next.project,undo));
    } else {
        bulk_edit::undo(&mut next)?;
        next.save()?;
    }
    let visible=next.indices();
    next.task=next.task.filter(|i|visible.contains(i)).or_else(||visible.first().copied());
    *a=next;refresh(h,&a);render(h,&a);
 },
 747 => {
    let (title,note)=text.split_once('\n').ok_or("記事の見出しが必要です")?;
    editor::open_seeded(h,&mut a,true,false,None,Some((title,note)))?;
 },
 743 => {
    let ids=bulk_edit::selection(&a,&text)?;
    let mut out=String::from("<parents>");
    for (p,t) in a.tasks.iter().enumerate().filter(|(p,_)|ids.iter().all(|&i|a.can_parent(i,*p))){
        let _=write!(out,"<parent id=\"{p}\">{}</parent>",xml(&t.title));
    }
    out.push_str("</parents>");return Ok(out);
 },
 714 => { a.delete_task(index as usize)?; refresh(h,&a); render(h,&a); },
 718 => {
    let project=a.projects.get(index as usize).ok_or("プロジェクトが見つかりません")?.clone();
    let mut next=a.clone();
    next.default_project=if a.default_project_index()==Some(index as usize) {None} else {Some(project)};
    next.save()?;
    *a=next;
 },
 712 | 713 => {
    let mut next = a.clone();
    if id == 712 {
        let key = next.projects.get(index as usize).ok_or("プロジェクトが見つかりません")?.to_lowercase();
        if !next.pinned_projects.remove(&key) {
            let pinned=next.projects.iter().filter(|p|next.pinned_projects.contains(&p.to_lowercase())).count();
            if pinned>=7{return Err("ピン留めは7件までです".into());}
            next.pinned_projects.insert(key);
        }
    } else {
        next.pinned_projects_only = index == 1;
    }
    next.save()?;
    *a = next;
 },
 711=>{
    let i=index as usize;
    let status=text.parse::<usize>().ok().filter(|&v|v<STATES.len()).ok_or("状態が不正です")?;
    if !a.indices().contains(&i){return Err("表示中のタスクを選んでください".into())}
    let mut next=a.clone();
    next.tasks[i].status=status;
    let visible=next.indices();
    next.task=Some(i).filter(|id|visible.contains(id)).or_else(||visible.first().copied());
    next.save()?;*a=next;refresh(h,&a);render(h,&a);
 },
 710=>{let mut next=a.clone();next.panes &= 2;next.save()?;*a=next;native::apply_layout(h,a.panes);panel(h,&a);attach_state(h,&a);},
 709=>{a.query.clear();set(h,182,"");run(h,&mut a,128,0)?;},
 750=>{
    if !matches!(index,0|3|6|8){return Err("表示モードが不正です".into());}
    let mut next=a.clone();next.panes=index as u8;next.save()?;*a=next;
    native::apply_layout(h,a.panes);panel(h,&a);attach_state(h,&a);
 },
 748|751=>{
    let i=usize::try_from(index).ok().filter(|i| *i<a.projects.len()).ok_or("プロジェクトが見つかりません")?;
    a.project=i;a.metric=if id==748{2}else{0};a.agent_filter=0;a.query.clear();
    a.queue_filter=if id==751 && text=="active" {
        QueueFilter::ACTIVE
    } else { QueueFilter::ALL };
    set(h,182,"");msg(h,125,0x14e,0,0);
    a.task=a.indices().first().copied();refresh(h,&a);render(h,&a);
 },
 749=>{
    let (source,proposal)=if index==1 {text.split_once('\n').ok_or("提案元がありません")?} else {("legacy",text.as_str())};
    let (title,body)=proposal.split_once('\n').ok_or("改善案がありません")?;
    sessions::improve_with(h,&mut a,title,body,&source.to_lowercase())?;
 },
 708=>{register(h,&mut a,&text)?;},
 103|113|115|116|119|121|127|150..=153|156|159|160|175..=177|181|190|192|194..=200=>run(h,&mut a,id,0)?,
 _=>return Err("操作を確認してください".into())
 }
  let day=today();
  let queue_states:Vec<_>=a.tasks.iter().map(ask::queue_filter).collect();
  let phase_member=|task:&Task|{
      if phase<0{return true;}
      if let Some(named)=named_task_phase(&task.title){return named==phase;}
      keys.contains(&task.id) || match phase{0=>false,2=>task.status>=2,3=>!task.kpi_goal.is_empty(),_=>true}
  };
  let scope:Vec<_>=a.scope().into_iter().filter(|&i|phase_member(&a.tasks[i])).filter(|&i|a.matches_queue(&a.tasks[i],||queue_states[i])).collect();
  let matches:Vec<_>=scope.iter().copied().filter(|&i|matches_metric(&a.tasks[i],a.metric,day)).collect();
  if (phase>=0 || a.queue_filter != QueueFilter::ALL) && !matches!(id, 704 | 717) {
      let selected = a.task.filter(|i| matches.contains(i)).or_else(|| matches.first().copied());
      if selected != a.task {
          a.task = selected;
          render(h, &a);
      }
  }
  let mut queue_counts=std::collections::HashMap::new();
  for (t,&state) in a.tasks.iter().zip(&queue_states) {
      if (a.agent_filter==0 || a.agent_filter==t.agent+1) && a.matches_queue(t,||state) && matches_metric(t,a.metric,day) {
          let counts=queue_counts.entry(t.project.as_str()).or_insert([0usize;5]);
          counts[state.0.trailing_zeros() as usize]+=1;
      }
  }
  let mut out=format!("<workspace version=\"{}\" defaultProject=\"{}\" pinnedOnly=\"{}\" project=\"{}\" task=\"{}\" panes=\"{}\" doc=\"{}\" metric=\"{}\" agent=\"{}\" queueFilter=\"{}\" query=\"{}\">",env!("CARGO_PKG_VERSION"),a.default_project_index().map_or(-1,|i|i as i64),a.pinned_projects_only,a.project,a.task.map(|i|i as i64).unwrap_or(-1),a.panes,a.doc,a.metric,a.agent_filter,a.queue_filter.0,xml(&a.query));
 if phase==0{
     let mut counts=std::collections::HashMap::new();
     for t in a.tasks.iter().filter(|t|phase_member(t)){
         counts.entry(&t.project).or_insert([0usize;4])[t.status]+=1;
     }
     for (project,[a,b,c,d]) in counts{
         let _=write!(out,r#"<planCounts project="{}" a="{a}" b="{b}" c="{c}" d="{d}"/>"#,xml(project));
     }
 }
 let undo_count=a.bulk_undo.as_ref().filter(|(p,_)|*p==a.project).map_or(0,|(_,tasks)|tasks.len());
 let _=write!(out,"<bulkUndo>{undo_count}</bulkUndo>");
 let (project_counts, child_counts) = task_counts::task_counts(&a.tasks);
 for project in &a.projects {
     let counts = project_counts.get(project.as_str()).copied().unwrap_or_default();
     let [a0,b,c,d,e] = counts;
     let q=queue_counts.get(project.as_str()).copied().unwrap_or_default();
     let _=write!(out,r#"<queueCounts project="{}" pending="{}" work="{}" ai="{}" review="{}" done="{}"/>"#,xml(project),q[0],q[1],q[2],q[3],q[4]);
     let _ = write!(out, r#"<project alias="{}" pinned="{}" a="{a0}" b="{b}" c="{c}" d="{d}" e="{e}">{}</project>"#,
         project_alias(Path::new(project)).unwrap_or(""), a.pinned_projects.contains(&project.to_lowercase()), xml(project));
 }
 write_next_review(&mut out,&a);
 for k in 0..4{let _=write!(out,"<metric>{}</metric>",scope.iter().filter(|i|matches_metric(&a.tasks[**i],k,day)).count());}
 for (id,r) in a.queue_receipts.iter().enumerate().rev().filter(|(_,r)|a.projects.get(a.project)==Some(&r.project)){
     let parent=a.tasks.iter().position(|t|!r.parent_key.is_empty() && t.project==r.project
         && (t.history_key==r.parent_key || t.other_sessions.iter().any(|s|s.history_key==r.parent_key)));
     let _=write!(out,r#"<receipt id="{id}" parent="{}" name="{}" key="{}" added="{}" existing="{}" failed="{}">"#,
         parent.map_or(-1,|i|i as i64),xml(parent.map_or("",|i|a.tasks[i].title.as_str())),xml(&r.parent_key),r.added.len(),r.existing,r.failed);
     for title in &r.added{let _=write!(out,"<added>{}</added>",xml(title));}
     out.push_str("</receipt>");
 }
 for (t,&state) in a.tasks.iter().zip(&queue_states).filter(|(t,_)|t.status!=3) {
     if QueueFilter::ACTIVE.includes(state) {
         let status=if state==QueueFilter::AI_RUNNING {"AI実施中"} else if state==QueueFilter::REVIEWING {"回答確認中"} else if state==QueueFilter::PENDING {"未着手"} else {"作業中"};
         let _=write!(out,r#"<activeTask key="{}" project="{}" title="{}" status="{status}"/>"#,t.id,xml(&t.project),xml(&t.title));
     }
     let (rank,reason)=priority(t,day);
     if t.pinned || rank<=3 {
         let _=write!(out,r#"<priorityTask key="{}" project="{}" title="{}" state="{}" pin="{}" rank="{}" due="{}" reason="{}"/>"#,
             t.id,xml(&t.project),xml(&t.title),t.status,t.pinned,rank,xml(&t.due),reason);
     }
 }
 for t in a.tasks.iter().filter(|t|!t.kpi_goal.is_empty()) {
     let _=write!(out,r#"<improvement key="{}" project="{}" goal="{}" state="{}"/>"#,t.id,xml(&t.project),xml(&t.kpi_goal),t.status);
 }
 let rows:std::collections::HashMap<_,_>=a.tasks.iter().enumerate().map(|(row,t)|(t.id,row)).collect();
 let parent_row=|t:&Task| t.parent.and_then(|id|rows.get(&id).copied());
 let row_info=|t:&Task| {
     let counts=child_counts.get(&t.id).copied().unwrap_or_default();
     format!(r#" checkAgent="{}" key="{}" nextAction="{}" condition="{}" goal="{}" state="{}" children="{}" childrenDone="{}" childrenWaiting="{}""#,
       t.check_agent.unwrap_or(1-t.agent),t.id,xml(&t.next_action),xml(&t.completion_condition),xml(&t.kpi_goal),t.status,counts.iter().sum::<usize>(),counts[3],counts[2])
 };
 let mut included:std::collections::HashSet<_>=matches.iter().copied().collect();
 for &i in &matches {
     let mut ancestor=parent_row(&a.tasks[i]);
     while let Some(p)=ancestor {
         if !included.insert(p){break;}
         let parent=&a.tasks[p];
         let _=write!(out,r#"<ancestor id="{p}" parent="{}" title="{}"{}/>"#,parent_row(parent).map_or(-1,|id|id as i64),xml(&parent.title),row_info(parent));
         ancestor=parent_row(parent);
     }
 }
 for i in matches{
     let t=&a.tasks[i];
     if !t.kpi_goal.is_empty(){let _=write!(out,r#"<kpiGoal task="{i}">{}</kpiGoal>"#,xml(&t.kpi_goal));}
     let _=write!(out,r#"<task id="{}" parent="{}" project="{}" title="{}" agent="{}" pin="{}" due="{}" reason="{}"{}/>"#,i,parent_row(t).map_or(-1,|p|p as i64),xml(&t.project),xml(&t.title),t.agent,t.pinned,xml(&t.due),priority(t,today()).1,row_info(t));
 }
 if let Some(task)=a.task.and_then(|i|a.tasks.get(i)){
     for key in std::iter::once(&task.history_key).chain(task.other_sessions.iter().map(|s|&s.history_key)).filter(|k|!k.is_empty()){
         let _=write!(out,r#"<taskHistory task="{}" key="{}"/>"#,task.id,xml(key));
     }
 } if let Some(error)=initial_request_error{let _=write!(out,"<initialRequestError>{}</initialRequestError>",xml(&error));}
 let path=get(h,118);let can_attach=a.task.is_some_and(|i|!path.is_empty()&&path!=a.tasks[i].docs[a.doc]);let _=write!(out,"<preview path=\"{}\" attach=\"{}\">{}</preview></workspace>",xml(&path),can_attach,xml(&get(h,120)));
 Ok(out)});
    response(result.unwrap_or_else(|e| format!("<error>{}</error>", xml(&e))))
}
// The KPI snapshot link is already persisted with its task. Reuse the original
// task (and its edited draft) instead of introducing a second record.
#[repr(C, packed(4))]
struct Stream {
    cookie: usize,
    error: u32,
    callback: extern "system" fn(usize, *const u8, i32, *mut i32) -> u32,
}
extern "system" fn receive(cookie: usize, bytes: *const u8, n: i32, done: *mut i32) -> u32 {
    unsafe {
        let out = &mut *(cookie as *mut Vec<u8>);
        out.extend_from_slice(std::slice::from_raw_parts(bytes, n as usize));
        *done = n;
    }
    0
}
thread_local! {static RTF:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};}
#[no_mangle]
pub extern "system" fn kagari_rtf(h: H, length: *mut i32) -> *const u8 {
    RTF.with(|v| {
        let mut buf = v.borrow_mut();
        buf.clear();
        let mut stream = Stream {
            cookie: &mut *buf as *mut _ as usize,
            error: 0,
            callback: receive,
        };
        msg(h, 120, 0x44a, 2, &mut stream as *mut _ as _);
        unsafe {
            *length = buf.len() as i32;
        }
        buf.as_ptr()
    })
}

#[no_mangle]
pub extern "system" fn kagari_markdown_rtf(source: *const u8, size: usize, length: *mut i32) -> *const u8 {
    if source.is_null() || length.is_null() {return std::ptr::null();}
    let bytes = unsafe { std::slice::from_raw_parts(source, size) };
    let Ok(text) = std::str::from_utf8(bytes) else {return std::ptr::null()};
    RTF.with(|cell| {
        let mut buf = cell.borrow_mut();
        *buf = markdown_preview::Preview::document(text, 10_080).rtf.into_bytes();
        unsafe { *length = buf.len() as i32; }
        buf.as_ptr()
    })
}

#[no_mangle]
pub extern "system" fn kagari_checklist_rtf(h: H, source: *const u8, size: usize, token: u32, length: *mut i32) -> *const u8 {
    let bytes = unsafe { std::slice::from_raw_parts(source, size) };
    let Ok(text) = std::str::from_utf8(bytes) else { return std::ptr::null() };
    let marker = format!("KagariCheck{token}Z");
    let preview = markdown_preview::Preview::document_with_checks(text, native::document_width(h,120), &marker);
    RTF.with(|cell| {
        let mut buf = cell.borrow_mut();
        *buf = preview.rtf.into_bytes();
        unsafe { *length = buf.len() as i32; }
        buf.as_ptr()
    })
}

use super::*;
use serde_json::{json, Value};
use std::{io::Write,sync::Mutex};
static ACTIVATION:Mutex<Option<String>>=Mutex::new(None);
pub fn put_activation(args:Vec<&str>){
    let value=match args.as_slice(){
        ["--open-task",key]=>key.trim_end_matches('/').rsplit('/').next().unwrap_or(""),
        ["--open-alert",_]=>"guard",
        _=>return
    };
    if let Ok(mut slot)=ACTIVATION.lock(){*slot=Some(value.into())}
}
#[tauri::command]
pub fn take_activation()->Option<String>{ ACTIVATION.lock().ok()?.take() }
#[tauri::command]
pub fn create_task(project:String,title:String,note:String,parent:Option<String>,due:Option<String>,condition:Option<String>,pinned:Option<bool>)->Result<String,String>{
    let more=(due.is_some()||condition.is_some()||pinned.is_some()).then(||(due.as_deref().unwrap_or(""),condition.as_deref().unwrap_or(""),pinned.unwrap_or(false)));
    kagari_core::desktop_ops::add_task(&project,&title,&note,parent.as_deref(),more)
}
#[tauri::command]
pub fn attach_task(source:String,target:String,phase:String,direction:String)->Result<(),String>{kagari_core::desktop_ops::relate(&source,&target,&phase,&direction)}
#[tauri::command]
pub fn task_files(key:String)->Result<Vec<String>,String>{
    let task=workspace()?.tasks.into_iter().find(|t|t.key==key).ok_or("タスクが見つかりません")?;
    Ok(task.docs)
}
#[tauri::command]
pub fn start_shell(project:String)->Result<(),String>{
    use std::os::windows::process::CommandExt;
    let mut command=Command::new(PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsの場所が不明です")?).join("System32/WindowsPowerShell/v1.0/powershell.exe"));
    if !project.is_empty(){if !workspace()?.projects.contains(&project){return Err("プロジェクトが見つかりません".into())}command.current_dir(project);}
    command.creation_flags(0x10).spawn().map(|_|()).map_err(|e|e.to_string())
}
fn read_json(path:PathBuf)->Result<Value,String>{
    match fs::read_to_string(&path){
        Ok(s)=>serde_json::from_str(s.trim_start_matches('\u{feff}')).map_err(|e|e.to_string()),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(Value::Null),
        Err(e)=>Err(e.to_string())
    }
}
// SHIRANUI の検知記録（読むだけ）。監視フィードがなければ保存履歴。
fn guard_records()->Result<Value,String>{
    let shared=std::env::var_os("ProgramData").map(PathBuf::from);
    if let Some(feed)=shared.and_then(|p|read_json(p.join("LocalGuardAI/alert-feed.json")).ok()) {
        if feed["alerts"].is_array(){return Ok(json!({"source":"監視フィード","time":feed["generatedUtc"],"scope":feed["scope"],"alerts":feed["alerts"]}))}
    }
    let dir=std::env::var_os("LOCALAPPDATA").ok_or("ユーザーの履歴フォルダーが見つかりません")?;
    let html=fs::read_to_string(PathBuf::from(dir).join("LocalGuardAI/alerts.html")).map_err(|_|"監視フィードと保存履歴を読み込めません。SHIRANUIの履歴同期を確認してください。")?;
    let payload=html.split_once("<script id=\"alert-data\" type=\"application/json\">").and_then(|(_,s)|s.split_once("</script>")).ok_or("保存履歴のデータが見つかりません")?.0;
    let data:Value=serde_json::from_str(payload).map_err(|_|"保存履歴を解析できません")?;
    if !data["alerts"].is_array(){return Err("保存履歴のアラート一覧を読み込めません".into())}
    Ok(json!({"source":"保存履歴","time":data["generatedUtc"],"scope":data["scope"],"alerts":data["alerts"]}))
}
// 検知1件から、調査タスクの（番号・名前・検知記録）を作る。並びは旧版と同じ：最終検知　重要度　ルール／理由／ファイル。
pub fn guard_note(v:&Value)->Option<(u64,String,String)>{
    let id=v["id"].as_u64().or_else(||v["id"].as_str().and_then(|s|s.parse().ok())).filter(|n|*n>0)?;
    let text=|k:&str,max:usize|v[k].as_str().map(str::trim).filter(|s|!s.is_empty()).map_or("未取得".to_string(),|s|s.chars().take(max).collect());
    let level=match v["severity"].as_str(){Some("critical")=>"緊急",Some("high")=>"高",Some("medium")=>"注意",Some("low")=>"低",_=>"未取得"};
    let name=v["image"].as_str().and_then(|s|s.rsplit(['\\','/']).next()).map(str::trim).filter(|s|!s.is_empty())
        .or_else(||v["rule"].as_str().map(str::trim).filter(|s|!s.is_empty())).unwrap_or("検知項目");
    let name:String=name.chars().map(|c|if c.is_control(){' '}else{c}).take(120).collect();
    Some((id,name,format!("{}　{}　{}\n{}\n{}",text("last_utc",40),level,text("rule",200),text("reason",2000),text("image",600))))
}
// 検知の調査タスクを作る（旧版の「作業キューで調査」）。検知記録はここで読み直す。登録だけでは AI に送らない。
#[tauri::command]
pub fn guard_task(window:tauri::WebviewWindow,alert:String)->Result<Value,String>{
    if window.label()!="main"{return Err("メイン画面から操作してください".into())}
    let wanted:u64=alert.parse().ok().filter(|n|*n>0).ok_or("検知IDを取得できません")?;
    let records=guard_records()?;
    let (id,name,evidence)=records["alerts"].as_array().into_iter().flatten().filter_map(guard_note).find(|(n,_,_)|*n==wanted)
        .ok_or("この検知は現在の履歴にありません。表示を更新してください")?;
    let (key,created)=kagari_core::desktop_ops::investigate(id,&name,&evidence)?;
    Ok(json!({"key":key,"created":created}))
}
#[tauri::command]
pub fn tool_records(kind:String)->Result<Value,String>{
    let root=home()?;
    match kind.as_str(){
        "news"|"jobs"=>Ok(read_json(root.join(format!("{kind}.json")))?["articles"].clone()),
        "skills"=>read_json(root.join("skills/catalog.json")),
        "guard"=>guard_records(),
        "culture"=>Ok(super::culture::rows(&root)?.into()),
        _=>Err("対応する記録がありません".into())
    }
}
static PLAN_WRITE:Mutex<()>=Mutex::new(());
#[tauri::command]
pub fn save_period(project:String,monday:String,original:Option<String>,xml:String)->Result<(),String>{
    let _guard=PLAN_WRITE.lock().map_err(|e|e.to_string())?;
    if !project.is_empty()&&!workspace()?.projects.contains(&project){return Err("対象プロジェクトがありません".into())}
    if week_plan(project.clone(),monday.clone())?!=original{return Err("計画が更新されています。開き直してください".into())}
    let file=week_file(&project,&monday)?;
    let parent=file.parent().ok_or("計画の保存先がありません")?;
    fs::create_dir_all(parent).map_err(|e|e.to_string())?;
    let mut temp=tempfile::NamedTempFile::new_in(parent).map_err(|e|e.to_string())?;
    temp.write_all(xml.as_bytes()).map_err(|e|e.to_string())?;
    temp.persist(file).map_err(|e|e.to_string())?;Ok(())
}
pub(super) fn project_root(project:&str)->Result<PathBuf,String>{
    if !workspace()?.projects.iter().any(|p|p==project){return Err("登録されたプロジェクトを選んでください".into())}
    Path::new(project).canonicalize().map_err(|e|e.to_string())
}
fn graph_file(project:&str)->Result<PathBuf,String>{
    let root=project_root(project)?;
    let dir=root.join(".kagari");
    if dir.exists()&&!dir.canonicalize().map_err(|e|e.to_string())?.starts_with(&root){return Err("プロジェクト外の関連図です".into())}
    let path=dir.join("project-graph.xml");
    if path.exists()&&!path.canonicalize().map_err(|e|e.to_string())?.starts_with(root){return Err("プロジェクト外の関連図です".into())}
    Ok(path)
}
#[tauri::command]
pub fn project_graph(project:String)->Result<Option<String>,String>{
    match fs::read_to_string(graph_file(&project)?){Ok(s)=>Ok(Some(s)),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),Err(e)=>Err(e.to_string())}
}
#[tauri::command]
pub fn save_graph(project:String,original:Option<String>,xml:String)->Result<(),String>{
    use std::os::windows::fs::OpenOptionsExt;
    let file=graph_file(&project)?;let dir=file.parent().ok_or("保存先がありません")?;
    fs::create_dir_all(dir).map_err(|e|e.to_string())?;
    let _lock=fs::OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(file.with_extension("xml.lock")).map_err(|_|"他の画面で編集中です")?;
    if project_graph(project)?!=original{return Err("関連図が更新されました。開き直してください".into())}
    let mut temp=tempfile::NamedTempFile::new_in(dir).map_err(|e|e.to_string())?;
    temp.write_all(xml.as_bytes()).map_err(|e|e.to_string())?;
    temp.persist(file).map_err(|e|e.to_string())?;Ok(())
}
#[tauri::command]
pub fn project_document(project:String,document:String)->Result<String,String>{
    let root=project_root(&project)?;
    let file=root.join(document).canonicalize().map_err(|e|e.to_string())?;
    if !file.starts_with(&root)||!file.is_file(){return Err("プロジェクト内の資料を選んでください".into())}
    if !matches!(file.extension().and_then(|s|s.to_str()).unwrap_or("").to_lowercase().as_str(),"rs"|"cs"|"xaml"|"ps1"|"js"|"jsx"|"ts"|"tsx"|"mjs"|"cjs"|"vue"|"py"|"go"|"java"|"kt"|"swift"|"c"|"cpp"|"h"|"hpp"|"rb"|"fs"|"csproj"|"sln"|"asmdef"|"mod"|"md"|"markdown"|"txt"|"json"|"csv"|"toml"|"yaml"|"yml"|"xml"){return Err("この形式の本文プレビューはありません".into())}
    if file.metadata().map_err(|e|e.to_string())?.len()>4*1024*1024{return Err("4 MBを超える資料です".into())}
    fs::read_to_string(file).map_err(|e|e.to_string())
}
#[tauri::command]
pub async fn feed_action(window:tauri::WebviewWindow,request:Value)->Result<Value,String>{
    if window.label()!="main"{return Err("メイン画面から操作してください".into())}
    let result=tauri::async_runtime::spawn_blocking(move||{
        use std::{process::Stdio,os::windows::process::CommandExt};
        let exe=std::env::current_exe().map_err(|e|e.to_string())?;
        let helper=exe.ancestors().skip(1).map(|p|p.join("KAGARI.Feeds.exe")).find(|p|p.is_file()).ok_or("収集サービスが見つかりません")?;
        let mut child=Command::new(helper).creation_flags(0x08000000).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e|e.to_string())?;
        child.stdin.take().ok_or("入力できません")?.write_all(request.to_string().as_bytes()).map_err(|e|e.to_string())?;
        let out=child.wait_with_output().map_err(|e|e.to_string())?;
        if !out.status.success(){return Err(String::from_utf8_lossy(&out.stderr).into_owned())}
        serde_json::from_slice::<Value>(&out.stdout).map_err(|e|e.to_string())
    }).await.map_err(|e|e.to_string())??;
    if let Some(h)=result.get("handle").and_then(Value::as_i64){super::model_pane::attach(&window,h as isize)?;return Ok(json!({"opened":true}))}
    if let Some(s)=result.get("url").and_then(Value::as_str){
        use tauri::Manager;
        let url:tauri::Url=s.parse().map_err(|_|"観測室のURLを確認してください")?;
        if url.scheme()!="https"{return Err("観測室のHTTPS接続先を確認してください".into())}
        if let Some(w)=window.app_handle().get_webview_window("model-observatory"){w.set_focus().map_err(|e|e.to_string())?}else{
            let origin=url.origin();
            tauri::WebviewWindowBuilder::new(window.app_handle(),"model-observatory",tauri::WebviewUrl::External(url)).title("MEBAE-C 観測室").inner_size(1150.,780.).on_navigation(move|next|next.origin()==origin).build().map_err(|e|e.to_string())?;
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guard_note_keeps_the_alert_record_in_the_old_order() {
        let v=json!({"id":41,"severity":"high","rule":"encoded-command","image":"C:\\Windows\\System32\\powershell.exe","reason":"エンコードされたコマンド","last_utc":"2026-12-11T12:00:00Z"});
        assert_eq!(guard_note(&v).unwrap(),(41,"powershell.exe".to_string(),"2026-12-11T12:00:00Z　高　encoded-command\nエンコードされたコマンド\nC:\\Windows\\System32\\powershell.exe".to_string()));
        // 番号は文字でもよい。足りない所は「未取得」、名前はルール → 「検知項目」の順
        assert_eq!(guard_note(&json!({"id":"7","rule":"r1"})).unwrap(),(7,"r1".to_string(),"未取得　未取得　r1\n未取得\n未取得".to_string()));
        assert_eq!(guard_note(&json!({"id":8,"image":"a\\b\\x\ty.exe"})).unwrap().1,"x y.exe");
        assert_eq!(guard_note(&json!({"id":9})).unwrap().1,"検知項目");
        for bad in [json!({}),json!({"id":0}),json!({"id":-3}),json!({"id":"x"}),json!({"id":1.5})]{assert!(guard_note(&bad).is_none(),"{bad}")}
    }
}
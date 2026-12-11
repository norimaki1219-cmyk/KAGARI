using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Xml.Linq;
using LR=LocalReconciliation;

internal sealed partial class Desktop {
 FileSystemWatcher skillWatcher;
 volatile LR.Profile skillProfile,sharedStore;
 string pickerTask;
 readonly Dictionary<string,LR.Job> skillJobs=new Dictionary<string,LR.Job>(StringComparer.OrdinalIgnoreCase);
 string skillKey,skillError;
 string SkillRoot(){return Path.Combine(Path.GetDirectoryName(reconciliationSettings),"skills","stocktake");}
 string SkillSettings(){return Path.Combine(SkillRoot(),"profile.json");}

 // Explicit operational intent is required for silent selection. Review or explanatory
 // tasks can opt in, but never allocate an inbox simply because they mention inventory.
 internal static int StocktakeIntent(string title,string action){
  string text=title+" "+action;
  if(!Regex.IsMatch(text,"棚卸|棚おろし|在庫照合"))return 0;
  if(Regex.IsMatch(text,"説明|解説|サンプルを確認|結果を確認|結果の確認|仕様|テスト|検証|実装|マニュアル|使い方|しない|しません|せず|不要|禁止|しなくて|しないで|しなくても"))return 1;
  return Regex.IsMatch(text,@"(?:照合|突き合わ)[^。\n]{0,3}(?:する|せる|して|せて|を実行|を開始|を行う|してください)|(?:照合|突合)をお願いします")||
         Regex.IsMatch(title.Trim(),@"^(?:在庫台帳と棚卸実績の照合|棚卸照合|在庫照合)$")?2:1;
 }
 string resourceTab;
 void ShowTaskResourceTab(string tab){
  if(tab!=null)CancelTaskDocumentSearch();
  resourceTab=tab;
  At<DockPanel>("ProgressPage").Visibility=Visible(tab=="ProgressTab");
  if(data!=null)RefreshTaskLinks();
  At<DockPanel>("DocumentPage").Visibility=Visible(tab==null);
  At<WrapPanel>("DocumentActions").Visibility=Visible(tab==null);
  At<ScrollViewer>("SkillPage").Visibility=Visible(tab=="SkillTab");
  At<ScrollViewer>("InputPage").Visibility=Visible(tab=="InputTab");
  if(tab!=null)SetDocumentTab(At<Button>(tab));PaintTaskSkill(false);
 }
 static string InputFileState(string folder,string role){
  var files=new[]{role+".csv",role+".xlsx"}.Where(f=>File.Exists(Path.Combine(folder,f))).ToArray();
  return files.Length==0?"未配置（"+role+".csv または "+role+".xlsx）":String.Join("、",files)+(files.Length>1?"（重複）":"");
 }
 void StartTaskSkill(){
  At<Button>("SkillTab").Click+=(s,e)=>ShowTaskResourceTab("SkillTab");
  At<Button>("InputTab").Click+=(s,e)=>ShowTaskResourceTab("InputTab");
  At<Button>("SkillImport").Click+=(s,e)=>ChooseSkillPackage();
  At<Button>("SkillChoose").Click+=(s,e)=>SkillAction("bind");
  At<Button>("SkillInbox").Click+=(s,e)=>SkillAction("inbox");
  At<Button>("SkillReport").Click+=(s,e)=>SkillAction("report");
  At<Button>("SkillRetry").Click+=(s,e)=>SkillAction("retry");
  At<Button>("SkillColumns").Click+=(s,e)=>SkillAction("columns");
  try{
   if(File.Exists(SkillSettings()))skillProfile=LR.Read<LR.Profile>(SkillSettings());
   else{
    string root=SkillRoot();Directory.CreateDirectory(LR.Local(root));
    var profile=new LR.Profile{root=root,processor=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"csi\muse-reconciliation\processor\KagariReconciliation.exe"),timeout_seconds=300,
     ledger=new LR.Side{key="品番",quantity="数量",encoding="utf-8-sig"},stocktake=new LR.Side{key="商品コード",quantity="数量",encoding="utf-8-sig"}};
    LR.Prepare(profile);LR.Save(SkillSettings(),profile);skillProfile=profile;
   }
  }catch(Exception ex){skillError=ex.Message;}
  try{
   var store=new LR.Profile{root=SkillRoot()};Directory.CreateDirectory(LR.Inbox(store));Directory.CreateDirectory(LR.Local(Path.Combine(store.root,"jobs")));
   LoadSkillCatalog();sharedStore=store;WatchTaskInbox();
   foreach(var job in LR.List(store))skillJobs[job.job_id]=job;
  }catch(Exception ex){skillError=ex.Message;}
  PaintTaskSkill(true);
 }
 void WatchTaskInbox(){
  if(skillWatcher!=null)skillWatcher.Dispose();
  string inbox=LR.Inbox(sharedStore);
  skillWatcher=new FileSystemWatcher(inbox){IncludeSubdirectories=true,NotifyFilter=NotifyFilters.FileName|NotifyFilters.Size|NotifyFilters.LastWrite};
  FileSystemEventHandler signal=(s,e)=>{
   string[] parts=e.Name.Split(Path.DirectorySeparatorChar);
   if(parts.Length==2)reconcileWake.Set();
  };
  skillWatcher.Created+=signal;skillWatcher.Changed+=signal;skillWatcher.Deleted+=signal;
  skillWatcher.Renamed+=(s,e)=>signal(s,e);skillWatcher.Error+=(s,e)=>reconcileWake.Set();skillWatcher.EnableRaisingEvents=true;
 }
 int SkillIntent(LR.Profile p,string title,string action){
  if(p.definitions==null)return StocktakeIntent(title,action);
  string text=title+" "+action;
  bool match=(p.triggers??new string[0]).Any(t=>text.IndexOf(t,StringComparison.OrdinalIgnoreCase)>=0);
  if(!match)return 0;
  return Regex.IsMatch(text,"説明|解説|使い方|しない|しません|せず|不要|禁止")?1:2;
 }
 void BindTaskSkill(string key,LR.Profile chosen){
  if(chosen==null)throw new IOException("共通スキル設定を確認してください。");
  if(!skillJobs.ContainsKey(key)){skillJobs[key]=LR.Bind(chosen,key);reconcileWake.Set();}
 }
 void PaintTaskSkill(bool bind){
  if(data==null)return;
  var tasks=data.Elements("task");
  if(bind && sharedStore!=null){
   foreach(var task in tasks.Where(t=>Value(t,"state")!="3" && !skillJobs.ContainsKey(Value(t,"key")))){
    var matches=RegisteredSkills().Where(p=>SkillIntent(p,Value(task,"title"),Value(task,"nextAction"))>0).ToArray();
    if(matches.Length==1 && SkillIntent(matches[0],Value(task,"title"),Value(task,"nextAction"))==2)
     try{BindTaskSkill(Value(task,"key"),matches[0]);}catch(Exception ex){skillError=ex.Message;}
   }
  }
  var selected=tasks.FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
  skillKey=selected==null?null:Value(selected,"key");
  LR.Job job=null;bool bound=skillKey!=null && skillJobs.TryGetValue(skillKey,out job);
  var candidates=selected==null?new LR.Profile[0]:RegisteredSkills().Where(p=>SkillIntent(p,Value(selected,"title"),Value(selected,"nextAction"))>0).ToArray();
  var picker=At<ComboBox>("SkillPicker");
  var available=RegisteredSkills().ToArray();
  if(pickerTask!=skillKey || picker.ItemsSource==null || !picker.Items.Cast<LR.Profile>().SequenceEqual(available)){
   picker.ItemsSource=available;picker.SelectedItem=candidates.FirstOrDefault()??available.FirstOrDefault();pickerTask=skillKey;
  }
  picker.Visibility=Visible(selected!=null&&!bound);
  var summary=bound?"使用スキル："+job.profile+"　"+job.state+"　"+job.message+"　"+job.started:
   selected==null?"作業キューでタスクを選択してください。":candidates.Length>0?"候補スキル："+String.Join("、",candidates.Select(p=>p.ToString())):"使用するスキルは未設定です。";
  At<StackPanel>("TaskSkillPane").Visibility=Visible(bound);
  At<TextBlock>("TaskSkillStatus").Text=summary;
  At<TextBlock>("SkillPageStatus").Text=skillError??summary;
  string title=selected==null?"":Value(selected,"title");
  At<TextBlock>("SkillTaskTitle").Text=title;At<TextBlock>("InputTaskTitle").Text=title;
  At<Button>("SkillChoose").Visibility=Visible(selected!=null&&!bound);
  At<TextBlock>("InputStatus").Text=bound?job.state+"　"+job.message:selected==null?summary:"「使用するスキル」でスキルを選ぶと、専用の投入フォルダーが使えます。";
  var project=data.Elements("project").ElementAtOrDefault((int)data.Attribute("project"));
  var legacy=reconcileProfile;
  At<Button>("ReconcileInbox").Visibility=Visible(legacy!=null && project!=null && String.Equals(PathName(project.Value),legacy.project,StringComparison.OrdinalIgnoreCase));
  var files=At<TextBlock>("InputFiles");files.Text="";
  if(bound && resourceTab=="InputTab"){
   try{
    string dir=LR.TaskInbox(job.profile,skillKey);
    if(job.profile.definitions!=null)files.Text="投入先　"+dir+"\n"+String.Join("\n",job.profile.definitions.Select(d=>d.label+"　"+d.filename+"　"+(File.Exists(Path.Combine(dir,d.filename))?"配置済み":d.optional?"未配置（任意）":"未配置")));
    else
    files.Text="投入先　"+dir+"\n台帳　"+InputFileState(dir,"ledger")+"\n棚卸　"+InputFileState(dir,"stocktake")+
     "\n比較条件　"+(File.Exists(Path.Combine(dir,"conditions.json"))?"conditions.json":"未配置（任意）");
   }catch(Exception ex){files.Text=ex.Message;}
  }
  PaintTaskArtifacts(selected,job);
  PaintTaskMaterials();
  At<Button>("SkillInbox").Visibility=Visible(bound);
  At<Button>("SkillColumns").Content=bound && job.profile.definitions!=null?"このタスクの入力設定":"このタスクの列設定";
  At<Button>("SkillReport").Content=bound && job.profile.definitions!=null?"成果物を開く":"Excelを開く";
  At<Button>("SkillColumns").Visibility=Visible(bound && job.attempt==0 && (job.state=="データ待ち"||job.state=="入力要修正"));
  At<Button>("SkillReport").Visibility=Visible(bound && (job.state=="結果あり"||job.state=="要確認"));
  At<Button>("SkillRetry").Visibility=Visible(bound && (job.state=="失敗"||job.state=="中断"));
 }
 void SkillAction(string action){
  try{
   if(skillKey==null)return;
   if(action=="bind"){BindTaskSkill(skillKey,At<ComboBox>("SkillPicker").SelectedItem as LR.Profile);PaintTaskSkill(false);return;}
   var job=skillJobs[skillKey];
   if(action=="columns"){if(job.profile.definitions==null)ConfigureReconciliation(true,job);else EditTaskInputs(job);return;}
   if(action=="inbox")Process.Start(new ProcessStartInfo(LR.TaskInbox(job.profile,skillKey)){UseShellExecute=true});
   if(action=="report"){
    string file=LR.Report(job.profile,job);
    if(Path.GetExtension(file)==".xlsx")OpenLocalWorkbook(file);
    else Process.Start(new ProcessStartInfo(file){UseShellExecute=true});
   }
   if(action=="retry"){
    if(!Monitor.TryEnter(reconcileGate))throw new IOException("処理中です。完了後に再実行してください。");
    try{LR.Retry(job.profile,job);}finally{Monitor.Exit(reconcileGate);}reconcileWake.Set();
   }
  }catch(Exception ex){
   At<TextBlock>(resourceTab=="InputTab"?"InputStatus":resourceTab=="SkillTab"?"SkillPageStatus":"TaskSkillStatus").Text=ex.Message;
  }
 }
 void PublishReconciliation(LR.Profile profile,bool shared){
  var jobs=LR.List(profile).OrderByDescending(j=>j.started).ThenBy(j=>j.name).ToArray();
  if(reconcileClosing)return;
  window.Dispatcher.BeginInvoke(new Action(()=>{
   if(!shared){DrawReconciliation(profile,jobs);return;}
   if(profile!=sharedStore)return;
   foreach(var j in jobs)skillJobs[j.job_id]=j;
   skillError=null;PaintTaskSkill(false);UpdateReviewCount();
  }));
 }
}

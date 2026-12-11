using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using System.Diagnostics;
using LR=LocalReconciliation;

internal sealed partial class Desktop {
 readonly AutoResetEvent reconcileWake=new AutoResetEvent(false);
 readonly object reconcileGate=new object();
 volatile bool reconcileClosing;
 volatile LR.Profile reconcileProfile;
 FileSystemWatcher reconcileWatcher;
 Thread reconcileThread;
 string reconciliationSettings=LR.Settings;
 void StartReconciliation(){
  At<Button>("ReviewWork").Click+=(s,e)=>OpenReviewWork();
  At<Button>("ReconcileSpec").Click+=(s,e)=>ShowReconciliationSpec(window);
  At<Button>("ReconcileInbox").Click+=(s,e)=>{try{var path=LR.Inbox(reconcileProfile);if(!Directory.Exists(path))throw new DirectoryNotFoundException("投入フォルダーが見つかりません");Process.Start(new ProcessStartInfo(path){UseShellExecute=true});}catch(Exception ex){At<TextBlock>("InputStatus").Text=ex.Message;}};
  At<Button>("ReconcileOpen").Click+=(s,e)=>ReconcileAction(false);
  At<Button>("ReconcileRetry").Click+=(s,e)=>ReconcileAction(true);
  At<ListBox>("ReconcileList").SelectionChanged+=(s,e)=>{if(!reconcileDrawing)ReconcileSelection();};
  try{if(File.Exists(reconciliationSettings))ActivateReconciliation(LR.Read<LR.Profile>(reconciliationSettings));}
  catch(Exception ex){At<TextBlock>("ReconcileStatus").Text=ex.Message;}
  StartTaskSkill();EnsureReconcileThread();
 }
 void ActivateReconciliation(LR.Profile profile){
  var watcher=new FileSystemWatcher(LR.Inbox(profile)){IncludeSubdirectories=false,NotifyFilter=NotifyFilters.DirectoryName|NotifyFilters.LastWrite};
  watcher.Created+=(s,e)=>reconcileWake.Set();watcher.Changed+=(s,e)=>reconcileWake.Set();
  watcher.Renamed+=(s,e)=>reconcileWake.Set();watcher.Error+=(s,e)=>reconcileWake.Set();
  watcher.EnableRaisingEvents=true;
  if(reconcileWatcher!=null)reconcileWatcher.Dispose();reconcileWatcher=watcher;
  reconcileRows=new LR.Job[0];reconcileProfile=profile;PaintReconciliationProject();reconcileWake.Set();
  EnsureReconcileThread();
 }
 void EnsureReconcileThread(){
  if(reconcileThread==null){reconcileThread=new Thread(ReconcileLoop){IsBackground=true,Name="KAGARI local reconciliation"};reconcileThread.Start();}
 }
 void ReconcileLoop(){
  var worker=new LR();var recovered=new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);bool follow=true;
  while(!reconcileClosing){
   foreach(bool shared in new[]{true,false}){
    var p=shared?sharedStore:reconcileProfile;if(p==null||reconcileClosing)continue;
    try{
     worker.StateChanged=()=>PublishReconciliation(p,shared);
     lock(reconcileGate){worker.Scan(p,!recovered.Contains(p.root),()=>reconcileClosing,shared);recovered.Add(p.root);}
     PublishReconciliation(p,shared);
    }catch(Exception ex){string message=ex.Message;if(!reconcileClosing)window.Dispatcher.BeginInvoke(new Action(()=>{
     if(shared){skillError=message;PaintTaskSkill(false);}else At<TextBlock>("ReconcileStatus").Text=message;
    }));}
   }
   if(reconcileWake.WaitOne(follow?2100:30000))follow=true;else follow=!follow;
  }
 }
 void StopReconciliation(){reconcileClosing=true;if(skillWatcher!=null)skillWatcher.Dispose();if(reconcileWatcher!=null)reconcileWatcher.Dispose();reconcileWake.Set();if(reconcileThread!=null)reconcileThread.Join(1500);}
 LR.Job[] reconcileRows=new LR.Job[0];
 bool reconcileDrawing; string reconcileActionJob, reconcileActionState, reconcileActionMessage;
 static string ReconciliationSelectionHint(string state,int count){
  if(state==null)return count==0?"照合の受付記録はまだありません。投入フォルダーや照合設定を確認してください。":"一覧から照合タスクを選ぶと、結果や次の操作を確認できます。";
  switch(state){
   case "結果あり":return "照合が完了しました。「Excelを開く」で結果を確認できます。";
   case "要確認":return "確認が必要な項目があります。「Excelを開く」で根拠を確認してください。";
   case "失敗":case "中断":return "この試行は完了していません。原因を確認してから「再実行」を選んでください。";
   default:return "この試行の結果はまだありません。";
  }
 }
 void DrawReconciliation(LR.Profile p,LR.Job[] jobs){
  if(p!=reconcileProfile)return;reconcileRows=jobs;PaintReconciliationProject();UpdateReviewCount();
 }
 void PaintReconciliationProject(){
  var p=reconcileProfile;var project=data==null?null:data.Elements("project").ElementAtOrDefault((int)data.Attribute("project"));
  bool visible=p!=null&&project!=null&&String.Equals(PathName(project.Value),p.project,StringComparison.OrdinalIgnoreCase);
  At<StackPanel>("ReconcilePane").Visibility=Visible(visible);if(!visible)return;
  var list=At<ListBox>("ReconcileList");var old=list.SelectedItem as LR.Job;
  reconcileDrawing=true;try{list.ItemsSource=reconcileRows;list.SelectedItem=old==null?null:reconcileRows.FirstOrDefault(j=>j.job_id==old.job_id);}finally{reconcileDrawing=false;}
  ReconcileSelection();
 }
 void ReconcileSelection(){
  var j=At<ListBox>("ReconcileList").SelectedItem as LR.Job;
  At<Button>("ReconcileOpen").IsEnabled=j!=null&&(j.state=="結果あり"||j.state=="要確認");
  At<Button>("ReconcileRetry").IsEnabled=j!=null&&(j.state=="失敗"||j.state=="中断");
  if(j==null||j.job_id!=reconcileActionJob||j.state!=reconcileActionState){reconcileActionJob=null;reconcileActionState=null;reconcileActionMessage=null;}
  string hint=reconcileActionMessage??ReconciliationSelectionHint(j==null?null:j.state,reconcileRows.Length);
  string details=j==null?"":String.Join("　",new[]{j.message,j.started}.Where(s=>!String.IsNullOrWhiteSpace(s)));
  At<TextBlock>("ReconcileStatus").Text=hint+(details.Length==0?"":"\n"+details);
 }
 void ReconcileAction(bool retry){
  var j=At<ListBox>("ReconcileList").SelectedItem as LR.Job;if(j==null)return;
  try{if(retry){
    if(!Monitor.TryEnter(reconcileGate)){At<TextBlock>("ReconcileStatus").Text="実行中です。完了後に再実行してください";return;}
    try{LR.Retry(reconcileProfile,j);}finally{Monitor.Exit(reconcileGate);}reconcileWake.Set();
   }else{
    OpenLocalWorkbook(LR.Report(reconcileProfile,j));
   }
   reconcileActionMessage=null;ReconcileSelection();
  }catch(Exception ex){
   reconcileActionJob=j.job_id;reconcileActionState=j.state;
   reconcileActionMessage=(retry?"再実行を開始できませんでした。":"結果のExcelを開けませんでした。")+"\n"+ex.Message;
   ReconcileSelection();
  }
 }
 static void OpenLocalWorkbook(string report){
    // Separate instances allow two attempts named report.xlsx to remain open.
    string excel=Microsoft.Win32.Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\excel.exe","","") as string;
    if(File.Exists(excel) && !File.Exists(Path.Combine(Path.GetDirectoryName(report),"~$"+Path.GetFileName(report))))Process.Start(new ProcessStartInfo(excel,"/x \""+report+"\""){UseShellExecute=false});
    else Process.Start(new ProcessStartInfo(report){UseShellExecute=true});
 }
 void ShowReconciliationSpec(Window owner){
  var tabs=new TabControl();
  foreach(var page in new[]{new[]{"利用・判定仕様","KAGARI.Reconciliation.Spec"},new[]{"プロセッサー接続規約","KAGARI.Reconciliation.Contract"}}){
   using(var stream=typeof(Desktop).Assembly.GetManifestResourceStream(page[1]))
   using(var reader=new StreamReader(stream)){
    tabs.Items.Add(new TabItem{Header=page[0],Content=MarkdownPreview(reader.ReadToEnd())});
   }
  }
  ShowSkillSettingsPage("ローカル棚卸照合の仕様",tabs);
 }
 void ConfigureReconciliation(bool shared=false,LR.Job target=null,Window owner=null){
  var old=target!=null?target.profile:shared?skillProfile:reconcileProfile;var projects=data.Elements("project").Select(x=>PathName(x.Value)).ToArray();
  var panel=new StackPanel{Margin=new Thickness(16)};
  var help=new Button{Content="照合仕様",HorizontalAlignment=HorizontalAlignment.Right};help.Click+=(s,e)=>ShowReconciliationSpec(window);panel.Children.Add(help);
  if(shared && target==null){var legacy=new Button{Content="従来の投入フォルダー設定"};legacy.Click+=(s,e)=>{CloseSkillSettingsPage();ConfigureReconciliation();};panel.Children.Add(legacy);}
  if(!shared)panel.Children.Add(new TextBlock{Text="登録プロジェクト"});
  var project=new ComboBox{ItemsSource=projects,SelectedItem=old==null?projects.ElementAtOrDefault((int)data.Attribute("project")):old.project};if(!shared)panel.Children.Add(project);
  Func<string,string,TextBox> field=(label,value)=>{panel.Children.Add(new TextBlock{Text=label,Margin=new Thickness(0,7,0,2)});var box=new TextBox{Text=value??""};panel.Children.Add(box);return box;};
  var root=shared?new TextBox{Text=SkillRoot()}:field("受渡しルート（同期対象外のローカルNTFS）",old==null?"":old.root);
  var bundled=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"csi\muse-reconciliation\processor\KagariReconciliation.exe");
  var exe=target!=null?new TextBox{Text=old.processor}:field("検証済み照合プログラム（.exe）",old==null?(File.Exists(bundled)?bundled:""):old.processor);
  var timeout=target!=null?new TextBox{Text=old.timeout_seconds.ToString()}:field("タイムアウト（秒）",old==null?"300":old.timeout_seconds.ToString());
  Func<string,LR.Side,Func<LR.Side>> side=(name,v)=>{
   panel.Children.Add(new TextBlock{Text=name,FontWeight=FontWeights.Bold,Margin=new Thickness(0,12,0,0)});
   var key=field("品番列",v==null?"品番":v.key);var qty=field("数量列",v==null?"数量":v.quantity);
   var sheet=field("Excelシート名",v==null?"":v.sheet);
   panel.Children.Add(new TextBlock{Text="CSV文字コード"});var encoding=new ComboBox{ItemsSource=new[]{"utf-8-sig","cp932"},SelectedItem=v==null?"utf-8-sig":v.encoding};panel.Children.Add(encoding);
   var scope=field("固定の倉庫範囲（任意）",v==null?"":v.warehouse_scope);var unit=field("固定の単位（任意）",v==null?"":v.unit);
   return ()=>new LR.Side{key=key.Text,quantity=qty.Text,sheet=sheet.Text,encoding=(string)encoding.SelectedItem,warehouse_scope=scope.Text,unit=unit.Text};
  };
  var ledger=side("台帳",old==null?null:old.ledger);var stock=side("棚卸",old==null?null:old.stocktake);
  var save=new Button{Content="設定を保存",Margin=new Thickness(0,12,0,0)};panel.Children.Add(save);
  save.Click+=(s,e)=>{try{
   if(!shared && project.SelectedItem==null)throw new IOException("プロジェクトを選択してください");
   var p=new LR.Profile{project=shared?null:(string)project.SelectedItem,root=LR.Local(root.Text.Trim()),processor=LR.Local(exe.Text.Trim()),ledger=ledger(),stocktake=stock(),timeout_seconds=Int32.Parse(timeout.Text)};
   if(!shared && String.Equals(p.root,SkillRoot(),StringComparison.OrdinalIgnoreCase))throw new IOException("この場所は共通スキルの専用ルートです");
   if(!shared && old!=null && String.Equals(old.root,p.root,StringComparison.OrdinalIgnoreCase)&&!String.Equals(old.project,p.project,StringComparison.OrdinalIgnoreCase))throw new IOException("別のプロジェクトには別の受渡しルートを指定してください");
   Directory.CreateDirectory(shared?SkillRoot():Path.GetDirectoryName(reconciliationSettings));
   LR.Prepare(p);
   if(target!=null){
    if(!Monitor.TryEnter(reconcileGate))throw new IOException("処理中です。完了後に設定してください。");
    try{LR.SetTaskProfile(skillProfile,target.job_id,p);skillJobs[target.job_id]=LR.Bind(skillProfile,target.job_id);}finally{Monitor.Exit(reconcileGate);}
   }else if(shared){LR.Save(SkillSettings(),p);skillProfile=p;WatchTaskInbox();skillError=null;PaintTaskSkill(true);}
   else{LR.Save(reconciliationSettings,p);ActivateReconciliation(p);}
   reconcileWake.Set();CloseSkillSettingsPage();
  }catch(Exception ex){MessageBox.Show(window,ex.Message,"ローカル照合設定");}};
  ShowSkillSettingsPage(target!=null?"このタスクの列設定":shared?"共通スキル設定：棚卸照合":"投入フォルダー設定",new ScrollViewer{Content=panel,VerticalScrollBarVisibility=ScrollBarVisibility.Auto});
 }
}
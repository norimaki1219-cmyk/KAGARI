using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Xml.Linq;
using LR=LocalReconciliation;

internal sealed partial class Desktop {
 internal sealed class TaskArtifacts {
  public string task_id {get;set;}
  public string skill_id {get;set;}
  public RecordedRun[] runs {get;set;}
  public string[] jobs {get;set;}
 }
 internal sealed class RecordedRun {
  public string name {get;set;}
  public string request {get;set;}
  public string result {get;set;}
 }
 static string VerifiedFile(string folder,string name,string hash){
  if(Path.GetFileName(name)!=name)throw new IOException("記録のファイル名が不正です");
  string path=ArtifactChild(folder,name);
  if(LR.Hash(path)!=hash)throw new IOException("実行時の記録と一致しません："+name);
  return path;
 }
 static void AddRecordedInputs(Panel panel,string name,string folder,System.Collections.Generic.Dictionary<string,string> hashes){
   foreach(var h in hashes){
    var file=h;
    if(panel==null){VerifiedFile(folder,file.Key,file.Value);continue;}
    ArtifactButton(panel,name+"　"+file.Key,()=>{
     string path=VerifiedFile(folder,file.Key,file.Value);
     if(Path.GetExtension(path).Equals(".csv",StringComparison.OrdinalIgnoreCase))OpenLocalWorkbook(path);
     else if(IsMarkdownFile(path))OpenMarkdownPreview(Window.GetWindow(panel),path);
     else Process.Start("explorer.exe","/select,\""+path+"\"");
    });
   }
 }
 static void PaintRecordedRun(string project,RecordedRun run,Panel panel,bool input){
  string request=ArtifactChild(project,run.request),result=ArtifactChild(project,run.result);
  var q=LR.Read<LR.Request>(request);var r=LR.Read<LR.Result>(result);
  if(q.schema_version!=2||r.schema_version!=2||String.IsNullOrWhiteSpace(q.job_id)||q.job_id!=r.job_id||
     q.attempt<1||q.attempt!=r.attempt||!String.IsNullOrEmpty(r.error_code)||(r.outcome!="review"&&r.outcome!="completed")||
     q.input_hashes==null||r.input_hashes==null||q.input_hashes.Count==0||q.input_hashes.Count!=r.input_hashes.Count||
     q.input_hashes.Any(h=>!r.input_hashes.ContainsKey(h.Key)||r.input_hashes[h.Key]!=h.Value))
   throw new IOException("依頼と実行結果の記録が一致しません");
  if(input){
   string folder=ArtifactChild(Path.GetDirectoryName(request),"input");
   AddRecordedInputs(panel,run.name,folder,q.input_hashes);
  }else{
   string filename=r.report==null?null:r.report["path"];
   if(!new[]{"report.xlsx","report.pdf","report.csv","report.txt"}.Contains(filename))throw new IOException("成果物の形式を確認してください");
   Func<string> report=()=>VerifiedFile(Path.GetDirectoryName(result),filename,r.report["sha256"]);
   if(panel==null){report();return;}
   ArtifactButton(panel,run.name+(filename=="report.xlsx"?"　結果Excelを開く":"　成果物を開く"),()=>{
    string path=report();
    if(filename=="report.xlsx")OpenLocalWorkbook(path);
    else Process.Start(new ProcessStartInfo(path){UseShellExecute=true});
   });
  }
 }
 internal sealed class SkillPackage {
  public LR.Profile skill {get;set;}
  public RecordedRun[] runs {get;set;}
 }
 void ChooseSkillPackage(){
  try{
   var row=data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
   if(row==null)throw new IOException("作業キューでタスクを選択してください");
   string project=PathName(Value(row,"project")),key=Value(row,"key");
   var picker=new Microsoft.Win32.OpenFileDialog{Title="共通スキル定義と実行記録を取り込む",InitialDirectory=project,Filter="スキル受渡し定義 (*.json)|*.json"};
   string packagePath=ArtifactChild(project,Path.Combine(".kagari","skill-packages",key+".json"));
   if(!File.Exists(packagePath)){
    if(picker.ShowDialog(window)!=true)return;
    packagePath=picker.FileName;
   }
   var package=LR.Read<SkillPackage>(LR.Local(packagePath));
   if(package==null||package.skill==null)throw new IOException("skill と runs を含む受渡し定義を選んでください");
   if(MessageBox.Show(window,"「"+package.skill.name+"」をタスク「"+Value(row,"title")+"」に登録します。実行ファイル："+package.skill.processor,"共通スキルの登録",MessageBoxButton.OKCancel)!=MessageBoxResult.OK)return;
   ImportSkillPackage(project,key,package);
   PaintTaskSkill(false);
  }catch(Exception ex){MessageBox.Show(window,ex.Message,"共通スキルの取り込み");}
 }
 void ImportSkillPackage(string project,string key,SkillPackage package){
  var profile=package.skill;Guid id;
  if(!Guid.TryParseExact(key,"N",out id)||!Guid.TryParseExact(profile.skill_id,"N",out id)||profile.definitions==null||
     package.runs==null||package.runs.Length==0)throw new IOException("スキルID、入力定義、実行記録を確認してください");
  profile.root=SkillRoot();
  profile.processor=Path.IsPathRooted(profile.processor)?LR.Local(profile.processor):ArtifactChild(project,profile.processor);
  string hash=profile.processor_version;LR.Prepare(profile);
  if(profile.processor_version!=hash)throw new IOException("定義と実行ファイルのハッシュが一致しません");
  foreach(var run in package.runs){
   if(String.IsNullOrWhiteSpace(run.name))throw new IOException("案件名が必要です");
   PaintRecordedRun(project,run,null,true);PaintRecordedRun(project,run,null,false);
   var req=LR.Read<LR.Request>(ArtifactChild(project,run.request));
   var res=LR.Read<LR.Result>(ArtifactChild(project,run.result));
   if(res.report["path"]!="report."+profile.output||req.inputs==null||
      profile.definitions.Any(d=>!d.optional&&!req.inputs.ContainsKey(d.role))||
      req.inputs.Any(pair=>{
       var d=profile.definitions.FirstOrDefault(x=>x.role==pair.Key);var spec=pair.Value as System.Collections.Generic.Dictionary<string,object>;
       return d==null||spec==null||!spec.ContainsKey("file")||!req.input_hashes.ContainsKey(d.filename)||!Equals(spec["file"],d.filename);
      }))throw new IOException("入力または成果物がスキル定義と一致しません");
  }
  string manifest=ArtifactChild(project,Path.Combine(".kagari","task-artifacts",key+".json"));
  var index=File.Exists(manifest)?LR.Read<TaskArtifacts>(manifest):new TaskArtifacts{task_id=key};
  if(index.task_id!=key||(index.skill_id!=null&&index.skill_id!=profile.skill_id))throw new IOException("別のタスクまたはスキルの実行記録があります");
  var runs=(index.runs??new RecordedRun[0]).ToList();
  foreach(var run in package.runs){
   var old=runs.FirstOrDefault(x=>String.Equals(x.result,run.result,StringComparison.OrdinalIgnoreCase));
   if(old==null)runs.Add(run);
   else if(old.request!=run.request||old.name!=run.name)throw new IOException("同じ結果に別の案件が登録されています");
  }
  LoadSkillCatalog();
  var existing=RegisteredSkills().FirstOrDefault(x=>x.skill_id==profile.skill_id||String.Equals(x.ToString(),profile.name,StringComparison.OrdinalIgnoreCase));
  if(existing!=null&&(existing.skill_id!=profile.skill_id||existing.processor_version!=hash||existing.name!=profile.name))
   throw new IOException("同名または同じIDに別の定義があります。共通スキル設定で確認してください");
  if(existing==null){
   SaveProfiles(RegisteredSkills().Concat(new[]{profile}).ToList());
   LoadSkillCatalog();
  }
  index.skill_id=profile.skill_id;index.runs=runs.ToArray();
  Directory.CreateDirectory(Path.GetDirectoryName(manifest));LR.Save(manifest,index);
 }
 static string ArtifactChild(string root,string relative){
  if(String.IsNullOrWhiteSpace(relative)||Path.IsPathRooted(relative))throw new IOException("成果物の相対パスが不正です");
  string path=LR.Local(Path.GetFullPath(Path.Combine(root,relative)));
  if(!path.StartsWith(root.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))throw new IOException("成果物の参照先がプロジェクト外です");
  return path;
 }
 static void ArtifactButton(Panel panel,string label,Action open){
  var button=new Button{Content=label,Margin=new Thickness(0,3,6,3),HorizontalAlignment=HorizontalAlignment.Left};
  button.Click+=(s,e)=>{e.Handled=true;try{open();}catch(Exception ex){MessageBox.Show(Window.GetWindow(button),ex.Message,label);}};
  panel.Children.Add(button);
 }
 void PaintTaskArtifacts(XElement selected,LR.Job bound){
  var inputs=At<StackPanel>("ProcessedInputs");var reports=At<WrapPanel>("ProcessedReports");
  inputs.Children.Clear();reports.Children.Clear();
  if(selected==null)return;
  bool input=resourceTab=="InputTab";
  bool result=resourceTab==null && (int?)data.Attribute("doc")==2 && explorerPath==null;
  bool skill=resourceTab=="SkillTab";if(!input&&!result&&!skill)return;
  if(result && bound!=null && (bound.state=="結果あり"||bound.state=="要確認"))
   ArtifactButton(reports,bound.profile+"　成果物を開く",()=>SkillAction("report"));
  if(input&&bound!=null&&(bound.state=="要確認"||bound.state=="結果あり")){
   try{
    string job=ArtifactChild(bound.profile.root,Path.Combine("jobs",bound.job_id));
    var request=LR.Read<LR.Request>(ArtifactChild(job,"request.json"));
    if(request.job_id!=bound.job_id)throw new IOException("入力記録のジョブIDが一致しません");
    AddRecordedInputs(inputs,"使用した入力",ArtifactChild(job,"input"),request.input_hashes);
   }catch(Exception ex){inputs.Children.Add(new TextBlock{Text=ex.Message});}
  }
  string key=Value(selected,"key");Guid id;if(!Guid.TryParseExact(key,"N",out id))return;
  string project=PathName(Value(selected,"project"));if(String.IsNullOrWhiteSpace(project))return;
  Panel active=input?(Panel)inputs:reports;
  try{
   string manifest=Path.Combine(project,".kagari","task-artifacts",key+".json");
   if(!File.Exists(manifest)){
    if(skill&&File.Exists(ArtifactChild(project,Path.Combine(".kagari","skill-packages",key+".json"))))
     At<TextBlock>("SkillPageStatus").Text="取り込み待ちの共通スキルがあります。「実行済みスキルを取り込む」で登録できます。";
    return;
   }
   var index=LR.Read<TaskArtifacts>(LR.Local(manifest));
   if(index.task_id!=key||(index.jobs==null&&index.runs==null))throw new IOException("実行記録のタスクIDを確認してください");
   if(skill){
    var profile=RegisteredSkills().FirstOrDefault(p=>!String.IsNullOrEmpty(index.skill_id)&&p.skill_id==index.skill_id);
    if(profile!=null&&bound==null)At<TextBlock>("SkillPageStatus").Text="実行記録の共通スキル："+profile;
    return;
   }
   foreach(var run in index.runs??new RecordedRun[0]){
    try{PaintRecordedRun(project,run,active,input);}
    catch(Exception ex){active.Children.Add(new TextBlock{Text=ex.Message,TextWrapping=TextWrapping.Wrap});}
   }
   if(input && bound==null)At<TextBlock>("InputStatus").Text="照合に使用した入力";
   foreach(string relative in (index.jobs??new string[0]).Distinct(StringComparer.OrdinalIgnoreCase)){
    try{
     string dir=ArtifactChild(project,relative);
     var jobs=Directory.GetParent(dir);
     var job=LR.Read<LR.Job>(ArtifactChild(dir,"state.json"));
     if(jobs==null||jobs.Parent==null||!jobs.Name.Equals("jobs",StringComparison.OrdinalIgnoreCase)||!Guid.TryParseExact(job.job_id,"N",out id)||Path.GetFileName(dir)!=job.job_id)throw new IOException("照合ジョブの参照が不正です");
     var store=new LR.Profile{root=jobs.Parent.FullName};
     if(input){
      var req=LR.Read<LR.Request>(ArtifactChild(dir,"request.json"));
      if(req.job_id!=job.job_id||req.input_hashes==null)throw new IOException("入力記録が一致しません");
      string folder=ArtifactChild(dir,"input");
      inputs.Children.Add(new TextBlock{Text=job.name+"　"+String.Join("、",req.input_hashes.Keys.OrderBy(x=>x)),TextWrapping=TextWrapping.Wrap});
      ArtifactButton(inputs,job.name+"　使用した入力フォルダーを開く",()=>{
       foreach(var file in req.input_hashes)if(LR.Hash(ArtifactChild(folder,file.Key))!=file.Value)throw new IOException("固定入力のハッシュ不一致："+file.Key);
       Process.Start(new ProcessStartInfo(folder){UseShellExecute=true});
      });
     }else{
      ArtifactButton(reports,job.name+"　成果物を開く",()=>{
       string file=LR.Report(store,job);string ext=Path.GetExtension(file).ToLowerInvariant();
       if(ext==".xlsx")OpenLocalWorkbook(file);
       else if(new[]{".pdf",".txt",".csv"}.Contains(ext))Process.Start(new ProcessStartInfo(file){UseShellExecute=true});
       else throw new IOException("成果物形式を確認してください");
      });
     }
    }catch(Exception ex){active.Children.Add(new TextBlock{Text=ex.Message,TextWrapping=TextWrapping.Wrap});}
   }
  }catch(Exception ex){active.Children.Add(new TextBlock{Text=ex.Message,TextWrapping=TextWrapping.Wrap});}
 }
}

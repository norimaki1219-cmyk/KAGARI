using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

// Local state and the processor contract are independent of the AI task dispatcher.
internal sealed class LocalReconciliation {
 internal sealed class Side {
  public string key {get;set;} public string quantity {get;set;} public string sheet {get;set;}
  public string encoding {get;set;} public string warehouse_scope {get;set;} public string unit {get;set;}
 }
 internal sealed class InputDefinition {
  public string role {get;set;} public string label {get;set;} public string filename {get;set;}
  public bool optional {get;set;}
  public Dictionary<string,string> columns {get;set;} public Dictionary<string,string> options {get;set;}
 }
 internal sealed class Profile {
  public string skill_id {get;set;} public string name {get;set;} public string[] triggers {get;set;}
  public InputDefinition[] definitions {get;set;} public string output {get;set;}
  public override string ToString(){return name??"棚卸照合";}
  public string project {get;set;} public string root {get;set;} public string processor {get;set;}
  public string processor_version {get;set;} public string profile_version {get;set;}
  public Side ledger {get;set;} public Side stocktake {get;set;} public int timeout_seconds {get;set;}
 }
 internal sealed class Job {
  public string job_id {get;set;} public string name {get;set;} public string state {get;set;}
  public string message {get;set;} public int attempt {get;set;} public string started {get;set;}
  public Profile profile {get;set;}
  public override string ToString(){return name+"　"+state+"　"+message;}
 }
 public sealed class Result {
  public int schema_version {get;set;} public string job_id {get;set;} public int attempt {get;set;}
  public Dictionary<string,string> input_hashes {get;set;} public string outcome {get;set;}
  public Dictionary<string,string> report {get;set;} public Dictionary<string,int> counts {get;set;}
  public string error_code {get;set;}
 }
 internal sealed class Request {
  public string skill_id {get;set;} public string output {get;set;}
  public int schema_version {get;set;} public string job_id {get;set;} public int attempt {get;set;}
  public string profile_version {get;set;} public string processor_version {get;set;}
  public Dictionary<string,string> input_hashes {get;set;}
  public Dictionary<string,object> inputs {get;set;}
 }
 internal static readonly string Settings=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace","local-reconciliation.json");
 internal static readonly string[] Roles={"ledger","stocktake"};
 static readonly string[] Categories={"matched","different","left_only","right_only","review","condition_review"};
 internal static T Read<T>(string path){return new JavaScriptSerializer().Deserialize<T>(File.ReadAllText(path));}
 internal static void Save(string path,object value){
  string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
  try{File.WriteAllText(temp,new JavaScriptSerializer().Serialize(value));if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);}
  finally{if(File.Exists(temp))File.Delete(temp);}
 }
 internal static string Hash(string path){
  using(var s=File.OpenRead(path))using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(s)).Replace("-","").ToLowerInvariant();
 }
 internal static string Local(string path){
  if(String.IsNullOrWhiteSpace(path)||!Regex.IsMatch(path,@"^[A-Za-z]:[\\/]")||path.Substring(2).Contains(":"))throw new IOException("ローカルの絶対パスを指定してください");
  string full=Path.GetFullPath(path);var drive=new DriveInfo(Path.GetPathRoot(full));
  if(drive.DriveType!=DriveType.Fixed||drive.DriveFormat!="NTFS")throw new IOException("ローカルNTFSが必要です");
  for(string p=full;p!=null;p=Path.GetDirectoryName(p)){
   foreach(string k in new[]{"OneDrive","OneDriveCommercial","OneDriveConsumer"})
    if(String.Equals(p,Environment.GetEnvironmentVariable(k),StringComparison.OrdinalIgnoreCase))throw new IOException("同期フォルダーは使用できません");
   try{if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)throw new IOException("再解析ポイントは使用できません");}
   catch(FileNotFoundException){}catch(DirectoryNotFoundException){}
  }
  return full;
 }
 static string Child(string dir,string name){
  if(String.IsNullOrWhiteSpace(name)||name=="."||name==".."||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0)throw new IOException("ファイル名が無効です");
  return Local(Path.Combine(dir,name));
 }
 internal static string Inbox(Profile p){return Child(p.root,"inbox");}
 static string Jobs(Profile p){return Child(p.root,"jobs");}
 static string Dir(Profile p,Job j){Guid id;if(!Guid.TryParseExact(j.job_id,"N",out id))throw new IOException("依頼IDが無効です");return Child(Jobs(p),j.job_id);}
 internal static void Prepare(Profile p){
  if(!Directory.Exists(Local(p.root))||!File.Exists(Local(p.processor))||!String.Equals(Path.GetExtension(p.processor),".exe",StringComparison.OrdinalIgnoreCase))throw new IOException("既存のルートと検証済み実行ファイルを指定してください");
  if(p.timeout_seconds<1||p.timeout_seconds>86400)throw new IOException("タイムアウトは1～86400秒です");
  if(p.definitions!=null){
   if(String.IsNullOrWhiteSpace(p.name)||p.definitions.Length==0||p.definitions.All(d=>d.optional))throw new IOException("名称と必須入力が1つ以上必要です");
   if(!new[]{"xlsx","pdf","txt","csv"}.Contains(p.output))throw new IOException("成果物形式を選択してください");
   var roles=new HashSet<string>(StringComparer.OrdinalIgnoreCase);var files=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   foreach(var d in p.definitions){
    if(String.IsNullOrWhiteSpace(d.role)||!roles.Add(d.role)||String.IsNullOrWhiteSpace(d.label))throw new IOException("入力IDは一意で、表示名が必要です");
    if(String.IsNullOrWhiteSpace(d.filename)||d.filename!=d.filename.Trim()||d.filename.EndsWith(".")||d.filename.IndexOfAny(Path.GetInvalidFileNameChars())>=0||String.IsNullOrEmpty(Path.GetExtension(d.filename))||Regex.IsMatch(d.filename,@"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])\.",RegexOptions.IgnoreCase)||!files.Add(d.filename))throw new IOException("入力ファイル名には重複しないファイル名を指定してください");
    if(d.columns==null||d.options==null||d.columns.Concat(d.options).Any(k=>String.IsNullOrWhiteSpace(k.Key)||String.IsNullOrWhiteSpace(k.Value)))throw new IOException("項目キーと設定値を入力してください");
   }
  }else foreach(var s in new[]{p.ledger,p.stocktake})if(String.IsNullOrWhiteSpace(s.key)||String.IsNullOrWhiteSpace(s.quantity))throw new IOException("左右の品番列・数量列が必要です");
  p.processor_version=Hash(p.processor);p.profile_version=Guid.NewGuid().ToString("N");
  Directory.CreateDirectory(Inbox(p));Directory.CreateDirectory(Jobs(p));
 }
 static void Persist(Profile p,Job j){Save(Child(Dir(p,j),"state.json"),j);}
 internal static List<Job> List(Profile p){
  var list=new List<Job>();foreach(string dir in Directory.GetDirectories(Jobs(p))){
   Guid id;if(!Guid.TryParseExact(Path.GetFileName(dir),"N",out id))continue;
   string path=Child(dir,"state.json");if(File.Exists(path)){var j=Read<Job>(path);if(j.job_id!=Path.GetFileName(dir))throw new IOException("依頼記録が一致しません");list.Add(j);}
  }return list;
 }
 readonly Dictionary<string,string> observations=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
 readonly Dictionary<string,DateTime> seen=new Dictionary<string,DateTime>(StringComparer.OrdinalIgnoreCase);
 internal Action StateChanged=delegate{};
 internal static string TaskInbox(Profile p,string key){
  Guid id;if(!Guid.TryParseExact(key,"N",out id))throw new IOException("タスクIDが無効です");
  return Child(Inbox(p),key);
 }
 internal static Job Bind(Profile p,string key){
  string inbox=TaskInbox(p,key);
  var job=new Job{job_id=key,name=key,profile=p,state="データ待ち",message=p.definitions==null?"台帳と棚卸を投入してください":"入力ファイルを投入してください"};
  Directory.CreateDirectory(Dir(p,job));
  string state=Child(Dir(p,job),"state.json");
  if(File.Exists(state))job=Read<Job>(state);else Persist(p,job);
  Directory.CreateDirectory(inbox);return job;
 }
 internal static void SetTaskProfile(Profile p,string key,Profile updated){
  var dir=Dir(p,new Job{job_id=key});
  var job=Read<Job>(Child(dir,"state.json"));
  if(job.attempt!=0||Directory.Exists(Child(dir,"input")))throw new IOException("入力は確定済みです。");
  job.profile=updated;Persist(p,job);
 }
 internal void Scan(Profile p, bool recover, Func<bool> stopping,bool boundOnly=false){
  var jobs=List(p).ToDictionary(j=>j.name,StringComparer.OrdinalIgnoreCase);
  foreach(var j in jobs.Values)if(recover&&j.state=="実行中"){j.state="中断";j.message="前回の実行が中断しました";Persist(p,j);}
  foreach(var folder in Directory.GetDirectories(Inbox(p))){
   if(stopping())return;
   if((File.GetAttributes(folder)&FileAttributes.ReparsePoint)!=0)continue;

   string name=Path.GetFileName(folder);Job job;
   bool registered=jobs.TryGetValue(name,out job);if(!registered&&boundOnly)continue;
   var paths=Files(folder,registered?job.profile:p);
   if(!registered){
    if(paths.Length==0)continue;
    job=new Job{job_id=Guid.NewGuid().ToString("N"),name=name,state="データ待ち",profile=p};
    Directory.CreateDirectory(Dir(p,job));Persist(p,job);jobs.Add(name,job);
   }
   if(job.state!="データ待ち"&&job.state!="入力要修正")continue;
   try{
    if(!Directory.Exists(Child(Dir(p,job),"input"))){
     if(job.profile.definitions!=null){
      var missing=job.profile.definitions.Where(d=>!d.optional&&!paths.Any(f=>String.Equals(Path.GetFileName(f),d.filename,StringComparison.OrdinalIgnoreCase))).Select(d=>d.label).ToArray();
      if(missing.Length>0){Set(p,job,"データ待ち",String.Join("、",missing)+" が未配置");continue;}
     }else{
     foreach(string r in Roles){
      int count=paths.Count(f=>Path.GetFileNameWithoutExtension(f).Equals(r,StringComparison.OrdinalIgnoreCase));
      if(count!=1){Set(p,job,count==0?"データ待ち":"入力要修正",r+(count==0?" が未配置":" が重複"));break;}
     }
     if(Roles.Any(r=>paths.Count(f=>Path.GetFileNameWithoutExtension(f).Equals(r,StringComparison.OrdinalIgnoreCase))!=1))continue;
     }
     string sig=Signature(paths),old;
     if(!observations.TryGetValue(folder,out old)||sig!=old){observations[folder]=sig;seen[folder]=DateTime.UtcNow;Set(p,job,"データ待ち","入力の更新完了を確認中");continue;}
     if(DateTime.UtcNow-seen[folder]<TimeSpan.FromSeconds(2))continue;
     Snapshot(p,job,folder,paths,sig);
    }
    Set(p,job,"受付済み","");
   }catch(FormatException e){Set(p,job,"入力要修正",e.Message);}
    catch(IOException e){Set(p,job,"データ待ち",e.Message);}
    catch(UnauthorizedAccessException){Set(p,job,"入力要修正","アクセスできません");}
  }
  foreach(var j in jobs.Values.Where(v=>v.state=="受付済み")){if(stopping())return;StateChanged();Run(p,j,stopping);}
 }
 static string[] Files(string folder,Profile profile){return Directory.GetFiles(Local(folder)).Where(f=>profile.definitions!=null?profile.definitions.Any(d=>String.Equals(d.filename,Path.GetFileName(f),StringComparison.OrdinalIgnoreCase)):Regex.IsMatch(Path.GetFileName(f),@"^(?:(?:ledger|stocktake)\.(?:csv|xlsx)|conditions\.json)$",RegexOptions.IgnoreCase)).OrderBy(f=>f,StringComparer.OrdinalIgnoreCase).ToArray();}
 static string Signature(string[] paths){return String.Join("|",paths.Select(f=>{var i=new FileInfo(Local(f));return i.Name+"/"+i.Length+"/"+i.LastWriteTimeUtc.Ticks;}));}
 static void Set(Profile p,Job j,string state,string msg){if(j.state==state&&j.message==msg)return;j.state=state;j.message=msg;Persist(p,j);}
 static void Snapshot(Profile p,Job j,string folder,string[] paths,string sig){
  string dir=Dir(p,j),stage=Child(dir,"pending-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(stage);
  var streams=new List<FileStream>();
  try{
   foreach(var f in paths)streams.Add(File.Open(Local(f),FileMode.Open,FileAccess.Read,FileShare.Read));
   var req=new Request{schema_version=j.profile.definitions==null?1:2,skill_id=j.profile.skill_id,output="report."+j.profile.output,job_id=j.job_id,profile_version=j.profile.profile_version,processor_version=j.profile.processor_version,input_hashes=new Dictionary<string,string>(),inputs=new Dictionary<string,object>()};
   for(int i=0;i<paths.Length;i++){
    string dest=Child(stage,Path.GetFileName(paths[i]));using(var output=File.Create(dest))streams[i].CopyTo(output);
    req.input_hashes[Path.GetFileName(dest)]=Hash(dest);
   }
   if(Signature(Files(folder,j.profile))!=sig)throw new IOException("入力が更新されました");
   if(j.profile.definitions!=null){
    foreach(var d in j.profile.definitions){
     string file=req.input_hashes.Keys.FirstOrDefault(k=>String.Equals(k,d.filename,StringComparison.OrdinalIgnoreCase));
     if(file!=null)req.inputs[d.role]=new {file=file,sha256=req.input_hashes[file],size=new FileInfo(Child(stage,file)).Length,d.columns,d.options};
    }
   }else{
   var cond=new Dictionary<string,Dictionary<string,string>>();string cf=Child(stage,"conditions.json");
   if(File.Exists(cf))try{cond=Read<Dictionary<string,Dictionary<string,string>>>(cf);if(cond==null)throw new FormatException();}catch(Exception){throw new FormatException("conditions.json の形式を確認してください");}
   foreach(var role in Roles){
    var s=role=="ledger"?j.profile.ledger:j.profile.stocktake;Dictionary<string,string> values;
    if(!cond.TryGetValue(role,out values)||values==null)values=new Dictionary<string,string>();
    var conditions=new Dictionary<string,string>();foreach(string key in new[]{"as_of","warehouse_scope","unit"}){
     string value;if(!values.TryGetValue(key,out value))value=key=="warehouse_scope"?s.warehouse_scope:key=="unit"?s.unit:null;
     conditions[key]=String.IsNullOrWhiteSpace(value)?null:value;
    }
    string file=req.input_hashes.Keys.Single(f=>Path.GetFileNameWithoutExtension(f).Equals(role,StringComparison.OrdinalIgnoreCase));
    req.inputs[role]=new {file=file,sha256=req.input_hashes[file],size=new FileInfo(Child(stage,file)).Length,s.key,s.quantity,s.sheet,s.encoding,conditions};
   }
   }
   SaveRequest(Child(dir,"request.json"),req);Directory.Move(stage,Child(dir,"input"));
  }finally{foreach(var f in streams)f.Dispose();if(Directory.Exists(stage)){foreach(string f in Directory.GetFiles(stage))File.Delete(f);Directory.Delete(stage);}}
 }
 static void SaveRequest(string path,Request req){
  if(req.schema_version==1)Save(path,new {req.schema_version,req.job_id,req.attempt,req.profile_version,req.processor_version,req.input_hashes,req.inputs});
  else Save(path,req);
 }
 static string Attempt(Profile p,Job j){return Child(Child(Dir(p,j),"attempts"),j.attempt.ToString());}
 void Run(Profile p,Job j,Func<bool> stopping){
  j.attempt++;j.started=DateTimeOffset.Now.ToString("o");Set(p,j,"実行中","");StateChanged();
  try{
   var profile=j.profile;string exe=Local(profile.processor),dir=Dir(p,j),dest=Attempt(p,j);
   Directory.CreateDirectory(dest);var req=Read<Request>(Child(dir,"request.json"));
   req.attempt=j.attempt;string request=Child(dir,"request.json");SaveRequest(request,req);
   foreach(var pair in req.input_hashes)if(Hash(Child(Child(dir,"input"),pair.Key))!=pair.Value)throw new IOException("固定入力のハッシュ不一致");
   using(var executable=File.Open(exe,FileMode.Open,FileAccess.Read,FileShare.Read)){
    if(Hash(exe)!=req.processor_version)throw new IOException("照合プログラムの版が変わりました");
    var info=new ProcessStartInfo(exe,"--request \""+request+"\" --attempt-dir \""+dest+"\""){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=dest};
    using(var proc=Process.Start(info)){
     var elapsed=Stopwatch.StartNew();
     while(!proc.WaitForExit(200))if(stopping()||elapsed.Elapsed.TotalSeconds>=profile.timeout_seconds){proc.Kill();proc.WaitForExit();throw new IOException("実行中断またはタイムアウト");}
     if(proc.ExitCode!=0)throw new IOException("終了コード "+proc.ExitCode);
    }
   }
   var result=Validate(p,j);var c=result.counts;
   if(profile.definitions!=null)Set(p,j,result.outcome=="completed"?"結果あり":"要確認","成果物を生成しました");
   else Set(p,j,result.outcome=="matched"?"結果あり":"要確認","差異 "+c["different"]+"・片側のみ "+(c["left_only"]+c["right_only"])+"・要確認 "+(c["review"]+c["condition_review"])+"（比較条件 "+c["condition_review"]+"）");
  }catch(Exception e){Set(p,j,stopping()?"中断":"失敗",e.Message);}
 }
 internal static Result Validate(Profile p,Job j){
  var dir=Attempt(p,j);var req=Read<Request>(Child(Dir(p,j),"request.json"));var r=Read<Result>(Child(dir,"result.json"));
  if(r==null||r.schema_version!=req.schema_version||r.job_id!=j.job_id||r.attempt!=j.attempt||req.job_id!=j.job_id||req.attempt!=j.attempt||!String.IsNullOrEmpty(r.error_code)||r.input_hashes==null||r.input_hashes.Count!=req.input_hashes.Count||req.input_hashes.Any(k=>!r.input_hashes.ContainsKey(k.Key)||r.input_hashes[k.Key]!=k.Value))throw new IOException("結果と依頼が一致しません");
  string filename="report."+(j.profile.definitions==null?"xlsx":j.profile.output);
  string file=Child(dir,filename);
  if(r.report==null||r.report["path"]!=filename||Hash(file)!=r.report["sha256"])throw new IOException("成果物のファイル名またはハッシュが不一致です");
  if(j.profile.definitions!=null){
   if(req.schema_version!=2||(r.outcome!="completed"&&r.outcome!="review"))throw new IOException("成果物の判定が不正です");
  }else{
  var raw=Read<Dictionary<string,object>>(Child(dir,"result.json"));var counts=raw["counts"] as Dictionary<string,object>;
  if(counts==null||counts.Count!=7||Categories.Concat(new[]{"total"}).Any(k=>!counts.ContainsKey(k)||!(counts[k] is int)||(int)counts[k]<0)||Categories.Sum(k=>(long)r.counts[k])!=r.counts["total"]||(r.counts["total"]==0?(r.outcome!="matched"&&r.outcome!="review"):r.outcome!=(r.counts["matched"]==r.counts["total"]?"matched":"review")))throw new IOException("結果の件数または判定が不正です");
  }
  if(filename=="report.xlsx")using(var zip=ZipFile.OpenRead(file)){
   CheckXml(zip,"[Content_Types].xml","Types","http://schemas.openxmlformats.org/package/2006/content-types");
   const string spreadsheet="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
   CheckXml(zip,"xl/workbook.xml","workbook",spreadsheet);
   var sheets=zip.Entries.Where(e=>e.FullName.StartsWith("xl/worksheets/")&&e.FullName.EndsWith(".xml")&&!e.FullName.Contains("/_rels/")).ToArray();
   if(sheets.Length==0)throw new IOException("Excelにシートがありません");
   foreach(var sheet in sheets)CheckXml(zip,sheet.FullName,"worksheet",spreadsheet);
  }
  return r;
 }
 static void CheckXml(ZipArchive zip,string path,string root,string ns){
  var entry=zip.GetEntry(path);if(entry==null)throw new IOException("Excelの構成が不正です");
  using(var stream=entry.Open())using(var reader=System.Xml.XmlReader.Create(stream,new System.Xml.XmlReaderSettings{DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null})){
   reader.MoveToContent();if(reader.LocalName!=root||reader.NamespaceURI!=ns)throw new IOException("Excelの内容が不正です");
   while(reader.Read()){}
  }
 }
 internal static string ReviewReceipt(Profile profile,Job job){
  return Child(Attempt(profile,job),"reviewed.json");
 }
 internal static string Report(Profile p,Job selected){
  Job j=Read<Job>(Child(Dir(p,selected),"state.json"));if(j.attempt!=selected.attempt||(j.state!="結果あり"&&j.state!="要確認"))throw new IOException("最新成果物がありません");
  Validate(p,j);return Child(Attempt(p,j),"report."+(j.profile.definitions==null?"xlsx":j.profile.output));
 }
 internal static void Retry(Profile p,Job selected){var j=Read<Job>(Child(Dir(p,selected),"state.json"));if(j.state=="失敗"||j.state=="中断")Set(p,j,"受付済み","");}
}
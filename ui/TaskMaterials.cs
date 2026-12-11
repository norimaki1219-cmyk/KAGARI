using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;

internal sealed partial class Desktop {
 internal sealed class MaterialsRecord {
  public string log {get;set;} public string result {get;set;}
  public string[] skills {get;set;} public string[] inputs {get;set;} public string[] outputs {get;set;}
 }
 string materialsStamp;
 string materialsHistory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace","history");
 static void MaterialText(Panel panel,string value){
  if(!String.IsNullOrWhiteSpace(value))panel.Children.Add(new TextBlock{Text=value,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(4,2,4,4)});
 }
 static string RunMessage(string dir,string stem){
  string md=Path.Combine(dir,stem+".md");return File.Exists(md)?md:Path.Combine(dir,stem+".txt");
 }
 static void HistoryTextFile(Panel panel,string path,string label){
  if(!File.Exists(path))return;
  using(var reader=File.OpenText(path)){
   var buf=new char[2400];int count=reader.ReadBlock(buf,0,buf.Length);
   string excerpt=new string(buf,0,count)+(reader.Peek()<0?"":"…");
   if(IsMarkdownFile(path))panel.Children.Add(MarkdownPreview(excerpt));else MaterialText(panel,excerpt);
  }
  ArtifactButton(panel,label,()=>OpenMaterialFile(panel,path));
 }
 static void MaterialItems(Panel panel,IEnumerable<string> entries,string project){
  foreach(string item in entries??Enumerable.Empty<string>()){
   string path=null;
   try{
    string rel=Path.IsPathRooted(item)?Path.GetFullPath(item):ArtifactChild(project,item);
    if(rel.StartsWith(project.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase)&&File.Exists(rel))path=LocalReconciliation.Local(rel);
   }catch(ArgumentException){}catch(IOException){}catch(NotSupportedException){}
   if(path==null)MaterialText(panel,item);
   else if(IsMarkdownFile(path))ArtifactButton(panel,item,()=>OpenMarkdownPreview(Window.GetWindow(panel),path));
   else ArtifactButton(panel,item,()=>Process.Start("explorer.exe","/select,\""+path+"\""));
  }
 }
 static void RenderRun(Panel panel,string dir,string tab,string project){
  try{
   string request=RunMessage(dir,"request"),reply=RunMessage(dir,"reply"),error=Path.Combine(dir,"error.txt");
   string recordPath=Path.Combine(dir,"task-materials.json");
   var record=File.Exists(recordPath)?LocalReconciliation.Read<MaterialsRecord>(recordPath):null;
   if(tab=="log"){
    MaterialText(panel,File.Exists(error)?"依頼の実行に失敗しました。エラー記録を確認してください。":File.Exists(reply)?"AIの回答を受信しました。「結果」タブで確認できます。":"AIの回答はまだ届いていません。");
    if(record!=null)MaterialText(panel,record.log);
    if(File.Exists(error))HistoryTextFile(panel,error,"エラー記録を開く");
    if(File.Exists(request))ArtifactButton(panel,"依頼内容を開く",()=>OpenMaterialFile(panel,request));
   }else if(tab=="result"){
    if(File.Exists(error))HistoryTextFile(panel,error,"エラー記録を開く");
    else if(record!=null){MaterialText(panel,record.result);MaterialItems(panel,record.outputs,project);}
    else if(File.Exists(reply))HistoryTextFile(panel,reply,"回答全文を開く");
    else MaterialText(panel,"この依頼の回答はまだ届いていません。");
   }else if(tab=="SkillTab"){
    MaterialText(panel,record==null?"AIの使用スキルは未報告":record.skills==null||record.skills.Length==0?"AIの報告　使用スキルなし":String.Join("、",record.skills));
   }else{
    HistoryTextFile(panel,request,"依頼文を開く");
    string images=Path.Combine(dir,"images");
    if(Directory.Exists(images))foreach(string file in Directory.GetFiles(images).OrderBy(x=>x)){
     ArtifactButton(panel,"添付画像　"+Path.GetFileName(file),()=>Process.Start("explorer.exe","/select,\""+file+"\""));
    }
    if(record!=null)MaterialItems(panel,record.inputs,project);
   }
  }catch(Exception ex){MaterialText(panel,"実行記録を読み込めません。"+ex.Message);}
 }
 void PaintTaskMaterials(){
  if(data==null)return;
  var row=data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
  string tab=resourceTab;
  if(tab==null&&explorerPath==null){int? doc=(int?)data.Attribute("doc");tab=doc==1?"log":doc==2?"result":null;}
  var context=At<TextBlock>("TaskMaterialsContext");
  string section=tab=="log"?"作業ログ":tab=="result"?"結果":tab=="SkillTab"?"使用するスキル":tab=="InputTab"?"インプット":null;
  context.Text=row==null?"タスク未選択":("選択中のタスク　"+ProjectName(PathName(Value(row,"project")))+" › "+Value(row,"title"));
  if(row!=null && section!=null && (resourceTab!=null || String.IsNullOrEmpty(Value(data.Element("preview"),"path"))))
   context.Text+=" › "+section;
  context.Visibility=Visibility.Visible;
  if(tab=="ProgressTab")return;
  var preview=data.Element("preview");
  bool hasDocument=preview!=null&&!String.IsNullOrWhiteSpace((string)preview.Attribute("path"));
  At<RichTextBox>("Preview").Visibility=Visible(row==null||hasDocument||(tab!="result"&&tab!="log"));
  var docPanel=At<StackPanel>("ActivityDocument");var skills=At<StackPanel>("ActivitySkills");var inputs=At<StackPanel>("ActivityInputs");
  var panel=tab=="SkillTab"?skills:tab=="InputTab"?inputs:docPanel;
  Action clear=()=>{docPanel.Children.Clear();skills.Children.Clear();inputs.Children.Clear();};
  if(row==null||tab==null){if(materialsStamp!=null)clear();materialsStamp=null;return;}
  try{
   string key=Value(row,"key"),project=PathName(Value(row,"project"));
   var runs=data.Elements("taskHistory").Where(e=>Value(e,"task")==key).Select(e=>Value(e,"key"))
    .Where(k=>Regex.IsMatch(k,@"^[0-9-]{1,64}$")).Distinct().Select(k=>Path.Combine(materialsHistory,k))
    .Where(Directory.Exists).SelectMany(Directory.GetDirectories).Where(d=>Regex.IsMatch(Path.GetFileName(d),@"^[0-9-]{1,64}$"))
    .OrderByDescending(Path.GetFileName,StringComparer.Ordinal).ToArray();
   string newest=runs.FirstOrDefault(),state=Value(row,"state"),action=Value(row,"nextAction");
   string changes=newest==null?"":String.Join("/",new[]{"request.md","request.txt","reply.md","reply.txt","task-materials.json","error.txt"}.Select(n=>File.GetLastWriteTimeUtc(Path.Combine(newest,n)).Ticks));
   LocalReconciliation.Job job=null;if(skillJobs!=null)skillJobs.TryGetValue(key,out job);
   string stamp=String.Join("|",new[]{tab,key,state,action,hasDocument.ToString(),String.Join(";",runs),changes,job==null?"":job.state+job.message});
   if(stamp==materialsStamp)return;clear();materialsStamp=stamp;
   if(tab=="log"){
    int i;var states=new[]{"未着手","作業中","確認待ち","完了"};
    if(Int32.TryParse(state,out i)&&i>=0&&i<states.Length)MaterialText(panel,"タスクの状態　"+states[i]);
    if(job!=null)MaterialText(panel,job.profile+"　"+job.state+"　"+job.message);
   }
   if(tab=="result"&&job!=null)MaterialText(panel,job.profile+"　"+job.state+"　"+job.message);
   if(runs.Length==0){
    if(tab=="log")MaterialText(panel,"このタスクからAIへの依頼はまだ記録されていません。");
    if(tab=="InputTab"){if(!String.IsNullOrWhiteSpace(action))MaterialText(panel,"タスクの依頼内容　"+action);else if(job==null&&At<StackPanel>("ProcessedInputs").Children.Count==0)MaterialText(panel,"依頼文・添付の記録はまだありません。");}
    if(tab=="result"&&job==null&&At<WrapPanel>("ProcessedReports").Children.Count==0&&!hasDocument)MaterialText(panel,"結果は未登録です。");
    return;
   }
   foreach(string dir in runs){
    string request=RunMessage(dir,"request");
    var box=new Expander{Header=(dir==newest?"最新の依頼　":"過去の依頼　")+(File.Exists(request)?File.GetLastWriteTime(request).ToString("yyyy/MM/dd HH:mm:ss"):Path.GetFileName(dir)),Margin=new Thickness(2)};
    box.Expanded+=(s,e)=>{if(box.Content!=null)return;var body=new StackPanel();RenderRun(body,dir,tab,project);box.Content=body;};
    panel.Children.Add(box);if(dir==newest)box.IsExpanded=true;
   }
  }catch(Exception ex){clear();materialsStamp=null;MaterialText(panel,ex.Message);}
 }
}
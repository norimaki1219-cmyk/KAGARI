using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

internal sealed partial class Desktop {
 static readonly string[] WorkStages={"依頼中","dots仕様確認中","muse開発中","dotsレビュー中"};
 public sealed class StageEntry {
  public string stage {get;set;}
  public string time {get;set;}
  public override string ToString(){
   DateTimeOffset date;
   return (DateTimeOffset.TryParse(time,out date)?date.ToLocalTime().ToString("yyyy/MM/dd HH:mm:ss"):time)+"　"+stage;
  }
 }
 bool workStageTab;
 string workStageKey;
 string workStageDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace","task-worklogs");
 string SelectedStageTask(){
  var row=data==null?null:data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
  Guid id;return row!=null && Guid.TryParseExact(Value(row,"key"),"N",out id)?id.ToString("N"):null;
 }
 void WireWorkStages(){
  var combo=At<ComboBox>("WorkStageChoice");combo.ItemsSource=WorkStages;
  combo.SelectionChanged+=(s,e)=>At<Button>("WorkStageSave").IsEnabled=workStageKey!=null && combo.SelectedItem!=null;
  At<Button>("WorkStageSave").Click+=(s,e)=>RecordWorkStage();
 }
 void HideWorkStage(){
  workStageTab=false;workStageKey=null;At<StackPanel>("WorkStagePane").Visibility=Visibility.Collapsed;
 }
 void PaintWorkStage(int action){
  if(data==null)return;
  if(action==176)workStageTab=true;
  else if((int?)data.Attribute("doc")!=1||action==704||action==717||explorerPath!=null)workStageTab=false;
  else if(action==0||action==702||action==715||action==746)workStageTab=true;
  var key=SelectedStageTask();
  At<StackPanel>("WorkStagePane").Visibility=Visible(workStageTab&&key!=null);
  if(!workStageTab||key==null){workStageKey=null;return;}
  if(resourceTab==null)SetDocumentTab(At<WrapPanel>("Tabs").Children.OfType<Button>().FirstOrDefault(b=>Equals(b.Tag,176)));
  if(key==workStageKey)return;
  workStageKey=key;At<Expander>("WorkStageHistory").IsExpanded=false;
  try{DisplayWorkStages(ReadWorkStages(key));}
  catch(Exception ex){DisplayWorkStages(new List<StageEntry>());At<TextBlock>("WorkStageError").Text=ex.Message;}
 }
 List<StageEntry> ReadWorkStages(string key){
  string path=Path.Combine(workStageDirectory,key+".json");
  if(!File.Exists(path))return new List<StageEntry>();
  var entries=LocalReconciliation.Read<List<StageEntry>>(path);
  if(entries==null||entries.Any(x=>x==null||!WorkStages.Contains(x.stage)))throw new InvalidDataException("作業ログの記録形式を確認してください。");
  return entries;
 }
 void DisplayWorkStages(List<StageEntry> entries){
  var last=entries.LastOrDefault();var stage=last==null?null:last.stage;
  At<TextBlock>("WorkStageCurrent").Text="現在のステータス　"+(stage??"未記録");
  At<ComboBox>("WorkStageChoice").SelectedItem=stage;
  At<Button>("WorkStageSave").IsEnabled=stage!=null;
  At<TextBlock>("WorkStageError").Text="";
  At<ListBox>("WorkStageEntries").ItemsSource=entries.AsEnumerable().Reverse().ToArray();
  At<Expander>("WorkStageHistory").Header="変更履歴（"+entries.Count+"件）";
 }
 void RecordWorkStage(){
  string key=SelectedStageTask();var stage=At<ComboBox>("WorkStageChoice").SelectedItem as string;
  if(key==null||key!=workStageKey||!workStageTab||resourceTab!=null||!WorkStages.Contains(stage))return;
  try{
   Directory.CreateDirectory(workStageDirectory);
   var entries=ReadWorkStages(key);
   if(entries.Count==0||entries.Last().stage!=stage){
    entries.Add(new StageEntry{stage=stage,time=DateTimeOffset.Now.ToString("o",CultureInfo.InvariantCulture)});
    LocalReconciliation.Save(Path.Combine(workStageDirectory,key+".json"),entries);
   }
   DisplayWorkStages(entries);
  }catch(Exception ex){At<TextBlock>("WorkStageError").Text=ex.Message;}
 }
}

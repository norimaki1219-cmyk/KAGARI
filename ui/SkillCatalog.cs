using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using LR=LocalReconciliation;

internal sealed partial class Desktop {
 LR.Profile[] customSkills=new LR.Profile[0];
 string CatalogFile(){return Path.Combine(Path.GetDirectoryName(SkillRoot()),"catalog.json");}
 IEnumerable<LR.Profile> RegisteredSkills(){return new[]{skillProfile}.Where(p=>p!=null).Concat(customSkills);}
 void LoadSkillCatalog(){
  if(!File.Exists(CatalogFile()))return;
  var all=LR.Read<LR.Profile[]>(CatalogFile());
  var builtin=all.SingleOrDefault(p=>p.definitions==null);
  if(builtin!=null)skillProfile=builtin;
  customSkills=all.Where(p=>p.definitions!=null).ToArray();
 }
 public sealed class InputRow {
  public string Role{get;set;} public string Label{get;set;} public string File{get;set;} public bool Optional{get;set;}
 }
 public sealed class FieldRow {
  public string Role{get;set;} public string Key{get;set;} public string Value{get;set;} public string Kind{get;set;}
 }
 static DataGrid SkillGrid(StackPanel panel,string title,object rows){
  panel.Children.Add(new TextBlock{Text=title,FontWeight=FontWeights.Bold,Margin=new Thickness(0,12,0,4)});
  var grid=new DataGrid{AutoGenerateColumns=false,CanUserAddRows=true,CanUserDeleteRows=true,MinHeight=88,MaxHeight=220,
   HeadersVisibility=DataGridHeadersVisibility.Column,ItemsSource=(System.Collections.IEnumerable)rows};
  panel.Children.Add(grid);return grid;
 }
 static void TextColumn(DataGrid grid,string text,string key){
  grid.Columns.Add(new DataGridTextColumn{Header=text,Binding=new Binding(key){UpdateSourceTrigger=UpdateSourceTrigger.PropertyChanged},Width=new DataGridLength(1,DataGridLengthUnitType.Star)});
 }
 void EditTaskInputs(LR.Job task){
  var old=task.profile;
  var panel=new StackPanel{Margin=new Thickness(14)};
  var inputs=new ObservableCollection<InputRow>();var fields=new ObservableCollection<FieldRow>();
  foreach(var d in old.definitions){
   inputs.Add(new InputRow{Role=d.role,Label=d.label,File=d.filename,Optional=d.optional});
   foreach(var pair in d.columns)fields.Add(new FieldRow{Role=d.role,Kind="列",Key=pair.Key,Value=pair.Value});
   foreach(var pair in d.options)fields.Add(new FieldRow{Role=d.role,Kind="設定",Key=pair.Key,Value=pair.Value});
  }
  var ig=SkillGrid(panel,"入力ファイル",inputs);TextColumn(ig,"入力ID","Role");TextColumn(ig,"表示名","Label");TextColumn(ig,"ファイル名","File");
  ig.Columns.Add(new DataGridCheckBoxColumn{Header="任意",Binding=new Binding("Optional")});
  var fg=SkillGrid(panel,"列・設定の対応（列を使わない入力は空欄）",fields);TextColumn(fg,"入力ID","Role");
  fg.Columns.Add(new DataGridComboBoxColumn{Header="種類",ItemsSource=new[]{"列","設定"},SelectedItemBinding=new Binding("Kind")});
  TextColumn(fg,"処理に渡す項目キー","Key");TextColumn(fg,"列名または設定値","Value");
  var save=new Button{Content="保存",HorizontalAlignment=HorizontalAlignment.Right,Margin=new Thickness(0,12,0,0)};panel.Children.Add(save);
  save.Click+=(s,e)=>{try{
   foreach(var grid in new[]{ig,fg})if(!grid.CommitEdit(DataGridEditingUnit.Cell,true)||!grid.CommitEdit(DataGridEditingUnit.Row,true))throw new IOException("編集行を確認してください");
   var definitions=inputs.Select(i=>new LR.InputDefinition{role=(i.Role??"").Trim(),label=(i.Label??"").Trim(),filename=(i.File??"").Trim(),optional=i.Optional,
    columns=new Dictionary<string,string>(),options=new Dictionary<string,string>()}).ToArray();
   foreach(var f in fields){
    var d=definitions.FirstOrDefault(i=>i.role==(f.Role??"").Trim());if(d==null||!(f.Kind=="列"||f.Kind=="設定"))throw new IOException("列・設定の入力IDと種類を確認してください");
    var map=f.Kind=="列"?d.columns:d.options;map.Add((f.Key??"").Trim(),f.Value??"");
   }
   var p=new LR.Profile{skill_id=old.skill_id,root=old.root,name=old.name,processor=old.processor,
    triggers=old.triggers,output=old.output,timeout_seconds=old.timeout_seconds,definitions=definitions};
   LR.Prepare(p);
   if(p.processor_version!=old.processor_version)throw new IOException("実行ファイルの版が変わりました。共通設定で版を確認してください");
   if(!Monitor.TryEnter(reconcileGate))throw new IOException("処理中です。完了後に設定してください");
   try{LR.SetTaskProfile(p,task.job_id,p);skillJobs[task.job_id]=LR.Bind(p,task.job_id);}finally{Monitor.Exit(reconcileGate);}
   reconcileWake.Set();CloseSkillSettingsPage();
  }catch(Exception ex){MessageBox.Show(window,ex.Message,"スキル設定");}};
  ShowSkillSettingsPage("このタスクの入力設定",new ScrollViewer{Content=panel,VerticalScrollBarVisibility=ScrollBarVisibility.Auto});
 }
}

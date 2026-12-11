using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Input;
using Microsoft.VisualBasic.FileIO;
using LR=LocalReconciliation;

internal sealed partial class Desktop {
 public sealed class CatalogRow {
  internal LR.Profile Original;
  public string Name {get;set;} public string Exe {get;set;} public string Phrases {get;set;}
  public string Seconds {get;set;} public string Output {get;set;}
  public ObservableCollection<InputRow> Inputs {get;private set;}
  public ObservableCollection<FieldRow> Fields {get;private set;}
  public CatalogRow(){Seconds="300";Output="xlsx";Inputs=new ObservableCollection<InputRow>();Fields=new ObservableCollection<FieldRow>();}
  internal bool Builtin {get{return Original!=null && Original.definitions==null;}}
 }
 static CatalogRow CatalogDraft(LR.Profile p){
  var r=new CatalogRow{Original=p,Name=p.ToString(),Exe=p.processor,Seconds=p.timeout_seconds.ToString(),Output=p.output??"xlsx",Phrases=String.Join("\n",p.triggers??new string[0])};
  if(r.Builtin){
   foreach(string role in LR.Roles){
    var side=role=="ledger"?p.ledger:p.stocktake;
    r.Inputs.Add(new InputRow{Role=role,Label=role=="ledger"?"台帳":"棚卸",File=role+".csv / "+role+".xlsx"});
    var settings=new[]{side.key,side.quantity,side.sheet,side.encoding,side.warehouse_scope,side.unit};
    string[] keys={"key","quantity","sheet","encoding","warehouse_scope","unit"};
    for(int i=0;i<keys.Length;i++)r.Fields.Add(new FieldRow{Role=role,Kind=i<2?"列":"設定",Key=keys[i],Value=settings[i]});
   }
  }else foreach(var d in p.definitions){
   r.Inputs.Add(new InputRow{Role=d.role,Label=d.label,File=d.filename,Optional=d.optional});
   foreach(var kv in d.columns)r.Fields.Add(new FieldRow{Role=d.role,Kind="列",Key=kv.Key,Value=kv.Value});
   foreach(var kv in d.options)r.Fields.Add(new FieldRow{Role=d.role,Kind="設定",Key=kv.Key,Value=kv.Value});
  }
  return r;
 }
 static LR.Side ReadSide(CatalogRow row,string role){
  var values=row.Fields.Where(f=>f.Role==role).ToDictionary(f=>f.Key,f=>f.Value);
  string encoding=values["encoding"];if(encoding!="utf-8-sig"&&encoding!="cp932")throw new IOException("encoding は utf-8-sig または cp932 を指定してください");
  return new LR.Side{key=values["key"],quantity=values["quantity"],sheet=values["sheet"],encoding=encoding,warehouse_scope=values["warehouse_scope"],unit=values["unit"]};
 }
 LR.Profile BuildCatalogProfile(CatalogRow row){
  var serializer=new JavaScriptSerializer();
  var p=row.Original==null?new LR.Profile{root=SkillRoot(),skill_id=Guid.NewGuid().ToString("N")}:serializer.Deserialize<LR.Profile>(serializer.Serialize(row.Original));
  int seconds;
  if(!Int32.TryParse(row.Seconds,out seconds))throw new IOException("タイムアウトは整数で入力してください");
  p.timeout_seconds=seconds;p.processor=(row.Exe??"").Trim();
  if(row.Builtin){p.ledger=ReadSide(row,"ledger");p.stocktake=ReadSide(row,"stocktake");}
  else{
   p.name=(row.Name??"").Trim();p.output=(row.Output??"").Trim().ToLowerInvariant();
   p.triggers=(row.Phrases??"").Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries).Select(x=>x.Trim()).Where(x=>x.Length>0).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
   p.definitions=row.Inputs.Select(i=>new LR.InputDefinition{role=(i.Role??"").Trim(),label=(i.Label??"").Trim(),filename=(i.File??"").Trim(),optional=i.Optional,columns=new Dictionary<string,string>(),options=new Dictionary<string,string>()}).ToArray();
   foreach(var f in row.Fields){
    var d=p.definitions.FirstOrDefault(i=>i.role==(f.Role??"").Trim());
    if(d==null||!(f.Kind=="列"||f.Kind=="設定"))throw new IOException("列・設定の入力IDまたは種類を確認してください");
    var map=f.Kind=="列"?d.columns:d.options;string key=(f.Key??"").Trim();if(map.ContainsKey(key))throw new IOException("項目キーが重複しています："+key);map.Add(key,f.Value??"");
   }
  }
  if(row.Original!=null && serializer.Serialize(p)==serializer.Serialize(row.Original))return row.Original;
  LR.Prepare(p);return p;
 }
 static DataGrid CatalogGrid(){
  return new DataGrid{AutoGenerateColumns=false,CanUserAddRows=true,CanUserDeleteRows=true,CanUserSortColumns=false,CanUserReorderColumns=false,SelectionUnit=DataGridSelectionUnit.CellOrRowHeader,HeadersVisibility=DataGridHeadersVisibility.All,Margin=new Thickness(0,4,0,8)};
 }
 static void CommitGrid(DataGrid grid){
  if(!grid.CommitEdit(DataGridEditingUnit.Cell,true)||!grid.CommitEdit(DataGridEditingUnit.Row,true))throw new IOException("編集中のセルを確認してください");
 }
 static bool CanEditCatalogCell(DataGrid grid,DataGrid inputs,DataGrid fields,CatalogRow selected,object item,string key){
  var row=item as CatalogRow;
  if(row!=null&&row.Builtin)return key=="Exe"||key=="Seconds";
  if(selected!=null&&selected.Builtin)return grid!=inputs&&(grid!=fields||key=="Value");
  return true;
 }
 // Validate a rectangular paste before applying any of its cells to the local draft.
 static void PasteCatalogCells(DataGrid grid,Func<object,string,bool> editable,string text){
  if(String.IsNullOrEmpty(text)||!grid.CurrentCell.IsValid)return;
  var current=grid.CurrentCell;CommitGrid(grid);var rows=grid.ItemsSource as IList;if(rows==null)return;
  int start=rows.IndexOf(current.Item);if(start<0)start=rows.Count;
  int first=current.Column.DisplayIndex;
  var columns=grid.Columns.OrderBy(c=>c.DisplayIndex).ToArray();
  var pending=new List<object>();var updates=new List<Action>();
  using(var reader=new TextFieldParser(new StringReader(text))){
   reader.SetDelimiters("\t");reader.HasFieldsEnclosedInQuotes=true;reader.TrimWhiteSpace=false;
   for(int index=start;!reader.EndOfData;index++){
    string[] cells=reader.ReadFields();if(first+cells.Length>columns.Length)throw new IOException("貼り付ける列が表の幅を超えています");
    object item;
    if(index<rows.Count)item=rows[index];else{if(!grid.CanUserAddRows)throw new IOException("この表には行を追加できません");item=Activator.CreateInstance(rows.GetType().GetGenericArguments()[0]);pending.Add(item);}
    for(int j=0;j<cells.Length;j++){
     var col=(DataGridBoundColumn)columns[first+j];string key=((Binding)col.Binding).Path.Path;
     if(!editable(item,key))throw new IOException("固定項目には貼り付けできません");
     var prop=item.GetType().GetProperty(key);object value=cells[j];
     if(prop.PropertyType==typeof(bool)){
      string v=cells[j].Trim().ToLowerInvariant();
      if(!new[]{"true","false","1","0","任意","必須",""}.Contains(v))throw new IOException("任意欄は TRUE / FALSE で指定してください");
      value=v=="true"||v=="1"||v=="任意";
     }
     var target=item;updates.Add(()=>prop.SetValue(target,value,null));
    }
   }
  }
  foreach(var update in updates)update();foreach(var item in pending)rows.Add(item);
  grid.Items.Refresh();
 }
 string CatalogRevision(){return File.Exists(CatalogFile())?LR.Hash(CatalogFile()):"";}
 void ShowSkillSettingsPage(string title,UIElement content){
  var host=At<Border>("SkillSettingsPage");
  var previous=host.Visibility==Visibility.Visible?host.Child:null;
  if(previous==null)ShowWorkspace();
  At<Grid>("Workspace").Visibility=Visibility.Collapsed;
  var page=new DockPanel();
  var header=new DockPanel{Margin=new Thickness(8)};
  var back=new Button{Content=previous==null?"作業キューへ戻る":"戻る"};
  DockPanel.SetDock(back,Dock.Right);header.Children.Add(back);
  header.Children.Add(new TextBlock{Text=title,Style=(Style)window.FindResource("SectionHeading"),VerticalAlignment=VerticalAlignment.Center});
  DockPanel.SetDock(header,Dock.Top);page.Children.Add(header);page.Children.Add(content);
  back.Click+=(s,e)=>CloseSkillSettingsPage();
  page.Tag=previous;host.Child=page;host.Visibility=Visibility.Visible;
 }
 void CloseSkillSettingsPage(){
  var host=At<Border>("SkillSettingsPage");var current=host.Child as DockPanel;
  var previous=current==null?null:current.Tag as UIElement;
  if(current!=null&&current==editorPage&&editorDiscard!=null&&!editorDiscard())return;
  if(current==editorPage){editorPage=null;editorDiscard=null;}
  host.Child=previous;if(previous==null)ShowWorkspace();
 }
 void OpenBulkSkillCatalog(){
  var host=At<Border>("SkillSettingsPage");

  LoadSkillCatalog();
  var rows=new ObservableCollection<CatalogRow>(RegisteredSkills().Select(CatalogDraft));
  string revision=CatalogRevision();
  var layout=new Grid{Margin=new Thickness(14)};
  foreach(var h in new[]{GridLength.Auto,new GridLength(1,GridUnitType.Star),GridLength.Auto,new GridLength(1,GridUnitType.Star),GridLength.Auto,new GridLength(1,GridUnitType.Star),GridLength.Auto})layout.RowDefinitions.Add(new RowDefinition{Height=h});
  Action<FrameworkElement,int> place=(element,i)=>{Grid.SetRow(element,i);layout.Children.Add(element);};
  var master=CatalogGrid();var inputs=CatalogGrid();var fields=CatalogGrid();
  place(new TextBlock{Text="登録スキル",FontWeight=FontWeights.Bold},0);place(master,1);
  var inputLabel=new TextBlock{FontWeight=FontWeights.Bold};var fieldLabel=new TextBlock{FontWeight=FontWeights.Bold};
  place(inputLabel,2);place(inputs,3);place(fieldLabel,4);place(fields,5);
  TextColumn(master,"スキル名","Name");TextColumn(master,"実行ファイル（.exe）","Exe");TextColumn(master,"自動選択する依頼文","Phrases");TextColumn(master,"タイムアウト（秒）","Seconds");TextColumn(master,"形式（xlsx/pdf/csv/txt）","Output");
  var multiline=new Style(typeof(TextBox));multiline.Setters.Add(new Setter(TextBox.AcceptsReturnProperty,true));
  ((DataGridTextColumn)master.Columns[2]).EditingElementStyle=multiline;
  master.Columns[1].Width=new DataGridLength(2,DataGridLengthUnitType.Star);
  TextColumn(inputs,"入力ID","Role");TextColumn(inputs,"表示名","Label");TextColumn(inputs,"ファイル名","File");inputs.Columns.Add(new DataGridCheckBoxColumn{Header="任意",Binding=new Binding("Optional")});
  TextColumn(fields,"入力ID","Role");TextColumn(fields,"種類（列／設定）","Kind");TextColumn(fields,"項目キー","Key");TextColumn(fields,"列名・設定値","Value");
  var footer=new DockPanel();place(footer,6);
  var save=new Button{Content="一括保存"};DockPanel.SetDock(save,Dock.Right);footer.Children.Add(save);
  var legacy=new Button{Content="従来の投入フォルダー設定"};DockPanel.SetDock(legacy,Dock.Left);footer.Children.Add(legacy);legacy.Click+=(s,e)=>ConfigureReconciliation();
  var feedback=new TextBlock{TextWrapping=TextWrapping.Wrap,VerticalAlignment=VerticalAlignment.Center};footer.Children.Add(feedback);
  master.ItemsSource=rows;CatalogRow active=null;
  Action<CatalogRow> select=r=>{
   if(active==r)return;active=r;inputs.ItemsSource=r==null?null:r.Inputs;fields.ItemsSource=r==null?null:r.Fields;
   inputs.CanUserAddRows=inputs.CanUserDeleteRows=fields.CanUserAddRows=fields.CanUserDeleteRows=r!=null&&!r.Builtin;
   inputLabel.Text="入力ファイル"+(r==null?"":"　"+r.Name);fieldLabel.Text="列・設定の対応"+(r==null?"":"　"+r.Name);
  };
  master.CurrentCellChanged+=(s,e)=>select(master.CurrentCell.Item as CatalogRow);
  master.SelectionChanged+=(s,e)=>{if(master.SelectedItem is CatalogRow)select((CatalogRow)master.SelectedItem);};
  if(rows.Count>0){master.SelectedIndex=0;select(rows[0]);}else{inputLabel.Text="入力ファイル";fieldLabel.Text="列・設定の対応";}
  CommandManager.AddPreviewCanExecuteHandler(master,(s,e)=>{
   if(e.Command==DataGrid.DeleteCommand && master.SelectedItems.OfType<CatalogRow>().Any(r=>r.Builtin)){e.CanExecute=false;e.Handled=true;}
  });

  foreach(var g in new[]{master,inputs,fields}){
   var grid=g;Func<object,string,bool> allowed=(item,key)=>CanEditCatalogCell(grid,inputs,fields,active,item,key);
   grid.BeginningEdit+=(s,e)=>{string key=((Binding)((DataGridBoundColumn)e.Column).Binding).Path.Path;if(!allowed(e.Row.Item,key))e.Cancel=true;};
   grid.PreviewKeyDown+=(s,e)=>{
    if(e.Key!=Key.V||Keyboard.Modifiers!=ModifierKeys.Control||e.OriginalSource is TextBox)return;
    e.Handled=true;try{PasteCatalogCells(grid,allowed,Clipboard.GetText());feedback.Text="";}catch(Exception ex){feedback.Text=ex.Message;}
   };
  }
  save.Click+=(s,e)=>{try{
   foreach(var g in new[]{master,inputs,fields})CommitGrid(g);
   if(CatalogRevision()!=revision)throw new IOException("設定が別の画面で更新されました。開き直してください");
   var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);var profiles=new List<LR.Profile>();
   foreach(var row in rows){
    if(!names.Add((row.Name??"").Trim()))throw new IOException("スキル名が重複しています："+row.Name);
    try{profiles.Add(BuildCatalogProfile(row));}catch(Exception ex){throw new IOException((row.Name??"新規スキル")+"　"+ex.Message,ex);}
   }
   var removed=customSkills.Where(p=>profiles.All(next=>next.skill_id!=p.skill_id)).ToArray();
   if(skillProfile!=null && profiles.All(p=>p.definitions!=null))throw new IOException("標準の棚卸照合は削除できません");
   if(removed.Length>0 && MessageBox.Show(window,String.Join("、",removed.Select(p=>p.name))+" を共通スキルの登録から削除しますか？","一括保存",MessageBoxButton.YesNo,MessageBoxImage.Question)!=MessageBoxResult.Yes)return;
   Directory.CreateDirectory(Path.GetDirectoryName(CatalogFile()));SaveProfiles(profiles);
   skillProfile=profiles.SingleOrDefault(p=>p.definitions==null);customSkills=profiles.Where(p=>p.definitions!=null).ToArray();
   skillError=null;PaintTaskSkill(true);reconcileWake.Set();CloseSkillSettingsPage();
  }catch(Exception ex){feedback.Text=ex.Message;}};
  ShowSkillSettingsPage("表で一括編集",layout);
 }
}

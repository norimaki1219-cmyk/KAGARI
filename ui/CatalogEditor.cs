using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Collections.Specialized;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Input;
using System.Windows.Media;
using LR=LocalReconciliation;

internal sealed partial class Desktop {
 DockPanel editorPage;
 Func<bool> editorDiscard;
 static void KeepExtra(Dictionary<string,object> next,Dictionary<string,object> old){
  foreach(var pair in old){
   object value;
   if(!next.TryGetValue(pair.Key,out value)){next[pair.Key]=pair.Value;continue;}
   if(pair.Key=="columns"||pair.Key=="options")continue;
   var d=value as Dictionary<string,object>;var prior=pair.Value as Dictionary<string,object>;
   if(d!=null&&prior!=null)KeepExtra(d,prior);
  }
 }
 void SaveProfiles(List<LR.Profile> profiles){
  var js=new JavaScriptSerializer();
  var old=File.Exists(CatalogFile())?LR.Read<Dictionary<string,object>[]>(CatalogFile()):new Dictionary<string,object>[0];
  var all=new List<Dictionary<string,object>>();
  foreach(var p in profiles){
   var next=js.Deserialize<Dictionary<string,object>>(js.Serialize(p));
   Func<Dictionary<string,object>,string> id=d=>d.ContainsKey("skill_id")?(string)d["skill_id"]:null;
   var prior=old.FirstOrDefault(d=>id(d)==p.skill_id);
   if(prior==null&&p.definitions==null&&File.Exists(SkillSettings()))prior=LR.Read<Dictionary<string,object>>(SkillSettings());
   if(prior!=null){
    KeepExtra(next,prior);
    if(p.definitions!=null&&prior.ContainsKey("definitions")){
     var defs=(IEnumerable)next["definitions"];var previous=(IEnumerable)prior["definitions"];
     foreach(Dictionary<string,object> d in defs){
      var match=previous.Cast<Dictionary<string,object>>().FirstOrDefault(v=>Equals(v["role"],d["role"]));
      if(match!=null)KeepExtra(d,match);
     }
    }
   }
   all.Add(next);
  }
  LR.Save(CatalogFile(),all);
 }
 static Button EditorButton(Panel panel,string text,Action action){
  var b=new Button{Content=text};
  var icons=new Dictionary<string,string>{{"追加","Add"},{"削除","Delete"},{"一括保存","Save"},{"検証","Check"},{"実行ファイルを選択","Folder"},{"テスト実行","Play"}};
  string icon;if(icons.TryGetValue(text,out icon)){
   var line=new StackPanel{Orientation=Orientation.Horizontal};var mark=new System.Windows.Shapes.Path{Width=15,Height=15,Stretch=Stretch.Uniform,StrokeThickness=1.6,Margin=new Thickness(0,0,5,0),VerticalAlignment=VerticalAlignment.Center};
   mark.SetResourceReference(System.Windows.Shapes.Path.DataProperty,"SkillIcon"+icon);mark.SetBinding(System.Windows.Shapes.Path.StrokeProperty,new Binding("Foreground"){Source=b});
   line.Children.Add(mark);line.Children.Add(new TextBlock{Text=text});b.Content=line;
  }
  System.Windows.Automation.AutomationProperties.SetName(b,text);b.Click+=(s,e)=>action();panel.Children.Add(b);return b;
 }
 void OpenSkillCatalog(){
  var host=At<Border>("SkillSettingsPage");
  if(editorPage!=null){
   if(host.Visibility!=Visibility.Visible){ShowWorkspace();At<Grid>("Workspace").Visibility=Visibility.Collapsed;host.Child=editorPage;host.Visibility=Visibility.Visible;}
   return;
  }
  LoadSkillCatalog();
  var rows=new ObservableCollection<CatalogRow>(RegisteredSkills().Select(CatalogDraft));
  var js=new JavaScriptSerializer();string baseline=js.Serialize(rows),revision=CatalogRevision();
  var layout=new DockPanel{Margin=new Thickness(8),LastChildFill=true};
  var footerBar=new DockPanel{LastChildFill=false,Margin=new Thickness(0,10,0,0)};
  var footer=new WrapPanel();var primary=new WrapPanel();DockPanel.SetDock(primary,Dock.Right);footerBar.Children.Add(primary);footerBar.Children.Add(footer);
  var footerFrame=new Border{BorderThickness=new Thickness(0,1,0,0),Child=footerBar,Margin=new Thickness(0,8,0,0)};
  footerFrame.SetResourceReference(Border.BorderBrushProperty,"Separator");DockPanel.SetDock(footerFrame,Dock.Bottom);layout.Children.Add(footerFrame);
  var feedback=new TextBlock{Margin=new Thickness(4),TextWrapping=TextWrapping.Wrap};
  DockPanel.SetDock(feedback,Dock.Bottom);layout.Children.Add(feedback);
  var left=new DockPanel{Width=206,Margin=new Thickness(0,0,16,0)};DockPanel.SetDock(left,Dock.Left);layout.Children.Add(left);
  var search=new TextBox{ToolTip="スキル名で検索",Margin=new Thickness(0,4,0,6)};
  System.Windows.Automation.AutomationProperties.SetName(search,"スキル名で検索");
  var heading=new TextBlock{Text="登録スキル",FontWeight=FontWeights.Bold};DockPanel.SetDock(heading,Dock.Top);left.Children.Add(heading);
  DockPanel.SetDock(search,Dock.Top);left.Children.Add(search);
  var buttons=new WrapPanel();DockPanel.SetDock(buttons,Dock.Bottom);left.Children.Add(buttons);
  var list=new ListBox{DisplayMemberPath="Name",ItemsSource=rows};left.Children.Add(list);
  var itemStyle=new Style(typeof(ListBoxItem));itemStyle.Setters.Add(new Setter(Control.PaddingProperty,new Thickness(8)));
  var selected=new Trigger{Property=ListBoxItem.IsSelectedProperty,Value=true};selected.Setters.Add(new Setter(Control.BackgroundProperty,window.FindResource("SkillSelectedBrush")));selected.Setters.Add(new Setter(Control.ForegroundProperty,window.FindResource("SkillAccentTextBrush")));itemStyle.Triggers.Add(selected);list.ItemContainerStyle=itemStyle;
  search.TextChanged+=(s,e)=>{list.Items.Filter=x=>(((CatalogRow)x).Name??"").IndexOf(search.Text,StringComparison.OrdinalIgnoreCase)>=0;};
  var detail=new DockPanel();layout.Children.Add(detail);
  var skillTitle=new TextBlock{Style=(Style)window.FindResource("SectionHeading"),VerticalAlignment=VerticalAlignment.Center};
  var detailHeader=new DockPanel{Margin=new Thickness(0,0,0,8)};var verifyTools=new WrapPanel();DockPanel.SetDock(verifyTools,Dock.Right);detailHeader.Children.Add(verifyTools);detailHeader.Children.Add(skillTitle);
  DockPanel.SetDock(detailHeader,Dock.Top);detail.Children.Add(detailHeader);
  var tabs=new TabControl{Style=(Style)window.FindResource("SkillDetailTabs")};detail.Children.Add(tabs);
  CatalogRow active=null;DataGrid grid=null;
  Action commit=()=>{if(grid!=null)CommitGrid(grid);};
  var basic=new StackPanel();
  var compact=new Grid();compact.ColumnDefinitions.Add(new ColumnDefinition());compact.ColumnDefinitions.Add(new ColumnDefinition());
  Func<Panel,string,StackPanel> group=(parent,label)=>{
   var box=new StackPanel{Margin=new Thickness(0,0,0,10)};
   box.Children.Add(new TextBlock{Text=label,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,0,0,4)});
   parent.Children.Add(box);return box;
  };
  Func<UIElement,Border> card=child=>new Border{Style=(Style)window.FindResource("card"),Child=child};
  var inputs=CatalogGrid();inputs.Style=(Style)window.FindResource("SkillDetailGrid");TextColumn(inputs,"入力ID","Role");TextColumn(inputs,"表示名","Label");TextColumn(inputs,"ファイル名","File");inputs.Columns.Add(new DataGridCheckBoxColumn{Header="任意",Binding=new Binding("Optional")});
  var inputPage=new DockPanel();var inputTools=new WrapPanel();DockPanel.SetDock(inputTools,Dock.Bottom);inputPage.Children.Add(inputTools);inputPage.Children.Add(inputs);
  foreach(var label in new[]{"基本設定","入力ファイル","列マッピング","詳細設定"})tabs.Items.Add(new TabItem{Header=label});
  ((TabItem)tabs.Items[0]).Content=new ScrollViewer{Content=card(basic),VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
  ((TabItem)tabs.Items[1]).Content=card(inputPage);
  Action<string,string,bool,bool> field=(label,key,locked,multi)=>{
   var box=group(key=="Seconds"?(Panel)compact:basic,label);var line=new DockPanel();box.Children.Add(line);
   var b=new TextBox{DataContext=active,IsReadOnly=locked,AcceptsReturn=multi,MinHeight=multi?58:28,TextWrapping=multi?TextWrapping.Wrap:TextWrapping.NoWrap,VerticalContentAlignment=multi?VerticalAlignment.Top:VerticalAlignment.Center,Padding=new Thickness(8,5,8,5)};
   b.SetBinding(TextBox.TextProperty,new Binding(key){Mode=locked?BindingMode.OneWay:BindingMode.TwoWay,UpdateSourceTrigger=UpdateSourceTrigger.PropertyChanged});System.Windows.Automation.AutomationProperties.SetName(b,label);b.SetBinding(FrameworkElement.ToolTipProperty,new Binding("Text"){Source=b});
   if(key=="Name")b.LostKeyboardFocus+=(s,e)=>{if(active!=null)skillTitle.Text=active.Name;list.Items.Refresh();};
   if(key=="Exe"){
    var browse=EditorButton(line,"参照…",()=>{var p=new Microsoft.Win32.OpenFileDialog{Filter="実行ファイル|*.exe"};if(p.ShowDialog(window)==true)b.SetCurrentValue(TextBox.TextProperty,p.FileName);});
    DockPanel.SetDock(browse,Dock.Right);
   }
   line.Children.Add(b);
  };
  Action<DataGrid,Func<object,string,bool>> paste=(g,allowed)=>{g.PreviewKeyDown+=(s,e)=>{
   if(e.Key!=Key.V||Keyboard.Modifiers!=ModifierKeys.Control||e.OriginalSource is TextBox)return;
   e.Handled=true;try{PasteCatalogCells(g,allowed,Clipboard.GetText());}catch(Exception ex){feedback.Text=ex.Message;}
  };};
  paste(inputs,(i,key)=>active!=null&&!active.Builtin&&(key!="Role"||!active.Fields.Any(f=>f.Role==((InputRow)i).Role)));
  EditorButton(inputTools,"入力を追加",()=>{if(active==null||active.Builtin)return;commit();var r=new InputRow();active.Inputs.Add(r);inputs.SelectedItem=r;inputs.ScrollIntoView(r);});
  EditorButton(inputTools,"入力を削除",()=>{
   var r=inputs.SelectedItem as InputRow;if(active==null||active.Builtin||r==null)return;
   commit();if(active.Fields.Any(f=>f.Role==r.Role)){feedback.Text="列マッピング・詳細設定に参照があります。先に該当行を削除してください。";return;}active.Inputs.Remove(r);
  });
  inputs.CanUserDeleteRows=false;
  inputs.CellEditEnding+=(s,e)=>{
   if(active==null||e.EditAction!=DataGridEditAction.Commit||e.Column!=inputs.Columns[0])return;
   var r=(InputRow)e.Row.Item;var box=e.EditingElement as TextBox;if(box==null)return;
   string name=box.Text.Trim();if(active.Inputs.Any(i=>i!=r&&i.Role==name)){e.Cancel=true;feedback.Text="入力IDが重複しています";return;}
   foreach(var f in active.Fields.Where(x=>x.Role==r.Role))f.Role=name;box.Text=name;
  };
  ((DataGridBoundColumn)inputs.Columns[0]).Binding=new Binding("Role"){UpdateSourceTrigger=UpdateSourceTrigger.Explicit};
  inputs.CellEditEnding+=(s,e)=>{if(!e.Cancel&&e.EditAction==DataGridEditAction.Commit&&e.Column==inputs.Columns[0])((TextBox)e.EditingElement).GetBindingExpression(TextBox.TextProperty).UpdateSource();};
  Action rebuild=null;
  rebuild=()=>{
   basic.Children.Clear();compact.Children.Clear();grid=null;inputs.ItemsSource=active==null?null:active.Inputs;
   bool editable=active!=null&&!active.Builtin;
   inputTools.IsEnabled=editable;inputs.IsReadOnly=!editable;inputs.CanUserAddRows=editable;
   foreach(int idx in new[]{2,3})((TabItem)tabs.Items[idx]).Content=null;
   skillTitle.Text=active==null?"スキルを選択してください":active.Name;if(active==null)return;
   field("スキル名","Name",!editable,false);field("実行ファイル（.exe）","Exe",false,false);
   basic.Children.Add(compact);field("タイムアウト（秒）","Seconds",false,false);
   var output=group(compact,"成果物形式");Grid.SetColumn(output,1);output.Margin=new Thickness(12,0,0,10);
   var format=new ComboBox{DataContext=active,MinHeight=30,ItemsSource=new[]{"xlsx","pdf","csv","txt"},IsEnabled=editable};format.SetBinding(ComboBox.SelectedItemProperty,new Binding("Output"){Mode=BindingMode.TwoWay});output.Children.Add(format);
   field("自動選択する依頼文（1行に1件）","Phrases",!editable,true);   if(tabs.SelectedIndex==1){grid=inputs;return;}if(tabs.SelectedIndex<2)return;
   string kind=tabs.SelectedIndex==2?"列":"設定";
   var pane=new DockPanel();var roles=new ComboBox{ItemsSource=active.Inputs.Select(i=>i.Role).Concat(active.Fields.Select(f=>f.Role)).Where(v=>!String.IsNullOrWhiteSpace(v)).Distinct().ToArray(),Margin=new Thickness(6,0,8,0),MinWidth=96};
   var tools=new WrapPanel{Margin=new Thickness(0,0,0,6)};DockPanel.SetDock(tools,Dock.Top);pane.Children.Add(tools);tools.Children.Add(new TextBlock{Text="入力ID",VerticalAlignment=VerticalAlignment.Center});tools.Children.Add(roles);
   var actions=new WrapPanel();tools.Children.Add(actions);
   var details=CatalogGrid();details.Style=(Style)window.FindResource("SkillDetailGrid");grid=details;pane.Children.Add(details);TextColumn(details,"項目キー","Key");TextColumn(details,kind=="列"?"列名":"設定値","Value");
   details.Columns[0].IsReadOnly=!editable;details.CanUserAddRows=editable;details.CanUserDeleteRows=editable;
   paste(details,(i,key)=>editable||key=="Value");
   ObservableCollection<FieldRow> visible=null;
   roles.SelectionChanged+=(sender,args)=>{
    CommitGrid(details);string role=roles.SelectedItem as string;
    var owner=active;visible=new ObservableCollection<FieldRow>(owner.Fields.Where(f=>f.Role==role&&f.Kind==kind));
    visible.CollectionChanged+=(s,e)=>{
     if(e.OldItems!=null)foreach(FieldRow f in e.OldItems)owner.Fields.Remove(f);
     if(e.NewItems!=null)foreach(FieldRow f in e.NewItems){f.Role=role;f.Kind=kind;owner.Fields.Add(f);}
    };details.ItemsSource=visible;
   };
   EditorButton(actions,"行を追加",()=>{if(visible!=null){CommitGrid(details);var f=new FieldRow();visible.Add(f);details.SelectedItem=f;details.ScrollIntoView(f);}});
   EditorButton(actions,"行を削除",()=>{var f=details.SelectedItem as FieldRow;if(f!=null){CommitGrid(details);visible.Remove(f);}});
   actions.IsEnabled=editable&&roles.Items.Count>0;details.IsEnabled=roles.Items.Count>0;
   ((TabItem)tabs.SelectedItem).Content=card(pane);if(roles.Items.Count>0)roles.SelectedIndex=0;
  };
  list.SelectionChanged+=(s,e)=>{commit();active=list.SelectedItem as CatalogRow;rebuild();};
  tabs.SelectionChanged+=(s,e)=>{if(e.OriginalSource==tabs){commit();rebuild();}};
  EditorButton(buttons,"追加",()=>{commit();search.Clear();var row=new CatalogRow{Name="新規スキル"};rows.Add(row);list.SelectedItem=row;tabs.SelectedIndex=0;});
  EditorButton(buttons,"削除",()=>{if(active==null||active.Builtin)return;commit();rows.Remove(active);if(list.SelectedIndex<0&&list.Items.Count>0)list.SelectedIndex=0;});
  Func<List<LR.Profile>> validate=()=>{
   commit();var profiles=new List<LR.Profile>();var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   foreach(var row in rows){
    int tab=0;object bad=null;
    try{
     if(!names.Add((row.Name??"").Trim()))throw new IOException("スキル名が重複しています");
     if(!File.Exists(row.Exe)||!String.Equals(Path.GetExtension(row.Exe),".exe",StringComparison.OrdinalIgnoreCase))throw new IOException("実行ファイルを確認してください");
     int seconds;if(!Int32.TryParse(row.Seconds,out seconds)||seconds<1||seconds>86400)throw new IOException("タイムアウトは1～86400秒の整数で入力してください");
     if(String.IsNullOrWhiteSpace(row.Name)||!new[]{"xlsx","pdf","csv","txt"}.Contains(row.Output))throw new IOException("スキル名と出力形式を確認してください");
     tab=1;if(row.Inputs.Count==0||row.Inputs.All(i=>i.Optional))throw new IOException("必須入力を1件以上登録してください");
     var filenames=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
     var ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
     foreach(var i in row.Inputs){tab=1;bad=i;if(String.IsNullOrWhiteSpace(i.Role)||!ids.Add(i.Role.Trim())||String.IsNullOrWhiteSpace(i.Label)||String.IsNullOrWhiteSpace(i.File)||(!row.Builtin&&(!filenames.Add(i.File)||Path.GetFileName(i.File)!=i.File||String.IsNullOrEmpty(Path.GetExtension(i.File)))))throw new IOException("入力ID・表示名・ファイル名を確認してください");}
     foreach(var f in row.Fields){tab=f.Kind=="列"?2:3;bad=f;if(!row.Inputs.Any(i=>i.Role==f.Role)||String.IsNullOrWhiteSpace(f.Key)||((!row.Builtin||f.Kind=="列")&&String.IsNullOrWhiteSpace(f.Value))||row.Fields.Count(x=>x.Role==f.Role&&x.Kind==f.Kind&&x.Key==f.Key)>1)throw new IOException("参照先または項目キーを確認してください");}
     tab=0;bad=null;profiles.Add(BuildCatalogProfile(row));
    }catch(Exception ex){
     search.Clear();list.SelectedItem=row;tabs.SelectedIndex=tab;
     if(bad is FieldRow){var dp=(DockPanel)((Border)((TabItem)tabs.SelectedItem).Content).Child;dp.Children.OfType<WrapPanel>().First().Children.OfType<ComboBox>().First().SelectedItem=((FieldRow)bad).Role;}
     if(grid!=null&&bad!=null){grid.SelectedItem=bad;grid.ScrollIntoView(bad);grid.Focus();}
     throw new IOException(row.Name+"　"+ex.Message);
    }
   }return profiles;
  };
  EditorButton(verifyTools,"検証",()=>{try{validate();feedback.Text="全スキルの設定を確認しました。";}catch(Exception ex){feedback.Text=ex.Message;}});
  EditorButton(primary,"キャンセル",CloseSkillSettingsPage);
  var save=EditorButton(primary,"一括保存",()=>{try{
   var profiles=validate();if(CatalogRevision()!=revision)throw new IOException("共通設定が更新されています。開き直してください");
   SaveProfiles(profiles);skillProfile=profiles.SingleOrDefault(p=>p.definitions==null);customSkills=profiles.Where(p=>p.definitions!=null).ToArray();
   baseline=js.Serialize(rows);editorDiscard=null;CloseSkillSettingsPage();skillError=null;PaintTaskSkill(true);reconcileWake.Set();
  }catch(Exception ex){feedback.Text=ex.Message;}});
  save.Style=(Style)window.FindResource("PrimaryAction");

  EditorButton(footer,"投入フォルダー設定",()=>ConfigureReconciliation());
  EditorButton(footer,"表で一括編集",()=>{
   commit();if(js.Serialize(rows)!=baseline){feedback.Text="表で一括編集する前に、編集中の設定を保存してください。";return;}
   editorDiscard=null;CloseSkillSettingsPage();OpenBulkSkillCatalog();
  });
  EditorButton(footer,"テスト実行",()=>{try{commit();if(active!=null)TestCatalogSkill(BuildCatalogProfile(active),feedback);}catch(Exception ex){feedback.Text=ex.Message;}});
  layout.SetValue(TextBlock.FontSizeProperty,14.0);tabs.SelectedIndex=0;if(rows.Count>0)list.SelectedIndex=0;
  ShowSkillSettingsPage("共通スキル設定",layout);editorPage=(DockPanel)host.Child;
  editorDiscard=()=>{commit();return js.Serialize(rows)==baseline||MessageBox.Show(window,"編集した設定を破棄しますか？","共通スキル設定",MessageBoxButton.YesNo)==MessageBoxResult.Yes;};
 }
 async void TestCatalogSkill(LR.Profile original,TextBlock feedback){
  try{
   var select=new Microsoft.Win32.OpenFileDialog{Title="テスト用入力を選択",Multiselect=true,Filter="入力ファイル|*.*"};
   if(select.ShowDialog(window)!=true)return;
   var files=select.FileNames;var names=files.Select(Path.GetFileName).ToArray();
   var cmp=StringComparer.OrdinalIgnoreCase;
   if(names.Distinct(cmp).Count()!=names.Length)throw new IOException("同名ファイルが複数あります");
   if(original.definitions!=null){
    if(original.definitions.Any(d=>!d.optional&&!names.Contains(d.filename,cmp))||
       names.Any(n=>!original.definitions.Any(d=>cmp.Equals(d.filename,n))))throw new IOException("定義した入力ファイルを選択してください");
   }else{
    var allowed=new[]{"ledger.csv","ledger.xlsx","stocktake.csv","stocktake.xlsx","conditions.json"};
    if(names.Any(n=>!allowed.Contains(n,cmp))||LR.Roles.Any(r=>names.Count(n=>cmp.Equals(Path.GetFileNameWithoutExtension(n),r))!=1))throw new IOException("台帳と棚卸の入力を各1点選択してください");
   }
   string root=Path.Combine(Path.GetTempPath(),"KAGARI-skill-tests",Guid.NewGuid().ToString("N"));
   if(MessageBox.Show(window,String.Join("\n",files)+"\n\n実行ファイル　"+original.processor+"\nテスト出力先　"+root,"テスト実行を開始しますか？",MessageBoxButton.OKCancel)!=MessageBoxResult.OK)return;
   var js=new JavaScriptSerializer();var p=js.Deserialize<LR.Profile>(js.Serialize(original));p.root=root;
   Directory.CreateDirectory(root);LR.Prepare(p);
   if(original.processor_version!=p.processor_version)throw new IOException("実行ファイルの版が変わりました。設定を確認してください");
   var key=Guid.NewGuid().ToString("N");var job=LR.Bind(p,key);
   foreach(var file in files)File.Copy(file,Path.Combine(LR.TaskInbox(p,key),Path.GetFileName(file)));
   var panel=new StackPanel{Margin=new Thickness(16)};var status=new TextBlock{Text="テスト実行中　"+root,TextWrapping=TextWrapping.Wrap};panel.Children.Add(status);
   var cancel=new System.Threading.CancellationTokenSource();var token=cancel.Token;
   var stop=EditorButton(panel,"テストを中止",()=>cancel.Cancel());ShowSkillSettingsPage("テスト実行",panel);
   try{
    string report=await System.Threading.Tasks.Task.Run(()=>{
     var engine=new LR();engine.Scan(p,false,()=>token.IsCancellationRequested,true);
     token.WaitHandle.WaitOne(2100);token.ThrowIfCancellationRequested();engine.Scan(p,false,()=>token.IsCancellationRequested,true);
     token.ThrowIfCancellationRequested();var latest=LR.List(p).Single(j=>j.job_id==job.job_id);
     if(latest.state!="結果あり"&&latest.state!="要確認")throw new IOException(latest.state+"　"+latest.message);
     return LR.Report(p,latest);
    });
    status.Text="テスト完了　"+report;
    EditorButton(panel,"成果物の場所を開く",()=>System.Diagnostics.Process.Start("explorer.exe","/select,\""+report+"\""));
   }catch(OperationCanceledException){status.Text="テストを中止しました";}catch(Exception ex){status.Text=ex.Message;}
   finally{stop.IsEnabled=false;cancel.Dispose();}
  }catch(Exception ex){feedback.Text=ex.Message;}
 }
}
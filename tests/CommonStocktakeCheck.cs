using System;
using System.IO;
using System.Collections;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using System.Xml.Linq;

// Invoke the shipping WPF handlers and native workspace bridge in an isolated store.
class CommonStocktakeCheck {
 static BindingFlags flags=BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.Static;
 static Type desktop;
 static object ui;
 static Window window;
 static IntPtr core;
 static void Call(string name,params object[] args){desktop.GetMethod(name,flags).Invoke(ui,args);}
 static T Control<T>(string name) where T:class{return window.FindName(name) as T;}
 static void Check(bool ok,string message){if(!ok)throw new Exception(message);Console.WriteLine("PASS "+message);}
 static void Click(string name){Control<Button>(name).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));}
 static XElement Native(int action,int index,string text){
  return XElement.Parse(Marshal.PtrToStringUni((IntPtr)desktop.GetMethod("kagari_action",flags).Invoke(null,new object[]{core,action,index,text})));
 }
 static void SelectProject(int i){
  var data=Native(701,i,"");desktop.GetField("data",flags).SetValue(ui,data);Call("PaintTaskSkill",true);
 }
 static void Wait(Func<bool> ready){
  var until=DateTime.UtcNow.AddSeconds(80);
  while(!ready()){if(DateTime.UtcNow>until)throw new TimeoutException(Control<TextBlock>("TaskSkillStatus").Text);
   Dispatcher.CurrentDispatcher.Invoke(DispatcherPriority.Background,new Action(()=>{}));Thread.Sleep(80);}
 }
 [STAThread]static int Main(string[] args){
  try{if(args.Length==4&&args[0]=="--request"){Fixture(args);return 0;}Run(args);return 0;}catch(Exception e){Console.Error.WriteLine(e.GetBaseException());return 1;}
 }
 static void Fixture(string[] args){
  var serializer=new JavaScriptSerializer();var req=serializer.Deserialize<Dictionary<string,object>>(File.ReadAllText(args[1]));
  var inputs=(Dictionary<string,object>)req["inputs"];var input=(Dictionary<string,object>)inputs["source"];
  var cols=(Dictionary<string,object>)input["columns"];var options=(Dictionary<string,object>)input["options"];
  if((int)req["schema_version"]!=2||inputs.Count!=1||(string)cols["amount"]!="支払金額"||(string)options["currency"]!="JPY")throw new Exception("mapping mismatch");
  string file=Path.Combine(args[3],(string)req["output"]);string text=File.ReadAllText(Path.Combine(Path.GetDirectoryName(args[1]),"input",(string)input["file"]));File.WriteAllText(file,text);
  string hash;using(var sha=System.Security.Cryptography.SHA256.Create())hash=BitConverter.ToString(sha.ComputeHash(File.ReadAllBytes(file))).Replace("-","").ToLowerInvariant();
  File.WriteAllText(Path.Combine(args[3],"result.json"),serializer.Serialize(new {schema_version=2,job_id=req["job_id"],attempt=req["attempt"],input_hashes=req["input_hashes"],outcome="completed",report=new {path=Path.GetFileName(file),sha256=hash}}));
 }
 static void AddRow(DataGrid grid,params object[] values){
  var list=(IList)grid.ItemsSource;var row=Activator.CreateInstance(list.GetType().GetGenericArguments()[0]);
  for(int i=0;i<values.Length;i+=2)row.GetType().GetProperty((string)values[i]).SetValue(row,values[i+1],null);list.Add(row);
 }
 static void RegisterSkills(string root){
  window.Dispatcher.BeginInvoke(new Action(()=>{
   var dialog=Application.Current.Windows.Cast<Window>().Single(w=>w.Title=="共通スキル設定");
   var layout=(Grid)dialog.Content;var grids=layout.Children.OfType<DataGrid>().ToArray();var master=grids[0];
   var save=layout.Children.OfType<DockPanel>().Single().Children.OfType<Button>().Single(b=>Equals(b.Content,"一括保存"));
   var source=(IList)master.ItemsSource;
   for(int i=0;i<2;i++){
    AddRow(master,"Name",i==0?"支払集計":"予算集計","Exe",Assembly.GetExecutingAssembly().Location,"Phrases",i==0?"支払明細を集計する":"予算集計を行う","Output","txt");
    var row=source[source.Count-1];master.SelectedItem=row;master.CurrentCell=new DataGridCellInfo(row,master.Columns[0]);
    AddRow(grids[1],"Role","source","Label","支払明細","File","支払.csv","Optional",false);
    AddRow(grids[1],"Role","note","Label","備考","File","note.txt","Optional",true);
    AddRow(grids[2],"Role","source","Kind","列","Key","amount","Value","支払金額");
    AddRow(grids[2],"Role","source","Kind","設定","Key","currency","Value","JPY");
   }
   master.SelectedItem=source[0];master.CurrentCell=new DataGridCellInfo(source[0],master.Columns[0]);
   var builtinFields=(IList)grids[2].ItemsSource;var unit=builtinFields.Cast<object>().First(x=>Equals(x.GetType().GetProperty("Key").GetValue(x,null),"unit"));
   unit.GetType().GetProperty("Value").SetValue(unit,"ケース",null);
   var invalid=source[2];var prop=invalid.GetType().GetProperty("Name");prop.SetValue(invalid,"支払集計",null);
   save.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
   var file=Path.Combine(Path.GetDirectoryName(root),"catalog.json");
   Check(!File.Exists(file)&&dialog.IsVisible,"invalid batch leaves catalog untouched");
   prop.SetValue(invalid,"予算集計",null);
   master.CurrentCell=new DataGridCellInfo(source[1],master.Columns[3]);
   desktop.GetMethod("PasteCatalogCells",flags).Invoke(null,new object[]{master,new Func<object,string,bool>((r,k)=>true),"310\ttxt\r\n320\ttxt"});
   Check(Equals(source[1].GetType().GetProperty("Seconds").GetValue(source[1],null),"310")&&Equals(source[2].GetType().GetProperty("Seconds").GetValue(source[2],null),"320"),"spreadsheet rectangle updates two draft rows");
   save.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
   Check(File.Exists(file)&&File.ReadAllText(file).Contains("ケース"),"single save includes builtin fields and both added skills");
  }));Call("OpenSkillCatalog");
 }
 static void Run(string[] args){
  string dir=Path.Combine(Path.GetTempPath(),"KagariCommonSkill-"+Guid.NewGuid().ToString("N"));
  Environment.SetEnvironmentVariable("LOCALAPPDATA",dir);
  string store=Directory.CreateDirectory(Path.Combine(dir,"RustAIWorkspace")).FullName;
  string[] ids=Enumerable.Range(0,5).Select(i=>Guid.NewGuid().ToString("N")).ToArray();
  string[] titles={"本倉庫の台帳と棚卸実績を照合する","月末の作業","棚卸結果を説明する","支払明細を集計する","支払明細を集計する・予算集計を行う"};
  var state=new System.Text.StringBuilder();
  for(int i=0;i<ids.Length;i++){
   string project=Directory.CreateDirectory(Path.Combine(dir,"project"+i)).FullName;
   state.AppendLine("P\t"+project);
   var row=Enumerable.Repeat("",22).ToArray();row[0]="T";row[1]=project;row[2]=titles[i];row[3]=row[4]=row[11]="0";
   row[16]=i==1?"台帳と棚卸実績を照合する":"";row[20]=ids[i];state.AppendLine(String.Join("\t",row));
  }
  File.WriteAllText(Path.Combine(store,"workspace.tsv"),state.ToString());
  var assembly=Assembly.LoadFile(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"KAGARI.exe"));
  desktop=assembly.GetType("Desktop");
  ui=FormatterServices.GetUninitializedObject(desktop);
  using(var s=assembly.GetManifestResourceStream("KAGARI.Main.xaml"))window=(Window)System.Windows.Markup.XamlReader.Load(s);
  desktop.GetField("window",flags).SetValue(ui,window);
  desktop.GetField("reconciliationSettings",flags).SetValue(ui,Path.Combine(store,"local-reconciliation.json"));
  desktop.GetField("reconcileWake",flags).SetValue(ui,new AutoResetEvent(false));
  desktop.GetField("reconcileGate",flags).SetValue(ui,new object());
  var catalog=desktop.GetField("customSkills",flags);catalog.SetValue(ui,Array.CreateInstance(catalog.FieldType.GetElementType(),0));
  var cache=desktop.GetField("skillJobs",flags);cache.SetValue(ui,Activator.CreateInstance(cache.FieldType));
  core=(IntPtr)desktop.GetMethod("kagari_open",flags).Invoke(null,new object[]{IntPtr.Zero});
  if(core==IntPtr.Zero)throw new Exception("isolated native store failed to load");
  desktop.GetField("core",flags).SetValue(ui,core);
  try{
   new Application{ShutdownMode=ShutdownMode.OnExplicitShutdown};window.Show();SelectProject(0);Call("StartReconciliation");
   string root=Path.Combine(store,"skills","stocktake");Func<int,string> inbox=i=>Path.Combine(root,"inbox",ids[i]);
   Check(Directory.Exists(inbox(0)),"implicit title binding");
   SelectProject(1);Check(Directory.Exists(inbox(1)),"implicit action binding in second project");
   window.Dispatcher.BeginInvoke(new Action(()=>{
    var dialog=Application.Current.Windows.Cast<Window>().Single(w=>w.Title=="このタスクの列設定");
    var panel=(StackPanel)((ScrollViewer)dialog.Content).Content;
    panel.Children.OfType<TextBox>().First().Text="台帳コード";
    panel.Children.OfType<Button>().Single(b=>Equals(b.Content,"設定を保存")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
   }));
   Click("InputTab");
   Check(Control<ScrollViewer>("InputPage").Visibility==Visibility.Visible && Control<DockPanel>("DocumentPage").Visibility==Visibility.Collapsed &&
         Control<TextBlock>("InputFiles").Text.Contains(ids[1]) && Control<TextBlock>("InputFiles").Text.Contains("未配置"),"input tab shows selected task folder and missing files");
   Click("SkillColumns");
   Check(File.ReadAllText(Path.Combine(root,"jobs",ids[1],"state.json")).Contains("台帳コード") && !File.ReadAllText(Path.Combine(root,"profile.json")).Contains("台帳コード") && !File.ReadAllText(Path.Combine(root,"jobs",ids[0],"state.json")).Contains("台帳コード"),"per-task columns isolated from defaults and sibling");
   SelectProject(2);
   Check(Control<Button>("SkillInbox").Visibility==Visibility.Collapsed && !Control<TextBlock>("InputFiles").Text.Contains(ids[1]),"unbound task clears previous input");
   Click("SkillTab");
   Check(Control<ScrollViewer>("SkillPage").Visibility==Visibility.Visible && Control<ScrollViewer>("InputPage").Visibility==Visibility.Collapsed,"skill tab replaces input page");
   Check(!Directory.Exists(inbox(2))&&Control<Button>("SkillChoose").Visibility==Visibility.Visible,"ambiguous request stays a candidate");
   Click("SkillChoose");Check(Directory.Exists(inbox(2)),"explicit candidate selection");
   Click("InputTab");Check(Control<TextBlock>("InputFiles").Text.Contains(inbox(2)),"manual selection creates task-specific input");
   Call("ShowTaskResourceTab",new object[]{null});Check(Control<DockPanel>("DocumentPage").Visibility==Visibility.Visible,"document tabs restored");
   SelectProject(0);
   string cond="{\"as_of\":\"2026-11-27T09:00:00+09:00\",\"warehouse_scope\":\"A\",\"unit\":\"個\"}";
   File.WriteAllText(Path.Combine(inbox(0),"conditions.json"),"{\"ledger\":"+cond+",\"stocktake\":"+cond+"}");
   File.WriteAllText(Path.Combine(inbox(0),"ledger.csv"),"品番,数量\n00123,24\n");
   File.WriteAllText(Path.Combine(inbox(0),"stocktake.csv"),"商品コード,数量\n00123,20\n");
   Wait(()=>Control<Button>("SkillReport").Visibility==Visibility.Visible);
   Click("InputTab");Check(Control<TextBlock>("InputFiles").Text.Contains("台帳　ledger.csv")&&Control<TextBlock>("InputFiles").Text.Contains("棚卸　stocktake.csv"),"received filenames shown in input tab");
   string job=Path.Combine(root,"jobs",ids[0]);
   Check(File.Exists(Path.Combine(job,"attempts","1","report.xlsx"))&&Control<TextBlock>("TaskSkillStatus").Text.Contains("差異 1"),"real processor returns workbook and counts to original task");
   SelectProject(1);Check(Control<Button>("SkillReport").Visibility!=Visibility.Visible,"unrelated project cannot open first result");
   SelectProject(0);Check(Control<Button>("SkillReport").Visibility==Visibility.Visible,"return to same task restores result");
   for(int i=0;i<3;i++)Check(Native(745,i,"").Elements("task").Count()==1,"one native task in project "+i);
   Check(Directory.GetDirectories(Path.Combine(root,"jobs")).Length==3,"no duplicate bindings");
   RegisterSkills(root);
   Call("LoadSkillCatalog");SelectProject(4);
   Check(!Directory.Exists(inbox(4))&&Control<ComboBox>("SkillPicker").Items.Count==3,"multiple registered skills survive reload, ambiguous match awaits selection");
   SelectProject(3);Click("InputTab");
   Check(Control<TextBlock>("TaskSkillStatus").Text.Contains("支払集計")&&Control<TextBlock>("InputFiles").Text.Contains("note.txt"),"generic task binds and displays its input definitions");
   File.WriteAllText(Path.Combine(inbox(3),"支払.csv"),"支払金額\n1200");
   Wait(()=>Control<Button>("SkillReport").Visibility==Visibility.Visible);
   string generic=Path.Combine(root,"jobs",ids[3],"attempts","1","report.txt");
   Check(File.ReadAllText(generic).Contains("1200") && Equals(Control<Button>("SkillReport").Content,"成果物を開く"),"generic runner consumes named columns and settings, validates text artifact");
  }finally{Call("StopReconciliation");desktop.GetMethod("kagari_close",flags).Invoke(null,new object[]{core});}
 }
}

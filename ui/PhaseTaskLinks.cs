using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Xml.Linq;

internal sealed partial class Desktop {
 static readonly string[] RelationPhases={"Plan","Do","Check","Act"};
 static readonly string[] RelationNames={"計画","実行","チェック","改善"};
 static string Neighbor(string phase,bool previous){return RelationPhases[(Array.IndexOf(RelationPhases,phase)+(previous?3:1))%4];}
 static string RelationName(string phase){return RelationNames[Array.IndexOf(RelationPhases,phase)];}
 XElement PhaseLinkCall(int id,int index,string input){
  var result=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,id,index,input)));
  if(result.Name=="error")throw new InvalidOperationException(result.Value);
  return result;
 }
 XElement SavedPhaseLinks(){return core==IntPtr.Zero?new XElement("links"):PhaseLinkCall(780,0,"");}
 static string InlineLabel(string label){return (label??"").Replace('\r',' ').Replace('\n',' ').Trim();}
 void ChoosePhaseTask(string phase,bool previous,string view,string anchor,string run,string label,string source,string initialProject,Action refresh){
  try{
   var projects=DocumentRoots();if(projects.Length==0){MessageBox.Show(window,"先にプロジェクトを登録してください。");return;}
   string adjacent=Neighbor(phase,previous),caption=RelationName(adjacent)+"タスクを関連付け";
   var dialog=new Window{Owner=window,Title=caption,Width=540,Height=510,MinWidth=420,MinHeight=400,WindowStartupLocation=WindowStartupLocation.CenterOwner};
   var panel=new DockPanel{Margin=new Thickness(16)};dialog.Content=panel;
   var top=new StackPanel();DockPanel.SetDock(top,Dock.Top);panel.Children.Add(top);
   top.Children.Add(PlanLine((previous?"前フェーズ":"次フェーズ")+"（"+RelationName(adjacent)+"）　／　"+label,true));
   var project=new ComboBox{ItemsSource=projects,SelectedIndex=Math.Max(0,Array.FindIndex(projects,p=>DocComparer.Equals(p,initialProject)))};
   top.Children.Add(PlanLine("プロジェクト"));top.Children.Add(project);
   var query=new TextBox{MaxLength=240};AutomationProperties.SetName(query,"タスク名を検索または入力");
   top.Children.Add(PlanLine("タスク名を検索、または新しい名前を入力"));top.Children.Add(query);
   var footer=new StackPanel();DockPanel.SetDock(footer,Dock.Bottom);panel.Children.Add(footer);
   var message=PlanLine("");footer.Children.Add(message);
   var actions=new WrapPanel();footer.Children.Add(actions);
   var select=PhaseButton("選択して関連付け",ActionIcon.Accept,true);var create=PhaseButton("新規作成して関連付け",ActionIcon.Add);actions.Children.Add(select);actions.Children.Add(create);
   var list=new ListBox{Margin=new Thickness(0,8,0,6)};panel.Children.Add(list);
   XElement[] tasks=new XElement[0];string newId=Guid.NewGuid().ToString("N");
   Action filter=()=>{
    string term=query.Text.Trim();list.Items.Clear();
    foreach(var t in tasks.Where(t=>Value(t,"key")!=source && Value(t,"title").IndexOf(term,StringComparison.OrdinalIgnoreCase)>=0))
     list.Items.Add(new ListBoxItem{Content=Value(t,"title")+"　｜　"+states[(int)t.Attribute("state")],Tag=Value(t,"key")});
    if(list.Items.Count>0)list.SelectedIndex=0;
    select.IsEnabled=list.SelectedIndex>=0;create.IsEnabled=term.Length>0;
    message.Text=list.Items.Count==0?"一致するタスクがありません。":"";
   };
   Action reload=()=>{var batch=ReadDocumentTasks((string)project.SelectedItem);tasks=batch.Elements("task").ToArray();filter();if(batch.Name=="error"){message.Text=batch.Value;create.IsEnabled=false;}};
   project.SelectionChanged+=(s,e)=>reload();query.TextChanged+=(s,e)=>filter();reload();
   Action<bool> save=isNew=>{
    try{
     var item=list.SelectedItem as ListBoxItem;if(!isNew && item==null)return;
     string target=isNew?newId:(string)item.Tag,root=(string)project.SelectedItem;
     DateTime start=PeriodStart;
     if(phase=="Plan" && previous)start=PlanUnit==2?start.AddMonths(-1):start.AddDays(PlanUnit==1?-7:-1);
     if(phase=="Act" && !previous)start=PlanUnit==2?start.AddMonths(1):start.AddDays(PlanUnit==1?7:1);
     string targetView=adjacent=="Do"?"do/"+target:CyclePeriodFile(root,PlanUnit,start)+"/"+adjacent;
     string packet=String.Join("\n",new[]{"PL",target,source??"",view,anchor,run??"",InlineLabel(label),previous?"prev":"next",adjacent,targetView,root,query.Text.Trim()});
     if(!FlushProgress())return;
     PhaseLinkCall(781,isNew?1:0,packet);dialog.DialogResult=true;
    }catch(Exception ex){message.Text=ex.Message;}
   };
   select.Click+=(s,e)=>save(false);create.Click+=(s,e)=>save(true);
   if(dialog.ShowDialog()==true){Run(0);refresh();}
  }catch(Exception ex){MessageBox.Show(window,ex.Message,"タスクの関連付け");}
 }
 static string PointTaskKey(CyclePoint p){
  if(p==null)return "";
  if(!String.IsNullOrEmpty(p.TaskKey))return p.TaskKey;
  var parts=p.Id.Split('/');Guid key;
  return parts.Length>1 && Guid.TryParseExact(parts[1],"N",out key)?parts[1]:"";
 }
 static void AddCycleTaskLinks(List<CyclePoint> nodes,XElement links,string scope,string phase){
  foreach(var l in links.Elements("link")){
   bool outgoing=Value(l,"view")==scope;
   bool incoming=Value(l,"targetView")==scope;
   if(!outgoing && !incoming)continue;
   string anchorId=Value(l,"anchor"),target=Value(l,"target"),title=Value(l,"title"),direction=Value(l,"direction");
   var center=nodes.FirstOrDefault(n=>n.Id==(outgoing?anchorId:"task/"+target));
   if(center==null){
    center=new CyclePoint{Id=outgoing?anchorId:"task/"+target,Column=1,Role=RelationName(phase),Title=outgoing?Value(l,"label"):title,Body=outgoing?Value(l,"label"):title,TaskKey=outgoing?Value(l,"source"):target};nodes.Add(center);
   }
   bool left=outgoing?direction=="prev":direction=="next";
   string otherId=outgoing?"linked/"+direction+"/"+target:"from/"+Value(l,"view")+"/"+anchorId;
   var other=nodes.FirstOrDefault(n=>n.Id==otherId);
   if(other==null){
    string otherTitle=outgoing?title:Value(l,"label");
    other=new CyclePoint{Id=otherId,Column=left?0:3,Role=RelationName(Neighbor(phase,left))+"　手動関連",Title=otherTitle,Body=otherTitle,
     TaskKey=outgoing?target:Value(l,"source"),OriginView=outgoing?null:Value(l,"view"),OriginAnchor=anchorId};nodes.Add(other);
   }
   var parents=left?center.Parents:other.Parents;string from=left?other.Id:center.Id;if(!parents.Contains(from))parents.Add(from);
  }
 }
 static string ActivityAnchor(TreeViewItem item,out string run){
  var parts=new List<string>();run="";
  for(var n=item;n!=null;n=n.Parent as TreeViewItem){
   var e=n.Tag as ActivityEntry;if(e==null || e.MapKind=="manual" || e.MapKind=="task")break;
   if(!String.IsNullOrEmpty(e.RunKey)){run=e.RunKey;break;}
   parts.Insert(0,e.Title);
  }
  return run.Length==0 && parts.Count==0?"phase":run+"/"+Digest(Encoding.UTF8.GetBytes(String.Join("\n",parts)));
 }
 static IEnumerable<TreeViewItem> LoadedItems(ItemsControl parent){
  foreach(var n in parent.Items.OfType<TreeViewItem>()){
   if(!(n.Tag is ActivityEntry) || Entry(n).MapKind=="manual")continue;
   yield return n;foreach(var child in LoadedItems(n))yield return child;
  }
 }
 string ActivityPeriodScope(XElement task){return PeriodFile(PathName(Value(task,"project")))+"/"+ActivityPhase;}
 void RelateActivity(bool previous){
  var task=ProgressTask();if(task==null)return;string source=Value(task,"key");
  var item=displayedRequest==null?null:activitySelection;
  string run;string anchor=ActivityAnchor(item,out run);
  string label=item!=null && item.Tag is ActivityEntry && Entry(item).MapKind!="manual"?Entry(item).Title:Value(task,"title");
  string phase=ActivityPhase;
  ChoosePhaseTask(phase,previous,phase=="Do"?"do/"+source:ActivityPeriodScope(task),phase=="Do"?anchor:"task/"+source,run,label,source,PathName(Value(task,"project")),LoadActivityTree);
 }
 void AddActivityTaskLinks(TreeView tree,string source){
  var selected=ProgressTask();string phase=ActivityPhase;
  TreeViewItem taskRoot=null;
  Func<TreeViewItem> ensureRoot=()=>{
   if(taskRoot==null){
    taskRoot=ActivityItem(tree,RelationName(phase)+"タスク",Value(selected,"title"),Value(selected,"title"),"\uE8F1",Brushes.Teal);
    Entry(taskRoot).MapKind="task";taskRoot.IsExpanded=true;
   }
   return taskRoot;
  };
  var projectTasks=ReadDocumentTasks(PathName(Value(selected,"project"))).Elements("task").ToArray();
  var current=projectTasks.FirstOrDefault(t=>Value(t,"key")==source);
  foreach(var t in projectTasks.Where(t=>Value(t,"parent")==source || (current!=null && Value(current,"parent")==Value(t,"key")))){
   bool child=Value(t,"parent")==source;
   string title=Value(t,"title"),role=child?"子タスク":"親タスク";
   var n=ActivityItem(ensureRoot(),role,title,role+"　"+title+"\n"+states[(int)t.Attribute("state")],"\uE8F1",Brushes.Teal);
   Entry(n).MapKind=child?"child":"parent";
  }
  foreach(var link in SavedPhaseLinks().Elements("link")){
   Func<string,bool> matchesView=view=>phase=="Do"?view=="do/"+source:view.EndsWith("/"+phase,StringComparison.Ordinal);
   bool outgoing=Value(link,"source")==source && matchesView(Value(link,"view"));
   bool incoming=Value(link,"target")==source && matchesView(Value(link,"targetView"));
   if(!outgoing && !incoming)continue;
   string target=outgoing?Value(link,"target"):Value(link,"source"),direction=Value(link,"direction");
   bool left=outgoing?direction=="prev":direction=="next";
   var run=outgoing?tree.Items.OfType<TreeViewItem>().SelectMany(s=>s.Items.OfType<TreeViewItem>())
    .FirstOrDefault(n=>!String.IsNullOrEmpty(Entry(n).RunKey) && Entry(n).RunKey==Value(link,"run")):null;
   string label=outgoing?Value(link,"title"):Value(link,"label");
   TreeViewItem owner=run;
   if(outgoing && run!=null && Value(link,"anchor")!="phase"){
    var candidates=LoadedItems(run);
    foreach(var n in candidates){string key;if(ActivityAnchor(n,out key)==Value(link,"anchor")){owner=n;break;}}
   }
   var node=ActivityItem(owner??ensureRoot(),(left?"前フェーズ（":"次フェーズ（")+RelationName(Neighbor(ActivityPhase,left))+"）",label,
    "関連元　"+Value(link,"label")+"\n\n関連タスク　"+Value(link,"title"),"\uE71B",Brushes.Teal);
   var entry=Entry(node);entry.MapKind="manual";entry.TaskKey=target;entry.OriginView=incoming?Value(link,"view"):null;entry.OriginAnchor=Value(link,"anchor");
   if(target.Length>0){var menu=new ContextMenu();var open=new MenuItem{Header="タスクを開く"};menu.Items.Add(open);open.Click+=(s,e)=>OpenRelationTask(target);node.ContextMenu=menu;}
  }
 }
 void OpenRelationOrigin(string view,string anchor){
  if(String.IsNullOrEmpty(view))return;
  int split=view.LastIndexOf('/');if(split<0)return;
  var file=view.Substring(0,split);string phase=view.Substring(split+1);
  string stem=Path.GetFileNameWithoutExtension(file);int dash=stem.IndexOf('-');DateTime date;
  if(dash<0 || !DateTime.TryParseExact(stem.Substring(dash+1),"yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.None,out date))return;
  int unit=Array.IndexOf(new[]{"day","week","month"},stem.Substring(0,dash));if(unit<0)return;
  foreach(var project in DocumentRoots().Concat(new string[]{null})){
   if(!DocComparer.Equals(CyclePeriodFile(project,unit,date),file))continue;
   if(!FlushProgress())return;cycleProject=project;
   At<ComboBox>("PlanCadence").SelectedIndex=unit;At<DatePicker>("PlanAnchor").SelectedDate=date;
   OpenCycleDashboard(phase);cycleMapSelected=anchor;PaintCycleDashboard();return;
  }
 }
 void OpenRelationTask(string key){if(workspacePhase!=null)revealedPhaseTask=key;if(Run(746,0,key))OpenProgress();}
}

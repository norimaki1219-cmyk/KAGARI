using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Xml.Linq;

internal sealed partial class Desktop {
 readonly Dictionary<string,string> phaseNotes=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
 string cycleMapScope,cycleMapSelected;
 string AdjacentPeriod(int offset){
  var start=PlanUnit==2?PeriodStart.AddMonths(offset):PeriodStart.AddDays(offset*(PlanUnit==1?7:1));
  return CyclePeriodFile(cycleProject,PlanUnit,start);
 }
 static string PhaseFolder(string period){return Path.Combine(Path.GetDirectoryName(period),"proposals",Path.GetFileNameWithoutExtension(period));}
 sealed class CyclePoint{
  public string Id,Title,Role,Body,Period,TaskKey,OriginView,OriginAnchor;
  public int Column;
  public NodeActor Actor;
  public string ResultDir;
  public readonly List<string> Parents=new List<string>();
 }
 static string ProposalId(string phase,string period,XElement p){return phase+"/"+period+"/"+Value(p,"at");}
 static void ReadPhasePoints(List<CyclePoint> nodes,string period,string phase,int column,bool central){
  var periodKey=Path.GetFileNameWithoutExtension(period);
  foreach(var p in ReadProposalHistory(Path.Combine(PhaseFolder(period),phase+".xml")).Elements("proposal")){
   string id=ProposalId(phase,periodKey,p),body=(string)p.Element("text")??"";
   var proposal=new CyclePoint{Actor=NodeActor.Agent,Id=id,Period=periodKey,Column=column,Role=((string)p.Attribute("agent")??"Codex")+" の提案",Title=ActivitySummary(body,"提案"),Body=body};
   var note=(string)p.Element("instruction");if(!String.IsNullOrEmpty(note))proposal.Body+="\n\n追加入力　"+note;
   var sources=p.Element("sources");
   if(sources!=null){
    foreach(var source in sources.Elements("source"))proposal.Parents.Add(Value(source,"phase")+"/"+Value(source,"period")+"/"+Value(source,"at")+"/decision");
    foreach(var check in sources.Elements("check"))proposal.Parents.Add(Value(check,"id"));
    var work=sources.Element("work");
    if(work!=null && work.HasElements && central){
     var basis=new CyclePoint{Id=id+"/work",Column=0,Role="評価の根拠",Title="実行タスク "+work.Elements().Count()+" 件",
      Body=String.Join("\n",work.Elements().Select(t=>"- "+t.Value+"　"+Value(t,"state")))};
     nodes.Add(basis);proposal.Parents.Add(basis.Id);
    }
   }
   var d=p.Element("decision");
   if(central || d==null)nodes.Add(proposal);
   if(d==null)continue;
   var decision=new CyclePoint{Actor=NodeActor.Human,Id=id+"/decision",Period=periodKey,Column=central?2:column,Role="人の判断",Title=Value(d,"label")+"　"+proposal.Title,
    Body=Value(d,"label")+"\n\n"+(d.Value.Length>0?d.Value+"\n\n元の提案\n":"")+body};
   if(central)decision.Parents.Add(id);else decision.Parents.AddRange(proposal.Parents);
   nodes.Add(decision);
  }
 }
 static void ReadPlanPoints(List<CyclePoint> nodes,XElement plan,XElement tasks,int col,bool steps){
  if(plan==null || plan.Name!="plan")return;
  var goal=(string)plan.Element("goal")??"期間計画";
  nodes.Add(new CyclePoint{Id="saved-plan",Column=col,Role="保存した期間計画",Title=goal,
   Body=goal+"\n\n達成条件　"+(string)plan.Element("criterion")+"\n\n確認日　"+Value(plan,"review")+"\n\n"+String.Join("\n",plan.Elements("step").Select((s,i)=>(i+1)+". "+s.Value))});
  if(!steps)return;
  foreach(var s in plan.Elements("step")){
   string key=Value(s,"key");var task=tasks.Elements("task").FirstOrDefault(t=>Value(t,"key")==key);
   string title=task==null?s.Value:Value(task,"title");
   var doTask=new CyclePoint{Id="do/"+key,Column=3,Role="計画の実行タスク",Title=title,Body=title+"\n\n"+(task==null?"タスクは削除済み":states[(int)task.Attribute("state")])};
   doTask.Parents.Add("saved-plan");nodes.Add(doTask);
  }
 }
 void ReadPeriodChecks(List<CyclePoint> nodes,XElement tasks,int col,bool showWork){
  var root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace","checks");
  if(!Directory.Exists(root))return;
  foreach(var t in tasks.Elements("task")){
   string key=Value(t,"key");Guid id;if(!Guid.TryParseExact(key,"N",out id))continue;
   var dir=Path.Combine(root,key);if(!Directory.Exists(dir))continue;
   foreach(var run in Directory.GetDirectories(dir).OrderByDescending(p=>p)){
    var stamp=Path.GetFileName(run);long nanos;
    if(!long.TryParse(stamp.Split('-')[0],out nanos) || nanos<=0)continue;
    var date=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddTicks(nanos/100).ToLocalTime();
    if(date.Date<PeriodStart || date.Date>PeriodEnd || !File.Exists(Path.Combine(run,"meta.txt")))continue;
    string title=Value(t,"title");
    var check=new CyclePoint{Actor=NodeActor.Agent,Id="check/"+key+"/"+stamp,Column=col,Title=title,Role="手動チェック　"+date.ToString("MM/dd HH:mm"),ResultDir=run};
    if(showWork){
     string path=Path.Combine(run,"source-run.txt"),source=File.Exists(path)?File.ReadAllText(path).Trim():"";
     if(source.Length>0 && source!="task"){
      string workId="execution/"+key+"/"+source;
      if(!nodes.Any(n=>n.Id==workId))nodes.Add(new CyclePoint{Id=workId,Column=0,Role="チェック対象の実行",Title=title,Body=title+"\n\n実行ID　"+source});
      check.Parents.Add(workId);
     }
    }
    nodes.Add(check);
   }
  }
 }
 void ShowCycleMap(StackPanel rows,string phase,XElement plan,XElement tasks,List<XElement> fixes){
  var period=PeriodFile(cycleProject);var scope=period+"/"+phase;
  if(scope!=cycleMapScope){cycleMapScope=scope;cycleMapSelected=null;}
  var nodes=new List<CyclePoint>();string[] labels;
  try{
   if(phase=="Plan"){
    labels=new[]{"改善","計画","実行"};ReadPhasePoints(nodes,AdjacentPeriod(-1),"Act",0,false);
    ReadPhasePoints(nodes,period,"Act",0,false);ReadPhasePoints(nodes,period,"Plan",1,true);ReadPlanPoints(nodes,plan,tasks,2,true);
   }else if(phase=="Check"){
    labels=new[]{"実行","チェック","改善"};ReadPeriodChecks(nodes,tasks,1,true);ReadPhasePoints(nodes,period,"Check",1,true);ReadPhasePoints(nodes,period,"Act",3,false);
   }else{
    labels=new[]{"チェック","改善","計画"};ReadPeriodChecks(nodes,tasks,0,false);ReadPhasePoints(nodes,period,"Check",0,false);
    ReadPhasePoints(nodes,period,"Act",1,true);ReadPhasePoints(nodes,AdjacentPeriod(1),"Plan",3,false);ReadPlanPoints(nodes,ReadPlanFile(AdjacentPeriod(1)),tasks,3,false);
    foreach(var fix in fixes){
     var task=tasks.Elements("task").FirstOrDefault(t=>Value(t,"key")==Value(fix,"key"));
     string title=task==null?Value(fix,"goal"):Value(task,"title");
     nodes.Add(new CyclePoint{Id="fix/"+Value(fix,"key"),Column=2,Role="目標付き改修",Title=title,Body=title+"\n\n目標　"+Value(fix,"goal")});
    }
   }
   AddCycleTaskLinks(nodes,SavedPhaseLinks(),scope,phase);
  }catch(Exception ex){rows.Children.Add(PlanLine("関係図を読み込めませんでした。 "+ex.Message));return;}
  var list=At<StackPanel>("CycleTaskRows");list.Children.Clear();
  var keys=new HashSet<string>(nodes.Where(n=>n.Column==1 || n.Column==2).Select(PointTaskKey));

  foreach(var task in tasks.Elements("task")){
   string key=Value(task,"key");int state=(int)task.Attribute("state");
   int named=(int?)task.Attribute("namedPhase")??-1;
   if(named>=0?named!=Array.IndexOf(RelationPhases,phase):!keys.Contains(key) && !(phase=="Check" && state>=2))continue;
   var button=new Button{HorizontalContentAlignment=HorizontalAlignment.Left,Margin=new Thickness(2),
    Content=new TextBlock{Text=Value(task,"title"),TextWrapping=TextWrapping.Wrap},ToolTip=states[state]};
   button.Click+=(s,e)=>OpenCycleTask(key);list.Children.Add(button);
  }
  if(list.Children.Count==0)list.Children.Add(PlanLine("このフェーズのタスクはありません。"));
  RenderCycleMap(rows,labels,nodes);
 }
 string ActivityPhase {get{return At<Grid>("Workspace").IsVisible?(workspacePhase??"Do"):"Do";}}
 void OpenCycleTask(string key){
  string phase=cyclePhase;
  if(!FlushProgress())return;
  OpenTaskList(phase=="Do"?ActiveQueueStates:AllQueueStates,phase);
  revealedPhaseTask=key;
  if(Run(746,0,key,navigateDocument:false))OpenProgress();
 }
 void RenderCycleMap(StackPanel rows,string[] labels,List<CyclePoint> nodes){
  var relate=new WrapPanel();rows.Children.Add(relate);
  CyclePoint selected=null;string phase=cyclePhase;
  foreach(bool previous in new[]{true,false}){
   bool prev=previous;var btn=PhaseButton(prev?"前フェーズに関連付け":"次フェーズに関連付け",ActionIcon.Add);
   btn.Click+=(s,e)=>ChoosePhaseTask(phase,prev,cycleMapScope,selected==null?"phase":selected.Id,"",selected==null?RelationName(phase):selected.Title,
    PointTaskKey(selected),cycleProject,PaintCycleDashboard);relate.Children.Add(btn);
  }
  var open=PhaseButton("タスクを開く",ActionIcon.Open);open.Visibility=Visibility.Collapsed;relate.Children.Add(open);
  open.Click+=(s,e)=>{if(selected==null)return;string key=PointTaskKey(selected);if(key.Length>0)OpenCycleTask(key);else OpenRelationOrigin(selected.OriginView,selected.OriginAnchor);};
  var canvas=new Canvas{Background=Brushes.White};
  AutomationProperties.SetName(canvas,String.Join(" → ",labels)+"のツリー");
  var scroll=new ScrollViewer{Content=canvas,HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,MaxHeight=480};
  scroll.Loaded+=(s,e)=>{
   var page=At<ScrollViewer>("CyclePageScroll");
   Action resize=()=>scroll.MaxHeight=Math.Max(220,page.ActualHeight-210);
   SizeChangedEventHandler resized=(sender,args)=>resize();
   RoutedEventHandler unloaded=null;
   unloaded=(sender,args)=>{page.SizeChanged-=resized;scroll.Unloaded-=unloaded;};
   resize();page.SizeChanged+=resized;scroll.Unloaded+=unloaded;
  };
  rows.Children.Add(scroll);
  var detail=PlanLine("");detail.Visibility=Visibility.Collapsed;
  var reader=new ScrollViewer{Content=detail,MaxHeight=140,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};rows.Children.Add(reader);
  Action<CyclePoint> select=n=>{
   selected=n;relate.Children[0].IsEnabled=n.Column==1 || n.Column==2;relate.Children[1].IsEnabled=relate.Children[0].IsEnabled;open.Visibility=Visible(PointTaskKey(n).Length>0 || n.OriginView!=null);open.Content=PointTaskKey(n).Length>0?"タスクを開く":"関連元を開く";AutomationProperties.SetName(open,(string)open.Content);cycleMapSelected=n.Id;string body=n.Body;
   if(n.ResultDir!=null)try{
    string error=Path.Combine(n.ResultDir,"error.txt"),reply=Path.Combine(n.ResultDir,"reply.md");
    body=File.Exists(error)?File.ReadAllText(error):File.Exists(reply)?File.ReadAllText(reply):"結果はまだ記録されていません。";
   }catch(IOException ex){body=ex.Message;}
   string basis=String.Join("、",nodes.Where(p=>n.Parents.Contains(p.Id)).Select(p=>p.Title));
   if(basis.Length>0)body+="\n\n参照元　"+basis;
   foreach(var b in canvas.Children.OfType<Button>())b.Background=Equals(b.Tag,n.Id)?Brushes.LightSteelBlue:Brushes.Transparent;
   detail.Text=(n.Period==null?"":n.Period.Substring(n.Period.IndexOf('-')+1)+"　")+n.Role+"　"+n.Title+"\n"+body;detail.Visibility=Visibility.Visible;reader.ScrollToHome();
  };
  var chosen=nodes.FirstOrDefault(n=>n.Id==cycleMapSelected);if(chosen!=null)select(chosen);
  var headings=new[]{"前フェーズ（"+labels[0]+"）","本フェーズ（"+labels[1]+"）","次フェーズ（"+labels[2]+"）"};
  Action draw=()=>{
   canvas.Children.Clear();double width=Math.Max(480,scroll.ViewportWidth);if(Double.IsInfinity(width)||Double.IsNaN(width))width=760;
   var count=new int[4];var coords=new Dictionary<string,MapPoint>();
   foreach(var n in nodes){coords[n.Id]=new MapPoint{X=width*new[]{.115,.385,.615,.885}[n.Column],Y=67+86*count[n.Column]++};}
   canvas.Width=width;canvas.Height=Math.Max(98,45+86*count.Max());
   Place(canvas,new Border{Width=width*.54,Height=canvas.Height,Background=new SolidColorBrush(System.Windows.Media.Color.FromRgb(226,239,251))},width*.23,0);
   for(int i=0;i<3;i++){
    double x=width*new[]{0d,.23,.77}[i]+6;
    Place(canvas,new TextBlock{Text=headings[i],FontWeight=FontWeights.SemiBold},x,6);
    if((i==0?count[0]:i==1?count[1]+count[2]:count[3])==0)Place(canvas,new TextBlock{Text="この期間の記録なし",Foreground=Brushes.SlateGray},x,45);
   }
   foreach(var n in nodes)foreach(string id in n.Parents){MapPoint parent;
    if(!coords.TryGetValue(id,out parent))continue;
    var target=coords[n.Id];
    if(parent.X<target.X){MapArrow(canvas,parent,target);continue;}
    if(parent.X==target.X && parent.Y!=target.Y){
     double side=parent.X-0.10*width;
     var path=new System.Windows.Shapes.Polyline{Stroke=MapInk,StrokeThickness=1.5,IsHitTestVisible=false,
      Points=new PointCollection{new Point(parent.X-16,parent.Y),new Point(side,parent.Y),new Point(side,target.Y),new Point(target.X-23,target.Y)}};
     canvas.Children.Add(path);canvas.Children.Add(new System.Windows.Shapes.Polygon{Fill=MapInk,IsHitTestVisible=false,
      Points=new PointCollection{new Point(target.X-16,target.Y),new Point(target.X-24,target.Y-3.5),new Point(target.X-24,target.Y+3.5)}});
    }
   }
   foreach(var n in nodes){
    var pos=coords[n.Id];var content=new StackPanel{Width=Math.Min(152,width*.2)};
    content.Children.Add(ActorDot(n.Actor,29));
    content.Children.Add(new TextBlock{Text=n.Role,FontWeight=FontWeights.SemiBold,TextAlignment=TextAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis});
    content.Children.Add(new TextBlock{Text=n.Title,FontSize=12,TextAlignment=TextAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis});
    var btn=new Button{Content=content,Tag=n.Id,Padding=new Thickness(0),Margin=new Thickness(0),Background=n.Id==cycleMapSelected?Brushes.LightSteelBlue:Brushes.Transparent,ToolTip=n.Role+"　"+n.Title};
    AutomationProperties.SetName(btn,n.Role+"　"+n.Title);
    btn.Click+=(s,e)=>select(n);Place(canvas,btn,pos.X-content.Width/2,pos.Y-14.5);
   }
  };
  draw();scroll.ScrollChanged+=(s,e)=>{if(Math.Abs(e.ViewportWidthChange)>1)draw();};
 }
}

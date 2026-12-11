using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Shapes;

internal sealed partial class Desktop {
 sealed class MapPoint{
  public TreeViewItem Item;
  public double X,Y;
  public string Caption,RequestKey;
  public int ConversationCount;
  public int Phase;
 }
 readonly Dictionary<TreeViewItem,Button> mapButtons=new Dictionary<TreeViewItem,Button>();
 string displayedRequest;
 double requestMapOffset;
 void ReturnToRequestMap(){
  displayedRequest=null;
  DrawActivityMap();
  At<ScrollViewer>("ActivityMapScroll").ScrollToVerticalOffset(requestMapOffset);
 }
 static ActivityEntry Entry(TreeViewItem item){return (ActivityEntry)item.Tag;}
 static void Place(Canvas canvas,UIElement element,double x,double y){
  Canvas.SetLeft(element,x);Canvas.SetTop(element,y);canvas.Children.Add(element);
 }
 static readonly Brush MapInk=new SolidColorBrush(System.Windows.Media.Color.FromRgb(47,95,163));
 enum NodeActor { Record, Agent, Human }
 static FrameworkElement ActorDot(NodeActor actor,double size){
  var panel=new Grid{Width=size,Height=size};
  var fill=actor==NodeActor.Agent?MapInk:actor==NodeActor.Human?Brushes.SaddleBrown:Brushes.White;
  panel.Children.Add(new Ellipse{Fill=fill,Stroke=actor==NodeActor.Record?Brushes.SlateGray:fill,StrokeThickness=2});
  if(actor!=NodeActor.Record)panel.Children.Add(new TextBlock{
   Text=actor==NodeActor.Agent?"AI":"人",Foreground=Brushes.White,FontSize=13,FontWeight=FontWeights.Bold,
   HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center});
  return panel;
 }
 static void MapArrow(Canvas canvas,MapPoint from,MapPoint to,bool related=false){
  double dx=to.X-from.X,dy=to.Y-from.Y,len=Math.Sqrt(dx*dx+dy*dy);
  if(len<42)return;
  var d=new Vector(dx/len,dy/len);var normal=new Vector(-d.Y,d.X);
  var start=new Point(from.X,from.Y)+19*d;var end=new Point(to.X,to.Y)-20*d;
  var line=new Line{X1=start.X,Y1=start.Y,X2=end.X,Y2=end.Y,Stroke=MapInk,StrokeThickness=1.5,IsHitTestVisible=false};
  if(related)line.StrokeDashArray=new DoubleCollection{3,3};
  canvas.Children.Add(line);
  canvas.Children.Add(new Polygon{Points=new PointCollection{end,end-8*d+3.5*normal,end-8*d-3.5*normal},Fill=MapInk,IsHitTestVisible=false});
 }
 void DrawActivityMap(){
  var canvas=At<Canvas>("ActivityMap");canvas.Children.Clear();mapButtons.Clear();
  double width=Math.Max(480,At<ScrollViewer>("ActivityMapScroll").ViewportWidth);
  if(Double.IsNaN(width)||Double.IsInfinity(width))width=780;
  double left=width*.17,right=width*.85,span=right-left;
  double planX=left*.5,runX=left+span*.13,midX=left+span*.48,reportX=left+span*.83,checkX=(right+width)*.5;
  var points=new List<MapPoint>();var links=new List<Tuple<MapPoint,MapPoint,bool>>();
  var plans=new Dictionary<string,MapPoint>();
  var manualEdges=new List<Tuple<TreeViewItem,MapPoint,MapPoint,bool>>();
  Func<TreeViewItem,double,double,string,int,MapPoint> point=(item,px,py,caption,phase)=>{
   var p=new MapPoint{Item=item,X=px,Y=py,Caption=caption,Phase=phase};points.Add(p);return p;
  };
  Action<MapPoint,MapPoint> link=(a,b)=>links.Add(Tuple.Create(a,b,false));
  string shownPhase=ActivityPhase;
  double y=60;
  var roots=At<TreeView>("ActivityTree").Items.OfType<TreeViewItem>().ToArray();
  var back=At<Button>("RequestMapBack");
  back.Visibility=Visible(displayedRequest!=null);
  var level=At<TextBlock>("ActivityMapLevel");
  level.Text="依頼の関連図";level.ToolTip=null;
  if(displayedRequest==null)
  foreach(var session in roots){
   if(Entry(session).MapKind=="stages"){point(session,midX,y,"作業段階の変更",1);y+=80;continue;}
   if(Entry(session).MapKind=="task"){
    var relatives=session.Items.OfType<TreeViewItem>().ToArray();
    var center=point(session,midX,y+(relatives.Length-1)*40,Entry(session).Label,1);
    foreach(var manual in relatives){
     var data=Entry(manual);
     bool hierarchy=data.MapKind=="parent" || data.MapKind=="child";
     bool prev=hierarchy?data.MapKind=="parent":data.Role.StartsWith("前");
     double x=hierarchy?(prev?runX:reportX):(prev?planX:checkX);
     var task=point(manual,x,y,hierarchy?data.Role+"　"+data.Label:data.Label,hierarchy?1:prev?0:2);
     if(prev)link(task,center);else link(center,task);y+=80;
    }
    continue;
   }
   foreach(var check in session.Items.OfType<TreeViewItem>().Where(n=>Entry(n).MapKind=="check")){
    int col=shownPhase=="Check"?1:shownPhase=="Act"?0:2;point(check,col==1?midX:col==0?planX:checkX,y,"チェック結果",col);y+=80;
   }
  }
  var runs=roots.SelectMany(s=>s.Items.OfType<TreeViewItem>()).Where(n=>Entry(n).MapKind=="run");
  foreach(var group in runs.GroupBy(n=>Entry(n).RequestKey).OrderByDescending(g=>g.Max(n=>Entry(n).RunKey.Split('/').Last()),StringComparer.Ordinal)){
   var conversations=group.OrderBy(n=>Entry(n).RunKey.Split('/').Last(),StringComparer.Ordinal).ToArray();
   var initial=conversations.FirstOrDefault(n=>Entry(n).RunKey==group.Key)??conversations[0];
   string label=Entry(initial).Label;
   if(label.StartsWith("![添付画像 "))label="画像付きの依頼";
   if(displayedRequest==null){
    var request=point(initial,runX,y,label,1);
    request.RequestKey=group.Key;request.ConversationCount=conversations.Length;
    var records=conversations.SelectMany(n=>n.Items.OfType<TreeViewItem>()).ToArray();
    var work=records.LastOrDefault(n=>Entry(n).Label=="調査・作業の途中経過");
    var result=records.LastOrDefault(n=>Entry(n).Label=="回答・作業報告" || Entry(n).Label=="エラー");
    var previous=request;
    if(work!=null){
     var activity=point(work,midX,y,"調査・作業",1);
     activity.RequestKey=group.Key;link(previous,activity);previous=activity;
    }
    if(result!=null){
     var answer=point(result,reportX,y,Entry(result).Role+"　"+Entry(result).Label,1);
     answer.RequestKey=group.Key;link(previous,answer);
    }
    var related=conversations.SelectMany(LoadedItems).SelectMany(n=>n.Items.OfType<TreeViewItem>())
     .Concat(conversations.SelectMany(n=>n.Items.OfType<TreeViewItem>()))
     .Where(n=>n.Tag is ActivityEntry && Entry(n).MapKind=="manual")
     .GroupBy(n=>new{Entry(n).Role,Entry(n).TaskKey,Entry(n).OriginView,Entry(n).OriginAnchor}).Select(g=>g.First());
    int leftCount=0,rightCount=0;
    foreach(var relative in related){
     var data=Entry(relative);bool before=data.Role.StartsWith("前");
     var p=point(relative,before?planX:checkX,y+80*(before?leftCount++:rightCount++),data.Label,before?0:2);
     if(before)link(p,request);else link(previous,p);
    }
    y+=80*Math.Max(1,Math.Max(leftCount,rightCount));continue;
   }
   if(group.Key!=displayedRequest)continue;
   level.Text="会話の関連図　›　"+label;level.ToolTip=label;
   plans.Clear();
   foreach(var run in conversations){
    var row=Entry(run);
    var children=run.Items.OfType<TreeViewItem>().ToArray();
    var branches=children.Where(n=>Entry(n).Label=="調査・作業の途中経過" || Entry(n).Role=="利用者の判断" || Entry(n).Role=="承認結果").ToArray();
    var result=children.FirstOrDefault(n=>Entry(n).Label=="回答・作業報告" || Entry(n).Label=="エラー");
    var origin=children.First(n=>Entry(n).Role=="Plan");
    var candidates=origin.Items.OfType<TreeViewItem>().ToList();
    if(candidates.Count==0 && Entry(origin).Label=="実行に使った計画")candidates.Add(origin);
    var manualTasks=new[]{run}.Concat(LoadedItems(run)).SelectMany(n=>n.Items.OfType<TreeViewItem>())
     .Where(n=>n.Tag is ActivityEntry && Entry(n).MapKind=="manual").ToArray();
    if(Neighbor(shownPhase,true)!="Plan")candidates.Clear();
    candidates.AddRange(manualTasks.Where(n=>Entry(n).Role.StartsWith("前")));
    var checks=children.Where(n=>Neighbor(shownPhase,false)=="Check" && Entry(n).Role=="Check").SelectMany(n=>n.Items.OfType<TreeViewItem>()).Concat(manualTasks.Where(n=>Entry(n).Role.StartsWith("次"))).ToArray();
    var questions=result==null?new TreeViewItem[0]:result.Items.OfType<TreeViewItem>().Where(n=>Entry(n).Role=="判断の依頼").ToArray();
    int tracks=Math.Max(1,Math.Max(candidates.Count,Math.Max(branches.Length,checks.Length)));
    double center=y+(tracks-1)*40;
    var request=point(run,runX,center,row.Label,1);
    for(int i=0;i<candidates.Count;i++){
     var item=candidates[i];var data=Entry(item);MapPoint p;
     string key=data.Role+"\n"+data.Label+"\n"+data.Text;
     if(!plans.TryGetValue(key,out p)){
      string caption=item==origin?data.Text.Split('\n').Select(l=>l.Trim()).FirstOrDefault(l=>l.StartsWith("目標　")):data.Label;
      plans[key]=p=point(item,planX,y+i*80,caption??data.Label,0);
     }
     if(data.MapKind=="manual")manualEdges.Add(Tuple.Create(item,p,request,true));
     else links.Add(Tuple.Create(p,request,Entry(origin).Label!="実行に使った計画"));
    }
    var ends=new List<MapPoint>();
    for(int i=0;i<branches.Length;i++){
     var b=branches[i];var data=Entry(b);
     var middle=point(b,questions.Length>0?left+span*.37:midX,y+i*80,data.Label=="調査・作業の途中経過"?"調査・作業":data.Role+"："+data.Label,1);
     link(request,middle);ends.Add(middle);
    }
    MapPoint output=null;
    if(result!=null){
     output=point(result,questions.Length>0?left+span*.64:reportX,center,Entry(result).Role+"　"+Entry(result).Label,1);
     if(ends.Count==0)link(request,output);else foreach(var end in ends)link(end,output);
    }
    for(int i=0;i<checks.Length;i++){
     var check=point(checks[i],checkX,y+i*80,Entry(checks[i]).Label,2);
     if(Entry(checks[i]).MapKind=="manual")manualEdges.Add(Tuple.Create(checks[i],check,request,false));
     else link(output??request,check);
    }
    y+=tracks*80;
    foreach(var question in questions){
     var asked=point(question,left+span*.76,y,Entry(question).Label,1);

     link(output,asked);
     foreach(var answer in question.Items.OfType<TreeViewItem>().Where(n=>Entry(n).MapKind!="manual")){
      var choice=point(answer,left+span*.92,y+34,"利用者："+Entry(answer).Label,1);link(asked,choice);
     }
     y+=110;
    }
   }
  }
  foreach(var edge in manualEdges){
   MapPoint origin=null;
   for(var parent=edge.Item1.Parent as TreeViewItem;parent!=null && origin==null;parent=parent.Parent as TreeViewItem)
    origin=points.FirstOrDefault(p=>p.Item==parent);
   origin=origin??edge.Item3;
   if(edge.Item4)link(edge.Item2,origin);else link(origin,edge.Item2);
  }
  canvas.Width=width;canvas.Height=Math.Max(145,y+5);
  Place(canvas,new Border{Width=span,Height=canvas.Height,Background=new SolidColorBrush(System.Windows.Media.Color.FromRgb(226,239,251))},left,0);
  var titles=new[]{"前フェーズ（"+RelationName(Neighbor(shownPhase,true))+"）","本フェーズ（"+RelationName(shownPhase)+"）","次フェーズ（"+RelationName(Neighbor(shownPhase,false))+"）"};
  var edges=new[]{0d,left,right};
  for(int i=0;i<3;i++)Place(canvas,new TextBlock{Text=titles[i],FontSize=13,FontWeight=FontWeights.SemiBold,Foreground=Brushes.DarkSlateGray},edges[i]+5,6);
  foreach(var edge in links)MapArrow(canvas,edge.Item1,edge.Item2,edge.Item3);
  for(int i=0;i<3;i++)if(!points.Any(p=>p.Phase==i))
   Place(canvas,new TextBlock{Text=i==0?"前フェーズの記録なし":i==2?"次フェーズの記録なし":"記録なし",FontSize=12,Foreground=Brushes.SlateGray},edges[i]+6,45);
  foreach(var p in points){
   var item=p.Item;var entry=Entry(item);var stack=new StackPanel();stack.Children.Add(ActorDot(entry.Actor,31));
   stack.Children.Add(new TextBlock{Text=p.Caption,FontSize=12,TextTrimming=TextTrimming.CharacterEllipsis,HorizontalAlignment=HorizontalAlignment.Stretch,TextAlignment=TextAlignment.Center,Margin=new Thickness(0,2,0,0)});
   if(p.ConversationCount>0)stack.Children.Add(new TextBlock{Text="会話 "+p.ConversationCount+"件",FontSize=11,Foreground=Brushes.DarkSlateGray,HorizontalAlignment=HorizontalAlignment.Center});
   var button=new Button{Width=Math.Min(124,width*.145),Padding=new Thickness(0),Margin=new Thickness(0),Background=Brushes.Transparent,Content=stack,ToolTip=entry.Title};
   stack.Width=button.Width;AutomationProperties.SetName(button,entry.Title);
   if(p.RequestKey!=null){
    string hint="会話の関連図を開く　"+entry.Title;
    button.ToolTip=hint;AutomationProperties.SetName(button,hint);
   }
   button.Click+=(s,e)=>{
    SelectActivityPoint(item);
    if(p.RequestKey==null)return;
    var scroll=At<ScrollViewer>("ActivityMapScroll");
    requestMapOffset=scroll.VerticalOffset;displayedRequest=p.RequestKey;
    DrawActivityMap();
    scroll.ScrollToTop();
    Button selectedButton;
    if(mapButtons.TryGetValue(item,out selectedButton)){selectedButton.Focus();selectedButton.BringIntoView();}
   };
   Place(canvas,button,p.X-button.Width/2,p.Y-15.5);mapButtons[item]=button;
  }
  MarkActivityPoint(activitySelection);
 }
 void MarkActivityPoint(TreeViewItem selected){
  while(selected!=null && !mapButtons.ContainsKey(selected))selected=selected.Parent as TreeViewItem;
  foreach(var pair in mapButtons){
   pair.Value.FontWeight=pair.Key==selected?FontWeights.Bold:FontWeights.Normal;
   pair.Value.Background=pair.Key==selected?Brushes.LightSteelBlue:Brushes.Transparent;
  }
 }
}

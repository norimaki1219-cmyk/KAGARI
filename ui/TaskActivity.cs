using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Documents;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Xml.Linq;

internal sealed partial class Desktop {
 sealed class ActivityEntry {
  public NodeActor Actor;
  public string Title,Text,Role,Label,MapKind,RunKey,RequestKey,TaskKey,OriginView,OriginAnchor;
 }
 static TreeViewItem ActivityItem(ItemsControl parent,string role,string title,string text,string glyph,Brush ink,NodeActor actor=NodeActor.Record){
  var row=new DockPanel{Margin=new Thickness(1,3,3,3)};
  var icon=new TextBlock{Text=glyph,FontFamily=new FontFamily("Segoe MDL2 Assets"),Foreground=ink,FontSize=16,Margin=new Thickness(0,3,7,0)};
  DockPanel.SetDock(icon,Dock.Left);row.Children.Add(icon);
  var labels=new StackPanel();
  if(!String.IsNullOrEmpty(role))labels.Children.Add(new TextBlock{Text=role,Foreground=ink,FontSize=12});
  labels.Children.Add(new TextBlock{Text=title,TextTrimming=TextTrimming.CharacterEllipsis,FontWeight=FontWeights.SemiBold});
  row.Children.Add(labels);
  var caption=String.IsNullOrEmpty(role)?title:role+"　"+title;
  var item=new TreeViewItem{Header=row,ToolTip=caption,Tag=new ActivityEntry{Actor=actor,Title=caption,Text=text,Role=role,Label=title}};
  AutomationProperties.SetName(item,caption);parent.Items.Add(item);return item;
 }
 static string ActivitySummary(string text,string fallback){
  var line=text.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries).Select(s=>s.Trim().TrimStart('#','*',' ','-')).FirstOrDefault(s=>s.Length>0);
  return String.IsNullOrEmpty(line)?fallback:line.Length<=52?line:line.Substring(0,52)+"…";
 }
 // Keep the full reply on its parent; section nodes are excerpts of the same record.
 static void AddActivitySections(TreeViewItem reply,string text){
  var lines=text.Replace("\r\n","\n").Split('\n');
  var headings=new List<int>();char fence='\0';int fenceSize=0;
  for(int i=0;i<lines.Length;i++){
   string line=lines[i].TrimStart();
   if(line.StartsWith("```") || line.StartsWith("~~~")){
    char marker=line[0];int size=line.TakeWhile(c=>c==marker).Count();
    if(fence=='\0'){fence=marker;fenceSize=size;}else if(marker==fence && size>=fenceSize && line.Substring(size).Trim().Length==0)fence='\0';
    continue;
   }
   int depth=line.TakeWhile(c=>c=='#').Count();
   if(fence=='\0' && depth>0 && depth<=6 && line.Length>depth && line[depth]==' ')headings.Add(i);
  }
  var parents=new Stack<KeyValuePair<int,TreeViewItem>>();
  for(int h=0;h<headings.Count;h++){
   int start=headings[h],end=h+1<headings.Count?headings[h+1]:lines.Length;
   string heading=lines[start].TrimStart();int depth=heading.TakeWhile(c=>c=='#').Count();
   while(parents.Count>0 && parents.Peek().Key>=depth)parents.Pop();
   var item=ActivityItem(parents.Count==0?reply:parents.Peek().Value,"",heading.Substring(depth).Trim(),
    String.Join("\n",lines,start,end-start),"\uE8A5",Brushes.DarkSlateGray);
   parents.Push(new KeyValuePair<int,TreeViewItem>(depth,item));
  }
 }
 static void AddRunEvents(TreeViewItem parent,string file,string agent){
  var branch=ActivityItem(parent,agent,"調査・作業の途中経過","展開すると記録された操作と途中報告を表示します。","\uE9D9",Brushes.Teal,NodeActor.Agent);
  branch.Items.Add(new TreeViewItem());bool loaded=false;
  branch.Expanded+=(s,e)=>{
   if(e.OriginalSource!=branch || loaded)return;
   branch.Items.Clear();
   try{
    var buffer=new char[512*1024];int count;bool limited;
    using(var stream=new System.IO.FileStream(file,System.IO.FileMode.Open,System.IO.FileAccess.Read,System.IO.FileShare.ReadWrite|System.IO.FileShare.Delete))
    using(var reader=new System.IO.StreamReader(stream)){count=reader.ReadBlock(buffer,0,buffer.Length);limited=reader.Peek()>=0;}
    var pattern=new System.Text.RegularExpressions.Regex(@"(?m)^(AI|web_search|file_change|mcp_tool_call|collab_tool_call|コマンド終了（[^）\r\n]*）|ツール結果|ツールエラー)　");
    string log=new string(buffer,0,count);var events=pattern.Matches(log);
    for(int i=0;i<events.Count;i++){
     var match=events[i];string kind=match.Groups[1].Value;
     int from=match.Index+match.Length,to=i+1<events.Count?events[i+1].Index:log.Length;
     string raw=log.Substring(from,to-from).Trim();
     string label=kind=="web_search"?"ウェブ調査":kind=="file_change"?"ファイル変更":kind=="mcp_tool_call"?"ツール実行":kind=="collab_tool_call"?"エージェント連携":kind=="AI"?"途中報告":kind;
     ActivityItem(branch,label,ActivitySummary(raw,label),raw,"\uE8A5",Brushes.DarkSlateGray);
    }
    if(events.Count==0)ActivityItem(branch,"","途中記録",log,"\uE8A5",Brushes.DarkSlateGray);
    if(limited)ActivityItem(branch,"","長いログの先頭部分を表示中","表示上限は先頭512K文字です。","\uE946",Brushes.DarkSlateGray);
    loaded=true;
   }catch(System.IO.IOException ex){ActivityItem(branch,"","記録を読み込めません",ex.Message,"\uE7BA",Brushes.Maroon);}
   catch(UnauthorizedAccessException ex){ActivityItem(branch,"","記録を読み込めません",ex.Message,"\uE7BA",Brushes.Maroon);}
  };
 }
 static void AttachExecutionChecks(XElement history){
  var work=history.Elements("session").Where(s=>Value(s,"kind")!="check").SelectMany(s=>s.Elements("run")).ToArray();
  foreach(var session in history.Elements("session").Where(s=>Value(s,"kind")=="check").ToArray()){
   string source=Value(session,"source");
   var check=session.Element("run");if(check==null)continue;
   var candidates=work.Where(r=>source==Value(r.Parent,"folder")+"/"+Value(r,"stamp"));
   if(source.Length==0){
    string evidence=((string)check.Element("request")??"").Replace("\r\n","\n");
    candidates=work.Where(r=>{
     string reply=((string)r.Element("reply")??"").Replace("\r\n","\n");
     string req=((string)r.Element("request")??"").Replace("\r\n","\n");
     return reply.Length>0 && String.CompareOrdinal(Value(r,"stamp"),Value(check,"stamp"))<0 &&
      evidence.Contains("\n直近の作業依頼\n"+req+"\n\n作業担当の回答\n"+reply+"\n");
    });
   }
   var matches=candidates.GroupBy(r=>Value(r.Parent,"folder")+"/"+Value(r,"stamp")).ToArray();
   if(matches.Length!=1)continue;
   foreach(var r in matches[0])r.Add(new XElement("check",new XAttribute("agent",Value(session,"agent")),new XElement(check)));
   session.Remove();
  }
 }
 static void AddCheckResult(TreeViewItem branch,XElement run,string agent){
  string reply=(string)run.Element("reply")??"",error=(string)run.Element("error")??"";
  var node=ActivityItem(branch,agent+"　"+Value(run,"date"),error.Length>0?"チェックエラー":reply.Length>0?"チェック結果":"結果未記録",
   error.Length>0?error:reply.Length>0?reply:"チェック結果はまだ記録されていません。","\uE73E",Brushes.Teal);
  Entry(node).MapKind="check";Entry(node).Actor=NodeActor.Agent;
  if(reply.Length>0)AddActivitySections(node,reply);
  ActivityItem(node,"","チェック依頼の原文",(string)run.Element("request")??"","\uE8A5",Brushes.DarkSlateGray);
 }
 static void LoadRelatedPlans(XElement history,string project,string taskKey){
  foreach(var scope in new[]{project,null}.Distinct()){
   string legacy=CyclePlanFile(scope);
   string dir=System.IO.Path.Combine(System.IO.Path.GetDirectoryName(legacy),System.IO.Path.GetFileNameWithoutExtension(legacy));
   if(!System.IO.Directory.Exists(dir))continue;
   foreach(string file in System.IO.Directory.EnumerateFiles(dir,"*.xml")){
    var plan=ReadPlanFile(file);
    if(plan==null || plan.Name!="plan" || !plan.Elements("step").Any(s=>Value(s,"key")==taskKey))continue;
    plan.SetAttributeValue("scope",scope==null?"全プロジェクト":"プロジェクト");history.Add(plan);
   }
  }
 }
 static void AddOriginPlan(TreeViewItem item,XElement run,XElement history){
  var snapshot=run.Element("plan");
  if(snapshot!=null){
   var origin=ActivityItem(item,"Plan",snapshot.Value.Length>0?"実行に使った計画":"期間計画の登録なし",
    snapshot.Value.Length>0?snapshot.Value:"実行時、このタスクを含む対象期間の計画はありませんでした。","\uE8A5",Brushes.DarkSlateBlue);
   foreach(string section in System.Text.RegularExpressions.Regex.Split(snapshot.Value,@"(?m)(?=^### )").Where(v=>v.StartsWith("### "))){
    var lines=section.Trim().Split('\n');
    string goal=lines.Select(l=>l.Trim()).FirstOrDefault(l=>l.StartsWith("目標　"));
    ActivityItem(origin,lines[0].Substring(4).Trim(),goal==null?"期間計画":goal.Substring(3),section.Trim(),"\uE8A5",Brushes.DarkSlateBlue);
   }
   return;
  }
  string date=Value(run,"date").Replace('/','-').Split(' ')[0];
  var related=history.Elements("plan").Where(p=>date.Length==10 && String.CompareOrdinal(Value(p,"start"),date)<=0 && String.CompareOrdinal(date,Value(p,"end"))<=0).ToArray();
  var parent=ActivityItem(item,"Plan",related.Length>0?"同じ期間に登録された計画":"実行時の計画記録なし",
   run.Element("planError")!=null?"実行時に計画を読み取れませんでした。":"この実行には計画の写しがありません。登録済みの期間計画は、タスクIDと実行日で照合します。","\uE8A5",Brushes.DarkSlateBlue);
  foreach(var p in related)ActivityItem(parent,Value(p,"scope")+"　"+Value(p,"start")+" ～ "+Value(p,"end"),(string)p.Element("goal")??"期間計画",
   (string)p.Element("goal")+"\n\n達成条件　"+(string)p.Element("criterion")+"\n\n確認日　"+Value(p,"review"),"\uE8A5",Brushes.DarkSlateBlue);
 }
 // Older runs have per-send IDs but no explicit request boundary.
 // Resolve them in time order so a reply or retry can also reference an older run.
 static Dictionary<string,string> ActivityRequestRoots(XElement history){
  var roots=new Dictionary<string,string>(StringComparer.Ordinal);
  var current=new Dictionary<Tuple<string,string,string>,string>();
  foreach(var run in history.Elements("session").Where(s=>Value(s,"kind")!="check")
    .SelectMany(s=>s.Elements("run")).OrderBy(r=>Value(r,"stamp"),StringComparer.Ordinal)){
   var session=run.Parent;
   string folder=Value(session,"folder"),key=folder+"/"+Value(run,"stamp");
   var thread=Tuple.Create(folder,Value(session,"agent"),Value(run,"id"));
   string group=(string)run.Element("requestGroup"),prior=(string)run.Element("requestId"),root;
   if(String.IsNullOrEmpty(group) && !String.IsNullOrEmpty(prior) && prior!=key)group=prior;
   if(!String.IsNullOrEmpty(group)){
    if(!roots.TryGetValue(group,out root))root=group;
   }else if(!current.TryGetValue(thread,out root))root=key;
   roots[key]=root;current[thread]=root;
  }
  return roots;
 }
 static TreeViewItem PopulateActivity(TreeView tree,XElement history,IEnumerable<StageEntry> stages){
  tree.Items.Clear();TreeViewItem first=null;
  history=new XElement(history);AttachExecutionChecks(history);
  var requestRoots=ActivityRequestRoots(history);
  var groups=history.Elements("session").SelectMany(s=>s.Elements("run").Select(r=>new{Session=s,Run=r}))
   .GroupBy(x=>new{Agent=Value(x.Session,"agent"),Session=String.IsNullOrEmpty(Value(x.Run,"id"))?Value(x.Session,"folder"):Value(x.Run,"id")})
   .OrderByDescending(g=>g.Max(x=>Value(x.Run,"stamp")),StringComparer.Ordinal);
  foreach(var group in groups){
   var runs=group.GroupBy(x=>Value(x.Run,"stamp")).Select(g=>g.First()).OrderByDescending(x=>Value(x.Run,"stamp"),StringComparer.Ordinal).ToList();
   var name=Value(runs[0].Session,"title");
   var session=ActivityItem(tree,group.Key.Agent,String.IsNullOrWhiteSpace(name)?"セッション":name,
    group.Key.Agent+"　"+runs.Count+" 件の依頼\n"+group.Key.Session,"\uE8F1",Brushes.DarkSlateGray);
   session.IsExpanded=first==null;
   for(int i=0;i<runs.Count;i++){
    var run=runs[i].Run;string request=(string)run.Element("request")??"",date=Value(run,"date");
    if(Value(run.Parent,"kind")=="check"){
     AddCheckResult(session,run,group.Key.Agent);
     if(first==null)first=session;
     continue;
    }
    var item=ActivityItem(session,"Do　"+date+"　実行依頼",ActivitySummary(request,"依頼内容の記録なし"),request,"\uE724",Brushes.DarkSlateBlue);
    AddOriginPlan(item,run,history);
    ((ActivityEntry)item.Tag).MapKind="run";Entry(item).RunKey=Value(run.Parent,"folder")+"/"+Value(run,"stamp");
    Entry(item).RequestKey=requestRoots[Entry(item).RunKey];
    string response=(string)run.Element("reply")??"",error=(string)run.Element("error")??"";
    var logPath=(string)run.Element("activityLog");
    if(!String.IsNullOrWhiteSpace(logPath))AddRunEvents(item,logPath,group.Key.Agent);
    foreach(var decision in run.Elements("decision")){
     string label=Value(decision,"label");
     ActivityItem(item,label=="許可" || label=="拒否"?"利用者の判断":"承認結果",label,decision.Value,"\uE73E",Brushes.DarkGreen,label=="許可" || label=="拒否"?NodeActor.Human:NodeActor.Record);
    }
    if(response.Length>0){
     var reply=ActivityItem(item,group.Key.Agent,"回答・作業報告",response,"\uE8A5",Brushes.Teal,NodeActor.Agent);
     AddActivitySections(reply,response);
     foreach(var q in run.Elements("question")){
      string question=q.Value,prefix="- "+question+"：";
      var asked=ActivityItem(reply,"判断の依頼",question,question,"\uE897",Brushes.SaddleBrown,NodeActor.Agent);
      string next=i==0?"":(string)runs[i-1].Run.Element("request")??"";
      var answer=next.Split('\n').Select(l=>l.TrimEnd('\r')).FirstOrDefault(l=>l.StartsWith(prefix,StringComparison.Ordinal) && l.Substring(prefix.Length).Trim().Length>0);
      if(answer!=null)ActivityItem(asked,"利用者の回答　"+Value(runs[i-1].Run,"date"),ActivitySummary(answer.Substring(prefix.Length),"回答"),answer,"\uE73E",Brushes.DarkGreen,NodeActor.Human);
     }
     if(first==null){item.IsExpanded=true;reply.IsExpanded=true;first=reply;}
    }
    if(error.Length>0)ActivityItem(item,group.Key.Agent,"エラー",error,"\uE7BA",Brushes.Maroon,NodeActor.Agent);
    if(response.Length==0 && error.Length==0)ActivityItem(item,"","回答の記録なし","この依頼には回答がまだ記録されていません。","\uE823",Brushes.DarkSlateGray);
    var checks=run.Elements("check").ToArray();
    var follow=ActivityItem(item,"Check",checks.Length>0?"後続のチェック（"+checks.Length+"件）":"対応するチェック記録なし",
     checks.Length>0?"この実行の依頼・回答を対象にしたチェックです。":"この実行を対象とするチェック記録は見つかりません。","\uE73E",Brushes.Teal);
    foreach(var check in checks)AddCheckResult(follow,check.Element("run"),Value(check,"agent"));
    if(first==null){item.IsExpanded=true;first=item;}
   }
  }
  var entries=stages.Reverse().ToList();
  if(entries.Count>0){
   var log=ActivityItem(tree,"","作業段階の変更",entries.Count+" 件の記録","\uE81C",Brushes.DarkSlateGray);
   Entry(log).MapKind="stages";
   foreach(var stage in entries)ActivityItem(log,"作業ログ",stage.stage,stage.ToString(),"\uE823",Brushes.Teal);
   if(first==null){first=log;log.IsExpanded=true;}
  }
  return first;
 }
 TreeViewItem activitySelection,activityPoint;
 void SelectActivityPoint(TreeViewItem item){activityPoint=item;ShowActivityNode(item);}
 RichTextBox ActivityPreview(ActivityEntry entry){
  string body=entry.Text??"";
  if(entry.MapKind!="run" || !Regex.IsMatch(entry.RunKey??"", @"\A[0-9-]+/[0-9-]+\z"))return MarkdownPreview(body);
  // KAGARI appends one Markdown paragraph per saved attachment to the request.
  var tail=Regex.Match(body, @"(?:\r?\n\r?\n!\[添付画像 [0-9]+\]\(images/[0-9]+\.(?:png|jpg|gif|webp)\))+\s*\z");
  if(!tail.Success)return MarkdownPreview(body);
  var box=MarkdownPreview(body.Substring(0,tail.Index));
  foreach(Match attachment in Regex.Matches(tail.Value, @"!\[(?<label>[^\]]+)\]\(images/(?<file>[^)]+)\)")){
   string label=attachment.Groups["label"].Value;
   string path=Path.Combine(materialsHistory,entry.RunKey,"images",attachment.Groups["file"].Value);
   try{
    var image=new Image{Source=ReadAttachment(path,960),Stretch=Stretch.Uniform,StretchDirection=StretchDirection.DownOnly,MaxHeight=520,HorizontalAlignment=HorizontalAlignment.Left};
    AutomationProperties.SetName(image,label);
    box.Document.Blocks.Add(new BlockUIContainer(image));
   }catch(Exception ex){
    if(!(ex is IOException || ex is UnauthorizedAccessException || ex is NotSupportedException || ex is FormatException || ex is ArgumentException || ex is COMException))throw;
    box.Document.Blocks.Add(new Paragraph(new Run(label+"（画像を読み込めません）")));
   }
  }
  return box;
 }
 void ShowActivityNode(TreeViewItem item){
  activitySelection=item;
  if(item!=null && Entry(item).Label=="調査・作業の途中経過")item.IsExpanded=true;
  var records=At<ComboBox>("ActivityRecordChoice");
  var children=item==null?new TreeViewItem[0]:item.Items.OfType<TreeViewItem>().Where(n=>n.Tag is ActivityEntry).ToArray();
  records.Items.Clear();records.Visibility=Visible(children.Length>0);
  if(children.Length>0){
   records.Items.Add(new ComboBoxItem{Content="内訳（"+children.Length+"件）"});
   foreach(var child in children)records.Items.Add(new ComboBoxItem{Content=Entry(child).Title,Tag=child});
   records.SelectedIndex=0;
  }
  At<Button>("ActivityRecordBack").Visibility=Visible(item!=null && item!=activityPoint && item.Parent is TreeViewItem);

  MarkActivityPoint(item);
  var entry=item==null?null:item.Tag as ActivityEntry;
  At<Button>("OpenPhaseTask").Visibility=Visible(entry!=null && (!String.IsNullOrEmpty(entry.TaskKey) || entry.OriginView!=null));
  At<Button>("OpenPhaseTask").Content=entry!=null && entry.OriginView!=null && String.IsNullOrEmpty(entry.TaskKey)?"関連元を開く":"関連タスクを開く";
  At<TextBlock>("ActivityTitle").Text=entry==null?"":entry.Title;
  var lineage=new List<string>();
  TreeViewItem request=null;
  for(var ancestor=item==null?null:item.Parent as TreeViewItem;ancestor!=null;ancestor=ancestor.Parent as TreeViewItem)
   {lineage.Insert(0,AutomationProperties.GetName(ancestor));if(Entry(ancestor).MapKind=="run")request=ancestor;}
  var trail=At<TextBlock>("ActivityTrail");trail.Text=request==null?String.Join("  ›  ",lineage):"依頼　"+Entry(request).Label;
  trail.ToolTip=String.Join("  ›  ",lineage);trail.Visibility=Visible(trail.Text.Length>0);
  At<ContentControl>("ActivityBody").Content=entry==null?null:ActivityPreview(entry);
 }
 void LoadActivityTree(){
  displayedRequest=null;requestMapOffset=0;
  At<Button>("RequestMapBack").Visibility=Visibility.Collapsed;
  At<TextBlock>("ActivityMapLevel").Text="依頼の関連図";
  At<ScrollViewer>("ActivityMapScroll").ScrollToTop();
  var tree=At<TreeView>("ActivityTree");tree.Items.Clear();SelectActivityPoint(null);
  At<Canvas>("ActivityMap").Children.Clear();
  var task=ProgressTask();if(task==null)return;
  try{
   string key=Value(task,"key");
   var history=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,771,0,key)),LoadOptions.PreserveWhitespace);
   if(history.Name=="error")throw new InvalidOperationException(history.Value);
   LoadRelatedPlans(history,PathName(Value(task,"project")),key);
   var selected=PopulateActivity(tree,history,ReadWorkStages(key));
   AddActivityTaskLinks(tree,key);if(selected==null)selected=tree.Items.OfType<TreeViewItem>().FirstOrDefault();
   if(selected==null)At<TextBlock>("ActivityTitle").Text="このタスクにはまだ活動の記録がありません。";
   else SelectActivityPoint(selected);
   DrawActivityMap();
  }catch(Exception ex){At<TextBlock>("ActivityTitle").Text="履歴を表示できません。 "+ex.Message;}
 }
}

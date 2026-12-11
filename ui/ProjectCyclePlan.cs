using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Xml.Linq;

internal sealed partial class Desktop {
 static string CyclePlanFile(string project){
  var key=project==null?"":Path.GetFullPath(project).TrimEnd(Path.DirectorySeparatorChar).ToUpperInvariant();
  return Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA")??Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace","cycle-plans",(project==null?"portfolio":Digest(Encoding.UTF8.GetBytes(key)))+".xml");
 }
 int PlanUnit {get{return At<ComboBox>("PlanCadence").SelectedIndex;}}
 DateTime PlanDate {get{return At<DatePicker>("PlanAnchor").SelectedDate??DateTime.Today;}}
 DateTime PeriodStart {get{
  var day=PlanDate.Date;
  if(PlanUnit==2)return new DateTime(day.Year,day.Month,1);
  return PlanUnit==1?day.AddDays(-(((int)day.DayOfWeek+6)%7)):day;
 }}
 DateTime PeriodEnd {get{return PlanUnit==2?PeriodStart.AddMonths(1).AddDays(-1):PeriodStart.AddDays(PlanUnit==1?6:0);}}
 string PeriodLabel {get{return new[]{"日次","週次","月次"}[PlanUnit]+"　"+PeriodStart.ToString("yyyy/MM/dd")+(PlanUnit==0?"":" ～ "+PeriodEnd.ToString("yyyy/MM/dd"));}}
 string PeriodFile(string project){return CyclePeriodFile(project,PlanUnit,PeriodStart);}
 static string CyclePeriodFile(string project,int unit,DateTime start){
  var legacy=CyclePlanFile(project);
  return Path.Combine(Path.GetDirectoryName(legacy),Path.GetFileNameWithoutExtension(legacy),new[]{"day","week","month"}[unit]+"-"+start.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture)+".xml");
 }
 void InitPlanPeriods(){
  var anchor=At<DatePicker>("PlanAnchor");anchor.SelectedDate=DateTime.Today;
  anchor.SelectedDateChanged+=(s,e)=>PaintCycleDashboard();
  At<ComboBox>("PlanCadence").SelectionChanged+=(s,e)=>PaintCycleDashboard();
  foreach(var name in new[]{"PlanPrevious","PlanFollowing"}){
   int delta=name=="PlanPrevious"?-1:1;
   At<Button>(name).Click+=(s,e)=>{
    var day=PlanUnit==2?PeriodStart.AddMonths(delta):PeriodStart.AddDays(delta*(PlanUnit==1?7:1));
    if(day>=anchor.DisplayDateStart && day<=anchor.DisplayDateEnd)anchor.SelectedDate=day;
   };
  }
  At<Button>("PlanToday").Click+=(s,e)=>anchor.SelectedDate=DateTime.Today;
 }
 XElement ReadCyclePlan(string project){return ReadPlanFile(PeriodFile(project));}
 static XElement ReadPlanFile(string file){
  try{

   var plan=XElement.Load(file);
   if(plan.Name!="plan" || plan.Element("goal")==null || plan.Element("criterion")==null)throw new InvalidDataException("計画の形式を確認できません。");
   return plan;
  }catch(FileNotFoundException){return null;}catch(DirectoryNotFoundException){return null;}
   catch(Exception ex){return new XElement("error",ex.Message);}
 }
 static readonly Regex TaskMonth=new Regex(@"(?<!\d)(20\d{2})年(1[0-2]|0?[1-9])月");
 void ShowPeriodTasks(StackPanel rows,XElement snapshot){
  var due=new List<XElement>();var monthly=new List<XElement>();var unassigned=new List<XElement>();
  foreach(var task in snapshot.Elements("task")){
   DateTime date;
   if(DateTime.TryParseExact(Value(task,"due"),new[]{"yyyy-MM-dd","yyyy-M-d"},CultureInfo.InvariantCulture,DateTimeStyles.None,out date)){
    if(date>=PeriodStart && date<=PeriodEnd)due.Add(task);
    continue;
   }
   var matches=TaskMonth.Matches(Value(task,"sourceTitle").Length>0?Value(task,"sourceTitle"):Value(task,"title"));
   if(matches.Count==0){if((int)task.Attribute("state")!=3)unassigned.Add(task);continue;}
   if(matches.Cast<Match>().Any(m=>{
    var start=new DateTime(int.Parse(m.Groups[1].Value),int.Parse(m.Groups[2].Value),1);
    return start<=PeriodEnd && start.AddMonths(1)>PeriodStart;
   }))monthly.Add(task);
  }
  var content=new StackPanel();
  string key=PeriodFile(cycleProject);
  var details=new Expander{Header="タスク一覧（登録 "+snapshot.Elements("task").Count()+" 件）",Content=content,IsExpanded=expandedPlanTasks.Contains(key),Margin=new Thickness(0,8,0,0)};
  details.Expanded+=(s,e)=>{if(e.OriginalSource==details)expandedPlanTasks.Add(key);};
  details.Collapsed+=(s,e)=>{if(e.OriginalSource==details)expandedPlanTasks.Remove(key);};
  rows.Children.Add(details);rows=content;
  rows.Children.Add(PlanLine("登録タスク "+snapshot.Elements("task").Count()+" 件中、期間内に期限があるもの "+due.Count+" 件"));
  AddPeriodRows(rows,due.OrderBy(t=>Value(t,"due")),true);
  if(monthly.Count>0){
   rows.Children.Add(PlanLine("件名に対象月があるタスク　"+monthly.Count+" 件",true));
   AddPeriodRows(rows,monthly,false);
  }
  if(unassigned.Count>0 && due.Count==0 && monthly.Count==0){
   rows.Children.Add(PlanLine("期間が未設定の未完了タスク　"+unassigned.Count+" 件",true));
   AddPeriodRows(rows,unassigned.Take(3),false);unassigned=unassigned.Skip(3).ToList();
  }
  if(unassigned.Count>0){
   var backlog=new StackPanel();
   var expand=new Expander{Header=(due.Count==0 && monthly.Count==0?"残りの未設定タスク　":"期間が未設定の未完了タスク　")+unassigned.Count+" 件",Content=backlog,Margin=new Thickness(0,6,0,2)};
   expand.Expanded+=(s,e)=>{if(backlog.Children.Count==0)AddPeriodRows(backlog,unassigned,false);};
   rows.Children.Add(expand);
  }
 }
 void AddPeriodRows(StackPanel rows,IEnumerable<XElement> tasks,bool showDue){
  foreach(var task in tasks){
   string key=Value(task,"key"),title=Value(task,"title");
   var button=new Button{Content=(showDue?Value(task,"due")+"　":"")+title+"　｜　"+states[(int)task.Attribute("state")],ToolTip=title,HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,2,0,0)};
   button.Click+=(s,e)=>{if(Run(746,0,key))OpenWorkView(false);};rows.Children.Add(button);
  }
 }
 readonly HashSet<string> expandedPlanTasks=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
 bool openPlanEditorOnEntry;
 void PaintPeriodPlan(StackPanel rows,XElement snapshot){
  string project=cycleProject;
  var plan=ReadCyclePlan(project);
  At<TextBlock>("ProjectPhaseStatus").Text=plan==null?"この期間の計画は未登録です。":"";
  ShowPlanBrief(rows,plan,snapshot,true);
  if(plan!=null && plan.Name=="error"){ShowPeriodTasks(rows,snapshot);return;}
  var edit=PhaseButton(plan==null?"手動で計画を作成":"計画を編集",ActionIcon.Edit);
  edit.Click+=(s,e)=>EditCyclePlan(project,plan,snapshot);rows.Children.Add(edit);
  if(openPlanEditorOnEntry){openPlanEditorOnEntry=false;EditCyclePlan(project,plan,snapshot);}
  var old=ReadPlanFile(CyclePlanFile(project));
  if(old!=null){
   var previous=new StackPanel();ShowPlanBrief(previous,old,snapshot,true);
   if(plan==null && old.Name=="plan"){
    var copy=PhaseButton("この期間の計画に引き継ぐ",ActionIcon.Add);
    copy.Click+=(s,e)=>EditCyclePlan(project,old,snapshot);previous.Children.Add(copy);
   }
   rows.Children.Add(new Expander{Header="期間設定前の計画",Content=previous});
  }
  var directory=Path.GetDirectoryName(PeriodFile(project));
  if(Directory.Exists(directory)){
   var history=new StackPanel();
   try{
    foreach(var file in Directory.GetFiles(directory,"*.xml").OrderByDescending(f=>Path.GetFileNameWithoutExtension(f).Substring(Path.GetFileNameWithoutExtension(f).IndexOf('-')+1))){
     var item=ReadPlanFile(file);int unit;DateTime date;
     if(item==null || item.Name!="plan" || !int.TryParse((string)item.Attribute("unit"),out unit) || unit<0 || unit>2 ||
        !DateTime.TryParseExact((string)item.Attribute("start"),"yyyy-MM-dd",CultureInfo.InvariantCulture,DateTimeStyles.None,out date))continue;
     var targetDate=date;var targetUnit=unit;
     var link=new Button{Content=new[]{"日次","週次","月次"}[unit]+"　"+(string)item.Attribute("start")+" ～ "+(string)item.Attribute("end")+"　"+(string)item.Element("goal"),HorizontalAlignment=HorizontalAlignment.Left};
     link.Click+=(s,e)=>{At<DatePicker>("PlanAnchor").SelectedDate=targetDate;At<ComboBox>("PlanCadence").SelectedIndex=targetUnit;};
     history.Children.Add(link);
    }
   }catch(IOException ex){history.Children.Add(PlanLine(ex.Message));}catch(UnauthorizedAccessException ex){history.Children.Add(PlanLine(ex.Message));}
   if(history.Children.Count>0)rows.Children.Add(new Expander{Header="保存した期間計画（"+history.Children.Count+"）",Content=history});
  }
  ShowPeriodTasks(rows,snapshot);
  if(project!=null)return;
  var scheduled=new StackPanel();
  foreach(var root in DocumentRoots()){
   var entry=ReadCyclePlan(root);if(entry==null)continue;
   var path=root;
   var link=new Button{Content=ProjectName(path)+"　"+(entry.Name=="error"?entry.Value:(string)entry.Element("goal")),ToolTip=path,HorizontalAlignment=HorizontalAlignment.Left};
   link.Click+=(s,e)=>SelectCycleProject(path);
   scheduled.Children.Add(link);
  }
  if(scheduled.Children.Count>0)rows.Children.Add(new Expander{Header="同じ期間のプロジェクト計画（"+scheduled.Children.Count+" 件）",Content=scheduled});
 }
 static TextBlock PlanLine(string text,bool heading=false){
  return new TextBlock{Text=text,TextWrapping=TextWrapping.Wrap,FontWeight=heading?FontWeights.SemiBold:FontWeights.Normal,
   FontSize=heading?16:14,Margin=new Thickness(0,heading?10:3,0,3)};
 }
 void ShowPlanBrief(StackPanel rows,XElement plan,XElement snapshot,bool focusPlan){
  if(plan==null)return;
  if(plan.Name=="error"){rows.Children.Add(PlanLine("計画を読み込めませんでした。 "+plan.Value));return;}
  rows.Children.Add(PlanLine("この期間に行うこと",true));rows.Children.Add(PlanLine((string)plan.Element("goal")));
  rows.Children.Add(PlanLine("確認日　"+(string)plan.Attribute("review")));
  if(!String.IsNullOrWhiteSpace((string)plan.Element("criterion")))rows.Children.Add(PlanLine("達成条件　"+(string)plan.Element("criterion")));
  var tasks=snapshot.Elements("task").ToDictionary(t=>Value(t,"key"));
  var ordered=plan.Elements("step").ToList();
  int done=ordered.Count(step=>tasks.ContainsKey(Value(step,"key")) && (int)tasks[Value(step,"key")].Attribute("state")==3);
  rows.Children.Add(PlanLine(focusPlan?"実行順序":"計画の進捗　"+done+" / "+ordered.Count+" 件完了",true));
  int n=0;
  foreach(var step in ordered){
   var key=Value(step,"key");XElement task;
   bool exists=tasks.TryGetValue(key,out task);
   var button=new Button{Content=(++n)+".　"+(exists?Value(task,"title"):step.Value)+"　｜　"+(exists?states[(int)task.Attribute("state")]:"タスク削除済み"),IsEnabled=exists,HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,2,0,2)};
   button.Click+=(s,e)=>{if(Run(746,0,key))OpenWorkView(false);};rows.Children.Add(button);
  }
  if(ordered.Count==0)rows.Children.Add(PlanLine("実行タスクは未選択です。"));
 }
 readonly Dictionary<string,StackPanel> planEditors=new Dictionary<string,StackPanel>(StringComparer.OrdinalIgnoreCase);
 void ShowPlanEditor(string file){
  var pane=At<Border>("PlanEditorPane");
  StackPanel editor=null;
  if(file!=null)planEditors.TryGetValue(file,out editor);
  pane.Child=editor;pane.Visibility=Visible(editor!=null);
  At<StackPanel>("ProjectPhaseRows").Visibility=Visible(editor==null);
 }
 void EditCyclePlan(string project,XElement plan,XElement snapshot){
  string file=PeriodFile(project);
  if(planEditors.ContainsKey(file)){ShowPlanEditor(file);return;}
  int unit=PlanUnit;DateTime start=PeriodStart,end=PeriodEnd;
  var panel=new StackPanel();panel.Children.Add(PlanLine("計画の編集　"+PeriodLabel,true));

  var goal=new TextBox{Text=plan==null?"":(string)plan.Element("goal"),TextWrapping=TextWrapping.Wrap};
  var criterion=new TextBox{Text=plan==null?"":(string)plan.Element("criterion"),TextWrapping=TextWrapping.Wrap,AcceptsReturn=true,MinHeight=48};
  var review=new DatePicker{SelectedDate=plan==null?PeriodEnd:(DateTime?)plan.Attribute("review"),HorizontalAlignment=HorizontalAlignment.Left};
  var picker=new ComboBox{MinWidth=150,MaxWidth=450,DisplayMemberPath="Value"};
  var queue=new ListBox{MinHeight=72,MaxHeight=145,DisplayMemberPath="Value"};
  foreach(var field in new[]{new KeyValuePair<string,Control>("この期間に行うこと",goal),new KeyValuePair<string,Control>("達成条件（任意）",criterion),new KeyValuePair<string,Control>("確認日",review)}){
   panel.Children.Add(PlanLine(field.Key,true));AutomationProperties.SetName(field.Value,field.Key);panel.Children.Add(field.Value);
  }
  var available=snapshot.Elements("task").Where(t=>(int)t.Attribute("state")!=3).Select(t=>new XElement("step",new XAttribute("key",Value(t,"key")),Value(t,"title"))).ToList();
  if(plan!=null)foreach(var step in plan.Elements("step"))queue.Items.Add(new XElement(step));
  Action refresh=()=>{
   var used=new HashSet<string>(queue.Items.Cast<XElement>().Select(x=>Value(x,"key")));
   picker.ItemsSource=available.Where(x=>!used.Contains(Value(x,"key"))).ToList();
   picker.SelectedIndex=picker.Items.Count==0?-1:0;
  };
  refresh();panel.Children.Add(PlanLine("実行するタスクと順序",true));
  var add=PhaseButton("計画に追加",ActionIcon.Add);
  var select=new DockPanel();DockPanel.SetDock(add,Dock.Right);select.Children.Add(add);select.Children.Add(picker);panel.Children.Add(select);
  AutomationProperties.SetName(picker,"追加するタスク");AutomationProperties.SetName(queue,"実行順序");
  add.Click+=(s,e)=>{var value=picker.SelectedItem;if(value!=null){queue.Items.Add(value);queue.SelectedItem=value;refresh();}};
  panel.Children.Add(queue);
  var actions=new WrapPanel();panel.Children.Add(actions);
  foreach(var action in new[]{"上へ","下へ","計画から外す"}){
   var name=action;var button=PhaseButton(name,name=="上へ"?ActionIcon.Up:name=="下へ"?ActionIcon.Down:ActionIcon.Remove);actions.Children.Add(button);
   button.Click+=(s,e)=>{
    int i=queue.SelectedIndex;if(i<0)return;
    if(name=="計画から外す"){queue.Items.RemoveAt(i);queue.SelectedIndex=Math.Min(i,queue.Items.Count-1);refresh();return;}
    int target=i+(name=="上へ"?-1:1);if(target<0 || target>=queue.Items.Count)return;
    var value=queue.Items[i];queue.Items.RemoveAt(i);queue.Items.Insert(target,value);queue.SelectedIndex=target;
   };
  }
  var status=PlanLine("");var save=PhaseButton("計画を保存",ActionIcon.Save,true);
  var cancel=PhaseButton("キャンセル",ActionIcon.Cancel);
  var footer=new WrapPanel{Margin=new Thickness(20,6,20,12),HorizontalAlignment=HorizontalAlignment.Right};footer.Children.Add(save);footer.Children.Add(cancel);
  panel.Children.Add(status);panel.Children.Add(footer);
  Action close=()=>{planEditors.Remove(file);ShowPlanEditor(null);};
  cancel.Click+=(s,e)=>close();
  save.Click+=(s,e)=>{
   if(String.IsNullOrWhiteSpace(goal.Text)||!review.SelectedDate.HasValue){status.Text="この期間に行うことと確認日を入力してください。";return;}
   var document=new XElement("plan",new XAttribute("unit",unit),new XAttribute("start",start.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture)),new XAttribute("end",end.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture)),new XAttribute("review",review.SelectedDate.Value.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture)),new XElement("goal",goal.Text.Trim()),new XElement("criterion",criterion.Text.Trim()),queue.Items.Cast<XElement>().Select(x=>new XElement(x)));
   string temp=Path.Combine(Path.GetDirectoryName(file),Path.GetRandomFileName());
   try{
    Directory.CreateDirectory(Path.GetDirectoryName(file));document.Save(temp);
    if(File.Exists(file))File.Replace(temp,file,null);else File.Move(temp,file);
    close();PaintCycleDashboard();
   }catch(Exception ex){status.Text="計画を保存できませんでした。 "+ex.Message;}
   finally{if(File.Exists(temp))File.Delete(temp);}
  };
  planEditors[file]=panel;ShowPlanEditor(file);goal.Focus();
 }
}

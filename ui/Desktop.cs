using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text.RegularExpressions;
using System.Windows.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Xml.Linq;

internal sealed partial class Desktop {
 [DllImport("kagari_core",CharSet=CharSet.Unicode)] static extern IntPtr kagari_open(IntPtr owner);
 [DllImport("kagari_core")] static extern void kagari_close(IntPtr h);
 [DllImport("kagari_core",CharSet=CharSet.Unicode)] static extern IntPtr kagari_action(IntPtr h,int cmd,int index,string text);
 [DllImport("kagari_core")] static extern IntPtr kagari_rtf(IntPtr h,out int length);
 readonly Window window; IntPtr core; XElement data; bool drawing,searchComposing; string treeKey; int flags=-1;
 static readonly string[] states={"未着手","作業中","確認待ち","完了"}, colors={"#9BAAB4","#368BA6","#DC9139","#3F9675"};
 const string followupState="次の作業依頼待ち";
 static readonly string[] progressStates=states.Concat(new[]{followupState}).ToArray();
 static readonly string[] progressColors=colors.Concat(new[]{"#9873BC"}).ToArray();
 static readonly string[] progressLegendColors={"#485E6C","#17627D","#935108","#226348","#6B4690"};
 static readonly string[] progressAttributes={"a","b","c","d","e"};
 static readonly int[] progressOrder={0,4,1,2,3};
 readonly ImageSource[] icons=new ImageSource[2];
 static readonly string folder=AppDomain.CurrentDomain.BaseDirectory;
 T At<T>(string name) where T:FrameworkElement {return (T)window.FindName(name);}
 static Brush Color(string s){return (Brush)new BrushConverter().ConvertFromString(s);}
 static TextBlock Label(string s,double size){return new TextBlock{Text=s,FontSize=size,VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};}
 static ImageSource Icon(string name){return BitmapFrame.Create(new Uri(Path.Combine(folder,name)));}
 static string Value(XElement row,string field){return (string)row.Attribute(field)??"";}
 static string PathName(string p){return p.StartsWith(@"\\?\UNC\")?@"\\"+p.Substring(8):p.StartsWith(@"\\?\")?p.Substring(4):p;}
 static readonly Dictionary<string,DataTemplate> iconLabels=new Dictionary<string,DataTemplate>();
 static Button WithIcon(Button button,string glyph,ImageSource artwork=null){
  DataTemplate template;
  if(!iconLabels.TryGetValue(glyph,out template)){
   var row=new FrameworkElementFactory(typeof(StackPanel));row.SetValue(StackPanel.OrientationProperty,Orientation.Horizontal);
   FrameworkElementFactory icon;
   if(artwork==null){
    icon=new FrameworkElementFactory(typeof(TextBlock));icon.SetValue(TextBlock.TextProperty,glyph);
    icon.SetValue(TextBlock.FontFamilyProperty,new FontFamily("Segoe MDL2 Assets"));icon.SetValue(TextBlock.FontSizeProperty,15.0);
   }else{
    icon=new FrameworkElementFactory(typeof(Image));icon.SetValue(Image.SourceProperty,artwork);
    icon.SetValue(FrameworkElement.WidthProperty,18.0);icon.SetValue(FrameworkElement.HeightProperty,18.0);
   }
   icon.SetValue(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Center);icon.SetValue(FrameworkElement.MarginProperty,new Thickness(0,0,5,0));
   var label=new FrameworkElementFactory(typeof(TextBlock));label.SetBinding(TextBlock.TextProperty,new System.Windows.Data.Binding());
   row.AppendChild(icon);row.AppendChild(label);template=new DataTemplate{VisualTree=row};iconLabels.Add(glyph,template);
  }
  button.ContentTemplate=template;return button;
 }
 static Button Action(string label,int id,string hint){
  var b=new Button{Content=label,Tag=id,ToolTip=hint};AutomationProperties.SetName(b,hint);
  
  if(id>=150 && id<=153)WithIcon(b,new[]{"\uE8FD","\uE787","\uE823","\uE7BA"}[id-150]);
  return b;
 }
 string previewText, previewPath;
 static readonly string activationDir=Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA")??Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace","notification-clicks");
 static readonly Regex notificationUri=new Regex(@"\Akagari-task://open/([0-9]{1,20}-[0-9]{2}(?:~[0-9a-f]{32})?)\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
 FileSystemWatcher clicks;
 bool openingClick;
 bool nativeActionActive;
 readonly DispatcherTimer clickRetry=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(500)};
 sealed class NotificationBusyException:Exception {}
 static bool BusyResult(XElement result){return result.Name=="error" && result.Value=="処理中です";}
 static void QueueClick(string key){
  Directory.CreateDirectory(activationDir);
  string file=DateTime.UtcNow.Ticks.ToString("D19")+"_"+Guid.NewGuid().ToString("N")+"_"+key+".click";
  using(File.Create(Path.Combine(activationDir,file))){}
 }
 static readonly Regex guardNotificationUri=new Regex(@"\Akagari-alert://open/([1-9][0-9]{0,18})\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
 static void RegisterGuardProtocol(){
  using(var key=Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\Classes\kagari-alert")){
   key.SetValue("","URL:KAGARI alert");key.SetValue("URL Protocol","");
   using(var command=key.CreateSubKey(@"shell\open\command"))command.SetValue("","\""+typeof(Desktop).Assembly.Location+"\" --open-alert \"%1\"");
  }
 }
 void StartClicks(){
  if(String.IsNullOrEmpty(Environment.GetEnvironmentVariable("KAGARI_REPLY_FIXTURE")))RegisterGuardProtocol();
  clickRetry.Tick+=(s,e)=>{clickRetry.Stop();OpenClicks();};
  window.Activated+=(s,e)=>ScheduleClicks();
  Directory.CreateDirectory(activationDir);
  clicks=new FileSystemWatcher(activationDir,"*.click");
  clicks.Created+=(sender,args)=>ScheduleClicks();
  clicks.Error+=(sender,args)=>ScheduleClicks();
  clicks.EnableRaisingEvents=true;
  ScheduleClicks();
 }
 void ScheduleClicks(){
  if(clicks==null || window.Dispatcher.HasShutdownStarted)return;
  window.Dispatcher.BeginInvoke(DispatcherPriority.Background,new Action(OpenClicks));
 }
 static readonly Regex DesktopRoute=new Regex(@"\A(home|work|plan|check|act|review|analytics|news|jobs|guard|culture|skills|terminal|reply-[0-9a-f]{32}|task-[0-9a-fA-F]{32}(?:-(?:Plan|Do|Check|Act)(?:-(?:prev|next))?)?)\z");
 string[] ReplyTaskRow(string key){
  return File.ReadLines(Path.Combine(Path.GetDirectoryName(activationDir),"workspace.tsv")).Select(l=>l.Split('\t')).FirstOrDefault(r=>r.Length>20 && r[0]=="T" && r[20]==key);
 }
 void ReceiveDesktopReply(string token){
  var dir=Path.Combine(Path.GetDirectoryName(activationDir),"desktop-replies",token);
  if(!Directory.Exists(dir) || File.Exists(Path.Combine(dir,"claimed")))return;
  using(new FileStream(Path.Combine(dir,"claimed"),FileMode.CreateNew,FileAccess.Write,FileShare.None)){}
  string status;
  try{
   var key=File.ReadAllText(Path.Combine(dir,"task"));var expected=File.ReadAllText(Path.Combine(dir,"expected"));
   if(!Regex.IsMatch(key,@"\A[0-9a-fA-F]{32}\z") || !FlushProgress())throw new InvalidOperationException("開いている下書きを保存してください");
   var row=ReplyTaskRow(key);
   if(row==null || row[19]!=expected)throw new InvalidOperationException("タスクが更新されています");
   OpenDesktopRoute("task-"+key);window.UpdateLayout();SyncActivityDraft();
   if(!ReplyReady() || progressKey!=key)throw new InvalidOperationException("対象タスクの進行画面を開けません");
   var body=File.ReadAllText(Path.Combine(dir,"body"));
   if(expected.Length==0 && (progressEditor.RequestText().Length>0 || At<StackPanel>("ReplyImages").Children.Count>0))
    throw new InvalidOperationException("従来画面に未送信の下書きがあります");
   for(int i=At<StackPanel>("ReplyImages").Children.Count-1;i>=0;i--)progressEditor.RemoveImage(i);
   progressEditor.SetRequest(body);
   foreach(var path in Directory.GetFiles(dir,"image-*").OrderBy(v=>v,StringComparer.Ordinal))progressEditor.AddImage(path);
   if(!progressEditor.CanSend)throw new InvalidOperationException("現在は送信できません。進行画面を確認してください");
   progressEditor.SendRequest(true);SyncActivityDraft();
   var after=ReplyTaskRow(key);
   if(after==null || String.IsNullOrEmpty(after[19]) || after[19]==expected)throw new InvalidOperationException("送信記録を確認できません。履歴を確認してください");
   status="ok";
  }catch(Exception ex){status=ex.Message;}
  var temp=Path.Combine(dir,"result.tmp");File.WriteAllText(temp,status);File.Move(temp,Path.Combine(dir,"result"));
  foreach(var path in Directory.GetFiles(dir,"image-*").Concat(new[]{Path.Combine(dir,"body")})){try{File.Delete(path);}catch(IOException){}}
 }
 void OpenDesktopRoute(string route){
  if(route.StartsWith("reply-")){ReceiveDesktopReply(route.Substring(6));return;}
  if(!FlushProgress())return;
  switch(route){
   case "home":ShowCycleHome();return;
   case "work":OpenCyclePhase("Do");return;
   case "plan":OpenCycleDashboard("Plan");return;
   case "check":OpenCycleDashboard("Check");return;
   case "act":OpenCycleDashboard("Act");return;
   case "review":OpenReviewWork();return;
   case "analytics":OpenAnalytics();return;
   case "news":ShowNews();return;
   case "jobs":ShowJobs();return;
   case "guard":ShowGuard();return;
   case "culture":OpenCulture();return;
   case "skills":OpenSkillCatalog();return;
   case "terminal":ShowWorkspace();Run(116);return;
  }
  workspacePhase=null;doTaskList=false;OpenWorkView(false);
  if(!Run(746,0,route.Substring(5,32),true,false))return;
  if(route.Length>37){workspacePhase=route.Split('-')[2];doTaskList=workspacePhase=="Do";revealedPhaseTask=route.Substring(5,32);}
  OpenProgress();PaintNavigation();
  var parts=route.Split('-');if(parts.Length==4)RelateActivity(parts[3]=="prev");
 }
 void OpenClicks(){
  if(openingClick || clickRetry.IsEnabled || clicks==null || core==IntPtr.Zero)return;
  var pending=Directory.GetFiles(activationDir,"*.click").OrderBy(x=>x,StringComparer.Ordinal).ToArray();
  if(pending.Length==0)return;
  if(nativeActionActive || drawing || !window.IsEnabled || ComponentDispatcher.IsThreadModal){
   clickRetry.Start();return;
  }
  openingClick=true;
  try{
   foreach(string path in pending){
    string key=Path.GetFileNameWithoutExtension(path).Split('_').Last();
    var alert=key.StartsWith("alert-",StringComparison.Ordinal)?guardNotificationUri.Match("kagari-alert://open/"+key.Substring(6)):Match.Empty;
    if(key.StartsWith("desktop-") && DesktopRoute.IsMatch(key.Substring(8))){
     if(!key.StartsWith("desktop-reply-")){if(window.WindowState==WindowState.Minimized)window.WindowState=WindowState.Normal;window.Activate();}
     OpenDesktopRoute(key.Substring(8));File.Delete(path);continue;
    }
    if(!alert.Success && !notificationUri.IsMatch("kagari-task://open/"+key)){File.Delete(path);continue;}
    if(window.WindowState==WindowState.Minimized)window.WindowState=WindowState.Normal;
    window.Activate();
    if(alert.Success)ShowGuard(alert.Groups[1].Value);
    else if(key.Contains("~"))RevealApproval(key);
    else if(Run(715,0,key,true))Run(160,0,"",true);
    File.Delete(path);
   }
  }catch(NotificationBusyException){clickRetry.Start();}finally{openingClick=false;}
 }
 static Desktop(){
  EventManager.RegisterClassHandler(typeof(ComboBox), FrameworkElement.SizeChangedEvent,
   new SizeChangedEventHandler((sender,e)=>{
    var combo=(ComboBox)sender;
    combo.Clip=new RectangleGeometry(new Rect(e.NewSize),6,6);
   }));
 }
 static Image AgentIcon(ImageSource source,double size){
  return new Image{Source=source,Width=size,Height=size,Clip=new EllipseGeometry(new Rect(0,0,size,size))};
 }
 internal Desktop(){
 using(var fs=typeof(Desktop).Assembly.GetManifestResourceStream("KAGARI.Main.xaml")){window=(Window)XamlReader.Load(fs);}
 if(Application.Current!=null){
  foreach(var type in new[]{typeof(TextBox),typeof(Button)})
   Application.Current.Resources[type]=window.Resources[type];
 }
 At<Image>("Logo").Source=Icon("kagari.ico");
 window.Icon=File.Exists(Path.Combine(folder,"assets","kagari-taskbar.ico")) ? Icon(Path.Combine("assets","kagari-taskbar.ico")) : At<Image>("Logo").Source;
 At<Button>("ReceiptNewer").Click+=(s,e)=>ShowReceipt(receiptIndex-1);
 At<Button>("ReceiptOlder").Click+=(s,e)=>ShowReceipt(receiptIndex+1);
 At<Button>("ViewRegistered").Click+=(s,e)=>{
  var receipt=SelectedReceipt();
  if(receipt==null || (int)receipt.Attribute("parent")<0)return;
  collapsedTasks.Remove((int)receipt.Attribute("parent"));
  if(Run(715,0,Value(receipt,"key"))){
   var list=At<ListBox>("Tasks");
   if(list.SelectedItem!=null)list.ScrollIntoView(list.SelectedItem);
  }
 };
 At<MenuItem>("About").Click+=(sender,args)=>{args.Handled=true;ShowAbout();};
 var approvalPane=At<Border>("ApprovalPane");
 approvalPane.IsVisibleChanged+=(s,e)=>{if(approvalPane.IsVisible)RefreshApprovals();};
 At<ScrollViewer>("QueueColumn").SizeChanged+=(s,e)=>{
  var stack=At<Grid>("QueueStack");
  stack.Height=Math.Max(stack.MinHeight,e.NewSize.Height);
  At<ListBox>("ApprovalList").MaxHeight=Math.Min(200,Math.Max(110,stack.Height*0.38));
 };
 var askArt=Icon(@"assets\priority\ask-ai.png");
 WithIcon(At<Button>("Ask"),"ask-ai",askArt);WithIcon(At<Button>("OpenDocument"),"\uE8E5");
 WithIcon(At<Button>("ResetFilters"),"\uE894");WithIcon(At<Button>("Attach"),"\uE723");
 WithIcon(At<Button>("SharedProgress"),"\uE8A5");
 AutomationProperties.SetName(At<Button>("Layout"),"ペインのレイアウト");
 AutomationProperties.SetName(At<Button>("AddProject"),"プロジェクトを追加");
 icons[0]=Icon(@"assets\codex.ico");icons[1]=Icon(@"assets\claude.ico");
 var rail=At<Panel>("Rail");
 string[] railPaths={
  "M2,6 V4 H8 L10,6 H18 V16 H2 Z", // Projects
  "M2,3 H18 V17 H2 Z M5,7 L8,10 L5,13 M10,13 H15", // Terminal
  "M10,18 V10 M10,14 C4,14 2,10 2,6 C7,6 10,9 10,14 Z M10,11 C10,5 14,3 18,3 C18,8 15,11 10,11 Z",
  "M10,2 L17,5 V10 Q16,15 10,18 Q4,15 3,10 V5 Z", // Guard
  "M3,3 H17 V17 H3 Z M6,6 H14 M6,9 H14 M6,12 H10", // News
  "M2,7 H18 V17 H2 Z M7,7 V4 H13 V7 M2,11 H18", // Jobs
  "M2,5 H8 M12,5 H18 M2,10 H12 M16,10 H18 M2,15 H4 M8,15 H18 M8,3 H12 V7 H8 Z M12,8 H16 V12 H12 Z M4,13 H8 V17 H4 Z"
 };
 string[] hints={"プロジェクト・作業一覧","PowerShell","モデル培養","SHIRANUI","AIニュース","生成AI案件","共通スキル設定"};
 int[] cmds={185,116,731,732,733,734,850};
 for(int i=0;i<cmds.Length;i++){
  var button=Action("",cmds[i],hints[i]);
  button.Style=(Style)window.FindResource("RailButton");
  var icon=new Canvas{Width=20,Height=20};
  icon.Children.Add(new System.Windows.Shapes.Path{Data=Geometry.Parse(railPaths[i]),Stroke=Brushes.White,StrokeThickness=1.5,StrokeLineJoin=PenLineJoin.Round});
  button.Content=icon;
  switch(cmds[i]){
   case 731:cultureButton=button;break;
   case 732:guardButton=button;break;
   case 733:newsButton=button;break;
   case 734:jobsButton=button;break;
  }
  ToolTipService.SetPlacement(button,PlacementMode.Right);
  rail.Children.Add(button);
 }
 var projectButton=(Button)rail.Children[0];
 WireWorkNavigation();
 var railSettings=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace");
 ConfigureRailVisibility(At<ToggleButton>("ToolsToggle"),Path.Combine(railSettings,"tools-hidden"));
 ConfigureRailOrder(rail,Path.Combine(railSettings,"rail-order.txt"));
 Action<bool> focusSearch=selected=>{Selector.SetIsSelected(projectButton,!selected);};
 InitAnalytics();
 InitProgress();
 focusSearch(false);
 At<TreeView>("Tree").GotKeyboardFocus+=(s,e)=>focusSearch(false);
 At<TextBox>("Search").GotKeyboardFocus+=(s,e)=>{focusSearch(true);ApplySearchText((TextBox)s);};
 string[] documents={"仕様書","作業ログ","結果"};
 for(int i=0;i<documents.Length;i++)At<WrapPanel>("Tabs").Children.Insert(i+1,Action(documents[i],175+i,documents[i]));
 window.AddHandler(ButtonBase.ClickEvent,new RoutedEventHandler(Click));
 window.AddHandler(MenuItem.ClickEvent,new RoutedEventHandler(Click));
 var searchBox=At<TextBox>("Search");
 var matches=At<ListBox>("SearchMatches");
 var popup=At<Popup>("SearchPopup");
 matches.PreviewMouseLeftButtonUp+=(s,e)=>{
  var item=ItemsControl.ContainerFromElement(matches,e.OriginalSource as DependencyObject) as ListBoxItem;
  if(item!=null){OpenSearchMatch(item.Content as TaskMatch);e.Handled=true;}
 };
 searchBox.PreviewKeyDown+=(s,e)=>{
  if(!popup.IsOpen || searchComposing || matches.Items.Count==0)return;
  if(e.Key==Key.Enter){OpenSearchMatch(matches.SelectedItem as TaskMatch);e.Handled=true;}
  else if(e.Key==Key.Down || e.Key==Key.Up){
   matches.SelectedIndex=Math.Max(0,Math.Min(matches.Items.Count-1,matches.SelectedIndex+(e.Key==Key.Down?1:-1)));
   matches.ScrollIntoView(matches.SelectedItem);e.Handled=true;
  }
 };
 TextCompositionManager.AddPreviewTextInputStartHandler(searchBox,(s,e)=>searchComposing=true);
 searchBox.AddHandler(TextCompositionManager.PreviewTextInputEvent,new TextCompositionEventHandler((s,e)=>{
  if(!searchComposing)return;
  searchComposing=false;
  searchBox.Dispatcher.BeginInvoke(new Action(()=>ApplySearchText(searchBox)));
 }),true);
 searchBox.LostKeyboardFocus+=(s,e)=>{if(searchComposing){searchComposing=false;searchBox.Dispatcher.BeginInvoke(new Action(()=>ApplySearchText(searchBox)));}};
 searchBox.TextChanged+=(s,e)=>ApplySearchText(searchBox);
 AutomationProperties.SetName(At<TextBox>("Search"),"タスク検索");
 var filters=At<WrapPanel>("AgentFilters");
 var bulkTools=(Panel)At<Button>("ResetFilters").Parent;
 bulkTools.Children.Add(bulkEdit);bulkTools.Children.Add(bulkUndo);
 var candidates=new Button{Content="次の依頼候補",ToolTip="選択プロジェクトの依頼待ちを絞り込み前の全件から表示"};
 candidates.Click+=(s,e)=>OpenFollowupCandidates();bulkTools.Children.Add(candidates);
 bulkEdit.Click+=(s,e)=>OpenBulkEdit();
 bulkUndo.Click+=(s,e)=>Run(742);
 string[] agents={"全担当","Codex","Claude Code"};
 for(int i=0;i<agents.Length;i++){
  int index=i;
  FrameworkElement icon=i==0?(FrameworkElement)new TextBlock{Text="\uE716",FontFamily=new FontFamily("Segoe MDL2 Assets"),FontSize=18}:AgentIcon(icons[i-1],20);
  var identity=new StackPanel{Orientation=Orientation.Horizontal};identity.Children.Add(icon);
  var agentLabel=Label(agents[i],13);agentLabel.Margin=new Thickness(4,0,0,0);identity.Children.Add(agentLabel);
  var filter=new RadioButton{Content=identity,GroupName="QueueAgent",ToolTip=agents[i],Margin=new Thickness(0,2,8,2),MinHeight=32,VerticalContentAlignment=VerticalAlignment.Center};
  AutomationProperties.SetName(filter,agents[i]);filters.Children.Add(filter);
  filter.Checked+=(s,e)=>{if(!drawing)Run(707,index,"");};
 }
  StartQueueFilter();
 window.PreviewKeyDown+=(s,e)=>{
  if(e.Key==Key.F && Keyboard.Modifiers==ModifierKeys.Control){At<TextBox>("Search").Focus();At<TextBox>("Search").SelectAll();e.Handled=true;}
  if(e.Key==Key.Escape && !searchComposing && At<TextBox>("Search").IsKeyboardFocused){At<TextBox>("Search").Clear();e.Handled=true;}
 };
 var tasks=At<ListBox>("Tasks");tasks.SelectionChanged+=(s,e)=>{var row=tasks.SelectedItem as ListBoxItem;if(!drawing && row!=null)OpenQueueTaskDocument((int)row.Tag);};
 tasks.MouseDoubleClick+=(s,e)=>{if(tasks.SelectedItem!=null)Run(160);};
 var tree=At<TreeView>("Tree");tree.SelectedItemChanged+=(s,e)=>{var item=e.NewValue as TreeViewItem;if(drawing||item==null)return;SelectExplorerItem(item);};
 At<ListBox>("DocumentHeadings").SelectionChanged+=(s,e)=>{
  var item=At<ListBox>("DocumentHeadings").SelectedItem as ListBoxItem;
  if(item!=null){At<Expander>("DocumentOutline").IsExpanded=false;((Paragraph)item.Tag).BringIntoView();At<ListBox>("DocumentHeadings").SelectedIndex=-1;}
 };
 WireProjectDocuments();WireWorkStages();WireAdaptiveExplorer();
 kagari_attachment_preview(attachmentPreview);
 window.SourceInitialized+=(s,e)=>{core=kagari_open(new WindowInteropHelper(window).Handle);if(core==IntPtr.Zero)throw new InvalidOperationException("ワークスペースを読み込めません");Run(0);ShowCycleHome();StartClicks();StartUsage();StartQueueStatus();StartReconciliation();};
 window.Closed+=(s,e)=>{StopReconciliation();CancelTaskDocumentSearch();queueTimer.Stop();clickRetry.Stop();usageTimer.Stop();if(clicks!=null){clicks.Dispose();clicks=null;}if(core!=IntPtr.Zero)kagari_close(core);};
 }
 readonly Button bulkEdit=new Button{Content="一括変更"};
 readonly Button bulkUndo=new Button{Content="一括変更を取り消す"};
 void OpenBulkEdit(){
  var dialog=new Window{Owner=window,Title="タスクの一括変更",Width=520,Height=550,MinHeight=420,MinWidth=360,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var panel=new DockPanel{Margin=new Thickness(16)};dialog.Content=panel;
  var hint=Label("変更するタスクを選択（クリックで追加・解除）",14);
  DockPanel.SetDock(hint,Dock.Top);panel.Children.Add(hint);
  var options=new StackPanel{Margin=new Thickness(0,10,0,0)};
  DockPanel.SetDock(options,Dock.Bottom);panel.Children.Add(options);
  Func<string,string[],ComboBox> field=(label,values)=>{
   options.Children.Add(Label(label,14));var box=new ComboBox{Margin=new Thickness(0,0,0,4)};
   foreach(var value in values)box.Items.Add(value);
   box.SelectedIndex=0;options.Children.Add(box);return box;
  };
  var parent=field("親タスク",new[]{"変更しない","親なし"});
  var agent=field("担当",new[]{"変更しない","Codex","Claude Code"});
  var status=field("状態",new[]{"変更しない"}.Concat(states).ToArray());
  var buttons=new WrapPanel{HorizontalAlignment=HorizontalAlignment.Right};options.Children.Add(buttons);
  var cancel=new Button{Content="キャンセル",IsCancel=true};buttons.Children.Add(cancel);
  var apply=new Button{Content="0件に適用",IsEnabled=false};buttons.Children.Add(apply);
  var list=new ListBox{SelectionMode=SelectionMode.Multiple};panel.Children.Add(list);
  foreach(var t in data.Elements("task").Where(t=>Value(t,"context")!="true")){
   var item=new ListBoxItem{Content=ProjectName(PathName(Value(t,"project")))+"　"+Value(t,"title"),Tag=Value(t,"id")};
   list.Items.Add(item);
  }
  Func<string> selected=()=>String.Join(",",list.SelectedItems.Cast<ListBoxItem>().Select(item=>(string)item.Tag));
  Action update=()=>{
   int count=list.SelectedItems.Count;apply.Content=count+"件に適用";
   apply.IsEnabled=count>0 && (parent.SelectedIndex>0 || agent.SelectedIndex>0 || status.SelectedIndex>0);
  };
  list.SelectionChanged+=(s,e)=>{
   var previous=parent.SelectedItem as ComboBoxItem;
   int index=parent.SelectedIndex;
   while(parent.Items.Count>2)parent.Items.RemoveAt(parent.Items.Count-1);
   parent.SelectedIndex=index==1?1:0;
   if(list.SelectedItems.Count>0){
    var result=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,743,0,selected())));
    foreach(var p in result.Elements("parent")){
     var item=new ComboBoxItem{Content=p.Value,Tag=Value(p,"id")};parent.Items.Add(item);
     if(previous!=null && Equals(previous.Tag,item.Tag))parent.SelectedItem=item;
    }
   }
   update();
  };
  parent.SelectionChanged+=(s,e)=>update();agent.SelectionChanged+=(s,e)=>update();status.SelectionChanged+=(s,e)=>update();
  apply.Click+=(s,e)=>{
   string p=parent.SelectedIndex==0?"keep":parent.SelectedIndex==1?"root":(string)((ComboBoxItem)parent.SelectedItem).Tag;
   string a=agent.SelectedIndex==0?"keep":(agent.SelectedIndex-1).ToString();
   string st=status.SelectedIndex==0?"keep":(status.SelectedIndex-1).ToString();
   if(Run(741,0,String.Join("|",selected(),p,a,st)))dialog.DialogResult=true;
  };
  dialog.ShowDialog();
 }
 readonly HashSet<int> collapsedUnfilteredTasks=new HashSet<int>(),collapsedFilteredTasks=new HashSet<int>();
 HashSet<int> collapsedTasks {get{return queueFiltered?collapsedFilteredTasks:collapsedUnfilteredTasks;}}
 string queueFilterSignature;
 string queueProject;
 const int ActiveQueueStates=1|2|4|8, AllQueueStates=31;
 string entryParent="";
 void BeginTaskEntry(XElement parent){
  if(!data.Elements("project").Any()){At<TextBlock>("TaskEntryResult").Text="先にプロジェクトを選択してください。";return;}
  if(parent!=null && (flags&8)!=0 && !Run(197))return;
  var entry=At<StackPanel>("TaskEntry");
  var host=At<Border>(parent==null?"QueueEntryHost":"ChildEntryHost");
  if(entry.Parent!=host){
   ((Border)entry.Parent).Child=null;host.Child=entry;
  }
  if(entryParent!=(parent==null?"":Value(parent,"key"))){At<TextBox>("TaskEntryTitle").Clear();At<TextBox>("TaskEntryNote").Clear();}
  At<StackPanel>("TaskEntryDetails").Visibility=Visibility.Visible;
  At<ComboBox>("TaskEntryAgent").SelectedIndex=parent==null?Math.Max(0,(int)data.Attribute("agent")-1):(int)parent.Attribute("agent");
  entryParent=parent==null?"":Value(parent,"key");
  At<TextBlock>("TaskEntryLabel").Text=parent==null?"タスク名（省略可）":"子タスク名（省略可）　／　"+Value(parent,"title");
  At<TextBlock>("TaskEntryResult").Text="";
  entry.Visibility=Visibility.Visible;
  window.Dispatcher.BeginInvoke(DispatcherPriority.Input,new Action(()=>{
   if(!entry.IsVisible)return;
   entry.UpdateLayout();
   entry.BringIntoView();
   Keyboard.Focus(At<TextBox>("TaskEntryTitle"));
  }));
 }
 void CloseTaskEntry(){
  At<StackPanel>("TaskEntry").Visibility=Visibility.Collapsed;
  At<TextBox>("TaskEntryTitle").Clear();At<TextBox>("TaskEntryNote").Clear();entryParent="";
 }
 void WireTaskEntry(){
  var title=At<TextBox>("TaskEntryTitle");var save=At<Button>("TaskEntrySave");
  var note=At<TextBox>("TaskEntryNote");var send=At<Button>("TaskEntrySend");
  Action update=()=>{save.IsEnabled=send.IsEnabled=!String.IsNullOrWhiteSpace(title.Text) || !String.IsNullOrWhiteSpace(note.Text);};
  title.TextChanged+=(s,e)=>update();note.TextChanged+=(s,e)=>update();
  Action<bool> submit=dispatch=>{
   string body=note.Text.Trim(),name=title.Text.Trim();
   if(name.Length==0 && body.Length>0){name=body.Split('\n')[0].Trim();if(name.Length>80)name=name.Substring(0,80);}
   if(name.Length>0 && workspacePhase=="Plan" && At<Grid>("Workspace").IsVisible && !Regex.IsMatch(name,@"^(計画|実行|チェック|改善)\s*[｜|]"))name="計画｜"+name;
   bool child=entryParent.Length>0;
   int agent=At<ComboBox>("TaskEntryAgent").SelectedIndex;
   if(name.Length==0 || !Run(778,dispatch?agent+1:0,entryParent+"\n"+name+"\n"+body))return;
   var error=data.Element("initialRequestError");
   CloseTaskEntry();At<TextBlock>("TaskEntryResult").Text=error!=null?"登録済み　依頼の開始時にエラー　"+error.Value:dispatch?((ComboBoxItem)At<ComboBox>("TaskEntryAgent").SelectedItem).Content+" に依頼しました　"+name:"登録しました　"+name;
   var list=At<ListBox>("Tasks");
   if((child || dispatch) && list.SelectedItem!=null){list.ScrollIntoView(list.SelectedItem);list.Focus();}
  };
  save.Click+=(s,e)=>submit(false);send.Click+=(s,e)=>submit(true);
  At<Button>("TaskEntryCancel").Click+=(s,e)=>CloseTaskEntry();
  title.KeyDown+=(s,e)=>{
   if(e.Key==Key.Enter){e.Handled=true;if(!e.IsRepeat){note.Focus();}}
   else if(e.Key==Key.Escape){e.Handled=true;CloseTaskEntry();}
  };
 }
 void StartQueueFilter(){
  var boxes=At<WrapPanel>("QueueFilter").Children.Cast<CheckBox>().ToArray();
  foreach(var box in boxes){
   box.Margin=new Thickness(0,2,10,2);box.VerticalContentAlignment=VerticalAlignment.Center;
   box.Click+=(s,e)=>{
    int mask=0;
    if(box==boxes[0])mask=box.IsChecked==true?AllQueueStates:0;
    else for(int i=1;i<boxes.Length;i++)if(boxes[i].IsChecked==true)mask|=1<<(i-1);
    Run(723,mask,"mask");PaintNavigation();
   };
  }
 }
 void PaintQueueFilter(int mask){
  var boxes=At<WrapPanel>("QueueFilter").Children;
  ((CheckBox)boxes[0]).IsChecked=mask==AllQueueStates?true:mask==0?(bool?)false:null;
  for(int i=1;i<boxes.Count;i++)((CheckBox)boxes[i]).IsChecked=(mask&(1<<(i-1)))!=0;
 }
 bool queueFiltered;
 double? unfilteredOffset;
 static ScrollViewer QueueScroll(DependencyObject element){
  var scroll=element as ScrollViewer;
  if(scroll!=null)return scroll;
  for(int i=0;i<VisualTreeHelper.GetChildrenCount(element);i++){
   scroll=QueueScroll(VisualTreeHelper.GetChild(element,i));
   if(scroll!=null)return scroll;
  }
  return null;
 }
 void TaskProgress(StackPanel panel,XElement task){
  int total=(int)task.Attribute("children"), done=(int)task.Attribute("childrenDone"), state=(int)task.Attribute("state");
  string progress=total>0?String.Format("子タスク {0}/{1} 完了",done,total):"段階　"+states[state];
  int waiting=(int)task.Attribute("childrenWaiting");
  if(waiting>0)progress+="　確認待ち "+waiting+"件";
  var strip=new DockPanel{Margin=new Thickness(0,4,0,0)};
  bool showChildren=total>0 && done<total;
  var bar=new ProgressBar{Visibility=Visible(state!=3),Minimum=0,Maximum=showChildren?total:3,Value=showChildren?done:state,Width=48,Height=7,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,8,0),
   ToolTip=showChildren?"直下の子タスクの完了割合（絞り込み前）":"状態に応じた段階。未着手 → 作業中 → 確認待ち → 完了"};
  AutomationProperties.SetName(bar,progress);DockPanel.SetDock(bar,Dock.Left);strip.Children.Add(bar);if(total>0){var count=Label(done+"/"+total,13);count.ToolTip=progress;count.Margin=new Thickness(0,0,8,0);DockPanel.SetDock(count,Dock.Left);strip.Children.Add(count);}
  bar.ToolTip=progress+"　"+(total>0 && !showChildren?"親タスク："+states[state]+"　":"")+bar.ToolTip;
  string condition=Value(task,"condition"),goal=Value(task,"goal");
  string summary=condition.Length>0?condition:goal.Length>0?goal:total>0?"子タスクの完了を確認（既定）":"未設定";
  var text=Label("完了条件　"+summary,13);text.TextWrapping=TextWrapping.NoWrap;text.TextTrimming=TextTrimming.CharacterEllipsis;text.ToolTip=summary;
  strip.Children.Add(text);panel.Children.Add(strip);
 }
 void OpenFollowupCandidates(){
  var snapshot=ApprovalAction(768,"");
  if(snapshot.Name!="candidates"){MessageBox.Show(window,snapshot.Value);return;}
  var rows=snapshot.Elements("candidate").ToArray();
  var dialog=new Window{Title=followupState+"（"+rows.Length+"件・絞り込み前）",Owner=window,Width=620,Height=480,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var list=new StackPanel{Margin=new Thickness(12)};
  dialog.Content=new ScrollViewer{Content=list,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
  if(rows.Length==0)list.Children.Add(Label("次の作業依頼を待つタスクはありません。",14));
  foreach(var row in rows){
   string key=Value(row,"key"),version=Value(row,"version"),title=Value(row,"title");
   var heading=Label(title,16);heading.FontWeight=FontWeights.SemiBold;heading.TextWrapping=TextWrapping.Wrap;list.Children.Add(heading);
   var pending=new TextBlock{Text="最新回答の未決事項\n"+row.Element("pending").Value,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,4,0,6)};
   list.Children.Add(pending);
   list.Children.Add(Label("次の依頼文",13));
   var field=new TextBox{Text=row.Element("draft").Value,AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,MinHeight=54,MaxHeight=160,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
   AutomationProperties.SetName(field,title+" の次の依頼文");list.Children.Add(field);
   var save=new Button{Content="下書きを保存",HorizontalAlignment=HorizontalAlignment.Right,Margin=new Thickness(0,4,0,14),IsEnabled=false};
   list.Children.Add(save);
   field.TextChanged+=(s,e)=>{save.IsEnabled=true;save.Content="下書きを保存";};
   save.Click+=(s,e)=>{
    string payload=key+"\n"+version+"\n"+field.Text;
    if(payload.Length>32768){MessageBox.Show(dialog,"依頼文が長すぎます。短くしてから保存してください。");return;}
    var result=ApprovalAction(769,payload);
    if(result.Name!="saved"){MessageBox.Show(dialog,result.Value);return;}
    version=Value(result,"version");pending.Text="最新回答の未決事項\n"+result.Value;
    save.IsEnabled=false;save.Content="保存済み";
   };
  }
  dialog.ShowDialog();Run(0);
 }
 void EditCondition(XElement task){
  var dialog=new Window{Title="完了条件",Owner=window,Width=450,Height=185,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var box=new StackPanel{Margin=new Thickness(12)};dialog.Content=box;box.Children.Add(Label(Value(task,"title"),15));
  var field=new TextBox{Text=Value(task,"condition"),MaxLength=240,Margin=new Thickness(0,8,0,8)};box.Children.Add(field);
  var save=new Button{Content="保存",IsDefault=true,HorizontalAlignment=HorizontalAlignment.Right};
  box.Children.Add(save);save.Click+=(s,e)=>{if(Run(765,0,Value(task,"key")+"\n"+field.Text))dialog.DialogResult=true;};
  dialog.Loaded+=(s,e)=>{field.Focus();field.SelectAll();};dialog.ShowDialog();
 }
 ContextMenu TaskMenu(int index,XElement task){
  string title=Value(task,"title");
  var menu=new ContextMenu();
  var child=new MenuItem{Header="＋ 子タスクを作成…"};
  child.Click+=(sender,args)=>{args.Handled=true;collapsedTasks.Remove(index);menu.IsOpen=false;BeginTaskEntry(task);};
  menu.Items.Add(child);
  var move=new MenuItem{Header="親タスクを変更"};
  move.Items.Add(new MenuItem());
  move.SubmenuOpened+=(sender,args)=>{
   if(args.OriginalSource!=move)return;
   move.Items.Clear();
   var root=new MenuItem{Header="最上位に移動"};
   root.Click+=(o,e)=>{e.Handled=true;Run(721,index,"root");};move.Items.Add(root);
   var parents=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,722,index,"")));
   foreach(var candidate in parents.Elements("parent")){
    int id=(int)candidate.Attribute("id");
    var item=new MenuItem{Header=candidate.Value};
    item.Click+=(o,e)=>{e.Handled=true;collapsedTasks.Remove(id);Run(721,index,id.ToString());};
    move.Items.Add(item);
   }
  };
  menu.Items.Add(move);
  var remove=new MenuItem{Header="タスクを削除…"};
  remove.Click+=(sender,args)=>{
   args.Handled=true;
   var answer=MessageBox.Show(window,"「"+title+"」を作業キューから削除しますか？\n子タスクはひとつ上の階層に移ります。セッション履歴とタスク資料は保持されます。",
    "タスクの削除",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No);
   if(answer==MessageBoxResult.Yes){collapsedUnfilteredTasks.Clear();collapsedFilteredTasks.Clear();Run(714,index);}
  };
  menu.Items.Add(remove);
  return menu;
 }
 Button StatusButton(int task,int current,string title){
  var button=new Button{Content=states[current]+" ▾",Padding=new Thickness(6,2,6,2),FontSize=13,Margin=new Thickness(0,0,6,0),Background=Color(new[]{"#E6EBEF","#D6ECF3","#FBE7C9","#D8EDE2"}[current]),ToolTip="状態を変更"};
  AutomationProperties.SetName(button,title+" の状態を変更　"+states[current]);
  button.MouseDoubleClick+=(s,e)=>e.Handled=true;
  button.Click+=(s,e)=>{
   e.Handled=true;
   var menu=new ContextMenu{PlacementTarget=button,Placement=PlacementMode.Bottom};
   for(int n=0;n<states.Length;n++){
    int status=n;
    var item=new MenuItem{Header=states[n],IsCheckable=true,IsChecked=n==current};
    item.Click+=(sender,args)=>{args.Handled=true;if(status!=current)Run(711,task,status.ToString());};
    menu.Items.Add(item);
   }
   menu.IsOpen=true;
  };
  return button;
 }
 string DocumentProject(){
  var active=data.Elements("task").FirstOrDefault(t=>(int)t.Attribute("id")==(int)data.Attribute("task"));
  var selected=data.Elements("project").ElementAtOrDefault((int)data.Attribute("project"));
  return PathName(active!=null?Value(active,"project"):selected!=null?selected.Value:"");
 }
 void Click(object s,RoutedEventArgs e){
 var b=(e.OriginalSource as FrameworkElement);if(b==null)return;
 if(b.Name=="Layout"){LayoutMenu();return;}
 if(b.Name=="OpenDocument"){
  ShowTaskResourceTab(null);
  string project=DocumentProject();if(project.Length==0)return;
  string root=project.TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
  var picker=new Microsoft.Win32.OpenFileDialog{InitialDirectory=root,Filter="Markdown|*.md;*.markdown"};
  if(picker.ShowDialog(window)==true){
   if(picker.FileName.StartsWith(root,StringComparison.OrdinalIgnoreCase))Run(704,0,picker.FileName.Substring(root.Length));
   else MessageBox.Show(window,"選択中のプロジェクト内のMarkdownを選んでください。","KAGARI");
  }
  return;
 }
 if(b.Tag==null)return;string t=b.Tag.ToString();int id;
 if(t=="175" || t=="176" || t=="177")ShowTaskResourceTab(null);
 if(t=="news"){ShowNews();return;}if(t=="guard"){ShowGuard();return;}if(t=="exit"){window.Close();return;}if(t=="log"){var f=new Microsoft.Win32.OpenFileDialog{Filter="ログ|*.log;*.txt|すべて|*.*"};if(f.ShowDialog(window)==true){Run(705,0,f.FileName);}return;}
 if(!int.TryParse(t,out id))return;

 if(id==127 && At<Border>("HomePage").IsVisible)OpenWorkView(false);
 if(id==850){OpenSkillCatalog();return;}
 if(id==734){ShowJobs();return;}
 if(id==733){ShowNews();return;}
 if(id==732){ShowGuard();return;}
 if(id==731){OpenCulture();return;}
 if(id==730){OpenCyclePhase("Check");return;}
 if(new[]{186,190,121,115,116,710}.Contains(id))ShowWorkspace();
 if(id==185){OpenTaskList(AllQueueStates);if(narrowExplorer){temporaryExplorer=true;RefreshAdaptiveExplorer();}else if((flags&1)!=0)Run(194);At<TreeView>("Tree").Focus();return;}
 if(id==186){At<TextBox>("Search").Focus();At<TextBox>("Search").SelectAll();return;}
 if(id==121 && (flags&8)!=0)Run(197);Run(id);
 }
 [DllImport("kagari_core",CharSet=CharSet.Unicode)]
 static extern IntPtr kagari_phase_action(IntPtr h,int id,int index,string text,int phase,string members);
 IntPtr WorkspaceAction(int id,int index,string text){
  if(workspacePhase==null || workspacePhase=="Do" || !At<Grid>("Workspace").IsVisible || data==null)
   return kagari_action(core,id,index,text);
  var keys=new HashSet<string>();
  if(workspacePhase!="Plan" && revealedPhaseTask!=null)keys.Add(revealedPhaseTask);
  if(workspacePhase!="Do"){
   string suffix=Path.DirectorySeparatorChar+Path.GetFileName(PeriodFile(null))+"/"+workspacePhase;
   foreach(var link in SavedPhaseLinks().Elements("link")){
    if(Value(link,"view").EndsWith(suffix,StringComparison.OrdinalIgnoreCase))keys.Add(Value(link,"source"));
    if(Value(link,"targetView").EndsWith(suffix,StringComparison.OrdinalIgnoreCase))keys.Add(Value(link,"target"));
   }
  }
  return kagari_phase_action(core,id,index,text,Array.IndexOf(RelationPhases,workspacePhase),String.Join("\n",keys));
 }
 bool Run(int id,int index=0,string text="",bool notification=false,bool navigateDocument=true){
 if(core==IntPtr.Zero)return false;
 if(workspacePhase!=null && At<Grid>("Workspace").IsVisible && (id==701 || id==709) && data!=null){
  int project=id==701?index:(int)data.Attribute("project");
  if(project>=0){id=751;index=project;text=workspacePhase=="Do"?"active":"";}
 }
 if(id==113){BeginTaskEntry(null);return true;}
 if(id==115 || id==160)return OpenProgress();
 if(!FlushProgress())return false;
 if(nativeActionActive){if(notification)throw new NotificationBusyException();return false;}
 if(id==702 || id==746 || id==715 || id==701 || id==751 || id==704 || id==717 || id==767 || (id>=175 && id<=177))CancelTaskDocumentSearch();
 bool modal=new[]{103,115,127,160,190,192,747,749}.Contains(id);
 try{
  XElement result;nativeActionActive=true;
  try{if(modal)window.IsEnabled=false;result=XElement.Parse(Marshal.PtrToStringUni(WorkspaceAction(id,index,text)));}
  finally{nativeActionActive=false;}
  if(notification && BusyResult(result))throw new NotificationBusyException();
  if(result.Name=="error"){MessageBox.Show(window,result.Value,"KAGARI");return false;}data=result;drawing=true;Paint(id);
  if(id==751 && workspacePhase!=null && At<Grid>("Workspace").IsVisible){
   ShowTaskResourceTab("ProgressTab");
  }else if(id==701 || id==751 || id==748)OpenSelectedProjectDocument();
  else if(id==127 || id==708)OpenProjectHome();
  else if(id==175 && String.IsNullOrWhiteSpace(Value(data.Element("preview"),"path")))OpenProjectSpecFallback();
  else if(navigateDocument && (id==702 || id==746 || id==715))NavigateTaskDocument();
  return true;}
 finally{drawing=false;if(modal){window.IsEnabled=true;window.Activate();ScheduleClicks();}}
 }
 static async System.Threading.Tasks.Task LoadPublishedVersion(TextBlock value,CancellationToken cancellation){
  try{
   using(var client=new System.Net.Http.HttpClient{Timeout=TimeSpan.FromSeconds(8)})
   using(var response=await client.GetAsync("https://raw.githubusercontent.com/norimaki1219-cmyk/KAGARI/main/Cargo.toml",cancellation)){
    response.EnsureSuccessStatusCode();
    string manifest=await response.Content.ReadAsStringAsync();
    var package=Regex.Match(manifest,@"(?ms)^\[package\]\s*$(.*?)(?=^\[|\z)");
    var version=Regex.Match(package.Groups[1].Value,@"(?m)^version\s*=\s*""([^""]+)""");
    value.Text=version.Success?"v"+version.Groups[1].Value:"バージョン情報を取得できません";
   }
  }catch(System.Net.Http.HttpRequestException){value.Text="取得できません（通信エラー）";}
   catch(OperationCanceledException){if(!cancellation.IsCancellationRequested)value.Text="取得できません（タイムアウト）";}
 }
 void ShowAbout(){
  var dialog=new Window{Owner=window,Title="バージョンと仕様",SizeToContent=SizeToContent.WidthAndHeight,ResizeMode=ResizeMode.NoResize,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var panel=new StackPanel{Margin=new Thickness(24),MinWidth=350};
  var title=Label("KAGARI（篝）",22);title.FontWeight=FontWeights.SemiBold;panel.Children.Add(title);
  var grid=new Grid{Margin=new Thickness(0,14,0,0)};
  grid.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});grid.ColumnDefinitions.Add(new ColumnDefinition());
  string[,] specs={{"使用中のバージョン","v"+Value(data,"version")},{"最新公開版（main）","確認中…"},{"対応OS","Windows 11（x64）"},{"画面 / 処理","WPF / Rust"},{"対応AI","Codex・Claude Code"},{"セキュリティ連携","SHIRANUI 監視状態・アラート履歴"}};
  TextBlock published=null;
  for(int i=0;i<specs.GetLength(0);i++){
   grid.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
   for(int col=0;col<2;col++){
    var cell=Label(specs[i,col],15);cell.Margin=new Thickness(0,4,16,4);
    Grid.SetRow(cell,i);Grid.SetColumn(cell,col);grid.Children.Add(cell);
    if(i==1 && col==1)published=cell;
   }
  }
  panel.Children.Add(grid);
  dialog.PreviewKeyDown+=(sender,args)=>{if(args.Key==Key.Escape){args.Handled=true;dialog.Close();}};
  dialog.Content=panel;
  using(var cancel=new CancellationTokenSource()){
   dialog.Loaded+=async(sender,args)=>await LoadPublishedVersion(published,cancel.Token);
   dialog.Closed+=(sender,args)=>cancel.Cancel();
   dialog.ShowDialog();
  }
 }
 void LayoutMenu(){var m=new ContextMenu();string[] names={"エクスプローラー","プロジェクト別の進捗","作業キュー","タスク資料","左右に分割","上下に分割","標準に戻す"};for(int i=0;i<7;i++){if(i==4||i==6)m.Items.Add(new Separator());int id=194+i;var item=new MenuItem{Header=names[i],IsCheckable=i<6,IsChecked=i<4?(flags&(1<<i))==0:i==4?(flags&16)==0:i==5&&(flags&16)!=0};item.Click+=(s,e)=>Run(id);m.Items.Add(item);}m.PlacementTarget=At<Button>("Layout");m.Placement=PlacementMode.Bottom;m.IsOpen=true;}
 readonly DispatcherTimer queueTimer=new DispatcherTimer();
 XElement[] receipts=new XElement[0];
 int receiptIndex;
 XElement SelectedReceipt(){return receipts.ElementAtOrDefault(receiptIndex);}
 void ShowReceipt(int index){
  if(index<0 || index>=receipts.Length)return;
  receiptIndex=index;
  var receipt=receipts[index];
  At<TextBlock>("ReceiptPosition").Text=(index==0?"最新　":"")+(index+1)+" / "+receipts.Length;
  At<Button>("ReceiptNewer").IsEnabled=index>0;
  At<Button>("ReceiptOlder").IsEnabled=index+1<receipts.Length;
  string source=Value(receipt,"name");
  At<TextBlock>("ReceiptSource").Text=String.IsNullOrWhiteSpace(source)?"登録元の記録なし":source;
  int added=(int)receipt.Attribute("added"),existing=(int)receipt.Attribute("existing"),failed=(int)receipt.Attribute("failed");
  var summary=new List<string>{added==0?"追加されたタスクはありません":"追加されたタスク　"+added+"件"};
  if(existing>0)summary.Add("登録済み "+existing+"件");
  if(failed>0)summary.Add("登録失敗 "+failed+"件");
  At<TextBlock>("QueueCounts").Text=String.Join("　",summary);
  var titles=At<TextBlock>("AddedTaskTitles");
  titles.Text=String.Join("\n",receipt.Elements("added").Select(t=>"・"+t.Value));
  titles.Visibility=Visible(added>0);
  At<Button>("ViewRegistered").Visibility=Visible((int)receipt.Attribute("parent")>=0);
 }
 void PaintQueueResults(){
  var previous=SelectedReceipt();
  var latest=receipts.FirstOrDefault();
  receipts=data.Elements("receipt").ToArray();
  At<StackPanel>("QueueResults").Visibility=Visible(receipts.Length>0);
  if(receipts.Length==0)return;
  At<Expander>("RegistrationHistory").Header="タスクの追加履歴";
  int index=previous!=null && latest!=null && Value(latest,"id")==Value(receipts[0],"id")
   ?Array.FindIndex(receipts,r=>Value(r,"id")==Value(previous,"id")):0;
  ShowReceipt(Math.Max(0,index));
 }
 readonly Dictionary<int,TextBlock> queueLabels=new Dictionary<int,TextBlock>();
  int[] queueRows=new int[0];
 void StartQueueStatus(){
  queueTimer.Interval=TimeSpan.FromSeconds(3);
  queueTimer.Tick+=(s,e)=>{
   if(!window.IsEnabled || drawing || nativeActionActive)return;
   bool progressVisible=At<Border>("CycleDashboard").IsVisible || At<WrapPanel>("Chart").IsVisible || At<StackPanel>("ProposalView").IsVisible;
   if(At<Border>("ApprovalPane").IsVisible)RefreshApprovals();
   bool reviewVisible=At<Border>("HomeReview").IsVisible;
   if(progressVisible || reviewVisible || At<ListBox>("Tasks").IsVisible)RefreshQueueStatus(progressVisible || reviewVisible);
   if(At<WrapPanel>("Tabs").IsVisible)PaintTaskMaterials();
  };
  RefreshApprovals();
  queueTimer.Start();
 }
 XElement ApprovalAction(int action,string payload){
  return XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,action,0,payload)),LoadOptions.PreserveWhitespace);
 }
 void RevealApproval(string key){
  ShowWorkspace();
  if((flags&4)!=0 && !Run(196,0,"",true))return;
  if(!RefreshApprovals(true))return;
  var list=At<ListBox>("ApprovalList");
  var item=list.Items.Cast<ListBoxItem>().FirstOrDefault(row=>
   String.Equals(Value((XElement)row.Tag,"key"),key,StringComparison.OrdinalIgnoreCase));
  At<TextBlock>("ApprovalNotice").Text=item==null?"通知の承認要求は終了しました。":"";
  At<Border>("ApprovalPane").BringIntoView();
  if(item==null)return;
  list.SelectedItem=item;
  list.ScrollIntoView(item);
  item.Focus();
 }
 bool RefreshApprovals(bool notification=false){
  if(!window.IsEnabled || core==IntPtr.Zero)return false;
  var list=At<ListBox>("ApprovalList");
  var count=At<TextBlock>("ApprovalCount");
  var snapshot=ApprovalAction(760,"");
  if(notification && BusyResult(snapshot))throw new NotificationBusyException();
  if(snapshot.Name=="error"){
   list.IsEnabled=false;
   count.Text="取得できません";
   count.ToolTip=snapshot.Value;
   return false;
  }
  var rows=snapshot.Elements("approval").GroupBy(row=>Value(row,"key")).Select(group=>group.First()).ToArray();
  var existing=list.Items.Cast<ListBoxItem>().ToDictionary(item=>Value((XElement)item.Tag,"key"));
  var current=rows.ToDictionary(row=>Value(row,"key"));
  foreach(var item in existing){
   XElement row;
   if(!current.TryGetValue(item.Key,out row) || !XNode.DeepEquals((XElement)item.Value.Tag,row))
    list.Items.Remove(item.Value);
  }
  foreach(var row in rows){
   ListBoxItem item;
   if(!existing.TryGetValue(Value(row,"key"),out item) || !XNode.DeepEquals((XElement)item.Tag,row))
    list.Items.Add(ApprovalRow(row));
  }
  list.IsEnabled=true;
  list.Visibility=Visible(rows.Length>0);
  count.ToolTip=null;
  count.Text=rows.Length+" 件";
  return true;
 }
 ListBoxItem ApprovalRow(XElement row){
  var content=new StackPanel{Margin=new Thickness(4)};
  content.Children.Add(new TextBlock{Text=Value(row,"task"),FontWeight=FontWeights.Bold,TextWrapping=TextWrapping.Wrap});
  var buttons=new WrapPanel{Margin=new Thickness(0,6,0,4)};
  foreach(bool allow in new[]{true,false}){
   var button=new Button{
    Content=allow?"今回だけ許可":"拒否",
    Style=(Style)window.FindResource(allow?"PrimaryAction":"ApprovalDeny"),
    Margin=new Thickness(0,0,8,4),MinWidth=76,MinHeight=36,Padding=new Thickness(12,4,12,4),
    FontWeight=FontWeights.SemiBold,Cursor=Cursors.Hand
   };
   button.Click+=(s,e)=>{
    buttons.IsEnabled=false;
    var answer=ApprovalAction(allow?761:762,Value(row,"key")+"\n"+row.Value);
    var notice=At<TextBlock>("ApprovalNotice");
    notice.Text=answer.Name=="error"?answer.Value:"";
    if(answer.Name=="error")buttons.IsEnabled=true;
    RefreshApprovals();
   };
   buttons.Children.Add(button);
  }
  content.Children.Add(buttons);
  var details=new Expander{
   Style=(Style)window.FindResource("ApprovalDetails"),
   Content=new Border{
    Background=(Brush)window.FindResource("WorkspaceCanvas"),
    CornerRadius=new CornerRadius(4),Padding=new Thickness(8),Margin=new Thickness(0,4,0,0),
    Child=new TextBlock{Text=row.Value,FontSize=13,TextWrapping=TextWrapping.Wrap}
   }
  };
  AutomationProperties.SetName(details,"コマンドの詳細");
  content.Children.Add(details);
  return new ListBoxItem{Content=content,Tag=row};
 }
 void RefreshQueueStatus(bool includeProgress=false){
  if(core==IntPtr.Zero)return;
  var snapshot=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,719,includeProgress?1:0,"")));
   if(snapshot.Name!="statuses"){
    if(includeProgress && homeReviewVisible)RefreshHomeReview(null);
    return;
   }
  if(Value(snapshot,"changed")=="1"){Run(0);return;}
   if(!drawing && (int)data.Attribute("queueFilter")!=AllQueueStates &&
      !snapshot.Elements("status").Select(row=>(int)row.Attribute("id")).SequenceEqual(queueRows)){
    Run(0);return;
   }
  if(includeProgress){
   if(homeReviewVisible)RefreshHomeReview(snapshot.Element("nextReview"));
   var projects=data.Elements("project").ToArray();
   bool repaint=false;
   foreach(var row in snapshot.Elements("progress")){
    var project=projects[(int)row.Attribute("id")];
    foreach(string key in new[]{"a","e"}){
     string count=Value(row,key);
     if(Value(project,key)==count)continue;
     project.SetAttributeValue(key,count);
     repaint=true;
    }
   }
   if(repaint)PaintCycleDashboard();
   if(repaint)PaintNavigation();
  }
  foreach(var row in snapshot.Elements("status")){
   TextBlock label;
   if(!queueLabels.TryGetValue((int)row.Attribute("id"),out label))continue;
   string status=Value(row,"label");
   string detail=Value(row,"detail");

   bool problem=status.EndsWith("承認待ち") || status.EndsWith("実行失敗") || status.EndsWith("使用枠到達") || status.EndsWith("セッション使用中") || status.EndsWith("中断") || status.EndsWith("状態不明");
   label.ToolTip=problem?detail+"\n［タスク詳細・依頼］を開く":detail;
   string caption=status;
   if(label.Text==caption)continue;
   label.Text=caption;
   string color=status.EndsWith("実行中")?"#146884":status.EndsWith("回答受信")?"#267250":
    status.EndsWith("承認待ち")?"#895700":problem?"#AA432D":"#526671";
   label.Foreground=SystemParameters.HighContrast?SystemColors.WindowTextBrush:Color(color);
  }
 }
 sealed class QueueEmptyState{
  public string Title,Hint,Action,Glyph;
  public int Command;
 }
 static QueueEmptyState DescribeEmptyQueue(bool noProject,bool filtered,int? scopeTasks,bool allProjects){
  if(noProject)return new QueueEmptyState{Title="プロジェクトを選んで始める",Hint="作業フォルダーを登録すると、タスクを作成できます。",Action="フォルダーを選択",Command=127,Glyph="\uE8B7"};
  if(filtered && scopeTasks!=0)return new QueueEmptyState{Title="条件に一致するタスクがありません",Hint="検索語・状態・担当などの条件を解除すると、現在の範囲のタスクに戻れます。",Action="絞り込みを解除",Command=709,Glyph="\uE8FD"};
  return new QueueEmptyState{Title=allProjects?"登録済みのタスクはまだありません":"このプロジェクトにタスクはまだありません",Hint="まず、やることを1件だけ登録します。",Action="最初のタスクを作成",Command=113,Glyph="\uE710"};
 }
 sealed class TaskMatch {
  public string Label {get;set;}
  public string Key {get;set;}
 }
 void OpenSearchMatch(TaskMatch match){
  if(match==null || String.IsNullOrEmpty(match.Key))return;
  if(Run(746,0,match.Key)){At<TextBox>("Search").Clear();OpenWorkView(false);OpenProgress();}
 }
 void ApplySearchText(TextBox search){
  if(searchComposing || data==null)return;
  At<TextBlock>("SearchHint").Visibility=Visible(search.Text.Length==0);
  var popup=At<Popup>("SearchPopup");
  if(String.IsNullOrWhiteSpace(search.Text) || !search.IsKeyboardFocused){popup.IsOpen=false;return;}
  var result=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,782,0,search.Text)));
  var rows=result.Elements("task").Select(t=>new TaskMatch{Key=Value(t,"key"),Label=Value(t,"title")+"　／　"+ProjectName(Value(t,"project"))+"　"+states[(int)t.Attribute("state")]}).ToList();
  if(rows.Count==0)rows.Add(new TaskMatch{Label=result.Name=="error"?result.Value:"一致するタスクはありません"});
  var list=At<ListBox>("SearchMatches");list.ItemsSource=rows;list.SelectedIndex=0;
  popup.IsOpen=true;
 }
 void Paint(int action){
 if(action==702 || action==746 || action==715 || action==701 || action==767 || (action>=175 && action<=177)) {
 }
 if(action!=704 && action!=717 && homeReviewVisible)RefreshHomeReview(data.Element("nextReview"));
 if(action==704 || action==717){if(action==704)explorerPath=null;At<ScrollViewer>("ExplorerPreview").Visibility=Visibility.Collapsed;PaintDocument(action);return;}
 var projects=data.Elements("project").Select(p=>PathName(p.Value)).ToArray();int project=(int)data.Attribute("project");
 var search=At<TextBox>("Search");string query=Value(data,"query");
  int queueFilter=(int)data.Attribute("queueFilter");
  PaintQueueFilter(queueFilter);
  UpdateAdaptiveReview();
 ((RadioButton)At<WrapPanel>("AgentFilters").Children[(int)data.Attribute("agent")]).IsChecked=true;string key=String.Join("|",projects);
 string activeExplorerProject=project>=0 && project<projects.Length?projects[project]:null;
 bool sameExplorerProject=activeExplorerProject!=null && String.Equals(paintedExplorerProject,activeExplorerProject,StringComparison.OrdinalIgnoreCase);
 paintedExplorerProject=activeExplorerProject;
 bool rebuilt=treeKey!=key;
 bool restoredTreeSelection=false;
 if(rebuilt){
  treeKey=key;var tree=At<TreeView>("Tree");
  var treeMemory=CaptureExplorer(tree);tree.Items.Clear();
  projectAliases.Clear();
  foreach(var row in data.Elements("project").Where(row=>Value(row,"alias")!=""))projectAliases[PathName(row.Value)]=Value(row,"alias");
  projectNodes=projects.Select(ProjectNode).ToArray();
  AttachProjectHierarchy(tree,projects,projectNodes);
  if(ShouldRestoreExplorer(action,sameExplorerProject))restoredTreeSelection=RestoreExplorer(tree,treeMemory);
 }
 if(rebuilt || action==718){
  int startup=(int)data.Attribute("defaultProject");
  for(int i=0;i<projectNodes.Length;i++){
   var header=(StackPanel)((Border)projectNodes[i].Header).Child;
   var badge=(TextBlock)header.Children[header.Children.Count-1];
   badge.Visibility=Visible(i==startup);
  }
 }
 bool taskDocument=action==748 || action==751 || action==715 || action==746 || action==714 || rebuilt || action==701 || action==702 || action==127 || action==190 || (action>=175 && action<=177) || action==160 || action==113 || action==121;
 if(taskDocument && !restoredTreeSelection){explorerPath=null;At<ScrollViewer>("ExplorerPreview").Visibility=Visibility.Collapsed;}
 if(taskDocument && !restoredTreeSelection && project>=0 && project<projectNodes.Length){
  var selectedNode=projectNodes[project];
  for(var parent=selectedNode.Parent as TreeViewItem;parent!=null;parent=parent.Parent as TreeViewItem)parent.IsExpanded=true;
  selectedNode.IsSelected=true;
 }
 At<Button>("OpenDocument").IsEnabled=projects.Length>0;
 At<Button>("GuardProject").Visibility=Visible(project>=0 && project<projects.Length && IsGuardProject(projects[project]));
 At<TextBlock>("ProjectLabel").Text=project<projects.Length?ProjectName(projects[project]):"";
 var metrics=At<WrapPanel>("Metrics");metrics.Children.Clear();string[] names={"すべて","今週期限","確認待ち","期限超過"};int k=0;foreach(var n in data.Elements("metric")){var b=Action(names[k]+"   "+n.Value,150+k,names[k]);if(k==(int)data.Attribute("metric")){b.Background=Color("#D1E8E7");b.Foreground=Color("#115D60");}metrics.Children.Add(b);k++;}
 if(At<StackPanel>("ProposalView").IsVisible)RenderLocalProposals();
 PaintWorkHome();PaintCycleDashboard();
 PaintQueueResults();PaintReconciliationProject();PaintTaskSkill(true);
 var tasks=At<ListBox>("Tasks");int selected=(int)data.Attribute("task");
 bulkEdit.IsEnabled=data.Elements("task").Any();
 int undoCount=(int?)data.Element("bulkUndo")??0;
 bulkUndo.Visibility=Visible(undoCount>0);
 bulkUndo.Content="一括変更を取り消す（"+undoCount+"件）";
  bool filtered=query.Length>0 || (int)data.Attribute("metric")!=0 || (int)data.Attribute("agent")!=0 || queueFilter!=(doTaskList?ActiveQueueStates:AllQueueStates);
 At<ToggleButton>("QueueOptionsToggle").Content=filtered?"表示・操作（絞込中）":"表示・操作";
 string ownerProject=projects.ElementAtOrDefault(project);
 double? restoreOffset=null;
 if(ownerProject!=queueProject){unfilteredOffset=null;CloseTaskEntry();At<TextBlock>("TaskEntryResult").Text="";}
 else if(filtered!=queueFiltered){
  if(filtered){
   var scroll=QueueScroll(tasks);
   unfilteredOffset=scroll==null?(double?)null:scroll.VerticalOffset;
  }else{
   restoreOffset=unfilteredOffset;
   unfilteredOffset=null;
  }
 }
 string filterSignature=String.Join("|",project,queueFilter,(int)data.Attribute("agent"),(int)data.Attribute("metric"),query);
 if(!filtered || queueFilterSignature!=filterSignature)collapsedFilteredTasks.Clear();
 queueFilterSignature=filterSignature;queueFiltered=filtered;queueProject=ownerProject;
 var focused=tasks.SelectedItem as ListBoxItem;
  var rows=data.Elements("task").Select(row=>(int)row.Attribute("id")).ToArray();
  if(action!=702 || focused==null || (int)focused.Tag!=selected || !rows.SequenceEqual(queueRows)){
  queueRows=rows;
 queueLabels.Clear();tasks.Items.Clear();
 var all=data.Elements().Where(t=>t.Name=="task" || t.Name=="ancestor").ToArray();
 bool showReviewOrder=(int)data.Attribute("metric")==2;
 int reviewTotal=showReviewOrder?all.Count(t=>t.Name=="task" && (int)t.Attribute("state")==2):0;
 int reviewPosition=0;
 var byId=all.ToDictionary(t=>(int)t.Attribute("id"));
 var kpiGoals=data.Elements("kpiGoal").ToLookup(g=>(int)g.Attribute("task"));
 var children=all.ToLookup(t=>byId.ContainsKey((int)t.Attribute("parent"))?(int)t.Attribute("parent"):-1);
 if(action==715 || action==746 || action==720 || action==721 || action==778){
  XElement current;
  int reveal=selected;
  while(byId.TryGetValue(reveal,out current)){reveal=(int)current.Attribute("parent");collapsedTasks.Remove(reveal);}
 }
 const double taskIndent=24, toggleWidth=25;
 bool hasTaskHierarchy=all.Any(t=>t.Name=="task" && children.Contains((int)t.Attribute("id")));
 var pending=new Stack<Tuple<XElement,int>>();
 foreach(var root in children[-1].Reverse())pending.Push(Tuple.Create(root,0));
 while(pending.Count>0){
 var entry=pending.Pop();var t=entry.Item1;int depth=entry.Item2;
 int i=(int)t.Attribute("id");
 if(t.Name=="ancestor"){
  foreach(var descendant in children[i].Reverse())pending.Push(Tuple.Create(descendant,depth));
  continue;
 }
 var row=new ListBoxItem{Tag=i,Padding=new Thickness(5,3,5,3)};var line=new DockPanel{Margin=new Thickness(Math.Min(depth,16)*taskIndent,0,0,0)};
 bool parentTask=(int)t.Attribute("children")>0, childTask=(int)t.Attribute("parent")>=0;
 string relation=parentTask?(childTask?"子タスクを持つ子タスク":"親タスク"):childTask?"子タスク":"";
 int st=(int)t.Attribute("state");
 var toggleSlot=new Border{Width=toggleWidth,Visibility=Visible(hasTaskHierarchy)};
 DockPanel.SetDock(toggleSlot,Dock.Left);line.Children.Add(toggleSlot);
 if(children.Contains(i)){
  bool expanded=!collapsedTasks.Contains(i);
  var toggle=new Button{Content=expanded?"▾":"▸",Width=toggleWidth,Height=24,Margin=new Thickness(0),Padding=new Thickness(0),VerticalAlignment=VerticalAlignment.Top,ToolTip=expanded?"子タスクを折りたたむ":"子タスクを展開"};
  AutomationProperties.SetName(toggle,Value(t,"title")+" の子タスク"+(expanded?"を折りたたむ":"を展開"));
  toggle.Focusable=true;
  toggle.MouseDoubleClick+=(o,e)=>e.Handled=true;
  toggle.Click+=(o,e)=>{e.Handled=true;if(expanded){collapsedTasks.Add(i);Run(702,i);}else collapsedTasks.Remove(i);Run(0);};
  toggleSlot.Child=toggle;
  if(expanded)foreach(var descendant in children[i].Reverse())pending.Push(Tuple.Create(descendant,depth+1));
 }
 var img=AgentIcon(icons[(int)t.Attribute("agent")],19);img.Margin=new Thickness(6,0,3,0);img.ToolTip=(int)t.Attribute("agent")==0?"Codex":"Claude Code";DockPanel.SetDock(img,Dock.Right);line.Children.Add(img);var stack=new StackPanel();var title=Label(((bool)t.Attribute("pin")?"★  ":"")+Value(t,"title"),16);title.FontWeight=FontWeights.SemiBold;title.ToolTip=Value(t,"title");var titleLine=new DockPanel();
 if(relation.Length>0){
  string path=parentTask?"M 8,1 H 12 V 5 H 8 Z M 10,5 V 8 M 4,11 V 8 H 16 V 11 M 2,11 H 6 V 15 H 2 Z M 14,11 H 18 V 15 H 14 Z":"M 3,2 V 10 H 11 M 11,7 H 17 V 13 H 11 Z";
  if(parentTask && childTask)path+=" M 1,1 V 3 H 8";
  var icon=new System.Windows.Shapes.Path{Data=Geometry.Parse(path),Stroke=title.Foreground,StrokeThickness=1.5,
   Width=20,Height=16,Margin=new Thickness(0,0,4,0),VerticalAlignment=VerticalAlignment.Center,ToolTip=relation};
  DockPanel.SetDock(icon,Dock.Left);titleLine.Children.Add(icon);
 }
 titleLine.Children.Add(title);stack.Children.Add(titleLine);var metadata=new WrapPanel();
 if(project>=0 && project<projects.Length && IsCompany(projects[project])){
  string owner=PathName(Value(t,"project"));
  metadata.Children.Add(Label(IsCompany(owner)?".company 直下":ProjectName(owner),13));
 }
 metadata.Children.Add(StatusButton(i,st,Value(t,"title")));
 string nextAction=Value(t,"nextAction").Trim();
 if(nextAction.Length>0 && st!=3){
  var nextLine=Label(nextAction,13);nextLine.ToolTip=nextAction;stack.Children.Add(nextLine);
 }
 string accessibleTitle=(relation.Length==0?"":relation+"　")+Value(t,"title");
 if(showReviewOrder && st==2){
  reviewPosition++;
  string order=String.Format("確認順 {0}/{1}",reviewPosition,reviewTotal);
  if(reviewPosition==1)order+="　最初に確認";
  var orderLabel=Label(order,13);
  orderLabel.FontWeight=FontWeights.SemiBold;
  metadata.Children.Add(orderLabel);
  accessibleTitle=order+"　"+accessibleTitle;
 }
 var linkedGoal=kpiGoals[i].FirstOrDefault();
 if(linkedGoal!=null){
  var review=new Button{Content="効果を確認",ToolTip="起票時と同じ範囲のKPIを開く"};
  review.Click+=(o,e)=>{e.Handled=true;OpenGoal(t,linkedGoal.Value);};
  metadata.Children.Add(review);
 }
 var ai=Label("",13);ai.Margin=new Thickness(7,0,3,0);ai.FontWeight=FontWeights.SemiBold;
 queueLabels.Add(i,ai);metadata.Children.Add(ai);
 var details=new[]{Value(t,"due"),Value(t,"reason")}.Where(v=>v!="" && v!=states[st] && v!="通常");
 metadata.Children.Add(Label(String.Join("　",details),13));stack.Children.Add(metadata);TaskProgress(stack,t);line.Children.Add(stack);row.Content=line;
 row.MouseLeftButtonUp+=(sender,args)=>{
  if(!drawing && row.IsSelected && (At<Border>("Docs").Visibility!=Visibility.Visible || explorerPath!=null || resourceTab!=null || (bool?)data.Element("preview").Attribute("attach")==true))
   OpenQueueTaskDocument(i);
 };
 row.ContextMenu=TaskMenu(i,t);var editCondition=new MenuItem{Header="完了条件を編集…"};editCondition.Click+=(o,e)=>EditCondition(t);row.ContextMenu.Items.Insert(0,editCondition);AutomationProperties.SetName(row,accessibleTitle);tasks.Items.Add(row);if(i==selected)row.IsSelected=true;}
 RefreshQueueStatus();
 }
 var active=data.Elements("task").FirstOrDefault(t=>(int)t.Attribute("id")==selected);
 var nextText=At<TextBlock>("NextTaskAction");
 string upcoming=active==null?"":Value(active,"nextAction").Trim();
 nextText.Text="次の作業　"+upcoming;
 nextText.Visibility=Visible(upcoming.Length>0 && Value(active,"state")!="3");
 At<TextBlock>("SearchHint").Visibility=Visible(search.Text.Length==0);
 At<Button>("ResetFilters").Visibility=Visible(filtered);
 At<StackPanel>("EmptyPanel").Visibility=Visible(tasks.Items.Count==0);
 bool noProject=projects.Length==0;
 var zero=DescribeEmptyQueue(noProject,filtered,(int?)data.Element("metric"),ownerProject!=null&&IsCompany(ownerProject));
 if(workspacePhase!=null && workspacePhase!="Do" && !filtered && !noProject && tasks.Items.Count==0){
  zero.Title=RelationName(workspacePhase)+"の対象タスクはありません";
 }
 if(doTaskList && !filtered && !noProject && tasks.Items.Count==0){
  zero.Title="実行対象のタスクはありません";zero.Action="タスクを追加";zero.Hint="未着手・作業中・AI実施中・回答確認中のタスクがここに表示されます。";
 }
 At<TextBlock>("Empty").Text=zero.Title;At<TextBlock>("EmptyHint").Text=zero.Hint;
 var next=At<Button>("EmptyAction");next.Content=zero.Action;next.Tag=zero.Command;WithIcon(next,zero.Glyph);
 foreach(string name in new[]{"Advance","Pin","Ask","Details"})At<Button>(name).IsEnabled=active!=null;
 At<Button>("Advance").Content=active==null?"作業を開始":new[]{"作業を開始","確認待ちにする","完了にする","作業を再開"}[(int)active.Attribute("state")];
 WithIcon(At<Button>("Advance"),active==null?"\uE768":new[]{"\uE768","\uE823","\uE73E","\uE72C"}[(int)active.Attribute("state")]);
 At<Button>("Pin").Content=active!=null && (bool)active.Attribute("pin")?"★":"☆";
 PaintDocument(action);
 SetLayout((int)data.Attribute("panes"),action==710 || action==200);
 PaintNavigation();
 if(restoreOffset.HasValue){
  tasks.UpdateLayout();
  var scroll=QueueScroll(tasks);
  if(scroll!=null)scroll.ScrollToVerticalOffset(restoreOffset.Value);
 }
 }
 static void ConfigureRailVisibility(ToggleButton toggle,string hiddenFile){
  toggle.IsChecked=!File.Exists(hiddenFile);
  toggle.Click+=delegate{
   try{
    if(toggle.IsChecked==true){if(File.Exists(hiddenFile))File.Delete(hiddenFile);}
    else{Directory.CreateDirectory(Path.GetDirectoryName(hiddenFile));File.WriteAllText(hiddenFile,"");}
   }catch(IOException ex){MessageBox.Show(ex.Message,"ツール一覧の表示設定を保存できません");}
    catch(UnauthorizedAccessException ex){MessageBox.Show(ex.Message,"ツール一覧の表示設定を保存できません");}
  };
 }
 void WireWorkNavigation(){
  var chartRow=At<Grid>("PhaseChartRow");
  chartRow.SizeChanged+=(s,e)=>chartRow.ColumnDefinitions[0].MaxWidth=Math.Max(150,Math.Floor(e.NewSize.Width/3));
  At<ScrollViewer>("ChartViewport").ScrollChanged+=(s,e)=>{
   if(e.ViewportWidthChange!=0 && e.ViewportWidth>0)
    At<WrapPanel>("Chart").ItemWidth=Math.Max(120,Math.Min(202,Math.Floor(e.ViewportWidth/ProjectPinLimit)));
  };
  At<CheckBox>("ChartPinnedOnly").Click+=(s,e)=>Run(713,At<CheckBox>("ChartPinnedOnly").IsChecked==true?1:0);
  WireTaskEntry();
  InitPlanPeriods();
  At<Grid>("CycleColumns").SizeChanged+=(sender,args)=>{
   bool narrow=args.NewSize.Width<720;
   var grid=At<Grid>("CycleColumns");var wheel=At<Viewbox>("CycleWheel");
   grid.ColumnDefinitions[1].Width=new GridLength(narrow?0:0.95,GridUnitType.Star);
   Grid.SetColumn(wheel,narrow?0:1);Grid.SetColumnSpan(wheel,narrow?3:1);
   Grid.SetRow(wheel,narrow?1:0);Grid.SetRowSpan(wheel,narrow?1:2);
   wheel.MaxHeight=narrow?256:432;
   foreach(var id in new[]{"CardAct","CardCheck"})Grid.SetRow(At<Border>(id),narrow?2:1);
  };
  At<TreeView>("CycleProjectTree").SelectedItemChanged+=(sender,args)=>{
   if(bindingCycleProjects)return;
   var item=args.NewValue as TreeViewItem;
   cycleProject=item==null?null:item.Tag as string;
   
   PaintCycleDashboard();
  };
  At<Button>("CycleBack").Click+=(sender,args)=>ShowCycleHome();
  At<Button>("NavHome").Click+=(sender,args)=>ShowCycleHome();
  foreach(var id in new[]{"PreviousPhase","NextPhase"}){
   var link=At<Button>(id);
   link.Click+=(sender,args)=>{
    if(workspacePhase!=null && At<Grid>("Workspace").IsVisible && (int)data.Attribute("project")!=doEntryProject){
     cycleProject=DocumentRoots().ElementAtOrDefault((int)data.Attribute("project"));
     SelectCycleProject(cycleProject);
    }
    OpenCyclePhase((string)link.CommandParameter);
   };
  }
  At<Button>("PhasePeriodTools").Click+=(s,e)=>{
   cycleProject=DocumentRoots().ElementAtOrDefault((int)data.Attribute("project"));
   OpenCycleDashboard(workspacePhase);At<TabControl>("CyclePhaseTabs").SelectedIndex=2;
  };
  var projectPhases=At<Button>("ProjectPhases");
  var phaseMenu=new ContextMenu{PlacementTarget=projectPhases,Placement=PlacementMode.Bottom};
  projectPhases.Click+=(sender,args)=>phaseMenu.IsOpen=true;
  foreach(var name in new[]{"Plan","Do","Check","Act"}){
   var phase=name;
   At<Button>("Cycle"+phase+"Open").Click+=(sender,args)=>OpenCyclePhase(phase);
   var item=new MenuItem{Header=phase+"　"+(phase=="Plan"?"計画":phase=="Do"?"実行":phase=="Check"?"評価":"改善")};
   item.Click+=(sender,args)=>{
    var roots=DocumentRoots();int index=(int)data.Attribute("project");
    cycleProject=index>=0 && index<roots.Length?roots[index]:null;
    SelectCycleProject(cycleProject);OpenCyclePhase(phase);
   };
   phaseMenu.Items.Add(item);
  }
  projectPhases.ContextMenu=phaseMenu;
  At<Button>("SummaryPlanOpen").Click+=(s,e)=>{
   OpenCyclePhase("Plan");
  };
  At<Button>("SummaryDoOpen").Click+=(s,e)=>OpenCyclePhase("Do");
  At<Button>("SummaryCheckOpen").Click+=(s,e)=>OpenCyclePhase("Check");
  At<Button>("SummaryActOpen").Click+=(s,e)=>OpenCyclePhase("Act");
  At<Button>("CycleNext").Click+=(s,e)=>{var action=At<Button>("CycleNext").CommandParameter as Action;if(action!=null)action();};
  At<Button>("ProjectOverview").Click+=(s,e)=>ShowProjectOverview();
  At<Button>("HomeAdd").Click+=(s,e)=>{OpenWorkView(false);Run(127);};
  At<Button>("HomeReviews").Click+=(s,e)=>OpenReviewWork();
  At<Button>("HomeNext").Click+=(s,e)=>{
   e.Handled=true;
   var target=At<Button>("HomeNext").Tag;
   if(target is int){OpenWorkView(false);Run(748,(int)target);}
   else if(data!=null && !data.Elements("project").Any()){OpenWorkView(false);Run(127);}
   else OpenWorkView(false);
  };
  foreach(var name in new[]{"CycleDashboard","HomePage","EvaluationViews","ImprovementArea","QueueColumn","Docs","Workspace"}){
   At<FrameworkElement>(name).IsVisibleChanged+=(s,e)=>PaintNavigation();
  }
 }
 void PaintNavigation(){
  var current=At<Grid>("Workspace").IsVisible?((At<ScrollViewer>("QueueColumn").IsVisible || At<Border>("Docs").IsVisible)?(workspacePhase==null?"NavDocs":"Nav"+workspacePhase):""):"";
  if(At<Border>("CycleDashboard").IsVisible)current=cyclePhase==null?"NavHome":"Nav"+cyclePhase;
  else if(At<Border>("HomePage").IsVisible)current="NavPlan";
  else if(At<TabControl>("EvaluationViews").IsVisible)current="NavCheck";
  else if(At<ScrollViewer>("ImprovementArea").IsVisible)current="NavAct";
  var links=At<StackPanel>("PhaseLinks");
  string[] phases={"NavPlan","NavDo","NavCheck","NavAct"},labels={"計画","実行","チェック","改善"};
  int position=Array.IndexOf(phases,current);
  bool shared=workspacePhase!=null && At<Grid>("Workspace").IsVisible;
  At<DockPanel>("DoPhaseHeader").Visibility=Visible(shared);
  At<TextBlock>("QueueTitle").Visibility=Visible(!shared);
  At<Button>("ProjectPhases").Visibility=Visible(!shared);
  At<Button>("PhasePeriodTools").Visibility=Visible(shared && workspacePhase!="Do");
  links.Visibility=Visible(position>=0);
  if(position>=0){
   var host=At<Border>(At<Border>("CycleDashboard").IsVisible?"CyclePhaseLinks":shared?"DoPhaseLinks":"AnalyticsPhaseLinks");
   if(links.Parent!=host){((Border)links.Parent).Child=null;host.Child=links;}
   if(shared){
    var root=DocumentRoots().ElementAtOrDefault((int)data.Attribute("project"));
    At<TextBlock>("DoPhaseTitle").Text=(root==null?"全プロジェクト":ProjectName(root))+"　／";
   }
   At<TextBlock>("CurrentPhaseLabel").Text=labels[position];
   foreach(int step in new[]{-1,1}){
    int target=(position+step+phases.Length)%phases.Length;
    var button=At<Button>(step<0?"PreviousPhase":"NextPhase");
    button.Content=step<0?"◀":"▶";
    button.ToolTip=labels[target]+"へ";
    button.CommandParameter=phases[target].Substring(3);
    AutomationProperties.SetName(button,(step<0?"前のフェーズ：":"次のフェーズ：")+labels[target]);
   }
  }
  PaintPhaseKpi(current);
  var home=At<Button>("NavHome");bool selected=current=="NavHome";
  home.Background=selected?(Brush)window.FindResource("ActionPrimary"):Brushes.Transparent;
  home.Foreground=selected?Brushes.White:(Brush)window.FindResource("TextPrimary");
  home.FontWeight=selected?FontWeights.Bold:FontWeights.Normal;
  AutomationProperties.SetItemStatus(home,selected?"表示中":"");
 }
 void PaintPhaseKpi(string nav){
  string phase=nav.StartsWith("Nav")?nav.Substring(3):"";
  bool show=core!=IntPtr.Zero && data!=null && new[]{"Plan","Do","Check","Act","Docs"}.Contains(phase);
  At<Grid>("PhaseChartRow").Visibility=Visible(show);
  var phaseCharts=At<Border>("PhaseProjectCharts");
  var workspaceCharts=At<Border>("WorkspaceProjectCharts");
  bool usePhaseHost=show;
  var target=usePhaseHost?phaseCharts:workspaceCharts;
  var details=At<Grid>("ProjectChartDetails");
  if(details.Parent!=target){
   ((Border)details.Parent).Child=null;
   target.Child=details;
  }
  phaseCharts.Visibility=Visible(usePhaseHost);
  At<Border>("Kpi").Visibility=Visible(!usePhaseHost && (flags&2)==0);
  At<TextBlock>("ProjectLabel").Visibility=Visible(!usePhaseHost);
  if(data==null)return;
  var projects=data.Elements("project").ToArray();
  var paths=projects.Select(p=>PathName(p.Value)).ToArray();
  int selected=(int)data.Attribute("project");
  if(!show){
   RenderProjectCharts(paths,selected);
   return;
  }
  if(!At<Grid>("Workspace").IsVisible && phase!="Do" && phase!="Docs")selected=At<Border>("CycleDashboard").IsVisible && cycleProject!=null?Array.FindIndex(paths,p=>DocComparer.Equals(p,cycleProject)):-1;
  bool archive=phase=="Docs";
  var palette=archive?progressColors:phase=="Do"?new[]{colors[0],colors[1],colors[2],"#875899",colors[3]}:colors;
  var labels=archive?progressStates:phase=="Do"?new[]{"未着手","作業中","AI実施中","回答確認中","完了"}:states;
  bool planQueue=phase=="Plan" && workspacePhase=="Plan" && At<Grid>("Workspace").IsVisible;
  var slots=planQueue?Enumerable.Range(0,4).ToArray():archive?progressOrder:phase=="Do"?Enumerable.Range(0,5).Where(i=>((int)data.Attribute("queueFilter")&(1<<i))!=0).ToArray():Enumerable.Range(0,4).Where(i=>phase=="Plan"?i==0:phase=="Check"?i>=2:true).ToArray();
  var buckets=paths.ToDictionary(p=>p,p=>new int[labels.Length],DocComparer);
  if(phase=="Do"){
   foreach(var row in data.Elements("queueCounts")){
    buckets[PathName(Value(row,"project"))]=new[]{"pending","work","ai","review","done"}.Select(k=>(int)row.Attribute(k)).ToArray();
   }
  }else if(planQueue){
   foreach(var row in data.Elements("planCounts"))buckets[PathName(Value(row,"project"))]=new[]{"a","b","c","d"}.Select(k=>(int)row.Attribute(k)).ToArray();
  }else if(phase=="Act"){
   foreach(var task in data.Elements("improvement")){
    int[] bucket;int slot=(int)task.Attribute("state");
    if(slot>=0 && buckets.TryGetValue(PathName(Value(task,"project")),out bucket))bucket[slot]++;
   }
  }else{
   foreach(var project in projects){
    var bucket=buckets[PathName(project.Value)];
    if(archive){for(int i=0;i<progressAttributes.Length;i++)bucket[i]=(int)project.Attribute(progressAttributes[i]);}
    else if(phase=="Plan")bucket[0]=(int)project.Attribute("a")+(int)project.Attribute("e");
    else{bucket[2]=(int)project.Attribute("c");bucket[3]=(int)project.Attribute("d");}
   }
  }
  var counts=Enumerable.Range(0,labels.Length).Select(i=>buckets.Values.Sum(bucket=>bucket[i])).ToArray();
  RenderProjectCharts(paths,selected,buckets,slots,labels,palette);
  string metric=phase=="Plan"?"計画候補":phase=="Do"?((int)data.Attribute("queueFilter")==ActiveQueueStates?"実行対象":"一覧対象"):phase=="Check"?"評価対象":"目標付き改修";
  At<TextBlock>("PhaseMetric").Text=(archive?"全タスク":phase+"　"+metric)+" "+counts.Sum()+" 件";
  if(phase=="Plan"){
   var plan=ReadCyclePlan(null);
   At<TextBlock>("PhaseMetric").Text+="　／　"+PeriodLabel+"　"+(plan==null?"計画未登録":plan.Name=="error"?"計画読込エラー":"計画済み "+plan.Elements("step").Count()+" 件");
  }
  At<ContentControl>("CompanyPie").Content=StatusPie(slots.Select(i=>counts[i]).ToArray(),slots.Select(i=>palette[i]).ToArray());
  var legend=At<TextBlock>("PhaseStates");legend.Inlines.Clear();
  foreach(int slot in slots){
   legend.Inlines.Add(new Run("●"){Foreground=Color(palette[slot])});
   legend.Inlines.Add(new Run(" "+labels[slot]+"　"));
  }
 }
 void OpenWorkView(bool docs){
  ShowWorkspace();
  int layout=docs?3:0;
  if(core!=IntPtr.Zero && flags!=layout)Run(750,layout);
  PaintNavigation();
 }
 void ShowCycleHome(){
  OpenCycleDashboard(null);
 }
 void OpenCycleDashboard(string phase){
  if(!FlushProgress())return;
  ShowWorkspace();
  At<Grid>("Workspace").Visibility=Visibility.Collapsed;
  cyclePhase=phase;
  At<Border>("CycleDashboard").Visibility=Visibility.Visible;
  PaintCycleDashboard();PaintNavigation();
 }
 void PaintCycleDashboard(){
  if(data==null || At<Border>("CycleDashboard").Visibility!=Visibility.Visible)return;
  var all=data.Elements("project").ToList();
  BindCycleProjects(all);
  var scoped=all.Select((p,i)=>new {Row=p,Index=i}).Where(r=>CycleIncludes(r.Row.Value)).ToList();
  var projects=scoped.Select(r=>r.Row).ToList();
  var next=scoped.Select(r=>new {r.Row,r.Index,Waiting=(int)r.Row.Attribute("c")}).Where(p=>p.Waiting>0).OrderByDescending(p=>p.Waiting).FirstOrDefault();
  At<StackPanel>("CycleOverview").Visibility=Visible(cyclePhase==null);
  At<StackPanel>("CycleProjectPhase").Visibility=Visible(cyclePhase!=null);
  PaintNavigation();
  var fixes=data.Elements("improvement").Where(r=>CycleIncludes(Value(r,"project"))).ToList();
  var goalScope=cycleProject!=null && all.Count(p=>String.Equals(ProjectName(PathName(p.Value)),ProjectName(cycleProject),StringComparison.OrdinalIgnoreCase))==1?ProjectPrefix+ProjectName(cycleProject):null;
  var goals=observations.Where(p=>p.Goal!=null && (cycleProject==null || String.Equals(p.Goal.Scope,goalScope,StringComparison.OrdinalIgnoreCase)) && GoalReview(p,p).Length>0);
  if(cyclePhase!=null){PaintProjectPhase(goals,fixes);return;}
  At<TextBlock>("HomeCycleTitle").Text="PDCAサイクル　／　"+(cycleProject==null?"全プロジェクト":ProjectName(cycleProject));
  At<TextBlock>("CycleTotal").Text=projects.Sum(p=>progressAttributes.Sum(k=>(int)p.Attribute(k))).ToString();
  At<TextBlock>("CyclePlanCount").Text="未着手 "+projects.Sum(p=>(int)p.Attribute("a"))+" 件";
  var activeTasks=data.Elements("activeTask").Where(t=>CycleIncludes(Value(t,"project"))).ToList();
  At<TextBlock>("CycleDoCount").Text="実行対象 "+activeTasks.Count+" 件";
  At<TextBlock>("CycleCheckCount").Text="確認待ち "+projects.Sum(p=>(int)p.Attribute("c"))+" 件";
  At<TextBlock>("CycleActCount").Text="目標付き改修 "+fixes.Count+" 件";
  var periodPlan=ReadCyclePlan(cycleProject);
  bool ready=periodPlan!=null && periodPlan.Name=="plan";
  At<TextBlock>("CyclePlanCount").Text=ready?"実行予定 "+periodPlan.Elements("step").Count()+" 件":periodPlan==null?"計画未登録":"読込エラー";
  SetCycleSummary("Plan",ready?(string)periodPlan.Element("goal"):periodPlan==null?"期間の計画を立てる":"計画を読み込めません",PeriodLabel+(ready?"　確認日 "+(string)periodPlan.Attribute("review"):""),"期間計画を開く",null);
  SetCycleSummary("Do","実行対象 "+activeTasks.Count+" 件","対象 "+activeTasks.Select(t=>Value(t,"project")).Distinct(StringComparer.OrdinalIgnoreCase).Count()+" プロジェクト","未着手・作業中・AI実施中・回答確認中のタスクを開く",null);
  var review=data.Element("nextReview");
  var key=review==null?"":Value(review,"key");
  if(key.Length>0 && CycleIncludes(Value(review,"project"))){
   SetCycleSummary("Check",Value(review,"title"),ProjectName(PathName(Value(review,"project")))+"　／　"+Value(review,"reason"),"評価のKPIと成果を開く",key);
  }else if(next!=null){
   SetCycleSummary("Check",ProjectName(PathName(next.Row.Value))+" に確認待ち "+next.Waiting+" 件","成果物を完了条件と照合できます。","評価のKPIと成果を開く",next.Index);
  }else{
   SetCycleSummary("Check","確認待ちの成果はありません",(cycleProject==null?"全体の完了 ":"完了 ")+projects.Sum(p=>(int)p.Attribute("d"))+" 件","全体の実績を見る",null);
  }
  var improvements=fixes.GroupBy(r=>Value(r,"project"),StringComparer.OrdinalIgnoreCase).OrderByDescending(g=>g.Count()).ToList();
  SetCycleSummary("Act",improvements.Count==0?"目標に紐づく改修は未登録":ProjectName(PathName(improvements[0].Key))+" に目標付き改修 "+improvements[0].Count()+" 件",
   improvements.Count==0?(cycleProject==null?"改善画面で、実績から提案された内容を確認できます。":"このプロジェクトに登録された目標付き改修はありません。"):"改修の登録先 "+improvements.Count+" プロジェクト　／　改善案と根拠を確認",
   "改善提案と根拠を開く",null);
  var high=data.Elements("priorityTask").Where(t=>CycleIncludes(Value(t,"project")))
   .OrderByDescending(t=>(bool)t.Attribute("pin")).ThenBy(t=>(int)t.Attribute("rank"))
   .ThenBy(t=>String.IsNullOrEmpty(Value(t,"due"))?"9999-12-31":Value(t,"due"),StringComparer.Ordinal).ToList();
  var fixKeys=new HashSet<string>(fixes.Select(t=>Value(t,"key")));
  PaintPriorityTasks("Plan",high.Where(t=>(int)t.Attribute("state")==0));
  var activeKeys=new HashSet<string>(activeTasks.Select(t=>Value(t,"key")));
  PaintPriorityTasks("Do",high.Where(t=>activeKeys.Contains(Value(t,"key"))));
  PaintPriorityTasks("Check",high.Where(t=>(int)t.Attribute("state")==2));
  PaintPriorityTasks("Act",high.Where(t=>fixKeys.Contains(Value(t,"key"))));
  var button=At<Button>("CycleNext");
  string title,detail,actionLabel;
  Action action;
  if(next!=null){
   title="確認待ちの成果を確認する";detail=ProjectName(PathName(next.Row.Value))+" に確認待ちが "+next.Waiting+" 件あります。成果と完了条件を照らし合わせてください。";
   actionLabel="確認待ちを開く";action=()=>{OpenWorkView(false);Run(748,next.Index);};
  }else if(projects.Count==0){
   title="最初のプロジェクトを登録する";detail="作業に使うフォルダーを選んでください。";
   actionLabel="フォルダーを選ぶ";action=()=>{OpenWorkView(false);Run(127);};
  }else if(periodPlan==null){
   title="この期間に取り組むタスクを決める";detail=PeriodLabel+" の計画が未登録です。目標を入力し、取り組むタスクを実行順に追加してください。";
   actionLabel="期間の計画を作成";action=()=>{openPlanEditorOnEntry=true;try{OpenCycleDashboard("Plan");}finally{openPlanEditorOnEntry=false;}};
  }else{
   var step=ready?periodPlan.Elements("step").FirstOrDefault(t=>activeKeys.Contains(Value(t,"key"))):null;
   if(step!=null){
    title=step.Value;detail="期間計画の実行順で、最初の未完了の実行対象です。進行を開いて作業内容を確認してください。";
    actionLabel="進行を開く";action=()=>{if(Run(746,0,Value(step,"key"))){OpenWorkView(false);OpenProgress();}};
   }else if(ready && activeTasks.Count>0){
    title="実行するタスクを選ぶ";detail="期間の目標　"+(string)periodPlan.Element("goal")+"　／　実行対象 "+activeTasks.Count+" 件";
    actionLabel="実行一覧を開く";action=()=>OpenCyclePhase("Do");
   }else{
    title=ready?"期間の目標を確認する":"期間計画の読み込み状況を確認する";detail=ready?"現在の実行対象は0件です。期間の目標と実績を確認してください。":periodPlan.Value;
    actionLabel=ready?"評価を開く":"計画を開く";action=()=>OpenCyclePhase(ready?"Check":"Plan");
   }
  }
  At<TextBlock>("CycleNextTitle").Text=title;At<TextBlock>("CycleNextDetail").Text=detail;
  button.Content=actionLabel;button.CommandParameter=action;
 }
 void PaintPriorityTasks(string phase,IEnumerable<XElement> source){
  var tasks=source.ToList();
  At<TextBlock>("Priority"+phase+"Title").Text=tasks.Count==0?"優先タスクなし":"優先タスク　"+tasks.Count+" 件";
  var rows=At<StackPanel>("Priority"+phase+"Rows");rows.Children.Clear();
  var more=new StackPanel();
  for(int i=0;i<tasks.Count;i++){
   var task=tasks[i];string key=Value(task,"key"),reason=Value(task,"reason");
   if((bool)task.Attribute("pin"))reason=reason=="通常"?"ピン留め":"ピン留め・"+reason;
   var name=Value(task,"title");var project=ProjectName(PathName(Value(task,"project")));
   var text=new TextBlock{Text=name,TextTrimming=TextTrimming.CharacterEllipsis};
   var link=new Button{Content=text,HorizontalContentAlignment=HorizontalAlignment.Left,Padding=new Thickness(5,3,5,3),ToolTip=project+"　›　"+name+"　／　"+reason};
   AutomationProperties.SetName(link,name+"　"+reason);
   link.Click+=(sender,args)=>{if(Run(746,0,key))OpenWorkView(false);};
   var group=i<2?rows:more;
   group.Children.Add(new TextBlock{Text=reason+(cycleProject==null?"　·　"+project:""),Foreground=(Brush)window.FindResource("TextSecondary"),FontSize=12,Margin=new Thickness(0,3,0,1),TextTrimming=TextTrimming.CharacterEllipsis});
   group.Children.Add(link);
  }
  if(tasks.Count>2)rows.Children.Add(new Expander{Header="ほか "+(tasks.Count-2)+" 件",Content=more});
 }
 string cycleProject,cyclePhase;
 bool bindingCycleProjects;
 bool CycleIncludes(string path){return cycleProject==null || String.Equals(cycleProject,PathName(path),StringComparison.OrdinalIgnoreCase);}
 // Folder-only rows group registered projects. Only a project or the portfolio can become the PDCA scope.
 sealed class CycleFolder : TreeViewItem {
  static CycleFolder(){IsSelectedProperty.OverrideMetadata(typeof(CycleFolder),new FrameworkPropertyMetadata(false,null,(node,value)=>false));}
 }
 readonly Dictionary<string,TreeViewItem> cycleNodes=new Dictionary<string,TreeViewItem>(StringComparer.OrdinalIgnoreCase);
 string[] cycleTreeSignature;
 void SelectCycleProject(string path){
  TreeViewItem node;
  if(!cycleNodes.TryGetValue(path??"",out node))return;
  for(var parent=ItemsControl.ItemsControlFromItemContainer(node) as TreeViewItem;parent!=null;parent=ItemsControl.ItemsControlFromItemContainer(parent) as TreeViewItem)parent.IsExpanded=true;
  node.IsSelected=true;node.BringIntoView();
 }
 void BindCycleProjects(List<XElement> projects){
  var paths=projects.Select(p=>PathName(p.Value)).ToArray();
  var signature=paths.SelectMany(path=>new[]{path,ProjectName(path)}).ToArray();
  if(cycleTreeSignature!=null && cycleTreeSignature.SequenceEqual(signature))return;
  var collapsed=new HashSet<string>(cycleNodes.Where(pair=>pair.Value.HasItems && !pair.Value.IsExpanded).Select(pair=>pair.Key),StringComparer.OrdinalIgnoreCase);
  var tree=At<TreeView>("CycleProjectTree");
  bindingCycleProjects=true;
  try{
   tree.Items.Clear();cycleNodes.Clear();
   var rowStyle=(Style)window.FindResource("CycleTreeRow");
   var all=new TreeViewItem{Style=rowStyle,Header="全プロジェクト",IsExpanded=!collapsed.Contains("")};
   tree.Items.Add(all);cycleNodes.Add("",all);
   var registered=new HashSet<string>(paths,StringComparer.OrdinalIgnoreCase);
   var children=new Dictionary<string,List<string>>(StringComparer.OrdinalIgnoreCase);
   var visited=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   foreach(var path in paths){
    for(string current=path;current!=null && visited.Add(current);current=Path.GetDirectoryName(current)){
     string parent=Path.GetDirectoryName(current)??"";
     List<string> list;if(!children.TryGetValue(parent,out list))children[parent]=list=new List<string>();
     list.Add(current);
    }
   }
   Action<TreeViewItem,string> append=null;
   append=(parent,path)=>{
    List<string> sub;children.TryGetValue(path,out sub);
    // Skip common drive/host prefixes, but retain intermediate folders inside the displayed hierarchy.
    if(parent==all && !registered.Contains(path) && sub!=null && sub.Count==1 && children[""].Count==1){append(parent,sub[0]);return;}
    bool project=registered.Contains(path);
    var node=project?new TreeViewItem():new CycleFolder();
    string label=project?ProjectName(path):Path.GetFileName(path);
    label=String.IsNullOrEmpty(label)?path:label;
    var caption=new TextBlock{Text=label,TextTrimming=TextTrimming.CharacterEllipsis};
    node.Style=rowStyle;node.Header=caption;node.ToolTip=path;node.Tag=project?path:null;
    AutomationProperties.SetName(node,label);
    node.IsExpanded=cycleTreeSignature==null?(parent==all || !project):!collapsed.Contains(path);
    if(!project){

     caption.MouseLeftButtonDown+=(sender,args)=>{node.IsExpanded=!node.IsExpanded;args.Handled=true;};
     node.Focusable=false;
    }
    parent.Items.Add(node);cycleNodes[path]=node;
    if(sub!=null)foreach(var child in sub.OrderBy(p=>p,StringComparer.OrdinalIgnoreCase))append(node,child);
   };
   List<string> roots;if(children.TryGetValue("",out roots))foreach(var root in roots.OrderBy(p=>p,StringComparer.OrdinalIgnoreCase))append(all,root);
   if(cycleProject!=null && !registered.Contains(cycleProject)){cycleProject=null;if(cyclePhase!="Plan")cyclePhase=null;}
   SelectCycleProject(cycleProject);
   cycleTreeSignature=signature;
  }finally{bindingCycleProjects=false;}
 }
 void OpenCyclePhase(string phase){
  if(!FlushProgress())return;
  OpenTaskList(phase=="Do"?ActiveQueueStates:AllQueueStates,phase);
  if(ProgressTask()!=null)OpenProgress();
  else ShowTaskResourceTab("ProgressTab");
  
 }
 void PaintProjectPhase(IEnumerable<KpiSnapshot> goals,List<XElement> fixes){
  var phase=cyclePhase;var isPlan=phase=="Plan";var isCheck=phase=="Check";
  var treeRows=At<StackPanel>("CycleTreeRows");treeRows.Children.Clear();
  var rows=At<StackPanel>("CycleProposalRows");rows.Children.Clear();
  ShowPlanEditor(isPlan?PeriodFile(cycleProject):null);
  At<TextBlock>("ProjectPhaseTitle").Text=(cycleProject==null?"全プロジェクト":ProjectName(cycleProject))+"　／";
  At<Button>("ProjectActImprove").Visibility=Visible(phase=="Act");
  var fixIds=new HashSet<string>(fixes.Select(r=>Value(r,"key")));
  At<WrapPanel>("PlanPeriodBar").Visibility=Visible(isPlan || isCheck || phase=="Act");
  At<TextBlock>("PlanRange").Text=PeriodLabel;
  At<Button>("CheckPortfolio").Visibility=Visible(isCheck);
  var snapshot=cycleProject==null?new XElement("tasks"):ReadDocumentTasks(cycleProject);
  if(cycleProject==null){
   foreach(var path in DocumentRoots()){
    var projectTasks=ReadDocumentTasks(path);
    if(projectTasks.Name=="error"){snapshot=projectTasks;break;}
    foreach(var task in projectTasks.Elements("task")){
     task.SetAttributeValue("sourceTitle",Value(task,"title"));
     task.SetAttributeValue("title",ProjectName(path)+" › "+Value(task,"title"));snapshot.Add(task);
    }
   }
  }
  if(snapshot.Name=="error"){At<TextBlock>("ProjectPhaseStatus").Text=snapshot.Value;return;}
  var plan=ReadCyclePlan(cycleProject);
  ShowCycleMap(treeRows,phase,plan,snapshot,fixes);
  ShowPhaseProposal(rows,phase,plan,snapshot,goals,fixes);
  if(phase=="Act" && cycleProject==null)ProposalButton(rows,"全体の改善一覧を開く",ActionIcon.Open,()=>OpenAnalytics(false,"ImprovementArea"));
  if(isPlan){PaintPeriodPlan(rows,snapshot);}
  else if(isCheck){ShowPlanBrief(rows,plan,snapshot,false);}
  if(isPlan || isCheck){
   foreach(var item in goals.Reverse()){
    var goal=item;var link=new Button{Content=goal.Goal.Metric+" "+goal.Goal.Target+(goal.Goal.AtLeast?"以上":"以下")+"　確認日 "+goal.Goal.CheckDate,ToolTip="この目標の実績を見る",HorizontalAlignment=HorizontalAlignment.Left};
    link.Click+=(sender,args)=>ReviewPortfolioGoal(goal,"計画した目標");rows.Children.Add(link);
   }
  }
  if(isPlan)return;
  var tasks=snapshot.Elements("task").Where(t=>isCheck?(int)t.Attribute("state")>=2:fixIds.Contains(Value(t,"key"))).OrderBy(t=>(int)t.Attribute("state")).ToList();
  At<TextBlock>("ProjectPhaseStatus").Text=(isCheck?"確認待ち・完了":"目標付き改修")+" "+tasks.Count+" 件";
  var planned=plan==null?new HashSet<string>():new HashSet<string>(plan.Elements("step").Select(step=>Value(step,"key")));
  foreach(var task in tasks.Where(t=>!isCheck || !planned.Contains(Value(t,"key")))){
   var key=Value(task,"key");var link=new Button{Content=states[(int)task.Attribute("state")]+"　"+Value(task,"title"),HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,2,0,2)};
   link.Click+=(sender,args)=>OpenCycleTask(key);rows.Children.Add(link);
  }
  var open=new Button{Content="このプロジェクトの作業一覧",HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,12,0,0)};
  open.Click+=(sender,args)=>{int index=data.Elements("project").ToList().FindIndex(p=>CycleIncludes(p.Value));if(index>=0){OpenWorkView(false);Run(751,index);}};rows.Children.Add(open);
 }
 void SetCycleSummary(string phase,string title,string detail,string action,object target){
  At<TextBlock>("Summary"+phase+"Title").Text=title;
  At<TextBlock>("Summary"+phase+"Detail").Text=detail;
  var button=At<Button>("Summary"+phase+"Open");button.CommandParameter=target;button.ToolTip=action;AutomationProperties.SetName(button,action);
 }
 int doEntryProject=-1;
 bool doTaskList;
 string workspacePhase,revealedPhaseTask;
 void OpenTaskList(int stateMask,string phase=null){
  workspacePhase=phase;revealedPhaseTask=null;
  doTaskList=phase=="Do";
  var roots=DocumentRoots();
  int index=At<Grid>("Workspace").IsVisible?(int)data.Attribute("project"):Array.FindIndex(roots,p=>cycleProject!=null?DocComparer.Equals(p,cycleProject):String.Equals(Path.GetFileName(p),".company",StringComparison.OrdinalIgnoreCase));
  OpenWorkView(false);
  if(index<0)index=(int)data.Attribute("project");
  if(phase!=null)doEntryProject=index;
  if(index>=0 && index<roots.Length)Run(751,index,doTaskList?"active":"");
  else Run(723,stateMask,"mask");
  PaintNavigation();
 }
 void ShowProjectOverview(){
  OpenAnalytics(false,"HomePage");
 }
 string homeProjectSignature;
 void PaintWorkHome(){
  if(data==null || At<Border>("HomePage").Visibility!=Visibility.Visible)return;
  var rows=data.Elements("project").Select((p,i)=>new {Index=i,Path=PathName(p.Value),Waiting=(int)p.Attribute("c"),Follow=(int)p.Attribute("e"),
   Working=(int)p.Attribute("b"),Total=progressAttributes.Sum(k=>(int)p.Attribute(k))}).OrderByDescending(r=>r.Waiting).ThenByDescending(r=>r.Follow).ThenBy(r=>r.Path,StringComparer.OrdinalIgnoreCase).ToList();
  int waiting=rows.Sum(r=>r.Waiting);
  var next=At<Button>("HomeNext");next.Tag=null;next.Visibility=Visible(homeReview==null || Value(homeReview,"key").Length==0);
  At<TextBlock>("HomeHeadline").Text=waiting>0?"確認待ちのタスクが "+waiting+" 件あります":rows.Count==0?"最初のプロジェクトを追加しましょう":"確認待ちのタスクはありません";
  At<TextBlock>("HomeSummary").Text=rows.Count+" プロジェクト　／　作業中 "+rows.Sum(r=>r.Working)+" 件　／　次の依頼待ち "+rows.Sum(r=>r.Follow)+" 件";
  if(waiting>0){next.Content=ProjectName(rows[0].Path)+" の確認待ちを開く";next.Tag=rows[0].Index;}
  else next.Content=rows.Count==0?"フォルダーを選ぶ":"作業一覧を開く";
  string signature=String.Join("\n",rows.Select(r=>String.Join("\t",r.Path,r.Index,r.Waiting,r.Follow,r.Total,ProjectName(r.Path))));
  if(signature==homeProjectSignature)return;
  homeProjectSignature=signature;
  var list=At<StackPanel>("HomeProjects");list.Children.Clear();
  foreach(var row in rows){
   var link=new Button{Content="作業を開く",VerticalAlignment=VerticalAlignment.Center,ToolTip=row.Path};
   link.Click+=(s,e)=>{OpenWorkView(false);Run(751,row.Index);};
   var line=new DockPanel();DockPanel.SetDock(link,Dock.Right);line.Children.Add(link);
   var labels=new StackPanel();labels.Children.Add(new TextBlock{Text=ProjectName(row.Path),FontWeight=FontWeights.SemiBold,ToolTip=row.Path,TextTrimming=TextTrimming.CharacterEllipsis});
   labels.Children.Add(new TextBlock{Text="確認待ち "+row.Waiting+" 件　／　次の依頼待ち "+row.Follow+" 件　／　全 "+row.Total+" 件",Foreground=(Brush)window.FindResource("TextSecondary"),TextWrapping=TextWrapping.Wrap});
   line.Children.Add(labels);list.Children.Add(new Border{Child=line,Background=Brushes.White,Margin=new Thickness(0,2,0,2),Padding=new Thickness(14,8,14,8),CornerRadius=new CornerRadius(6)});
  }
 }
 static int DocumentHeadingLevel(Paragraph paragraph){
  if(paragraph==null)return -1;
  var start=paragraph.ContentStart.GetNextInsertionPosition(LogicalDirection.Forward);
  if(start==null || start.CompareTo(paragraph.ContentEnd)>=0)return -1;
  var end=start.GetNextInsertionPosition(LogicalDirection.Forward);
  if(end==null)return -1;
  var size=new TextRange(start,end).GetPropertyValue(TextElement.FontSizeProperty);
  return size is double?Array.IndexOf(new[]{34,32,30,28,27,26},(int)Math.Round((double)size*1.5)):-1;
 }
 void RefreshDocumentOutline(FlowDocument document){
  var list=At<ListBox>("DocumentHeadings");
  list.Items.Clear();
  foreach(var paragraph in document.Blocks.OfType<Paragraph>()){
   int depth=DocumentHeadingLevel(paragraph);
   if(depth<0)continue;
   var title=new TextRange(paragraph.ContentStart,paragraph.ContentEnd).Text.Trim();
   if(title.Length==0)continue;
   var label=new TextBlock{Text=title,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(6*depth,1,2,1)};
   var item=new ListBoxItem{Content=label,Tag=paragraph,HorizontalContentAlignment=HorizontalAlignment.Stretch};
   AutomationProperties.SetName(item,title);list.Items.Add(item);
  }
  var outline=At<Expander>("DocumentOutline");
  outline.Visibility=Visible(list.Items.Count!=0);outline.Header="目次（"+list.Items.Count+"）";
 }
 void PaintDocument(int action){
 var pv=data.Element("preview");At<TextBlock>("FileName").Text=Value(pv,"path");At<Button>("Attach").Visibility=(bool)pv.Attribute("attach")?Visibility.Visible:Visibility.Collapsed;
 if((action>=175 && action<=177) || action==702 || action==715 || action==746 || action==119 || action==704 || action==717 || previewText!=pv.Value || previewPath!=Value(pv,"path")){previewText=pv.Value;previewPath=Value(pv,"path");
 int length;IntPtr rtf=kagari_rtf(core,out length);var box=At<RichTextBox>("Preview");if(length>0){byte[] bytes=new byte[length];Marshal.Copy(rtf,bytes,0,length);using(var ms=new MemoryStream(bytes)){try{new TextRange(box.Document.ContentStart,box.Document.ContentEnd).Load(ms,DataFormats.Rtf);}catch(ArgumentException){box.Document=new FlowDocument(new Paragraph(new Run(pv.Value)));}}}
 BindDocumentChecks(box,Value(pv,"path"));
 RefreshDocumentOutline(box.Document);
 if(action==175){
  var task=data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
  if(task!=null)HighlightTaskPassage(box,Value(task,"title"),Value(task,"nextAction"));
 }
 }
 At<Expander>("DocumentOutline").Visibility=Visible(At<ListBox>("DocumentHeadings").Items.Count>0 && At<ScrollViewer>("ExplorerPreview").Visibility!=Visibility.Visible);
 RefreshDocumentContext();PaintWorkStage(action);PaintTaskMaterials();PaintProgress();
 if(explorerPath!=null){At<TextBlock>("FileName").Text=explorerPath;At<Button>("Attach").Visibility=Visibility.Collapsed;}
 }
 readonly Dictionary<string,ImageBrush> explorerArt=new Dictionary<string,ImageBrush>();
 Border ExplorerIcon(string name,double size,bool rail=false){
  ImageBrush mask;
  if(!explorerArt.TryGetValue(name,out mask)){
   mask=new ImageBrush(Icon(Path.Combine("assets","explorer",name+".png")));mask.Freeze();explorerArt[name]=mask;
  }
  var icon=new Border{Width=size,Height=size,OpacityMask=mask,VerticalAlignment=VerticalAlignment.Center};
  if(rail)icon.Background=Brushes.White;
  else if(SystemParameters.HighContrast)icon.SetBinding(Border.BackgroundProperty,new System.Windows.Data.Binding("Foreground"){RelativeSource=new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.FindAncestor,typeof(TreeViewItem),1)});
  else icon.Background=(Brush)window.FindResource("ActionPrimary");
  return icon;
 }
 static readonly FontFamily explorerIcons=new FontFamily("Segoe MDL2 Assets");
 TreeViewItem ExplorerNode(string name,string path,object tag,string kind,string glyph){
  var header=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,1,0,1)};
  string artwork=tag is int && !IsCompany(path)?"project":tag is DirectoryInfo?"folder":kind=="Markdown"?"markdown-file":null;
  if(artwork!=null){
   var icon=ExplorerIcon(artwork,18);icon.Margin=new Thickness(1,0,5,0);header.Children.Add(icon);
  }else header.Children.Add(new TextBlock{Text=glyph,FontFamily=explorerIcons,FontSize=16,Width=23,VerticalAlignment=VerticalAlignment.Center});
  var label=new TextBlock{Text=kind,FontSize=12,FontWeight=FontWeights.Normal,Foreground=SystemParameters.HighContrast?SystemColors.ControlTextBrush:Color(tag is int?"#15596A":"#475063")};
  if(!(tag is int) || IsCompany(path))header.Children.Add(new Border{Child=label,Padding=new Thickness(4,0,4,1),Margin=new Thickness(0,0,5,0),Background=SystemParameters.HighContrast?SystemColors.ControlBrush:Color(tag is int?"#D8EEF0":"#EAEAF1"),CornerRadius=new CornerRadius(2),VerticalAlignment=VerticalAlignment.Center});
  var nameLabel=new TextBlock{Text=name,VerticalAlignment=VerticalAlignment.Center,FontWeight=tag is int?FontWeights.SemiBold:FontWeights.Normal};
  header.Children.Add(nameLabel);
  var marked=new Border{Child=header,BorderThickness=new Thickness(3,0,0,0),Padding=new Thickness(3,0,6,0),MinHeight=32};
  var item=new TreeViewItem{Header=marked,Tag=tag,ToolTip=path,HorizontalContentAlignment=HorizontalAlignment.Stretch};
  Action paint=()=>{
   marked.Background=item.IsSelected?(SystemParameters.HighContrast?SystemColors.HighlightBrush:(Brush)window.FindResource("Selection")):Brushes.Transparent;
   marked.BorderBrush=item.IsSelected?(SystemParameters.HighContrast?SystemColors.HighlightTextBrush:(Brush)window.FindResource("ActionPrimary")):Brushes.Transparent;
   if(SystemParameters.HighContrast)TextElement.SetForeground(marked,item.IsSelected?SystemColors.HighlightTextBrush:SystemColors.ControlTextBrush);
   nameLabel.SetResourceReference(TextBlock.ForegroundProperty,SystemParameters.HighContrast?
    (object)(item.IsSelected?SystemColors.HighlightTextBrushKey:SystemColors.ControlTextBrushKey):"TextPrimary");
  };
  item.Selected+=(o,e)=>{if(e.OriginalSource==item)paint();};
  item.Unselected+=(o,e)=>{if(e.OriginalSource==item)paint();};
  paint();
  AutomationProperties.SetName(item,name+"（"+kind+"）");
  TextSearch.SetText(item,name);
  return item;
 }
 TreeViewItem FileNode(FileSystemInfo entry){
  string kind,glyph;
  string ext=entry.Extension.TrimStart('.').ToLowerInvariant();
  if(entry is DirectoryInfo){kind="フォルダー";glyph="\uE8B7";}
  else{
   if(ext.StartsWith("bak-",StringComparison.OrdinalIgnoreCase))ext="bak";
   switch(ext){
    case "md": case "markdown": kind="Markdown";glyph="\uE8A5";break;
    case "png":case "jpg":case "jpeg":case "gif":case "webp":case "svg":case "bmp":case "ico":case "tif":case "tiff":
     kind="画像";glyph="\uEB9F";break;
    case "mq5":case "mqh":case "rs":case "cs":case "cpp":case "h":case "c":case "py":case "js":case "jsx":case "ts":case "tsx":case "ps1":case "sh":case "html":case "css":case "xaml":
     kind="コード";glyph="\uE943";break;
    case "json":case "xml":case "yaml":case "yml":case "toml":case "ini":case "cfg":kind=ext.ToUpperInvariant();glyph="\uE713";break;
    case "db":case "sqlite":case "sqlite3":kind="DB";glyph="\uE964";break;
    case "bak":kind="バックアップ";glyph="\uE7C3";break;
    case "csv":case "tsv":case "xlsx":case "xls":kind="表";glyph="\uE80A";break;
    case "zip":case "7z":case "gz":case "rar":case "tar":kind="圧縮";glyph="\uE8B7";break;
    case "txt":case "log":kind=ext=="log"?"ログ":"テキスト";glyph="\uE8A5";break;
    default:kind=ext.Length==0?"ファイル":ext.ToUpperInvariant();glyph="\uE7C3";break;
   }
  }
  return ExplorerNode(entry.Name,entry.FullName,entry,kind,glyph);
 }
 // Each nonempty status occupies its fraction of a full turn, starting at twelve o'clock.
 Image StatusPie(int[] counts,string[] palette=null){
  var drawing=new DrawingVisual();
  var center=new Point(18,18);
  int total=counts.Sum(), cumulative=0;
  using(var dc=drawing.RenderOpen()){
   dc.DrawEllipse(Color("#E6ECEF"),null,center,18,18);
   for(int i=0;i<counts.Length;i++){
    if(counts[i]==0)continue;
    Brush fill=Color((palette??colors)[i]);
    if(counts[i]==total){dc.DrawEllipse(fill,null,center,18,18);break;}
    Point start=PiePoint(cumulative,total);
    cumulative+=counts[i];
    var wedge=new StreamGeometry();
    using(var path=wedge.Open()){
     path.BeginFigure(center,true,true);
     path.LineTo(start,true,false);
     path.ArcTo(PiePoint(cumulative,total),new Size(18,18),0,counts[i]>total/2.0,SweepDirection.Clockwise,true,false);
    }
    dc.DrawGeometry(fill,null,wedge);
   }
  }
  drawing.Drawing.Freeze();
  return new Image{Width=36,Height=36,Source=new DrawingImage(drawing.Drawing)};
 }
 static void ArrangeRail(Panel rail,List<Button> buttons){
  rail.Children.Clear();
  foreach(var button in buttons){
   rail.Children.Add(button);
  }
 }
 static void ConfigureRailOrder(Panel rail,string path){
  var buttons=rail.Children.OfType<Button>().ToList();
  try{
   if(File.Exists(path)){
    var saved=File.ReadAllLines(path);
    buttons=buttons.OrderBy(b=>{
     int index=Array.IndexOf(saved,b.Tag.ToString());
     return index<0?int.MaxValue:index;
    }).ToList();
    ArrangeRail(rail,buttons);
   }
  }catch(IOException){}catch(UnauthorizedAccessException){}
  const string railFormat="KAGARI.RailButton";
  Button dragging=null;
  foreach(var button in buttons.ToArray()){
   Point? press=null;
   button.PreviewMouseLeftButtonDown+=(s,e)=>press=e.GetPosition(rail);
   button.PreviewMouseLeftButtonUp+=(s,e)=>press=null;
   button.LostMouseCapture+=(s,e)=>press=null;
   button.PreviewMouseMove+=(s,e)=>{
    if(!press.HasValue || e.LeftButton!=MouseButtonState.Pressed)return;
    var delta=e.GetPosition(rail)-press.Value;
    if(Math.Abs(delta.X)<SystemParameters.MinimumHorizontalDragDistance &&
       Math.Abs(delta.Y)<SystemParameters.MinimumVerticalDragDistance)return;
    press=null;
    button.ReleaseMouseCapture();
    dragging=button;e.Handled=true;
    try{DragDrop.DoDragDrop(button,new DataObject(railFormat,(int)button.Tag),DragDropEffects.Move);}
    finally{dragging=null;}
   };
   button.AllowDrop=true;
   button.PreviewDragOver+=(s,e)=>{
    e.Effects=dragging!=null && dragging!=button && e.Data.GetDataPresent(railFormat,false)?DragDropEffects.Move:DragDropEffects.None;
    e.Handled=true;
   };
   button.PreviewDrop+=(s,e)=>{
    e.Handled=true;e.Effects=DragDropEffects.None;
    if(dragging==null || dragging==button || !e.Data.GetDataPresent(railFormat,false))return;
    int to=buttons.IndexOf(button);
    var next=new List<Button>(buttons);
    next.Remove(dragging);next.Insert(to,dragging);
    string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
    try{
     Directory.CreateDirectory(Path.GetDirectoryName(path));
     File.WriteAllLines(temp,next.Select(b=>b.Tag.ToString()));
     if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);
    }catch(IOException ex){MessageBox.Show(ex.Message,"並び順を保存できません");return;}
     catch(UnauthorizedAccessException ex){MessageBox.Show(ex.Message,"並び順を保存できません");return;}
    buttons=next;
    ArrangeRail(rail,buttons);
    e.Effects=DragDropEffects.Move;
   };
  }
 }
 static Point PiePoint(int count,int total){
  double angle=2*Math.PI*count/total-Math.PI/2;
  return new Point(18+18*Math.Cos(angle),18+18*Math.Sin(angle));
 }
 sealed class ProgressRow {
  public string Timestamp {get;set;}
  public int[] Counts {get;set;}
  public double[] Heights {get;set;}
  public string Detail {get;set;}
  public int Total {get {return Counts.Sum();}}
 }
 static ProgressRow[] DailyProgressRows(XElement history){
  var epoch=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc);
  var latest=history.Elements("point").OrderBy(p=>(long)p.Attribute("time"))
   .Select(p=>new{Point=p,Time=epoch.AddMilliseconds((long)p.Attribute("time")).ToLocalTime()})
   .GroupBy(p=>p.Time.Date).ToDictionary(day=>day.Key,day=>day.Last());
  var rows=new List<ProgressRow>();
  if(latest.Count==0)return rows.ToArray();
  var first=latest.Keys.Min();
  var end=latest.Keys.Max();
  if(end<DateTime.Today)end=DateTime.Today;
  int[] counts=null;
  for(var day=first;;day=day.AddDays(1)){
   var stamp=day.ToString("yyyy/MM/dd")+"\n前日から継続";
   if(latest.ContainsKey(day)){
    var observation=latest[day];
    counts=new[]{"a","b","c","d"}.Select(k=>(int)observation.Point.Attribute(k)).ToArray();
    stamp=observation.Time.ToString("yyyy/MM/dd\nHH:mm:ss");
   }
   rows.Add(new ProgressRow{Timestamp=stamp,Counts=counts});
   if(day==end)break;
  }
  return rows.ToArray();
 }
 void OpenProgress(int project,string name){
  var history=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,716,project,"")));
  if(history.Name=="error"){MessageBox.Show(window,history.Value,"KAGARI");return;}
  ShowProgressHistory(name,history);
 }
 void ShowProgressHistory(string name,XElement history){
  var rows=DailyProgressRows(history);
  int peak=Math.Max(1,rows.Select(r=>r.Total).DefaultIfEmpty().Max());
  var historyStates=(string[])states.Clone();
  historyStates[0]="未着手・次の作業依頼待ち（合計）";
  foreach(var row in rows){
   row.Heights=row.Counts.Select(v=>184.0*v/peak).ToArray();
   row.Detail=row.Timestamp.Replace("\n"," ")+"　"+String.Join("　",row.Counts.Select((n,i)=>historyStates[i]+" "+n+"件"));
  }
  var dialog=new Window{Owner=window,Title=name+" の状態推移 — KAGARI",Width=840,Height=430,MinWidth=540,MinHeight=260,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var panel=new DockPanel{Margin=new Thickness(18)};
  var title=Label(name+" の状態推移",21);title.FontWeight=FontWeights.SemiBold;title.Foreground=Color("#176769");
  DockPanel.SetDock(title,Dock.Top);panel.Children.Add(title);
  var legend=new WrapPanel{Margin=new Thickness(0,6,0,8)};
  for(int i=0;i<states.Length;i++){
   var key=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,0,16,0)};
   key.Children.Add(new Border{Width=12,Height=12,Background=Color(colors[i]),Margin=new Thickness(0,0,4,0)});
   key.Children.Add(Label(historyStates[i],14));legend.Children.Add(key);
  }
  DockPanel.SetDock(legend,Dock.Top);panel.Children.Add(legend);
  var close=new Button{Content="閉じる",IsCancel=true,HorizontalAlignment=HorizontalAlignment.Right,MinWidth=84,Margin=new Thickness(0,10,0,0)};
  WithIcon(close,"\uE711");DockPanel.SetDock(close,Dock.Bottom);panel.Children.Add(close);
  var chart=new ListBox{BorderThickness=new Thickness(0),HorizontalContentAlignment=HorizontalAlignment.Center};
  var strip=new FrameworkElementFactory(typeof(VirtualizingStackPanel));
  strip.SetValue(VirtualizingStackPanel.OrientationProperty,Orientation.Horizontal);
  chart.ItemsPanel=new ItemsPanelTemplate(strip);
  ScrollViewer.SetHorizontalScrollBarVisibility(chart,ScrollBarVisibility.Auto);
  VirtualizingStackPanel.SetVirtualizationMode(chart,VirtualizationMode.Recycling);
  var column=new FrameworkElementFactory(typeof(StackPanel));
  column.SetValue(FrameworkElement.WidthProperty,92.0);
  column.SetBinding(FrameworkElement.ToolTipProperty,new System.Windows.Data.Binding("Detail"));
  var plot=new FrameworkElementFactory(typeof(Grid));plot.SetValue(FrameworkElement.HeightProperty,212.0);
  var stack=new FrameworkElementFactory(typeof(StackPanel));stack.SetValue(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Bottom);
  var total=new FrameworkElementFactory(typeof(TextBlock));total.SetValue(TextBlock.TextAlignmentProperty,TextAlignment.Center);
  total.SetBinding(TextBlock.TextProperty,new System.Windows.Data.Binding("Total"){StringFormat="{0} 件"});stack.AppendChild(total);
  for(int i=states.Length-1;i>=0;i--){
   var segment=new FrameworkElementFactory(typeof(Border));segment.SetValue(Border.BackgroundProperty,Color(colors[i]));
   segment.SetValue(FrameworkElement.WidthProperty,48.0);
   segment.SetBinding(FrameworkElement.HeightProperty,new System.Windows.Data.Binding("Heights["+i+"]"));stack.AppendChild(segment);
  }
  plot.AppendChild(stack);column.AppendChild(plot);
  var axis=new FrameworkElementFactory(typeof(Border));axis.SetValue(Border.BackgroundProperty,Color("#899BA3"));axis.SetValue(FrameworkElement.HeightProperty,1.0);column.AppendChild(axis);
  var date=new FrameworkElementFactory(typeof(TextBlock));date.SetValue(TextBlock.TextAlignmentProperty,TextAlignment.Center);
  date.SetBinding(TextBlock.TextProperty,new System.Windows.Data.Binding("Timestamp"));column.AppendChild(date);
  chart.ItemTemplate=new DataTemplate{VisualTree=column};chart.ItemsSource=rows;
  panel.Children.Add(chart);
  if(rows.Length>0)dialog.Loaded+=(sender,args)=>chart.ScrollIntoView(rows[rows.Length-1]);
  dialog.Content=panel;dialog.ShowDialog();
 }
 const int ProjectPinLimit=7;
 void RenderProjectCharts(string[] projects,int selected,Dictionary<string,int[]> buckets=null,int[] order=null,string[] labels=null,string[] palette=null){
  order=order??progressOrder;labels=labels??progressStates;
  palette=palette??progressColors;
  var legend=At<WrapPanel>("ChartLegend");
  bool pinnedOnly=(bool)data.Attribute("pinnedOnly");
  string legendKey=String.Join("|",order.Select(i=>labels[i]+palette[i]));
  if(!Equals(legend.Tag,legendKey)){
   legend.Tag=legendKey;legend.Children.Clear();
   foreach(int i in order){
    var item=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,0,14,2)};
    item.Children.Add(new Border{Width=10,Height=10,CornerRadius=new CornerRadius(5),Background=Color(palette[i]),Margin=new Thickness(0,0,4,0)});
    item.Children.Add(Label(labels[i],13));
    if(i==4 && labels==progressStates)item.ToolTip="未着手で、直近の依頼に回答があり、実行中の依頼がないタスク";
    legend.Children.Add(item);
   }
  }
  At<CheckBox>("ChartPinnedOnly").IsChecked=pinnedOnly;
  var chart=At<WrapPanel>("Chart");chart.Children.Clear();
  var rows=data.Elements("project").ToArray();
  int pinnedCount=rows.Count(row=>(bool)row.Attribute("pinned"));
  var buttonStyle=(Style)window.Resources["ProjectCardButton"];
  foreach(int index in Enumerable.Range(0,projects.Length).OrderBy(i=>projects[i],StringComparer.OrdinalIgnoreCase)){
   bool pinned=(bool)rows[index].Attribute("pinned");
   if(pinnedOnly && !pinned)continue;
   var counts=buckets==null?progressAttributes.Select(k=>(int)rows[index].Attribute(k)).ToArray():buckets[projects[index]];
   int total=counts.Sum();
   string path=projects[index],name=ProjectName(path);
   if(IsCompany(path)){if(total==0 && !pinned)continue;name+="（直下）";}
   if(String.IsNullOrEmpty(name))name=path;
   var content=new DockPanel();
   content.Children.Add(StatusPie(order.Select(i=>counts[i]).ToArray(),order.Select(i=>palette[i]).ToArray()));
   var caption=new StackPanel{Margin=new Thickness(7,0,0,0),VerticalAlignment=VerticalAlignment.Center};
   var projectTitle=Label(name,14);projectTitle.TextWrapping=TextWrapping.NoWrap;projectTitle.TextTrimming=TextTrimming.CharacterEllipsis;caption.Children.Add(projectTitle);
   caption.Children.Add(Label(total+" 件",13));
   content.Children.Add(caption);
   string detail=name+"　"+String.Join("　",order.Select(i=>labels[i]+" "+counts[i]+"件"));
   var button=new Button{Style=buttonStyle,Content=content,ToolTip=detail+"\n右クリックでプロジェクトの全状態の推移を表示",
    Padding=new Thickness(3,0,30,0),HorizontalContentAlignment=HorizontalAlignment.Stretch};
   AutomationProperties.SetName(button,detail);
   int projectIndex=index;
   button.Click+=(sender,args)=>{
    if(At<Border>("PhaseProjectCharts").IsVisible && !At<Grid>("Workspace").IsVisible){
     string phase=At<Border>("CycleDashboard").IsVisible?cyclePhase:At<TabControl>("EvaluationViews").IsVisible?"Check":"Act";
     cycleProject=path;if(phase==null)OpenCycleDashboard(null);else OpenCyclePhase(phase);SelectCycleProject(path);
    }else Run(701,projectIndex,"");
   };
   button.PreviewMouseUp+=(sender,args)=>{
    if(args.ChangedButton==MouseButton.Right){args.Handled=true;OpenProgress(projectIndex,name);}
   };
   button.KeyDown+=(sender,args)=>{
    if(args.Key==Key.Apps || (args.Key==Key.F10 && Keyboard.Modifiers==ModifierKeys.Shift)){
     args.Handled=true;OpenProgress(projectIndex,name);
    }
   };
   var actions=new Grid();
   actions.Children.Add(button);
   string hint=name+(pinned?" のピン留めを解除":" をピン留め");
   var pin=new Button{Style=buttonStyle,Content=pinned?"★":"☆",FontSize=18,Width=32,Height=26,ToolTip=hint,
    Margin=new Thickness(0,0,2,0),HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Top};
   pin.IsEnabled=pinned || pinnedCount<ProjectPinLimit;
   if(!pin.IsEnabled){pin.ToolTip="ピン留めは7件までです。ほかの★を外すと追加できます。";ToolTipService.SetShowOnDisabled(pin,true);}
   AutomationProperties.SetName(pin,hint);
   pin.Click+=(sender,args)=>Run(712,projectIndex);
   actions.Children.Add(pin);
   actions.Children.Add(new Border{Width=1,Height=24,Background=Color("#F6FBFC"),IsHitTestVisible=false,
    Margin=new Thickness(0,0,34,0),HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Top});
   chart.Children.Add(new Border{Tag=path,Child=actions,Height=45,CornerRadius=new CornerRadius(5),
    Background=Color(index==selected?"#D1E8E7":"#E3EEF0"),Margin=new Thickness(1,2,5,2)});
  }
  var scope=At<TextBlock>("ProjectLabel");
  if(buckets!=null){
   scope.Visibility=Visible(pinnedOnly);
   if(pinnedOnly)scope.Text="表示小計 "+rows.Where(row=>(bool)row.Attribute("pinned")).Sum(row=>buckets[PathName(row.Value)].Sum())+" 件";
  }else{
   scope.Visibility=Visibility.Visible;scope.Text=selected>=0 && selected<projects.Length?ProjectName(projects[selected]):"";
  }
  if(chart.Children.Count==0)chart.Children.Add(Label(pinnedOnly?"ピン留めしたプロジェクトはありません。「すべて表示」で ☆ を選んでください。":"プロジェクトがありません",14));
 }
 readonly Dictionary<string,string> projectAliases=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
 string ProjectName(string path){
  string alias;
  return projectAliases.TryGetValue(path,out alias)?alias:Path.GetFileName(path.TrimEnd(Path.DirectorySeparatorChar));
 }
 static bool IsGuardProject(string path){
  var parent=Path.GetDirectoryName(path);
  if(parent==null || !String.Equals(Path.GetFileName(path.TrimEnd(Path.DirectorySeparatorChar)),"SHIRANUI",StringComparison.OrdinalIgnoreCase))return false;
  // 2026-11-25: SHIRANUI moved from .company\SHIRANUI to .company\os\shiranui.
  if(IsCompany(parent))return true;
  var grand=Path.GetDirectoryName(parent);
  return grand!=null && IsCompany(grand) && String.Equals(Path.GetFileName(parent),"os",StringComparison.OrdinalIgnoreCase);
 }
 void AddGraphMenu(ContextMenu menu,string caption,string folder,string child){
  var graph=new MenuItem{Header=caption};
  graph.Click+=(sender,args)=>{
   args.Handled=true;
   try {
    var tasks=new List<XElement>();
    foreach(var root in DocumentRoots().Where(p=>DocComparer.Equals(p,folder) || p.StartsWith(folder.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))){
     var snapshot=ReadDocumentTasks(root);
     if(snapshot.Name=="error")throw new IOException(snapshot.Value);
     foreach(var task in snapshot.Elements("task")){
      int state=(int)task.Attribute("state");
      task.SetAttributeValue("status",state>=0 && state<states.Length?states[state]:"状態不明");
      foreach(var doc in task.Elements("doc"))doc.Value=FullTaskDoc(root,PathName(doc.Value));
      tasks.Add(task);
     }
    }
    var dialog=new ProjectGraphWindow(folder,child,tasks){Owner=window};
    int mapIndex=Array.FindIndex(DocumentRoots(),r=>DocComparer.Equals(r,folder));
    dialog.AddDocumentMap(()=>BuildProjectMap(dialog,folder,mapIndex));
    dialog.ShowDialog();
    if(dialog.RequestedDocument!=null){
     string file=dialog.RequestedDocument;
     var root=DocumentRoots().Where(r=>file.StartsWith(r.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase)).OrderByDescending(r=>r.Length).FirstOrDefault();
     if(root==null)throw new IOException("この資料の登録先プロジェクトが見つかりません。");
     if((flags&8)!=0 && !Run(197))return;
     OpenProjectFile(root,file);
    }else if(dialog.RequestedTask!=null)Run(746,0,dialog.RequestedTask);
   }
   catch(Exception ex){MessageBox.Show(window,ex.Message,"Project Graph");}
  };
  menu.Items.Add(graph);
 }
 void AttachProjectHierarchy(TreeView tree,string[] paths,TreeViewItem[] nodes){
  var folders=new Dictionary<string,TreeViewItem>(StringComparer.OrdinalIgnoreCase);
  for(int i=0;i<paths.Length;i++)folders[new DirectoryInfo(paths[i]).FullName.TrimEnd('\\')]=nodes[i];
  foreach(int i in Enumerable.Range(0,paths.Length).OrderBy(j=>paths[j],StringComparer.OrdinalIgnoreCase)){
   var missing=new Stack<DirectoryInfo>();
   TreeViewItem parent=null;
   for(var dir=new DirectoryInfo(paths[i]).Parent;dir!=null;dir=dir.Parent){
    if(folders.TryGetValue(dir.FullName.TrimEnd('\\'),out parent))break;
    missing.Push(dir);
   }
   if(parent==null){tree.Items.Add(nodes[i]);continue;}
   foreach(var dir in missing){
    var folder=FileNode(dir);
    ContextMenuService.SetIsEnabled(folder,false);
    AddExpansion(folder,dir);
    parent.Items.Add(folder);
    folders.Add(dir.FullName.TrimEnd('\\'),folder);
    parent=folder;
   }
   parent.Items.Add(nodes[i]);
  }
 }
 TreeViewItem ProjectNode(string path,int index){
  var name=ProjectName(path);
  var node=ExplorerNode(String.IsNullOrEmpty(name)?path:name,path,index,IsCompany(path)?"会社":"プロジェクト",IsCompany(path)?"\uEC06":"\uE821");
  var badge=Label("既定",12);badge.Foreground=Color("#176769");badge.Margin=new Thickness(6,0,0,0);
  ((StackPanel)((Border)node.Header).Child).Children.Add(badge);
  if(IsCompany(path))node.IsExpanded=true;else AddExpansion(node,new DirectoryInfo(path));
  var menu=new ContextMenu();
  var history=new MenuItem{Header="セッション履歴"};
  var startup=new MenuItem{Tag="default-project"};
  AutomationProperties.SetAutomationId(startup,"Explorer.DefaultProject");
  menu.Opened+=(sender,args)=>{
   node.IsSelected=true;
   startup.Header=(int)data.Attribute("defaultProject")==index?"デフォルトプロジェクトを解除":"デフォルトプロジェクトに設定";
  };
  startup.Click+=(sender,args)=>{args.Handled=true;Run(718,index);};
  history.Click+=(sender,args)=>{args.Handled=true;node.IsSelected=true;if((int)data.Attribute("project")!=index)Run(701,index,"");Run(190);};
  menu.Items.Add(history);
  if(!IsCompany(path)){
   var diff=new MenuItem{Header="Git差分"};
   diff.Click+=(sender,args)=>{
    args.Handled=true;
    node.IsSelected=true;
    if((int)data.Attribute("project")!=index && !Run(701,index))return;
    if((flags&8)!=0 && !Run(197))return;
    Run(121);
   };
   menu.Items.Add(diff);
   var folder=PathName(path);
   AddGraphMenu(menu,"Project Graph（構成・資料・モジュール）",folder,null);
   var parentFolder=Directory.GetParent(folder);
   if(parentFolder!=null && File.Exists(Path.Combine(parentFolder.FullName,".kagari","project-graph.xml")))
    AddGraphMenu(menu,"親プロジェクトの全体構成",parentFolder.FullName,Path.GetFileName(folder));
  }
  menu.Items.Add(startup);
  var routing=new MenuItem{Header="外部連絡の取込設定…"};
  routing.Click+=(s,e)=>{e.Handled=true;MessageRouting.Open(window,PathName(path),data.Elements("project").Select(p=>PathName(p.Value)).ToArray());};
  menu.Items.Add(routing);
  var projectFolder=Path.GetFileName(path);
  bool politics=String.Equals(projectFolder,"politics",StringComparison.OrdinalIgnoreCase);
  bool eda=String.Equals(projectFolder,"eda",StringComparison.OrdinalIgnoreCase);
  if(IsCompany(Path.GetDirectoryName(path)) && (eda || politics || String.Equals(projectFolder,"tekisei_quest",StringComparison.OrdinalIgnoreCase))){
   string directory=PathName(path);
   if(eda)directory=Path.Combine(directory,"app");
   if(politics)directory=Path.Combine(directory,@"ayumi\app");
   string cli=eda?@"node_modules\.bin\wrangler.cmd":"npx.cmd --yes wrangler@4.160.0";
   string scopes="account:read user:read pages:write"+(eda?" workers_scripts:write":"");
   string verify=eda?"deployments list --name eda":"pages deployment list --environment production --project-name "+(politics?"ayumi-tsushinbo":"tekisei-quest");
   var auth=new MenuItem{Header="Cloudflare の公開権限を登録…"};
   auth.Click+=(sender,args)=>{
    args.Handled=true;
    try{
     var command=new System.Diagnostics.ProcessStartInfo{
      FileName=Path.Combine(Environment.SystemDirectory,"cmd.exe"),
      Arguments="/d /k "+cli+" login --browser=true --scopes "+scopes+" && "+cli+" "+verify,
      WorkingDirectory=directory,UseShellExecute=true
     };
     using(var process=System.Diagnostics.Process.Start(command)){}
    }catch(Exception ex){MessageBox.Show(window,ex.Message,"Cloudflare の認証");}
   };
   menu.Items.Add(auth);
  }
  if(IsGuardProject(path)){var guard=new MenuItem{Header="監視・アラート"};guard.Click+=(s,e)=>{e.Handled=true;ShowGuard();};menu.Items.Add(guard);}
  node.ContextMenu=menu;
  return node;
 }
 string explorerPath;
 static bool IsCompany(string path){return String.Equals(Path.GetFileName(path),".company",StringComparison.OrdinalIgnoreCase);}
 void AddExpansion(TreeViewItem node,DirectoryInfo directory){
  var placeholder=new TreeViewItem{IsEnabled=false,Header="読み込み中…"};
  node.Items.Add(placeholder);
  node.Expanded+=(s,e)=>{
   if(e.OriginalSource!=node || !node.Items.Contains(placeholder))return;
   node.Items.Remove(placeholder);
   try{
    var known=new HashSet<string>(node.Items.OfType<TreeViewItem>().Select(n=>n.ToolTip as string),StringComparer.OrdinalIgnoreCase);
    foreach(var entry in directory.EnumerateFileSystemInfos().OrderBy(f=>f is DirectoryInfo?0:1).ThenBy(f=>f.Name,StringComparer.OrdinalIgnoreCase)){
     if(known.Contains(entry.FullName))continue;
     var child=FileNode(entry);
     ContextMenuService.SetIsEnabled(child,false);
     if(entry is DirectoryInfo)AddExpansion(child,(DirectoryInfo)entry);
     node.Items.Add(child);
    }
   }catch(IOException ex){node.Items.Add(new TreeViewItem{Header=ex.Message,IsEnabled=false});}
    catch(UnauthorizedAccessException ex){node.Items.Add(new TreeViewItem{Header=ex.Message,IsEnabled=false});}
  };
 }
 void SelectExplorerItem(TreeViewItem node){
  ShowTaskResourceTab(null);
  var entry=node.Tag as FileSystemInfo;
  if(entry==null){
   int index=(int)node.Tag;
   Run(701,index,"");return;
  }
  if((flags&8)!=0)Run(197);
  if(entry is FileInfo && new[]{".md",".markdown"}.Contains(entry.Extension,StringComparer.OrdinalIgnoreCase)){
   var parent=node.Parent as TreeViewItem;
   while(parent!=null && !(parent.Tag is int))parent=parent.Parent as TreeViewItem;
   if(parent!=null){
    string root=PathName(data.Elements("project").ElementAt((int)parent.Tag).Value).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
    if(entry.FullName.StartsWith(root,StringComparison.OrdinalIgnoreCase)){
     string relative=entry.FullName.Substring(root.Length);
     if(String.Equals(root.TrimEnd('\\'),DocumentProject().TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))Run(704,0,relative);
     else{explorerPath=entry.FullName;Run(717,(int)parent.Tag,relative);}
     return;
    }
   }
  }
  PreviewExplorerEntry(entry);
 }
 void PreviewExplorerEntry(FileSystemInfo entry){
  CancelTaskDocumentSearch();HideWorkStage();
  At<Expander>("DocumentOutline").Visibility=Visibility.Collapsed;At<TextBlock>("CurrentRelation").Visibility=Visibility.Collapsed;SetDocumentTab(null);
  At<StackPanel>("DocumentContext").Visibility=Visibility.Collapsed;
  explorerPath=entry.FullName;
  RefreshTaskLinks();
  At<TextBlock>("FileName").Text=explorerPath;
  At<Button>("Attach").Visibility=Visibility.Collapsed;
  var view=At<ScrollViewer>("ExplorerPreview");
  view.Visibility=Visibility.Visible;
  try{
   var directory=entry as DirectoryInfo;
   if(directory!=null){
    var names=directory.EnumerateFileSystemInfos().Take(201).Select(f=>f.Name+(f is DirectoryInfo?" /":"")).ToArray();
    view.Content=PreviewLabel(names.Length==0?"空のフォルダーです。":String.Join(Environment.NewLine,names.Take(200))+(names.Length>200?"\n…":""));
   }else{
    var file=(FileInfo)entry;
    if(IsMarkdownFile(file.Name))view.Content=MarkdownFilePreview(file.FullName);
    else if(new[]{".png",".jpg",".jpeg",".gif",".bmp",".tif",".tiff"}.Contains(file.Extension,StringComparer.OrdinalIgnoreCase)){
     var image=new BitmapImage();using(var stream=file.OpenRead()){image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.DecodePixelWidth=1024;image.StreamSource=stream;image.EndInit();}image.Freeze();
     view.Content=new Image{Source=image,Stretch=Stretch.Uniform,HorizontalAlignment=HorizontalAlignment.Left};
    }else{
     using(var stream=new FileStream(file.FullName,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
     using(var reader=new StreamReader(stream,new System.Text.UTF8Encoding(false,true),true,4096)){
      char[] chars=new char[32769];int count=reader.ReadBlock(chars,0,chars.Length);
      string value=new string(chars,0,Math.Min(count,32768));
      view.Content=PreviewLabel(value.Any(c=>Char.IsControl(c)&&c!='\t'&&c!='\n'&&c!='\r')?FileDetails(file):value+(count==chars.Length?"\n…":""));
     }
    }
   }
  }catch(System.Text.DecoderFallbackException){view.Content=PreviewLabel(FileDetails((FileInfo)entry));}
   catch(IOException ex){view.Content=PreviewLabel(ex.Message);} catch(UnauthorizedAccessException ex){view.Content=PreviewLabel(ex.Message);} catch(NotSupportedException ex){view.Content=PreviewLabel(ex.Message);} catch(FileFormatException ex){view.Content=PreviewLabel(ex.Message);}
  view.ScrollToTop();
 }
 static TextBlock PreviewLabel(string value){return new TextBlock{Text=value,TextWrapping=TextWrapping.Wrap};}
 static string FileDetails(FileInfo f){return String.Format("{0}　{1:N0} バイト",f.Name,f.Length);}
 string paintedExplorerProject;
 static bool ShouldRestoreExplorer(int action,bool sameProject){
  return sameProject && action!=701 && action!=748 && action!=751 && action!=746 && action!=715 && action!=702 && action!=714 && (action<175 || action>177);
 }
 sealed class ExplorerMemory{
  public string Selection; public double Scroll; public HashSet<string> Expanded=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
 }
 static string ExplorerIdentity(TreeViewItem node){
  var raw=node==null?null:node.ToolTip as string;
  if(String.IsNullOrEmpty(raw))return null;
  string kind=node.Tag is int?"project":node.Tag is DirectoryInfo?"folder":node.Tag is FileInfo?"file":"other";
  try{return kind+"|"+Path.GetFullPath(raw).TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);}
  catch(ArgumentException){return null;}catch(NotSupportedException){return null;}catch(PathTooLongException){return null;}
 }
 static IEnumerable<TreeViewItem> ExplorerItems(ItemsControl parent){
  foreach(var node in parent.Items.OfType<TreeViewItem>()){
   yield return node;
   foreach(var nested in ExplorerItems(node))yield return nested;
  }
 }
 ExplorerMemory CaptureExplorer(TreeView tree){
  var scroll=QueueScroll(tree);
  var saved=new ExplorerMemory{Selection=ExplorerIdentity(tree.SelectedItem as TreeViewItem),Scroll=scroll==null?0:scroll.VerticalOffset};
  foreach(var node in ExplorerItems(tree)){var key=ExplorerIdentity(node);if(node.IsExpanded && key!=null)saved.Expanded.Add(key);}
  return saved;
 }
 bool RestoreExplorer(TreeView tree,ExplorerMemory saved){
  TreeViewItem found=null;
  foreach(var node in ExplorerItems(tree)){
   var key=ExplorerIdentity(node);
   if(key==null)continue;
   if(saved.Expanded.Contains(key))node.IsExpanded=true;
   if(String.Equals(key,saved.Selection,StringComparison.OrdinalIgnoreCase))found=node;
  }
  if(found!=null)found.IsSelected=true;
  if(found!=null)tree.Dispatcher.BeginInvoke(DispatcherPriority.Loaded,new Action(()=>{
   if(!Object.ReferenceEquals(tree.SelectedItem,found))return;
   var scroll=QueueScroll(tree);if(scroll!=null)scroll.ScrollToVerticalOffset(saved.Scroll);
  }));
  return found!=null;
 }
 bool narrowExplorer,temporaryExplorer;
 GridLength normalExplorerWidth,normalExplorerDivider;
 void UpdatePaneButton(string name,string pane,bool visible){
  var button=At<Button>(name);
  string action=pane+(visible?"を非表示":"を表示");
  button.ToolTip=action;
  AutomationProperties.SetName(button,action);
  button.Opacity=visible?1.0:0.65;
 }
 void WireAdaptiveExplorer(){
  At<Button>("QueuePaneToggle").Click+=(s,e)=>{if(!At<Grid>("Workspace").IsVisible)OpenWorkView(false);Run(196);};
  At<Button>("ExplorerPaneToggle").Click+=(s,e)=>{
   if(!At<Grid>("Workspace").IsVisible)OpenWorkView(false);
   if(narrowExplorer){temporaryExplorer=!temporaryExplorer;RefreshAdaptiveExplorer();}
   else if(Run(194) && narrowExplorer){temporaryExplorer=true;RefreshAdaptiveExplorer();}
  };
  var entry=At<Button>("ExplorerTemporary");
  entry.Click+=(o,e)=>{temporaryExplorer=!temporaryExplorer;RefreshAdaptiveExplorer();if(temporaryExplorer)At<TreeView>("Tree").Focus();};
  window.SizeChanged+=(o,e)=>RefreshAdaptiveExplorer();
  At<Grid>("Workspace").IsVisibleChanged+=(o,e)=>RefreshAdaptiveExplorer();
  window.PreviewKeyDown+=(o,e)=>{if(e.Key==Key.Escape && narrowExplorer && temporaryExplorer){
   temporaryExplorer=false;RefreshAdaptiveExplorer();entry.Focus();e.Handled=true;
  }};
 }
 void RestoreWideExplorer(){
  if(!narrowExplorer)return;
  var ws=At<Grid>("Workspace");var side=At<Border>("Side");
  ws.ColumnDefinitions[0].Width=normalExplorerWidth;ws.ColumnDefinitions[1].Width=normalExplorerDivider;
  Grid.SetColumnSpan(side,1);side.Width=Double.NaN;side.HorizontalAlignment=HorizontalAlignment.Stretch;
  side.Visibility=Visible((flags&1)==0);At<GridSplitter>("SideGrip").Visibility=side.Visibility;
  narrowExplorer=false;temporaryExplorer=false;
 }
 void RefreshAdaptiveExplorer(){
  var ws=At<Grid>("Workspace");var side=At<Border>("Side");var entry=At<Button>("ExplorerTemporary");
  UpdatePaneButton("QueuePaneToggle","タスク一覧",(flags&4)==0);
  bool active=ws.IsVisible && (flags&13)==0 && (flags&16)==0 && window.ActualWidth>0 && window.ActualWidth<980;
  if(!active){RestoreWideExplorer();entry.Visibility=Visibility.Collapsed;UpdatePaneButton("ExplorerPaneToggle","エクスプローラー",(flags&1)==0);return;}
  if(!narrowExplorer){
   normalExplorerWidth=ws.ColumnDefinitions[0].Width;normalExplorerDivider=ws.ColumnDefinitions[1].Width;
   ws.ColumnDefinitions[0].Width=new GridLength(0);ws.ColumnDefinitions[1].Width=new GridLength(0);
   Grid.SetColumnSpan(side,3);side.Width=280;side.HorizontalAlignment=HorizontalAlignment.Left;
   At<GridSplitter>("SideGrip").Visibility=Visibility.Collapsed;narrowExplorer=true;
  }
  // Keep the same tree and its item containers; never persist transient drawer state.
  entry.Visibility=Visibility.Visible;entry.ToolTip=temporaryExplorer?"エクスプローラーを閉じる":"エクスプローラーを表示";
  AutomationProperties.SetName(entry,(string)entry.ToolTip);
  AutomationProperties.SetItemStatus(entry,temporaryExplorer?"表示中":"非表示");
  side.Visibility=Visible(temporaryExplorer);UpdatePaneButton("ExplorerPaneToggle","エクスプローラー",temporaryExplorer);
 }
 TreeViewItem[] projectNodes=new TreeViewItem[0];
 static Visibility Visible(bool b){return b?Visibility.Visible:Visibility.Collapsed;}
 const double StandardExplorerWidth=224;
 void SetLayout(int f,bool reset){if(flags==f && !reset)return;RestoreWideExplorer();flags=f;bool side=(f&1)==0,q=(f&4)==0,d=(f&8)==0,both=q&&d,vert=both&&(f&16)!=0;
 var ws=At<Grid>("Workspace");
 var explorerWidth=d && !vert?new GridLength(StandardExplorerWidth):new GridLength(1,GridUnitType.Star);
 ws.ColumnDefinitions[0].Width=side?explorerWidth:new GridLength(0);ws.ColumnDefinitions[2].Width=new GridLength(both && !vert?3:2,GridUnitType.Star);ws.ColumnDefinitions[1].Width=new GridLength(side?6:0);At<Border>("Side").Visibility=Visible(side);At<GridSplitter>("SideGrip").Visibility=Visible(side);
 At<Border>("Kpi").Visibility=Visible((f&2)==0 && At<Border>("WorkspaceProjectCharts").Child!=null);var panes=At<Grid>("Panes");var docs=At<Border>("Docs");var grip=At<GridSplitter>("Grip");At<ScrollViewer>("QueueColumn").Visibility=Visible(q);docs.Visibility=Visible(d);grip.Visibility=Visible(both);
 var zero=new GridLength(0);var star=new GridLength(1,GridUnitType.Star);panes.ColumnDefinitions[0].Width=star;panes.RowDefinitions[0].Height=star;panes.ColumnDefinitions[1].Width=both&&!vert?new GridLength(6):zero;panes.ColumnDefinitions[2].Width=both&&!vert?new GridLength(2,GridUnitType.Star):zero;panes.RowDefinitions[1].Height=vert?new GridLength(6):zero;panes.RowDefinitions[2].Height=vert?star:zero;
 Grid.SetColumn(docs,both&&!vert?2:0);Grid.SetRow(docs,vert?2:0);Grid.SetColumn(grip,both&&!vert?1:0);Grid.SetRow(grip,vert?1:0);grip.ResizeDirection=vert?GridResizeDirection.Rows:GridResizeDirection.Columns;
 RefreshAdaptiveExplorer();
 }
 [STAThread] static int Main(string[] args){
 if(args.Length==1 && args[0]=="--jobs-patrol")return RunJobsPatrol();
 if(args.Length==2 && args[0]=="--news-receive")return System.Threading.Tasks.Task.Run(()=>ReceiveScheduledDots(args[1])).GetAwaiter().GetResult();
 if(args.Length==2 && args[0]=="--news-patrol")return System.Threading.Tasks.Task.Run(()=>RunNewsPatrol(args[1])).GetAwaiter().GetResult();
 bool alertClick=args.Length>0 && args[0]=="--open-alert";
 bool desktopRoute=args.Length==2 && args[0]=="--desktop-view";
 if(desktopRoute){if(!DesktopRoute.IsMatch(args[1]))return 2;QueueClick("desktop-"+args[1]);}
 bool notification=alertClick || (args.Length>0 && args[0]=="--open-task");
 if(notification){
  if(args.Length!=2)return 2;
  var match=(alertClick?guardNotificationUri:notificationUri).Match(args[1]);
  if(!match.Success)return 2;
  QueueClick((alertClick?"alert-":"")+match.Groups[1].Value);
 }
 using(var mutex=new Mutex(false,@"Local\RustAIWorkspace_v1")){try{if(!mutex.WaitOne(0)){if(notification || desktopRoute)return 0;MessageBox.Show("KAGARI は既に起動中です。");return 1;}}catch(AbandonedMutexException){}try{var app=new Application();var ui=new Desktop();if(args.Contains("--smoke")){ui.window.Loaded+=(s,e)=>{ui.window.UpdateLayout();ui.Run(199);if(ui.At<GridSplitter>("Grip").ResizeDirection!=GridResizeDirection.Rows)throw new Exception("上下分割");
 ui.Run(197);if(ui.At<Border>("Docs").Visibility!=Visibility.Collapsed)throw new Exception("資料非表示");
 ui.Run(200);if(ui.At<GridSplitter>("Grip").ResizeDirection!=GridResizeDirection.Columns)throw new Exception("左右分割");
 if(ui.data.Elements("task").Any()){ui.Run(702,(int)ui.data.Elements("task").First().Attribute("id"),"");if(ui.At<ListBox>("Tasks").SelectedItem==null)throw new Exception("タスク選択");}
 var filters=ui.At<WrapPanel>("AgentFilters");
 foreach(int index in new[]{1,2,0}){((RadioButton)filters.Children[index]).IsChecked=true;if((int)ui.data.Attribute("agent")!=index)throw new Exception("担当アイコンの絞り込み");}
 ui.Run(703,0,"__kagari_no_match__");
 if(ui.At<StackPanel>("EmptyPanel").Visibility!=Visibility.Visible || ui.At<Button>("Advance").IsEnabled)throw new Exception("空の検索結果");
 ui.Run(709);if(ui.At<TextBox>("Search").Text!="")throw new Exception("検索解除");
 ui.Run(199);ui.Run(197);ui.Run(194);ui.Run(710);
 var ws=ui.At<Grid>("Workspace");var panes=ui.At<Grid>("Panes");
 panes.ColumnDefinitions[0].Width=new GridLength(180);
 ui.At<Button>("StandardPaneLayout").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
 ui.window.UpdateLayout();
 double left=ws.ColumnDefinitions[0].ActualWidth,queue=panes.ColumnDefinitions[0].ActualWidth,docs=panes.ColumnDefinitions[2].ActualWidth;
 if(Math.Abs(left-StandardExplorerWidth)>2 || Math.Abs(2*queue-docs)>3 || ui.At<Border>("Side").Visibility!=Visibility.Visible)throw new Exception("縦3列プリセット");
 var tile=ui.At<WrapPanel>("Chart").Children.OfType<Border>().FirstOrDefault();
 if(tile!=null){
  var pie=((Grid)tile.Child).Children.OfType<Button>().First();
  bool displayed=false;
  ui.window.Dispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle,new Action(()=>{
   var modal=ui.window.OwnedWindows.Cast<Window>().Single();
   var list=((DockPanel)modal.Content).Children.OfType<ListBox>().Single();
   displayed=modal.IsVisible && list.Items.Count>0;modal.Close();
  }));
  pie.RaiseEvent(new MouseButtonEventArgs(Mouse.PrimaryDevice,Environment.TickCount,MouseButton.Right){RoutedEvent=Mouse.PreviewMouseUpEvent});if(!displayed)throw new Exception("状態推移");
 }
 if(ui.projectNodes.Length>=2){
  int original=(int)ui.data.Attribute("defaultProject");
  int chosen=original==1?0:1;
  var item=ui.projectNodes[chosen].ContextMenu.Items.OfType<MenuItem>().Single(m=>AutomationProperties.GetAutomationId(m)=="Explorer.DefaultProject");
  item.RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent));
  if((int)ui.data.Attribute("defaultProject")!=chosen)throw new Exception("Default project menu did not select the expected project.");
  ui.Run(701,chosen==0?1:0);
  kagari_close(ui.core);
  ui.core=kagari_open(new WindowInteropHelper(ui.window).Handle);
  ui.treeKey=null;ui.Run(0);
  if((int)ui.data.Attribute("defaultProject")!=chosen || !ui.projectNodes[chosen].IsSelected)throw new Exception("既定プロジェクトの復元");
  ui.Run(718,chosen);
  if((int)ui.data.Attribute("defaultProject")!=-1)throw new Exception("既定プロジェクトの解除");
  if(original>=0)ui.Run(718,original);
 }
 string testRoot=Environment.GetEnvironmentVariable("AI_WORKSPACE_TEST_DIR");
 if(!String.IsNullOrEmpty(testRoot)){
  int fixture=Array.FindIndex(ui.data.Elements("project").ToArray(),p=>String.Equals(PathName(p.Value),testRoot,StringComparison.OrdinalIgnoreCase));
  if(fixture<0)throw new Exception("目次の検証用プロジェクト");
  var projectNode=ui.projectNodes[fixture];
  projectNode.IsExpanded=true;ui.window.UpdateLayout();
  var fileNode=projectNode.Items.OfType<TreeViewItem>().Single(n=>String.Equals(n.ToolTip as string,Path.Combine(testRoot,"result.md"),StringComparison.OrdinalIgnoreCase));
  var nodes=projectNode.Items.OfType<TreeViewItem>().Where(n=>n.Tag is DirectoryInfo).Concat(new[]{projectNode,fileNode});
  foreach(var node in nodes){
   var icon=((StackPanel)((Border)node.Header).Child).Children[0] as Border;
   if(icon==null || !(icon.OpacityMask is ImageBrush))throw new Exception("エクスプローラーの画像アイコン");
  }
  ui.Run(701,fixture);ui.Run(704,0,"result.md");ui.window.UpdateLayout();
  var headings=ui.At<ListBox>("DocumentHeadings");
  var expected=File.ReadAllLines(Path.Combine(testRoot,"result.md")).Where(line=>Regex.IsMatch(line,@"^#{1,6} ")).Select(line=>line.TrimStart('#',' ')).ToArray();
  if(expected.Length==0 || !expected.SequenceEqual(headings.Items.Cast<ListBoxItem>().Select(item=>AutomationProperties.GetName(item))))throw new Exception("タスク資料の目次が本文の見出しと一致しません");
  headings.SelectedIndex=headings.Items.Count-1;ui.window.UpdateLayout();
  if(ui.At<RichTextBox>("Preview").ExtentHeight>ui.At<RichTextBox>("Preview").ViewportHeight && ui.At<RichTextBox>("Preview").VerticalOffset==0)throw new Exception("目次の移動");
 }
 bool aboutShown=false;
 ui.window.Dispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle,new Action(()=>{
  var about=ui.window.OwnedWindows.Cast<Window>().Single();
  var info=((StackPanel)about.Content).Children.OfType<Grid>().Single();
  aboutShown=about.IsVisible && info.Children.OfType<TextBlock>().Any(cell=>cell.Text=="v"+Value(ui.data,"version"));
  about.Close();
 }));
 ui.At<MenuItem>("About").RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent));
 if(!aboutShown)throw new Exception("バージョンと仕様");
 ui.window.Close();};}if(desktopRoute && args[1].StartsWith("reply-"))ui.window.ShowActivated=false;app.Run(ui.window);return 0;}catch(Exception e){if(args.Contains("--smoke"))Console.Error.WriteLine(e);else MessageBox.Show(e.Message,"KAGARI");return 1;}finally{mutex.ReleaseMutex();}}}
}

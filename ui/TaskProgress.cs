using System;
using System.ComponentModel;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Input;
using System.Windows.Threading;
using System.Xml.Linq;

internal sealed class ProgressEditorHost:HwndHost {
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateWindowEx(int ex,string cls,string title,int style,int x,int y,int w,int h,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr param);
 [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr window);
 [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr window,int x,int y,int width,int height,bool repaint);
 [DllImport("user32.dll")] static extern IntPtr SendMessageW(IntPtr h,int message,IntPtr w,IntPtr l);
 [DllImport("user32.dll")] static extern bool IsDialogMessageW(IntPtr window,ref MSG message);
 [DllImport("kagari_core")] static extern IntPtr kagari_progress_open(IntPtr parent);
 [DllImport("kagari_core")] static extern IntPtr kagari_decision_card(IntPtr editor);
 [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool SetWindowText(IntPtr h,string value);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,System.Text.StringBuilder text,int capacity);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr h);
 internal string Card(){return editor==IntPtr.Zero?null:Marshal.PtrToStringUni(kagari_decision_card(editor));}
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 internal bool Ready{get{return editor!=IntPtr.Zero;}}
 internal bool CanSend{get{return Ready && IsWindowEnabled(GetDlgItem(editor,404));}}
 internal string RequestText(){
  var input=GetDlgItem(editor,403);var text=new System.Text.StringBuilder(GetWindowTextLength(input)+1);
  GetWindowText(input,text,text.Capacity);return text.ToString();
 }
 internal void SetRequest(string text){
  SetWindowText(GetDlgItem(editor,403),text);
  SendMessageW(editor,0x8000+112,IntPtr.Zero,IntPtr.Zero);
 }
 internal void AddChoice(string title,string answer){AppendRequest("- "+title+"："+answer);}
 internal void AppendRequest(string value){
  var input=GetDlgItem(editor,403);
  var text=new System.Text.StringBuilder(GetWindowTextLength(input)+1);
  GetWindowText(input,text,text.Capacity);
  SetWindowText(input,(text.Length==0?"":text.ToString().TrimEnd()+"\r\n")+value);
  SendMessageW(editor,0x8000+112,IntPtr.Zero,IntPtr.Zero);
 }
 [DllImport("kagari_core",CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int kagari_reply_image(IntPtr editor,string path,int length);
 internal void AddImage(string path){if(kagari_reply_image(editor,path,path.Length)==0)throw new InvalidOperationException("画像を追加できませんでした。");}
 internal void PickImage(){SendMessageW(editor,0x111,new IntPtr(411),IntPtr.Zero);}
 internal void RemoveImage(int index){SendMessageW(editor,0x8000+113,new IntPtr(index),IntPtr.Zero);}
 internal IntPtr PreviewHost{get{return GetDlgItem(editor,444);}}
 internal void PasteImage(){SendMessageW(editor,0x8000+111,IntPtr.Zero,IntPtr.Zero);}
 internal void OpenQuestions(){SendMessageW(editor,0x111,new IntPtr(439),IntPtr.Zero);}
 internal void SendRequest(bool reply=false){SendMessageW(editor,0x111,new IntPtr(reply?499:404),IntPtr.Zero);}
 internal Action Changed;
 IntPtr editor;
 protected override HandleRef BuildWindowCore(HandleRef parent){
  var site=CreateWindowEx(0,"STATIC","",0x56000000,0,0,1,1,parent.Handle,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
  if(site==IntPtr.Zero)throw new Win32Exception();
  editor=kagari_progress_open(site);
  if(editor==IntPtr.Zero){DestroyWindow(site);throw new InvalidOperationException("選択タスクの進行を開けません。");}
  return new HandleRef(this,site);
 }
 internal void SelectAgent(int role,int agent){
  if(editor!=IntPtr.Zero)SendMessageW(editor,0x111,new IntPtr(455+role*2+agent),IntPtr.Zero);
 }
 internal bool Stale(){return editor!=IntPtr.Zero && SendMessageW(editor,0x8000+185,IntPtr.Zero,IntPtr.Zero)!=IntPtr.Zero;}
 internal bool Flush(){return editor==IntPtr.Zero || SendMessageW(editor,0x8000+183,IntPtr.Zero,IntPtr.Zero)!=IntPtr.Zero;}
 protected override bool TranslateAcceleratorCore(ref MSG msg,System.Windows.Input.ModifierKeys modifiers){return editor!=IntPtr.Zero && IsDialogMessageW(editor,ref msg);}
 protected override IntPtr WndProc(IntPtr hwnd,int message,IntPtr w,IntPtr l,ref bool handled){
  if(message==5 && editor!=IntPtr.Zero){int size=l.ToInt32();MoveWindow(editor,0,0,size&65535,(size>>16)&65535,true);}
  if(message==0x8000+187){
   var content=Parent as ContentControl;
   if(content!=null && content.IsEnabled)content.MinHeight=w==IntPtr.Zero?360:480;
  }
  if(message==0x8000+184 && Changed!=null)Dispatcher.BeginInvoke(Changed);
  return base.WndProc(hwnd,message,w,l,ref handled);
 }
 protected override void DestroyWindowCore(HandleRef host){editor=IntPtr.Zero;DestroyWindow(host.Handle);}
}

internal sealed partial class Desktop {
 ProgressEditorHost progressEditor;
 string progressKey;
 XElement ProgressTask(){return data==null?null:data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));}
 bool FlushProgress(){return progressEditor==null || progressEditor.Flush();}
 bool paintingAgents;
 [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
 static readonly uint clipboardPng=RegisterClipboardFormat("PNG");
 static bool HasClipboardImage(){
  return IsClipboardFormatAvailable(clipboardPng) || IsClipboardFormatAvailable(2) ||
   IsClipboardFormatAvailable(8) || IsClipboardFormatAvailable(17);
 }
 void ToggleActivitySplit(){
  var tree=At<DockPanel>("ActivityMapPane");
  var reader=At<DockPanel>("ActivityReadingPane");
  var grip=At<GridSplitter>("ActivitySplitGrip");
  bool horizontal=grip.ResizeDirection==GridResizeDirection.Rows;
  foreach(var element in new FrameworkElement[]{tree,reader,grip}){
   Grid.SetRowSpan(element,horizontal?3:1);
   Grid.SetColumnSpan(element,horizontal?1:3);
  }
  Grid.SetRow(reader,horizontal?0:2);
  Grid.SetColumn(reader,horizontal?2:0);
  Grid.SetRow(grip,horizontal?0:1);
  Grid.SetColumn(grip,horizontal?1:0);
  grip.ResizeDirection=horizontal?GridResizeDirection.Columns:GridResizeDirection.Rows;
  At<Button>("ActivitySplit").Content=horizontal?"上下に並べる":"左右に並べる";
 }
 void InitProgress(){
  At<Button>("ActivitySplit").Click+=(s,e)=>ToggleActivitySplit();
  var detail=At<System.Windows.Controls.Primitives.ToggleButton>("DecisionDetails");
  detail.Checked+=(s,e)=>SetDecisionDetails(true);
  detail.Unchecked+=(s,e)=>SetDecisionDetails(false);
  At<Button>("ActivityMode").Click+=(s,e)=>{ShowActivityMode(!activityEditing);if(!activityEditing)LoadActivityTree();};
  var input=At<TextBox>("ActivityInput");

  CommandManager.AddPreviewCanExecuteHandler(input,(s,e)=>{
   if(e.Command==ApplicationCommands.Paste && HasClipboardImage()){e.CanExecute=input.IsEnabled;e.Handled=true;}
  });
  CommandManager.AddPreviewExecutedHandler(input,(s,e)=>{
   if(e.Command!=ApplicationCommands.Paste || !HasClipboardImage())return;
   e.Handled=true;
   if(!input.IsEnabled || !ReplyReady())return;
   progressEditor.PasteImage();
   SyncActivityDraft();
  });
  input.TextChanged+=(s,e)=>{
   if(!readingActivityDraft && ReplyReady()){
    progressEditor.SetRequest(At<TextBox>("ActivityInput").Text);
    At<Button>("ActivitySend").IsEnabled=progressEditor.CanSend;
   }
  };
  At<Button>("ActivitySend").Click+=(s,e)=>{
   if(!ReplyReady() || !progressEditor.CanSend)return;
   progressEditor.SendRequest(true);SyncActivityDraft();LoadActivityTree();
  };
  At<Button>("ReplyPick").Click+=(s,e)=>{if(!ReplyReady())return;progressEditor.PickImage();SyncActivityDraft();};
  input.PreviewKeyDown+=(s,e)=>{
   if(e.Key==Key.Enter && Keyboard.Modifiers==ModifierKeys.Control){
    e.Handled=true;var button=At<Button>("ActivitySend");
    if(button.IsEnabled)button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
   }
  };
  input.PreviewDragOver+=(s,e)=>{if(e.Data.GetDataPresent(DataFormats.FileDrop)){e.Effects=ReplyReady()?DragDropEffects.Copy:DragDropEffects.None;e.Handled=true;}};
  input.PreviewDrop+=(s,e)=>{
   if(!e.Data.GetDataPresent(DataFormats.FileDrop))return;
   e.Handled=true;if(!ReplyReady())return;
   foreach(string path in (string[])e.Data.GetData(DataFormats.FileDrop)){
    try{progressEditor.AddImage(path);}catch(Exception ex){MessageBox.Show(window,System.IO.Path.GetFileName(path)+"："+ex.Message,"画像の添付");break;}
   }
   SyncActivityDraft();
  };
  At<Button>("RelatePrevious").Click+=(s,e)=>RelateActivity(true);
  At<Button>("RelateNext").Click+=(s,e)=>RelateActivity(false);
  At<Button>("OpenPhaseTask").Click+=(s,e)=>{var n=activitySelection;if(n==null)return;var entry=Entry(n);if(!String.IsNullOrEmpty(entry.TaskKey))OpenRelationTask(entry.TaskKey);else OpenRelationOrigin(entry.OriginView,entry.OriginAnchor);};
  At<Button>("RequestMapBack").Click+=(s,e)=>ReturnToRequestMap();
  At<Button>("ActivityReload").Click+=(s,e)=>LoadActivityTree();
  At<Button>("ActivityRecordBack").Click+=(s,e)=>{if(activitySelection!=null)ShowActivityNode(activitySelection.Parent as TreeViewItem);};
  At<ComboBox>("ActivityRecordChoice").SelectionChanged+=(s,e)=>{
   var choice=At<ComboBox>("ActivityRecordChoice").SelectedItem as ComboBoxItem;
   if(choice!=null && choice.Tag is TreeViewItem)ShowActivityNode((TreeViewItem)choice.Tag);
  };
  At<ScrollViewer>("ActivityMapScroll").ScrollChanged+=(s,e)=>{if(Math.Abs(e.ViewportWidthChange)>1)DrawActivityMap();};
  SetDecisionDetails(false);
  var cardTimer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(650)};
  cardTimer.Tick+=(s,e)=>RefreshDecision();
  window.Closed+=(s,e)=>cardTimer.Stop();cardTimer.Start();
  var choices=new[]{"Codex","Claude Code"};
  foreach(var field in new[]{"WorkAgentChoice","CheckAgentChoice"}){
   var combo=At<ComboBox>(field);combo.ItemsSource=choices;int role=field=="WorkAgentChoice"?0:1;
   combo.SelectionChanged+=(s,e)=>{
    if(paintingAgents || drawing || progressEditor==null || combo.SelectedIndex<0)return;
    progressEditor.SelectAgent(role,combo.SelectedIndex);
    Run(0);
   };
  }
  At<Button>("StartManualCheck").Click+=(s,e)=>StartManualCheck();
  At<Button>("ProgressTab").Click+=(s,e)=>OpenProgress();
  At<Button>("TaskSessionHistory").Click+=(s,e)=>OpenTaskSessionHistory();
  window.Closing+=(s,e)=>{if(!FlushProgress())e.Cancel=true;};
 }
 string renderedCard;
 void SetDecisionDetails(bool open){
  At<WrapPanel>("ActivityTools").Visibility=Visible(open);
  At<Border>("DecisionSurface").Visibility=Visible(!open);
  At<System.Windows.Controls.Primitives.ToggleButton>("DecisionDetails").Content=open?"判断画面に戻る":"依頼・回答の詳細を開く";
  ShowActivityMode(false);
  if(open){LoadActivityTree();SyncActivityDraft();}
 }
 bool readingActivityDraft;
 bool ReplyReady(){return progressEditor!=null && progressEditor.Ready && !progressEditor.Stale() && progressKey!=null && progressKey==Value(ProgressTask()??new XElement("task"),"key");}
 void SyncActivityDraft(){
  var input=At<TextBox>("ActivityInput");
  bool ready=ReplyReady();
  At<Button>("ReplyPick").IsEnabled=ready;
  var row=At<StackPanel>("ReplyImages");
  HwndSource source;
  string[] paths=new string[0];
  if(ready && previewHosts.TryGetValue(progressEditor.PreviewHost,out source)){
   var nativeRow=(StackPanel)((ScrollViewer)source.RootVisual).Content;
   paths=nativeRow.Children.Cast<FrameworkElement>().Select(tile=>(string)tile.Tag).ToArray();
  }
  if(!paths.SequenceEqual(row.Children.Cast<FrameworkElement>().Select(tile=>(string)tile.Tag))){
   row.Children.Clear();
   foreach(var path in paths){
    var tile=new StackPanel{Orientation=Orientation.Horizontal,Tag=path};
    var name=System.IO.Path.GetFileName(path);
    var preview=new Button{Width=72,Height=48,ToolTip=name};
    try{preview.Content=new Image{Source=ReadAttachment(path,144)};}catch(System.IO.IOException){preview.Content=name;}catch(NotSupportedException){preview.Content=name;}catch(System.IO.FileFormatException){preview.Content=name;}
    preview.Click+=(s,e)=>OpenAttachment(new WindowInteropHelper(window).Handle,path);
    var remove=new Button{Content="×",ToolTip=name+" を取り消す"};
    remove.Click+=(s,e)=>{if(ReplyReady()){progressEditor.RemoveImage(row.Children.IndexOf(tile));SyncActivityDraft();}};
    tile.Children.Add(preview);tile.Children.Add(remove);row.Children.Add(tile);
   }
  }
  input.IsEnabled=ready;
  At<Button>("ActivitySend").IsEnabled=ready && progressEditor.CanSend;
  string text=ready?progressEditor.RequestText():"";
  if(input.Text==text)return;
  readingActivityDraft=true;try{input.Text=text;input.CaretIndex=text.Length;}finally{readingActivityDraft=false;}
 }
 bool activityEditing;
 void FocusActivityInput(){
  SyncActivityDraft();At<TextBox>("ActivityInput").Focus();
 }
 void OpenActivityEditor(){
  At<System.Windows.Controls.Primitives.ToggleButton>("DecisionDetails").IsChecked=true;
  ShowActivityMode(true);
 }
 void ShowActivityMode(bool editing){
  bool details=At<System.Windows.Controls.Primitives.ToggleButton>("DecisionDetails").IsChecked==true;
  activityEditing=editing && details;
  bool open=activityEditing;
  At<Border>("ReplyComposer").Visibility=Visible(!open);
  At<Grid>("ActivityView").Visibility=Visible(details);
  At<DockPanel>("ActivityReadingPane").Visibility=open?Visibility.Hidden:Visibility.Visible;
  At<Button>("ActivityMode").Content=open?"本文・入力に戻る":"添付・承認などの詳細操作";
  At<Button>("ActivityReload").Visibility=Visible(!open);
  var view=At<ScrollViewer>("ProgressViewport");
  // Keep the native editor alive so it continues polling active runs and approvals.
  if(open){
   view.SetBinding(FrameworkElement.WidthProperty,new System.Windows.Data.Binding("ActualWidth"){Source=At<DockPanel>("ActivityReadingPane")});
   view.SetBinding(FrameworkElement.HeightProperty,new System.Windows.Data.Binding("ActualHeight"){Source=At<DockPanel>("ActivityReadingPane"),Mode=System.Windows.Data.BindingMode.OneWay});
  }else{System.Windows.Data.BindingOperations.ClearBinding(view,FrameworkElement.HeightProperty);System.Windows.Data.BindingOperations.ClearBinding(view,FrameworkElement.WidthProperty);view.Height=1;view.Width=Double.NaN;}
  view.HorizontalAlignment=open?HorizontalAlignment.Right:HorizontalAlignment.Stretch;
  view.VerticalAlignment=VerticalAlignment.Bottom;
  view.Focusable=open;
  view.IsEnabled=open;
  At<ContentControl>("ProgressEditor").MinHeight=open?480:1;
  At<WrapPanel>("DecisionAgents").Visibility=Visible(details);
  view.IsHitTestVisible=open;
 }
 void RefreshDecision(){
  if(progressEditor==null || !At<DockPanel>("ProgressPage").IsVisible)return;
  if(!activityEditing)SyncActivityDraft();
  string raw=progressEditor.Card();
  if(raw==null || raw==renderedCard)return;
  RenderDecision(raw);
 }
 void RenderDecision(string raw){
  var card=XElement.Parse(raw);renderedCard=raw;
  var options=At<StackPanel>("DecisionOptions");options.Children.Clear();
  string state=(string)card.Attribute("state"), question=(string)card.Element("question"),action=(string)card.Element("action");
  var steps=card.Elements("nextStep").Select(step=>step.Value).Where(step=>!String.IsNullOrWhiteSpace(step) && step!=action).ToArray();
  string status="対応不要",title="現在、判断を求める項目はありません",issue="";
  Action<string,bool,Action> button=(label,primary,click)=>{
   var b=new Button{Content=new TextBlock{Text=label,TextWrapping=TextWrapping.Wrap},Padding=new Thickness(14,7,14,7),Margin=new Thickness(0,3,0,3),HorizontalAlignment=HorizontalAlignment.Left};
   if(primary)b.Style=(Style)window.FindResource("PrimaryAction");
   System.Windows.Automation.AutomationProperties.SetName(b,label);
   b.Click+=(s,e)=>{if(progressEditor==null || raw!=progressEditor.Card()){RefreshDecision();return;}click();};options.Children.Add(b);
  };
  if(state=="approval" || state=="failed"){
   status="対応が必要";title=state=="approval"?"実行を許可しますか？":"依頼を完了できませんでした";
   button(state=="approval"?"対象と操作を確認する":"エラーの内容を確認する",true,()=>OpenActivityEditor());
  }else if(state=="running"){status="実行中";title="AIが作業中です";}
  else if(state=="done"){title="タスクは完了しました";}
  else if(question!=null){
   status="判断が必要";title=question;issue=(string)card.Element("issue")??"";
   if(card.Element("form")!=null){button("回答の入力を続ける",true,()=>OpenActivityEditor());}
   else {
   foreach(var opt in card.Elements("option")){
    string value=opt.Value;bool recommended=value.StartsWith("おすすめ：",StringComparison.Ordinal);
    button(value,recommended,()=>{
     progressEditor.AddChoice(question,value);
     if(card.Element("more")==null && card.Element("review")==null){progressEditor.SendRequest();}
     else if(card.Element("more")==null){OpenActivityEditor();}
     RefreshDecision();
    });
   }
   button("自分で回答する",false,()=>{OpenActivityEditor();progressEditor.OpenQuestions();});
   }
  }else if(action!=null){
   status="対応が必要";var parts=action.Split(new[]{"｜"," | "},StringSplitOptions.RemoveEmptyEntries).Select(v=>v.Trim()).ToArray();
   title=(parts.FirstOrDefault(v=>v.StartsWith("次の操作："))??action).Replace("次の操作：","").Trim();
   issue=(parts.FirstOrDefault(v=>v.StartsWith("対象："))??"").Replace("対象：","対象　");
   if(action.Contains("調査") && action.Contains("目的") && (action.Contains("対象") || action.Contains("成果物"))){
    title="調査内容を誰が具体化しますか？";
    issue="課題　調べる対象・目的・成果物を具体化する必要があります。";
    var why=new TextBlock{Text="おすすめ　担当AIに案を任せ、届いた内容を確認できます。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,3,0,4)};
    options.Children.Add(why);
    bool review=card.Element("draft")!=null;
    button(review?"調査案の依頼を下書きに追加する":"担当AIに調査案を依頼する",true,()=>{
     progressEditor.AppendRequest("調査の対象・目的・成果物の案を提示してください。ユーザーが調査の開始または修正を選べる形で回答してください。");
     if(review)OpenActivityEditor();else progressEditor.SendRequest();
    });
   }

  }else if(card.Element("draft")!=null){
   status="下書き";title="依頼の下書きがあります";button("下書きを確認する",true,()=>OpenActivityEditor());
  }else if(steps.Length>0){
   bool aiOnly=steps.All(step=>System.Text.RegularExpressions.Regex.IsMatch(step.TrimStart(),@"^AI(?:$|[\s（(：:｜|])",System.Text.RegularExpressions.RegexOptions.IgnoreCase));
   status=aiOnly?"現在は実行していません":"対応が必要";
   title="次にすることを確認してください";
   if(aiOnly){
    var timing=System.Text.RegularExpressions.Regex.Match(steps[0].TrimStart(),@"^AI\s*[（(]([^（）()]+後)[）)]",System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    title=timing.Success?timing.Groups[1].Value+"に、AIへ続きを依頼してください":"AIに続きを依頼できます";
    issue="下のボタンで依頼文を用意します。必要な資料を添付し、「依頼を送信」を押すとAIが開始します。";
    button("続きの依頼文を用意する",true,()=>{
     progressEditor.AppendRequest("次の作業をお願いします。\r\n"+String.Join("\r\n",steps));
     FocusActivityInput();
    });
   }
  }else if((string)card.Attribute("stamp")=="0"){status="未依頼";title="最初の依頼を入力してください";}
  At<TextBlock>("DecisionStatus").Text=status;At<TextBlock>("DecisionTitle").Text=title;At<TextBlock>("DecisionIssue").Text=issue;
  var proposal=card.Element("proposal");
  var preview=At<TextBlock>("DecisionProposal");
  preview.Text=proposal==null?"":ProjectName(PathName((string)proposal.Element("project")))+" › "+(string)proposal.Element("title")+
   "\n担当AI　"+(string)proposal.Element("agent")+"\n依頼内容\n"+(string)proposal.Element("body");

  if(steps.Length>0){
   if(preview.Text.Length>0)preview.Text+="\n\n";
   preview.Text+="次にすること\n"+String.Join("\n",steps.Select(step=>"・"+step));
  }
  preview.Visibility=Visible(preview.Text.Length>0);
 }
 void OpenTaskSessionHistory(){
  var task=ProgressTask();if(task==null)return;
  var history=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,771,0,Value(task,"key"))),LoadOptions.PreserveWhitespace);
  if(history.Name=="error"){MessageBox.Show(window,history.Value,"セッション履歴");return;}
  var sessions=history.Elements("session").SelectMany(s=>{
   var runs=s.Elements("run").ToList();
   if(!runs.Any() || (Value(s,"id").Length>0 && runs.All(r=>Value(r,"id")!=Value(s,"id"))))runs.Add(new XElement("run",new XAttribute("id",Value(s,"id"))));
   return runs.Select(r=>new{Agent=Value(s,"agent"),Id=Value(r,"id"),Folder=Value(s,"folder"),Title=Value(s,"title"),Run=r});
  }).GroupBy(x=>new{x.Agent,Key=x.Id.Length>0?x.Id:x.Folder}).OrderByDescending(g=>g.Max(x=>Value(x.Run,"stamp"))).ToList();
  var dialog=new Window{Owner=Window.GetWindow(At<Button>("TaskSessionHistory"))??window,Title="セッション履歴　｜　"+Value(task,"title"),Width=810,Height=550,MinWidth=440,MinHeight=300,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var panel=new DockPanel{Margin=new Thickness(14)};
  var list=new ComboBox{Margin=new Thickness(0,0,0,8)};
  System.Windows.Automation.AutomationProperties.SetName(list,"表示するセッション");
  var body=new System.Windows.Documents.FlowDocument{FontSize=15,PagePadding=new Thickness(8),ColumnWidth=10000};
  var reader=new RichTextBox{Document=body,IsReadOnly=true,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
  DockPanel.SetDock(list,Dock.Top);panel.Children.Add(list);panel.Children.Add(reader);dialog.Content=panel;
  Action<string,bool> line=(value,heading)=>body.Blocks.Add(new System.Windows.Documents.Paragraph(new System.Windows.Documents.Run(value)){Margin=new Thickness(0,heading?12:2,0,4),FontWeight=heading?FontWeights.SemiBold:FontWeights.Normal});
  foreach(var g in sessions){
   var first=g.First();string name=first.Title.Length==0?"":first.Title+"　";
   var newest=g.Max(x=>Value(x.Run,"date"));
   var caption=first.Agent+"　"+name+(String.IsNullOrEmpty(newest)?"":newest+"　")+g.Count(x=>x.Run.Element("request")!=null)+"件";
   list.Items.Add(new ComboBoxItem{Content=caption,ToolTip=first.Id.Length>0?first.Id:first.Folder});
  }
  list.SelectionChanged+=(s,e)=>{
   if(list.SelectedIndex<0)return;body.Blocks.Clear();
   var selected=sessions[list.SelectedIndex];var session=selected.First();
   if(session.Id.Length>0)line(session.Agent+"　"+session.Id,false);
   foreach(var x in selected.OrderByDescending(z=>Value(z.Run,"stamp"))){
    if(x.Run.Element("request")==null){line("このセッションの依頼・回答はKAGARIに記録されていません。",false);continue;}
    line(Value(x.Run,"date")+"　依頼",true);line((string)x.Run.Element("request"),false);
    var error=(string)x.Run.Element("error");var reply=(string)x.Run.Element("reply");
    line(error.Length>0?"エラー":"回答",true);if(error.Length>0 || reply.Length==0){line(error.Length>0?error:"回答はまだ記録されていません。",false);continue;}
    var document=MarkdownPreview(reply).Document;
    while(document.Blocks.FirstBlock!=null){var block=document.Blocks.FirstBlock;document.Blocks.Remove(block);body.Blocks.Add(block);}
   }
   reader.ScrollToHome();
  };
  if(sessions.Count>0)list.SelectedIndex=0;else{list.Visibility=Visibility.Collapsed;line("このタスクにはまだセッション履歴がありません。",false);}
  dialog.ShowDialog();
 }
 void StartManualCheck(){
  var task=ProgressTask();if(task==null || !FlushProgress())return;
  var response=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,773,0,Value(task,"key"))));
  if(response.Name=="error"){MessageBox.Show(window,response.Value,"チェック");return;}
  string path=Value(response,"path");
  var reader=new TextBox{Text="チェック中…",IsReadOnly=true,TextWrapping=TextWrapping.Wrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Padding=new Thickness(12)};
  var dialog=new Window{Owner=Window.GetWindow(At<Button>("StartManualCheck"))??window,Title="チェック結果　｜　"+Value(task,"title"),Content=reader,Width=660,Height=420,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(500)};
  Action refresh=()=>{
   foreach(var name in new[]{"reply.md","error.txt"}){
    string file=System.IO.Path.Combine(path,name);
    if(System.IO.File.Exists(file)){
     try{var text=System.IO.File.ReadAllText(file);if(name=="reply.md")dialog.Content=MarkdownPreview(text);else reader.Text=text;timer.Stop();}catch(System.IO.IOException){}
     return;
    }
   }
   var state=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,774,0,Value(task,"key")+"\n"+System.IO.Path.GetFileName(path))));
   if(state.Name=="error"){reader.Text=state.Value;timer.Stop();}
  };
  timer.Tick+=(s,e)=>refresh();dialog.Closed+=(s,e)=>timer.Stop();timer.Start();refresh();dialog.Show();
 }
 bool OpenProgress(){
  if(ProgressTask()==null)return false;
  if(!At<Grid>("Workspace").IsVisible)OpenWorkView(false);
  if((flags&8)!=0 && !Run(197))return false;
  if(progressEditor!=null && progressEditor.Stale()){
   if(!FlushProgress())return false;
   progressEditor.Changed=null;progressEditor.Dispose();At<ContentControl>("ProgressEditor").Content=null;progressEditor=null;
  }
  ShowTaskResourceTab("ProgressTab");PaintProgress();
  var toggle=At<System.Windows.Controls.Primitives.ToggleButton>("DecisionDetails");
  if(toggle.IsChecked==true)SetDecisionDetails(true);else toggle.IsChecked=true;
  return true;
 }
 void PaintProgress(){
  var task=ProgressTask();var key=task==null?null:Value(task,"key");
  At<Button>("ProgressTab").IsEnabled=key!=null;
  var content=At<ContentControl>("ProgressEditor");
  if(progressKey!=key && progressEditor!=null){
   progressEditor.Changed=null;progressEditor.Dispose();content.Content=null;progressEditor=null;
  }
  bool taskChanged=progressKey!=key;
  if(taskChanged){
   renderedCard=null;At<StackPanel>("DecisionOptions").Children.Clear();
   At<TextBlock>("DecisionProposal").Text="";At<TextBlock>("DecisionProposal").Visibility=Visibility.Collapsed;
   At<TextBlock>("DecisionStatus").Text="";At<TextBlock>("DecisionTitle").Text="読み込み中…";At<TextBlock>("DecisionIssue").Text="";
   if(key==null)At<System.Windows.Controls.Primitives.ToggleButton>("DecisionDetails").IsChecked=false;
  }
  progressKey=key;
  if(taskChanged)SyncActivityDraft();
  if(taskChanged && key!=null && At<System.Windows.Controls.Primitives.ToggleButton>("DecisionDetails").IsChecked==true){ShowActivityMode(false);LoadActivityTree();SyncActivityDraft();}
  paintingAgents=true;
  try{
   At<ComboBox>("WorkAgentChoice").SelectedIndex=task==null?-1:(int)task.Attribute("agent");
   At<ComboBox>("CheckAgentChoice").SelectedIndex=task==null?-1:(int)task.Attribute("checkAgent");
   At<Button>("StartManualCheck").IsEnabled=task!=null;
  }finally{paintingAgents=false;}
  if(resourceTab!="ProgressTab" || key==null || progressEditor!=null)return;
  progressEditor=new ProgressEditorHost{Changed=()=>{if(core!=IntPtr.Zero && !drawing)Run(0);}};
  content.Content=progressEditor;
 }
}

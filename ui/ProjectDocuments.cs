using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Text.RegularExpressions;
using System.Windows.Documents;
using System.Windows.Automation;
using System.Xml.Linq;

internal sealed partial class Desktop {
 static readonly StringComparer DocComparer=StringComparer.OrdinalIgnoreCase;
 string contextFile="",contextRoot="";
 XElement[] contextTasks=new XElement[0];
 XElement[] documentProjectTasks=new XElement[0];
 CancellationTokenSource relatedScan;
 static string FindMainDocument(string root){
  foreach(string sub in new[]{"","docs","design","設計","app/docs"}){
   foreach(string name in new[]{"システム構成.md","ARCHITECTURE.md","システム構成図.md","アーキテクチャ設計.md","設計_システム構成の再検討.md"}){
    string candidate=Path.Combine(root,sub,name);
    if(File.Exists(candidate))return candidate;
   }
  }
  return null;
 }
 static string EnsureMainDocument(string root){
  var existing=FindMainDocument(root);
  if(existing!=null)return existing;
  var directory=new DirectoryInfo(root);
  var ignored=new HashSet<string>("target node_modules Library Temp Logs obj bin build dist __pycache__".Split(' '),DocComparer);
  var entries=directory.GetFileSystemInfos().Where(f=>!f.Name.StartsWith(".") && (f.Attributes&(FileAttributes.Hidden|FileAttributes.ReparsePoint))==0 && !ignored.Contains(f.Name)).OrderBy(f=>f.Name,DocComparer).ToList();
  var body=new StringBuilder().AppendLine("# "+directory.Name+" のシステム構成").AppendLine();
  var dirs=entries.OfType<DirectoryInfo>().ToList();
  body.AppendLine("## フォルダー構成").AppendLine();
  foreach(var d in dirs)body.AppendLine("- `"+d.Name+"/`");
  if(dirs.Count==0)body.AppendLine("直下のフォルダーはありません。");
  string[,] components={{"Cargo.toml","Rust パッケージ"},{"package.json","Node.js パッケージ"},{"pyproject.toml","Python パッケージ"},{"requirements.txt","Python 依存パッケージ"},{"wrangler.toml","Cloudflare 配備設定"},{"wrangler.jsonc","Cloudflare 配備設定"},{"Dockerfile","コンテナ定義"},{"compose.yml","コンテナ構成"},{"ProjectSettings/ProjectVersion.txt","Unity プロジェクト設定"},{"go.mod","Go モジュール"}};
  var definitions=new List<string>();
  foreach(string parent in new[]{""}.Concat(dirs.Select(d=>d.Name))){
   for(int i=0;i<components.GetLength(0);i++){
    string name=Path.Combine(parent,components[i,0]);
    if(File.Exists(Path.Combine(root,name)))definitions.Add("- "+components[i,1]+"　`"+name.Replace('\\','/')+"`");
   }
  }
  if(definitions.Count>0){body.AppendLine().AppendLine("## 実装・実行環境").AppendLine();foreach(string line in definitions)body.AppendLine(line);}
  var docs=entries.OfType<FileInfo>().Where(f=>IsMarkdownFile(f.Name)).ToList();
  if(docs.Count>0){
   body.AppendLine().AppendLine("## 関連資料").AppendLine();
   foreach(var f in docs)body.AppendLine("- ["+f.Name.Replace("]","\\]")+"]("+Uri.EscapeDataString(f.Name)+")");
  }
  string path=Path.Combine(root,"システム構成.md"),temp=Path.Combine(root,".kagari-"+Guid.NewGuid().ToString("N")+".tmp");
  try{File.WriteAllText(temp,body.ToString(),new UTF8Encoding(false));try{File.Move(temp,path);}catch(IOException){if(!File.Exists(path))throw;}}
  finally{if(File.Exists(temp))File.Delete(temp);}
  return path;
 }
 [DllImport("kagari_core")]
 static extern IntPtr kagari_markdown_rtf(byte[] source,UIntPtr size,out int length);
 static RichTextBox MarkdownPreview(string text){
  var box=new RichTextBox{IsReadOnly=true,Padding=new Thickness(12),VerticalScrollBarVisibility=ScrollBarVisibility.Auto,BorderThickness=new Thickness(0)};
  if(text.Length==0)return box;
  byte[] source=Encoding.UTF8.GetBytes(text);
  int length;
  IntPtr buffer=kagari_markdown_rtf(source,(UIntPtr)(uint)source.Length,out length);
  if(buffer==IntPtr.Zero)throw new InvalidDataException("Markdownを表示できません。");
  byte[] rtf=new byte[length];
  Marshal.Copy(buffer,rtf,0,length);
  using(var stream=new MemoryStream(rtf))new TextRange(box.Document.ContentStart,box.Document.ContentEnd).Load(stream,DataFormats.Rtf);
  var tables=box.Document.Blocks.OfType<Table>().ToArray();
  if(tables.Length>0){
   double tableWidth=tables.Max(table=>table.Columns.Sum(c=>c.Width.IsAbsolute?c.Width.Value:0)+table.CellSpacing*(table.Columns.Count+1)+table.Margin.Left+table.Margin.Right);
   var paragraphs=box.Document.Blocks.OfType<Paragraph>().Select(p=>new {Paragraph=p,Margin=p.Margin}).ToArray();
   box.HorizontalScrollBarVisibility=ScrollBarVisibility.Auto;
   Action fit=()=>{
    if(box.ViewportWidth<=0 || Double.IsInfinity(box.ViewportWidth))return;
    double page=Math.Max(box.ViewportWidth,tableWidth+box.Document.PagePadding.Left+box.Document.PagePadding.Right+4);
    if(box.Document.PageWidth!=page)box.Document.PageWidth=page;
    double extra=Math.Max(0,page-box.ViewportWidth);
    foreach(var p in paragraphs)p.Paragraph.Margin=new Thickness(p.Margin.Left,p.Margin.Top,p.Margin.Right+extra,p.Margin.Bottom);
   };
   box.Loaded+=(s,e)=>fit();
   box.AddHandler(ScrollViewer.ScrollChangedEvent,new ScrollChangedEventHandler((s,e)=>{if(e.ViewportWidthChange!=0)fit();}));
  }
  return box;
 }
 static RichTextBox MarkdownFilePreview(string file){
  using(var stream=File.OpenRead(file)){
   if(stream.Length>512*1024)throw new IOException("文書の表示上限は512 KiBです。");
   using(var reader=new StreamReader(stream,true))return MarkdownPreview(reader.ReadToEnd());
  }
 }
 static void OpenMarkdownPreview(Window owner,string file,string title=null){
  new Window{Owner=owner,Title=title??Path.GetFileName(file),Width=760,Height=540,WindowStartupLocation=WindowStartupLocation.CenterOwner,Content=MarkdownFilePreview(file)}.ShowDialog();
 }
 static void OpenMaterialFile(Panel panel,string path){
  if(IsMarkdownFile(path))OpenMarkdownPreview(Window.GetWindow(panel),path);
  else System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(path){UseShellExecute=true});
 }
 static bool IsMarkdownFile(string path){return DocComparer.Equals(Path.GetExtension(path),".md") || DocComparer.Equals(Path.GetExtension(path),".markdown");}
 string[] DocumentRoots(){return data.Elements("project").Select(p=>PathName(p.Value)).ToArray();}
 CancellationTokenSource taskDocumentSearch;
 void CancelTaskDocumentSearch(){
  if(taskDocumentSearch!=null)taskDocumentSearch.Cancel();
 }
 sealed class TaskDocMatch {public string Path;public int Score;}
 static Regex TaskTicket(string title){
  var id=Regex.Match(title,@"^[A-Za-z]{1,12}-?\d+(?![A-Za-z0-9])");
  return id.Success?new Regex(@"(?<![A-Za-z0-9])"+Regex.Escape(id.Value)+@"(?![A-Za-z0-9])",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant):null;
 }
 static TaskDocMatch FindTaskSection(string root,string title,string[] attached,CancellationToken cancel){
  var candidates=new HashSet<string>(DocComparer);var folders=new Queue<string>();
  folders.Enqueue(root);
  foreach(var file in attached)if(File.Exists(file))candidates.Add(file);
  while(folders.Count>0){
   cancel.ThrowIfCancellationRequested();string folder=folders.Dequeue();
   try{
    foreach(var entry in new DirectoryInfo(folder).EnumerateFileSystemInfos()){
     cancel.ThrowIfCancellationRequested();
     if((entry.Attributes&(FileAttributes.ReparsePoint|FileAttributes.Hidden))!=0)continue;
     if(entry is FileInfo){if(IsMarkdownFile(entry.Name))candidates.Add(entry.FullName);}
     else if(folder!=root || new[]{"doc","docs","documents","spec","仕様","資料"}.Contains(entry.Name,DocComparer))folders.Enqueue(entry.FullName);
    }
   }catch(IOException){}catch(UnauthorizedAccessException){}
  }
  var ticket=TaskTicket(title);TaskDocMatch best=null;
  foreach(string file in candidates.OrderBy(p=>p,DocComparer)){
   cancel.ThrowIfCancellationRequested();int score=0;
   try{
    if(new FileInfo(file).Length>512*1024)continue;
    string stem=Path.GetFileNameWithoutExtension(file);
    if(DocComparer.Equals(stem,title))score=100;
    else if(ticket!=null && ticket.IsMatch(stem))score=85;
    else if(ticket!=null && file.Substring(root.TrimEnd('\\').Length+1).Split('\\').Any(part=>ticket.IsMatch(part)))score=65;
    foreach(var line in File.ReadLines(file)){
     cancel.ThrowIfCancellationRequested();string heading=line.TrimStart();
     bool isHeading=heading.StartsWith("#");bool exact=line.IndexOf(title,StringComparison.OrdinalIgnoreCase)>=0;
     int rank=exact?(isHeading?95:75):ticket!=null && ticket.IsMatch(line)?(isHeading?80:55):0;
     score=Math.Max(score,rank);
    }
    if(score>0 && (best==null || score>best.Score))best=new TaskDocMatch{Path=file,Score=score};
   }catch(IOException){}catch(UnauthorizedAccessException){}
  }
  return best;
 }
 static void HighlightTaskPassage(RichTextBox box,string title,string note){
  var blocks=box.Document.Blocks.ToList();var ticket=TaskTicket(title);
  var section=Regex.Match(note??"", @"(?:^\s*|§\s*|第\s*)(\d+(?:\.\d+)+)(?![\d.])");
  int best=-1,score=0;
  for(int i=0;i<blocks.Count;i++){
   var block=blocks[i];string text=new TextRange(block.ContentStart,block.ContentEnd).Text.Trim();
   bool heading=DocumentHeadingLevel(block as Paragraph)>=0;
   int rank=0;
   if(heading && section.Success && Regex.IsMatch(text,@"^"+Regex.Escape(section.Groups[1].Value)+@"(?![\d.])"))rank=5;
   else if(title.Length>0 && text.IndexOf(title,StringComparison.OrdinalIgnoreCase)>=0)rank=heading?4:3;
   else if(ticket!=null && ticket.IsMatch(text))rank=heading?2:1;
   if(rank>score){score=rank;best=i;}
  }
  if(best<0){box.ScrollToHome();return;}
  int level=DocumentHeadingLevel(blocks[best] as Paragraph);
  var brush=SystemParameters.HighContrast?SystemColors.HighlightBrush:Color("#FFE39A");
  for(int i=best;i<blocks.Count;i++){
   int next=DocumentHeadingLevel(blocks[i] as Paragraph);
   if(i>best && (level<0 || (next>=0 && next<=level)))break;
   blocks[i].Background=brush;
   if(SystemParameters.HighContrast)blocks[i].Foreground=SystemColors.HighlightTextBrush;
  }
  box.UpdateLayout();blocks[best].BringIntoView();
 }
 async void NavigateTaskDocument(){
  var row=data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
  if(row==null||resourceTab!=null||workStageTab)return;
  string key=Value(row,"key"),title=Value(row,"title").Trim(),root=DocumentProject();
  if(title.Length==0 || !Directory.Exists(root))return;
  string current=Value(data.Element("preview"),"path");
  if(current.Length>0 && (bool?)data.Element("preview").Attribute("attach")==false && File.Exists(FullTaskDoc(root,current))){HighlightTaskPassage(At<RichTextBox>("Preview"),title,Value(row,"nextAction"));return;}
  var task=ReadDocumentTasks(root).Elements("task").FirstOrDefault(t=>Value(t,"key")==key);
  var registered=task==null?null:task.Elements("doc").FirstOrDefault(d=>File.Exists(FullTaskDoc(root,d.Value)));
  if(registered!=null){OpenProjectFile(root,FullTaskDoc(root,registered.Value));HighlightTaskPassage(At<RichTextBox>("Preview"),title,Value(row,"nextAction"));return;}
  var source=new CancellationTokenSource();taskDocumentSearch=source;
  try{
   var prefix=root.TrimEnd('\\')+"\\";
   var files=ReadDocumentTasks(root).Descendants("doc").Select(d=>FullTaskDoc(root,d.Value)).Where(f=>f.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)).Distinct(DocComparer).ToArray();
   var match=await Task.Run(()=>FindTaskSection(root,title,files,source.Token),source.Token);
   source.Token.ThrowIfCancellationRequested();
   if(!data.Elements("task").Any(t=>Value(t,"id")==Value(data,"task") && Value(t,"key")==key))return;
   string path=match!=null?match.Path:EnsureMainDocument(root);
   if(match==null)projectHomeFile=path;
   OpenProjectFile(root,path);HighlightTaskPassage(At<RichTextBox>("Preview"),title,Value(row,"nextAction"));
   var note=At<TextBlock>("CurrentRelation");note.Background=Brushes.Transparent;note.Foreground=SystemColors.ControlTextBrush;
   note.Text=match!=null?"「"+title+"」に一致する資料":"「"+title+"」の該当資料が見つからないため、システム構成を表示しています。";note.Visibility=Visibility.Visible;
  }catch(OperationCanceledException){}catch(IOException ex){At<TextBlock>("FileName").Text=ex.Message;}catch(UnauthorizedAccessException ex){At<TextBlock>("FileName").Text=ex.Message;}
  finally{if(taskDocumentSearch==source)taskDocumentSearch=null;source.Dispose();}
 }
 string projectHomeFile;
 bool homeReviewVisible{get{return At<Border>("HomePage").IsVisible;}}
 XElement homeReview;
 void RefreshHomeReview(XElement next){
  homeReview=next;
  At<Border>("HomeReview").Visibility=Visible(homeReviewVisible);
  if(!homeReviewVisible)return;
  bool found=next!=null && Value(next,"key").Length>0;
  var title=At<TextBlock>("HomeReviewTitle");
  var reason=At<TextBlock>("HomeReviewReason");
  var open=At<Button>("HomeReviewOpen");
  title.Text=next==null?"確認待ちを取得できませんでした。":!found?"いま確認する作業はありません。":
   ProjectName(PathName(Value(next,"project")))+" › "+Value(next,"title");
  reason.Text=!found?"":"確認待ち "+Value(next,"count")+" 件のうち1件目"+
   (Value(next,"pinned")=="true"?" ／ ピン留め":"")+
   (Value(next,"reason")=="確認待ち"?"":" ／ "+Value(next,"reason"));
  if(next==null)reason.Text="ゼロ件かどうかは未確認です。「再取得」で確認してください。";
  else if(!found)reason.Text="確認待ちは0件です。ほかの作業は「作業一覧」で選べます。";
  reason.Visibility=Visibility.Visible;
  At<Button>("HomeNext").Visibility=Visible(!found);
  open.Visibility=Visible(found || next==null);
  open.Content=next==null?"再取得":!found || Value(next,"spec").Length==0?"作業を確認":"仕様書を読む";
  var queueButton=At<Button>("HomeReviewQueue");
  queueButton.Visibility=Visible(found);
  queueButton.Content=found?"確認待ち一覧（"+Value(next,"count")+"件）":"確認待ち一覧";
 }
 void OpenHomeReview(){
  var next=homeReview;
  if(next==null){if(!Run(0))RefreshHomeReview(null);return;}
  string key=Value(next,"key"),spec=Value(next,"spec");
  if(key.Length==0)return;
  string root=PathName(Value(next,"project"));
  var dialog=new Window{Owner=window,Title=spec.Length==0?"確認する作業":"仕様書",Width=800,Height=560,MinWidth=420,MinHeight=300,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var layout=new DockPanel{Margin=new Thickness(14)};
  var heading=new TextBlock{Text=ProjectName(root)+" › "+Value(next,"title")+(spec.Length==0?"":" › "+Path.GetFileName(spec)),
   TextWrapping=TextWrapping.Wrap,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,0,0,8)};
  DockPanel.SetDock(heading,Dock.Top);layout.Children.Add(heading);
  var actions=new WrapPanel{HorizontalAlignment=HorizontalAlignment.Right,Margin=new Thickness(0,8,0,0)};
  var back=new Button{Content="ホームに戻る",IsCancel=true};
  actions.Children.Add(back);DockPanel.SetDock(actions,Dock.Bottom);layout.Children.Add(actions);
  string message=spec.Length==0?"仕様書が登録されていません。":"";
  {
   try{
    if(nativeActionActive)throw new InvalidOperationException("読み込み中です。もう一度お試しください。");
    var result=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,766,0,key+"\n"+spec)));
    if(result.Name=="reviewChanged"){
     if(!Run(0))RefreshHomeReview(null);
     MessageBox.Show(window,"確認する作業か仕様書が更新されました。ホームに表示された最新の内容を選んでください。","KAGARI");
     return;
    }
    if(result.Name=="error")message=result.Value;
    else if(result.Name=="reviewTask"){message="仕様書が登録されていません。作業キューから詳細を確認できます。";}
    else if(result.Name!="reviewSpec")message="仕様書を読み込めません。";
    else if(Value(result,"empty")=="true")message="仕様書の本文は空です。";
    else{
     var body=new RichTextBox{IsReadOnly=true,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
     using(var stream=new MemoryStream(Encoding.UTF8.GetBytes(result.Value)))
      new TextRange(body.Document.ContentStart,body.Document.ContentEnd).Load(stream,DataFormats.Rtf);
     dialog.Loaded+=(sender,args)=>{
      var task=data.Elements("task").FirstOrDefault(t=>Value(t,"key")==key);
      HighlightTaskPassage(body,Value(next,"title"),task==null?"":Value(task,"nextAction"));
     };
     layout.Children.Add(body);
    }
   }catch(ArgumentException){message="仕様書を表示できません。";}
    catch(System.Xml.XmlException){message="仕様書を読み込めません。";}
    catch(InvalidOperationException ex){message=ex.Message;}
  }
  if(message.Length>0)layout.Children.Add(new TextBlock{Text=message+" 別の資料は開いていません。",TextWrapping=TextWrapping.Wrap});
  bool queue=false;
  var openTask=new Button{Content="作業キューでタスクを開く"};
  openTask.Click+=(s,e)=>{queue=true;dialog.Close();};
  actions.Children.Add(openTask);
  dialog.Content=layout;
  dialog.ShowDialog();
  if(queue){if(Run(746,1,key+"\n"+spec))OpenWorkView(false);else if(!Run(0))RefreshHomeReview(null);}
 }

 void SetDocumentTab(Button selected){
  if(resourceTab!=null)selected=At<Button>(resourceTab);
  foreach(var tab in At<WrapPanel>("Tabs").Children.OfType<Button>().Concat(At<WrapPanel>("DocumentResources").Children.OfType<Button>())){
   bool active=tab==selected;tab.Background=active?(SystemParameters.HighContrast?SystemColors.HighlightBrush:Color("#175E62")):Brushes.Transparent;
   tab.Foreground=active?(SystemParameters.HighContrast?SystemColors.HighlightTextBrush:Brushes.White):SystemColors.ControlTextBrush;
   tab.FontWeight=active?FontWeights.Bold:FontWeights.Normal;
   System.Windows.Automation.AutomationProperties.SetItemStatus(tab,active?"選択中":"");
  }
 }
 void OpenProjectSpecFallback(){
  string root=DocumentProject();
  if(String.IsNullOrEmpty(root))return;
  string path=FindMainDocument(root);
  if(path==null)return;
  if(!Run(704,0,path.Substring(root.TrimEnd('\\').Length+1)))return;
  At<TextBlock>("FileName").Text="プロジェクト共通資料　"+Value(data.Element("preview"),"path");
  SetDocumentTab(At<WrapPanel>("Tabs").Children.OfType<Button>().FirstOrDefault(b=>Equals(b.Tag,175)));
 }
 void OpenProjectHome(){
  var roots=DocumentRoots();int index=(int)data.Attribute("project");
  if(index<0 || index>=roots.Length)return;
  try{projectHomeFile=EnsureMainDocument(roots[index]);OpenProjectFile(roots[index],projectHomeFile);}
  catch(Exception ex){At<TextBlock>("FileName").Text="システム構成を開けません。"+ex.Message;}
 }
 // 2026-11-26: CHROMARCH city tasks keep their work sheets in the hand-off bundle (outside the project).
 // The core (doc_path) decides whether the project may open them; this only lets the absolute path through.
 static readonly Regex ExternalTaskDoc=new Regex(@"^[A-Za-z]:\\CHROMARCH-[^\\]+\\(tasks\\Q\d{3}\.md|INTEGRATION_STATUS\.md|受入結果\.md|QUEUE-ALL-CITIES-[^\\]*\.md)$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
 void OpenProjectFile(string root,string path){
  string prefix=root.TrimEnd('\\')+"\\";
  bool inside=path.StartsWith(prefix,StringComparison.OrdinalIgnoreCase);
  if(!inside && !ExternalTaskDoc.IsMatch(path))return;
  string relative=inside?path.Substring(prefix.Length):path;
  if(DocComparer.Equals(root,DocumentProject()))Run(704,0,relative);
  else{
   int index=Array.FindIndex(DocumentRoots(),p=>DocComparer.Equals(p,root));
   if(index>=0){explorerPath=path;Run(717,index,relative);}
  }
 }
 [DllImport("kagari_core")]
 static extern IntPtr kagari_checklist_rtf(IntPtr h,byte[] source,UIntPtr size,uint token,out int length);

 void BindDocumentChecks(RichTextBox box,string relative){
  string path=explorerPath??FullTaskDoc(DocumentProject(),relative);
  if(!IsMarkdownFile(path) || !File.Exists(path))return;
  try{
   if(new FileInfo(path).Length>512*1024)return;
   byte[] snapshot=File.ReadAllBytes(path);
   string source=new UTF8Encoding(false,true).GetString(snapshot);
   if(!Regex.IsMatch(source,@"(?m)^[^\S\r\n\uFEFF]*[\uFEFF]?[^\S\r\n]*[-*+] \[[ xX]\] "))return;
   uint token;string marker;
   do{token=BitConverter.ToUInt32(Guid.NewGuid().ToByteArray(),0);marker="KagariCheck"+token.ToString(System.Globalization.CultureInfo.InvariantCulture)+"Z";}while(source.Contains(marker));
   int length;
   IntPtr result=kagari_checklist_rtf(core,snapshot,(UIntPtr)(uint)snapshot.Length,token,out length);
   if(result==IntPtr.Zero)return;
   byte[] rtf=new byte[length];Marshal.Copy(result,rtf,0,length);
   var document=new FlowDocument();
   using(var stream=new MemoryStream(rtf))new TextRange(document.ContentStart,document.ContentEnd).Load(stream,DataFormats.Rtf);
   var pattern=new Regex(Regex.Escape(marker)+@"(\d+):");
   for(var pos=document.ContentStart;pos!=null;pos=pos.GetNextContextPosition(LogicalDirection.Forward)){
    if(pos.GetPointerContext(LogicalDirection.Forward)!=TextPointerContext.Text)continue;
    var match=pattern.Match(pos.GetTextInRun(LogicalDirection.Forward));if(!match.Success)continue;
    int offset=int.Parse(match.Groups[1].Value,System.Globalization.CultureInfo.InvariantCulture);
    var start=pos.GetPositionAtOffset(match.Index);
    new TextRange(start,start.GetPositionAtOffset(match.Length)).Text="";
    var check=new CheckBox{IsChecked=snapshot[offset]!=(byte)' ',Margin=new Thickness(0,0,4,0),ToolTip="クリックして資料に保存"};
    AutomationProperties.SetName(check,new TextRange(start,start.Paragraph.ContentEnd).Text.Trim());
    new InlineUIContainer(check,start){BaselineAlignment=BaselineAlignment.Center};
    check.Click+=(sender,args)=>{
     try{SaveDocumentCheck(path,snapshot,offset,check.IsChecked==true);}
     catch(Exception ex){check.IsChecked=snapshot[offset]!=(byte)' ';MessageBox.Show(window,ex.Message,"チェックを保存できません");}
    };
   }
   box.Document=document;
  }catch(IOException){}catch(UnauthorizedAccessException){}catch(DecoderFallbackException){}
 }

 static void SaveDocumentCheck(string path,byte[] snapshot,int offset,bool value){
  using(var stream=new FileStream(path,FileMode.Open,FileAccess.ReadWrite,FileShare.None)){
   if(stream.Length!=snapshot.Length)throw new IOException("資料が更新されています。資料を開き直してください。");
   byte[] current=new byte[snapshot.Length];
   using(var reader=new BinaryReader(stream,Encoding.UTF8,true)){
    int count=0;
    while(count<current.Length){
     int n=reader.Read(current,count,current.Length-count);
     if(n==0)throw new EndOfStreamException();
     count+=n;
    }
   }
   if(!current.SequenceEqual(snapshot))throw new IOException("資料が更新されています。資料を開き直してください。");
   byte next=value?(byte)'x':(byte)' ';
   stream.Position=offset;stream.WriteByte(next);stream.Flush(true);snapshot[offset]=next;
  }
 }

 void OpenLinkedTask(string key){
  if(!Run(746,0,key))return;
  OpenWorkView(false);
  var list=At<ListBox>("Tasks");var row=list.SelectedItem as ListBoxItem;
  if(row!=null){list.ScrollIntoView(row);row.BringIntoView();row.Focus();}
 }
 void OpenSelectedProjectDocument(){
  if(data==null)return;
  if((flags&8)!=0 && !Run(197))return;
  int selected=(int)data.Attribute("task");
  if(selected>=0)OpenQueueTaskDocument(selected);
  else{ShowTaskResourceTab(null);OpenProjectHome();}
 }
 void OpenQueueTaskDocument(int index){
  if(resourceTab=="ProgressTab"){
   if(Run(702,index) && (flags&8)!=0)Run(197);
   return;
  }
  if(resourceTab!=null)ShowTaskResourceTab(null);
  if(!Run(702,index))return;
  // Some tasks have only a result or log. Open that slot when the last-used slot is empty.
  if(String.IsNullOrEmpty(Value(data.Element("preview"),"path"))){
   var selected=data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
   if(selected!=null){
    var task=ReadDocumentTasks(DocumentProject()).Elements("task").FirstOrDefault(t=>Value(t,"key")==Value(selected,"key"));
    var first=task==null?null:task.Elements("doc").FirstOrDefault(d=>File.Exists(FullTaskDoc(DocumentProject(),d.Value)));
    if(first!=null){
     int slot=Array.IndexOf(new[]{"仕様書","作業ログ","結果"},Value(first,"kind"));
     if(slot>=0)Run(175+slot);
    }
   }
  }
  if((flags&8)!=0)Run(197);
 }
 void RefreshTaskLinks(){
  string root=DocumentProject(),path=explorerPath??Value(data.Element("preview"),"path");
  if(explorerPath!=null)root=DocumentRoots().Where(p=>path.StartsWith(p.TrimEnd((char)92)+(char)92,StringComparison.OrdinalIgnoreCase)).OrderByDescending(p=>p.Length).FirstOrDefault()??"";
  path=path.Length==0?"":FullTaskDoc(root,path);
  var selected=data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
  contextTasks=new XElement[0];documentProjectTasks=new XElement[0];
  if(resourceTab!=null || path.Length==0){
   if(selected!=null && (resourceTab!=null || (int?)data.Attribute("doc")==1 || (int?)data.Attribute("doc")==2))contextTasks=new[]{selected};
  }else if(root.Length>0){
   documentProjectTasks=ReadDocumentTasks(root).Elements("task").ToArray();
   contextTasks=documentProjectTasks.Where(t=>t.Elements("doc").Any(d=>DocComparer.Equals(FullTaskDoc(root,d.Value),path))).ToArray();
  }
  var links=At<TextBlock>("DocumentTaskLinks");
  links.Inlines.Clear();
  if(contextTasks.Length==0){
   if(path.Length>0)links.Inlines.Add("関連タスクなし");
   links.Visibility=Visible(path.Length>0);return;
  }
  links.Visibility=Visibility.Visible;links.Inlines.Add("関連タスク　");
  foreach(var task in contextTasks){
   string key=Value(task,"key"),title=Value(task,"title");
   if(contextTasks.Count(t=>Value(t,"title")==title)>1)title+=" ("+key+")";
   var link=new Hyperlink(new Run(title)){ToolTip=title+" を作業一覧で開く"};
   System.Windows.Automation.AutomationProperties.SetName(link,title);
   link.Click+=(sender,args)=>{args.Handled=true;OpenLinkedTask(key);};
   if(task!=contextTasks[0])links.Inlines.Add("　／　");
   links.Inlines.Add(link);
  }
 }
 void WireProjectDocuments(){
  At<Button>("ResultProcessor").Click+=(s,e)=>{
   try{
    var record=LocalReconciliation.Read<Dictionary<string,string>>(Path.ChangeExtension(contextFile,".run.json"));
    string root=Path.GetFullPath(contextRoot).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
    string exe=LocalReconciliation.Local(Path.GetFullPath(Path.Combine(root,record["processor"])));
    if(!exe.StartsWith(root,StringComparison.OrdinalIgnoreCase)||!String.Equals(Path.GetExtension(exe),".exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(exe))throw new IOException("実行記録のEXEが見つかりません。");
    if(!String.Equals(LocalReconciliation.Hash(exe),record["processor_sha256"],StringComparison.OrdinalIgnoreCase))throw new IOException("現在のEXEは実行時の版と異なります。結果本文のSHA-256を確認してください。");
    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"),"/select,\""+exe+"\""){UseShellExecute=false});
   }catch(Exception ex){MessageBox.Show(window,ex.Message,"実行EXEの場所");}
  };
  At<Button>("ResultWorkbook").Click+=(s,e)=>{
   try{var file=At<Button>("ResultWorkbook").Tag as string;if(file!=null)OpenLocalWorkbook(LocalReconciliation.Local(file));}
   catch(Exception ex){MessageBox.Show(window,ex.Message,"Excelを開く");}
  };
  At<Button>("ProjectHome").Click+=(s,e)=>{ShowTaskResourceTab(null);OpenProjectHome();};
  At<Button>("HomeReviewOpen").Click+=(s,e)=>OpenHomeReview();
  At<Button>("HomeReviewQueue").Click+=(s,e)=>{OpenWorkView(false);if(Run(767))At<ListBox>("Tasks").Focus();};
  At<Button>("LinkedDocs").Click+=(s,e)=>ShowRelatedDocuments();
  At<Button>("LinkedSessions").Click+=(s,e)=>{
   var menu=new ContextMenu();
   PopulateSessionMenu(menu,contextTasks,documentProjectTasks,OpenLinkedTask);
   ShowDocumentMenu("LinkedSessions",menu);
  };
  At<Button>("DocHistory").Click+=(s,e)=>ShowDocumentHistory();
 }
 static void PopulateSessionMenu(ContextMenu menu,XElement[] linked,XElement[] projectTasks,Action<string> openTask){
  var bySession=projectTasks.SelectMany(t=>t.Elements("session"),(t,s)=>new {Task=t,Session=s})
   .ToLookup(row=>Tuple.Create(Value(row.Session,"agent"),Value(row.Session,"id")));
  foreach(var group in LinkedSessionGroups(linked)){
   var title=group.Select(s=>Value(s,"title")).FirstOrDefault(t=>t.Length>0);
   var tasks=bySession[group.Key].Select(row=>row.Task).Distinct().ToArray();
   var item=new MenuItem{Header=new TextBlock{Text=group.Key.Item1+"　"+(title??group.Key.Item2)+"　("+tasks.Length+" タスク)"},ToolTip=group.Key.Item2};
   foreach(var task in tasks){
    string key=Value(task,"key");
    string name=Value(task,"title");
    if(tasks.Count(t=>Value(t,"title")==name)>1)name+="　("+key+")";
    var entry=new MenuItem{Header=new TextBlock{Text=name},ToolTip=key};
    entry.Click+=(sender,args)=>openTask(key);
    item.Items.Add(entry);
   }
   menu.Items.Add(item);
  }
 }
 static IEnumerable<IGrouping<Tuple<string,string>,XElement>> LinkedSessionGroups(XElement[] tasks){
  return tasks.SelectMany(t=>t.Elements("session")).GroupBy(s=>Tuple.Create(Value(s,"agent"),Value(s,"id")));
 }
 static void AddDocumentItem(ContextMenu menu,string label,Action action){
  var item=new MenuItem{Header=new TextBlock{Text=label},IsEnabled=action!=null};
  if(action!=null)item.Click+=(s,e)=>action();
  menu.Items.Add(item);
 }
 void ShowDocumentMenu(string name,ContextMenu menu){
  if(menu.Items.Count==0)AddDocumentItem(menu,"該当する項目はありません",null);
  menu.PlacementTarget=At<Button>(name);menu.IsOpen=true;
 }
 static string FullTaskDoc(string root,string relative){
  try{return Path.GetFullPath(Path.Combine(root,relative));}catch(ArgumentException){return "";}catch(NotSupportedException){return "";}catch(IOException){return "";}
 }
 XElement ReadDocumentTasks(string root){
  int index=Array.FindIndex(DocumentRoots(),p=>DocComparer.Equals(p,root));
  return index<0?new XElement("tasks"):XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,745,index,"")));
 }
 void RefreshDocumentContext(){
  string root=DocumentProject(),path=Value(data.Element("preview"),"path");
  if(explorerPath!=null){
   path=explorerPath;
   root=DocumentRoots().Where(p=>path.StartsWith(p.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase)).OrderByDescending(p=>p.Length).FirstOrDefault()??"";
  }
  path=path.Length==0?"":FullTaskDoc(root,path);
  bool show=root.Length>0 && IsMarkdownFile(path) && File.Exists(path) && At<ScrollViewer>("ExplorerPreview").Visibility!=Visibility.Visible;
  At<StackPanel>("DocumentContext").Visibility=Visible(show);
  if(!DocComparer.Equals(contextFile,path) && relatedScan!=null)relatedScan.Cancel();
  contextFile=path;contextRoot=root;
  At<TextBlock>("CurrentRelation").Visibility=Visibility.Collapsed;
  var tabs=At<WrapPanel>("Tabs");
  Button activeTab=DocComparer.Equals(projectHomeFile,path)?At<Button>("ProjectHome"):null;
  if(activeTab==null && path.Length==0 && (int?)data.Attribute("task")>=0)
   activeTab=tabs.Children.OfType<Button>().FirstOrDefault(b=>Equals(b.Tag,175+(int)data.Attribute("doc")));
  SetDocumentTab(activeTab);
  var workbook=At<Button>("ResultWorkbook");workbook.Tag=null;workbook.Visibility=Visibility.Collapsed;
  var processor=At<Button>("ResultProcessor");processor.Visibility=Visibility.Collapsed;
  RefreshTaskLinks();
  if(!show)return;
  int sessionCount=LinkedSessionGroups(contextTasks).Count();
  var sessions=At<Button>("LinkedSessions");
  sessions.Content="AIセッション ("+sessionCount+")";
  sessions.IsEnabled=sessionCount>0;
  sessions.ToolTip=sessionCount>0?"セッションを選ぶと、その会話を使ったタスクを開けます":"この資料に関連するAIセッションはありません";
  var selected=data.Elements("task").FirstOrDefault(t=>Value(t,"id")==Value(data,"task"));
  var current=contextTasks.FirstOrDefault(t=>selected!=null && Value(t,"key")==Value(selected,"key"));
  if(contextTasks.Any(t=>t.Elements("doc").Any(d=>Value(d,"kind")=="結果" && DocComparer.Equals(FullTaskDoc(root,d.Value),path)))){
   processor.Visibility=Visible(File.Exists(Path.ChangeExtension(path,".run.json")));
   string sibling=Path.ChangeExtension(path,".xlsx");
   if(File.Exists(sibling)){workbook.Tag=sibling;workbook.Visibility=Visibility.Visible;}
  }
  var badge=At<TextBlock>("CurrentRelation");
  badge.Text=current==null?(contextTasks.Length==0?"関連付けられたタスクはありません":"関連タスク　"+Value(contextTasks[0],"title")+(contextTasks.Length>1?"　ほか "+(contextTasks.Length-1)+" 件":"")):
   "選択中のタスク　"+Value(current,"title")+"　／　"+String.Join("・",current.Elements("doc").Where(d=>DocComparer.Equals(FullTaskDoc(root,d.Value),path)).Select(d=>Value(d,"kind")));
  if(activeTab==null && current!=null){
   var kinds=current.Elements("doc").Where(d=>DocComparer.Equals(FullTaskDoc(root,d.Value),path)).Select(d=>Value(d,"kind")).ToArray();
   var matches=tabs.Children.OfType<Button>().Where(b=>b.Tag is int && kinds.Contains(new[]{"仕様書","作業ログ","結果"}[(int)b.Tag-175])).ToArray();
   SetDocumentTab(matches.FirstOrDefault(b=>Convert.ToInt32(b.Tag)==175+(int)data.Attribute("doc"))??matches.FirstOrDefault());
  }
  badge.Visibility=Visibility.Visible;
  badge.Background=current==null?Brushes.Transparent:SystemParameters.HighContrast?SystemColors.HighlightBrush:Color("#E2F1EE");
  badge.Foreground=current==null?SystemColors.ControlTextBrush:SystemParameters.HighContrast?SystemColors.HighlightTextBrush:Color("#154D4C");
  try{CaptureDocument(path);}catch(IOException ex){badge.Visibility=Visibility.Visible;badge.Text+="　履歴保存エラー　"+ex.Message;}catch(UnauthorizedAccessException ex){badge.Visibility=Visibility.Visible;badge.Text+="　履歴保存エラー　"+ex.Message;}
 }
 async void ShowRelatedDocuments(){
  string root=contextRoot,file=contextFile;
  if(relatedScan!=null)relatedScan.Cancel();
  var source=new CancellationTokenSource();relatedScan=source;
  var menu=new ContextMenu();
  var seen=new HashSet<string>(DocComparer);
  Action<string,string> add=(path,reason)=>{
   if(!DocComparer.Equals(file,path) && path.StartsWith(root.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase) && File.Exists(path) && seen.Add(path))
    AddDocumentItem(menu,reason+"　"+path.Substring(root.TrimEnd('\\').Length+1),()=>OpenProjectFile(root,path));
  };
  foreach(var task in contextTasks)foreach(var doc in task.Elements("doc"))add(FullTaskDoc(root,doc.Value),"同じタスク");
  var loading=new MenuItem{Header="リンクを確認中…",IsEnabled=false};menu.Items.Add(loading);
  menu.Closed+=(s,e)=>{if(relatedScan==source)source.Cancel();};ShowDocumentMenu("LinkedDocs",menu);
  try{
   var otherProjects=new HashSet<string>(DocumentRoots().Where(p=>!DocComparer.Equals(p,root)),DocComparer);
   var map=await Task.Run(()=>ProjectMap.Read(root,source.Token,otherProjects),source.Token);
   source.Token.ThrowIfCancellationRequested();
   MapNode node;
   if(map.Nodes.TryGetValue(file.Substring(root.TrimEnd('\\').Length+1),out node)){
    foreach(var edge in node.To.Where(p=>p.Key.Kind=="Markdown"))add(Path.Combine(root,edge.Key.Path),"参照先");
    foreach(var edge in node.From.Where(p=>p.Key.Kind=="Markdown"))add(Path.Combine(root,edge.Key.Path),"参照元");
   }
   if(map.Skipped>0)AddDocumentItem(menu,"一部のファイルは読み取れませんでした",null);
  }catch(OperationCanceledException){}catch(Exception ex){AddDocumentItem(menu,ex.Message,null);}
  finally{menu.Items.Remove(loading);if(menu.Items.Count==0)AddDocumentItem(menu,"関連資料はありません",null);if(relatedScan==source)relatedScan=null;source.Dispose();}
 }
 static string Digest(byte[] bytes){using(var hash=SHA256.Create())return BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-","");}
 static string VersionFolder(string path){return Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA")??Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"RustAIWorkspace","document-history",Digest(Encoding.UTF8.GetBytes(Path.GetFullPath(path).ToUpperInvariant())).Substring(0,32));}
 static void CaptureDocument(string path){
  var file=new FileInfo(path);if(file.Length>512*1024)return;
  byte[] bytes=File.ReadAllBytes(path);
  string directory=VersionFolder(path),suffix="-"+Digest(bytes)+".md";
  Directory.CreateDirectory(directory);
  string last=Directory.EnumerateFiles(directory,"*.md").OrderByDescending(p=>p,StringComparer.Ordinal).FirstOrDefault();
  if(last!=null && last.EndsWith(suffix,StringComparison.Ordinal))return;
  string version=Path.Combine(directory,DateTime.UtcNow.ToString("yyyyMMddHHmmssfffffff",System.Globalization.CultureInfo.InvariantCulture)+suffix);
  string temp=Path.Combine(directory,Guid.NewGuid().ToString("N")+".tmp");
  try{File.WriteAllBytes(temp,bytes);File.Move(temp,version);}finally{if(File.Exists(temp))File.Delete(temp);}
 }
 void ShowDocumentHistory(){
  string file=contextFile;
  var menu=new ContextMenu();
  try{
   CaptureDocument(file);
   foreach(var version in Directory.GetFiles(VersionFolder(file),"*.md").OrderByDescending(p=>p,StringComparer.Ordinal)){
    string snapshot=version,stamp=Path.GetFileName(version).Split('-')[0];
    DateTime date=DateTime.ParseExact(stamp,"yyyyMMddHHmmssfffffff",System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.AssumeUniversal|System.Globalization.DateTimeStyles.AdjustToUniversal);
    string label=date.ToLocalTime().ToString("yyyy/MM/dd HH:mm:ss");
    AddDocumentItem(menu,label,()=>{
     try{OpenMarkdownPreview(window,snapshot,Path.GetFileName(file)+"　履歴　"+label);}
     catch(IOException ex){MessageBox.Show(window,ex.Message,"変更履歴");}
    });
   }
  }catch(Exception ex){AddDocumentItem(menu,ex.Message,null);}
  ShowDocumentMenu("DocHistory",menu);
 }
}

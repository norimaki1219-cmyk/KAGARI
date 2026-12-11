using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Xml.Linq;

internal sealed class ProjectGraphWindow : Window {
    readonly GraphStore store;
    readonly string project;
    static readonly Brush Paper=Brushes.White,Ink=Tone(27,46,66),Muted=Tone(77,96,114),Rule=Tone(202,213,223),Accent=Tone(32,96,148);
    static Brush Tone(byte r,byte g,byte b){
        var brush=new SolidColorBrush(Color.FromRgb(r,g,b));brush.Freeze();return brush;
    }
    readonly Canvas canvas = new Canvas { Background=Paper };
    readonly ScrollViewer viewport = new ScrollViewer { HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Background=Paper };
    readonly TextBox search=new TextBox { Width=156,MinHeight=30,VerticalContentAlignment=VerticalAlignment.Center }, name=new TextBox(), kind=new TextBox(), summary=new TextBox { AcceptsReturn=true, Height=110, TextWrapping=TextWrapping.Wrap, VerticalScrollBarVisibility=ScrollBarVisibility.Auto };
    readonly TextBox properties=new TextBox { AcceptsReturn=true, Height=75, TextWrapping=TextWrapping.Wrap, VerticalScrollBarVisibility=ScrollBarVisibility.Auto };
    readonly TextBox document=new TextBox {AcceptsReturn=true,MinHeight=52,TextWrapping=TextWrapping.Wrap};
    readonly StackPanel links=new StackPanel {Margin=new Thickness(14)};
    readonly TabControl tabs=new TabControl();
    readonly ComboBox taskPicker=new ComboBox{MaxDropDownHeight=260,IsEditable=true,IsReadOnly=true,IsTextSearchEnabled=true};
    readonly ListBox manualList=new ListBox{MaxHeight=90};
    readonly List<XElement> tasks;
    readonly ILookup<string,XElement> tasksByDocument;
    readonly Dictionary<string,XElement> tasksByKey;
    readonly HashSet<string> manual=new HashSet<string>();
    readonly TextBlock graphInfo=new TextBlock{Margin=new Thickness(12,5,12,5)};
    public string RequestedDocument {get;private set;}
    public string RequestedTask {get;private set;}
    readonly ComboBox parent=new ComboBox(), depth=new ComboBox();
    readonly TextBlock status=new TextBlock { TextWrapping=TextWrapping.Wrap };
    readonly StackPanel inspector=new StackPanel { Margin=new Thickness(12) };
    readonly Dictionary<string,bool> expanded=new Dictionary<string,bool>();
    readonly Dictionary<string,bool> searchExpanded=new Dictionary<string,bool>();
    string selected="", draftParent="";
    double zoom=1;
    bool windowedDrawing;
    Point? drag;
    double startX,startY;
    static string F(XElement n,string k){return GraphStore.Field(n,k);}
    List<XElement> Active(){return store.Data.Elements("node").Where(n=>n.Attribute("archived")==null).ToList();}
    static Button ActionButton(Panel panel,string label,Action action) {
        var button=new Button {Content=label,Margin=new Thickness(2),MinHeight=30,Padding=new Thickness(9,4,9,4)};
        button.Click+=(s,e)=>action(); panel.Children.Add(button); return button;
    }
    public ProjectGraphWindow(string path,string child=null,IEnumerable<XElement> taskSnapshot=null) {
        tasks=(taskSnapshot??Enumerable.Empty<XElement>()).ToList();project=path; store=new GraphStore(path);
        tasksByKey=tasks.ToDictionary(t=>F(t,"key"));
        tasksByDocument=tasks.SelectMany(t=>t.Elements("doc").Select(d=>new {Path=d.Value,Task=t})).ToLookup(d=>d.Path,d=>d.Task,StringComparer.OrdinalIgnoreCase);
        Title=System.IO.Path.GetFileName(path)+" — Project Graph"; Width=1180; Height=730; MinWidth=780; MinHeight=480; FontFamily=new FontFamily("Yu Gothic UI");
        WindowStartupLocation=WindowStartupLocation.CenterOwner;Foreground=Ink;FontSize=14;UseLayoutRounding=true;
        var layout=new DockPanel {Margin=new Thickness(18,14,18,10)}; Content=layout;
        var header=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(4,0,0,8)};
        header.Children.Add(new TextBlock{Text=System.IO.Path.GetFileName(path),FontSize=22,FontWeight=FontWeights.SemiBold});
        header.Children.Add(new TextBlock{Text=" / 構成図",FontSize=16,VerticalAlignment=VerticalAlignment.Center,Foreground=Brushes.DimGray});
        DockPanel.SetDock(header,Dock.Top);layout.Children.Add(header);
        var bar=new WrapPanel { Margin=new Thickness(0,0,0,12) }; DockPanel.SetDock(bar,Dock.Top);layout.Children.Add(bar);
        bar.Children.Add(new TextBlock {Text="検索 ",VerticalAlignment=VerticalAlignment.Center});bar.Children.Add(search);
        bar.Children.Add(new TextBlock {Text="　表示階層 ",VerticalAlignment=VerticalAlignment.Center});
        bar.Children.Add(depth);depth.Items.Add("すべて");
        for(int i=1;i<=12;i++)depth.Items.Add(i);depth.SelectedItem=2;
        ActionButton(bar,"−",()=>Scale(1/1.2)); ActionButton(bar,"＋",()=>Scale(1.2));
        ActionButton(bar,"全体表示",()=>{if(canvas.Width>0 && canvas.Height>0){zoom=Math.Min(1,Math.Min(viewport.ViewportWidth/canvas.Width,viewport.ViewportHeight/canvas.Height));canvas.LayoutTransform=new ScaleTransform(zoom,zoom);UpdateZoomLabel();if(windowedDrawing)Draw();}});
        ActionButton(bar,"ルート追加",()=>Edit(null,""));
        ActionButton(bar,"子を追加",()=>{if(selected!="")Edit(null,selected);});
        DockPanel.SetDock(graphInfo,Dock.Bottom);layout.Children.Add(graphInfo);
        var split=new Grid();
        split.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star),MinWidth=220});
        split.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(5)});
        split.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(360),MinWidth=255});
        var divider=new GridSplitter{HorizontalAlignment=HorizontalAlignment.Stretch,Background=Rule};
        Grid.SetColumn(divider,1);split.Children.Add(divider);
        tabs.Items.Add(new TabItem{Header="関連情報",Content=new ScrollViewer{Content=links,VerticalScrollBarVisibility=ScrollBarVisibility.Auto}});
        tabs.Items.Add(new TabItem{Header="属性編集",Content=new ScrollViewer{Content=inspector,VerticalScrollBarVisibility=ScrollBarVisibility.Auto}});
        Grid.SetColumn(tabs,2);split.Children.Add(tabs);layout.Children.Add(split);
        foreach(var pair in new[]{Tuple.Create("名称",(Control)name),Tuple.Create("タイプ",(Control)kind),Tuple.Create("構成親",(Control)parent),Tuple.Create("概要",(Control)summary),Tuple.Create("属性（JSONオブジェクト）",(Control)properties),Tuple.Create("仕様書・資料（相対パスを1行に1件）",(Control)document)}) {
            inspector.Children.Add(new TextBlock {Text=pair.Item1,Margin=new Thickness(0,9,0,3)});
            inspector.Children.Add(pair.Item2);
        }
        ActionButton(inspector,"資料を選ぶ…",()=>{
            var picker=new Microsoft.Win32.OpenFileDialog{InitialDirectory=project,Filter="Markdown (*.md)|*.md",Multiselect=true};
            if(picker.ShowDialog(this)!=true)return;
            var prefix=System.IO.Path.GetFullPath(project).TrimEnd('\\')+"\\";
            if(picker.FileNames.Any(f=>!f.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))){status.Text="このプロジェクト内の資料を選んでください。";return;}
            document.Text=String.Join(Environment.NewLine,document.Text.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries).Concat(picker.FileNames.Select(f=>f.Substring(prefix.Length))).Distinct(StringComparer.OrdinalIgnoreCase));
        });
        Section(inspector,"直接関連付けるタスク");
        taskPicker.ItemsSource=tasks.OrderBy(t=>F(t,"title")).Select(t=>new ComboBoxItem{Content=F(t,"title"),Tag=F(t,"key")}).ToArray();
        inspector.Children.Add(taskPicker);
        ActionButton(inspector,"選択したタスクを追加",()=>{var t=taskPicker.SelectedItem as ComboBoxItem;if(t!=null){manual.Add((string)t.Tag);RefreshManual();}});
        inspector.Children.Add(manualList);
        ActionButton(inspector,"選択した関連を外す",()=>{var t=manualList.SelectedItem as ListBoxItem;if(t!=null){manual.Remove((string)t.Tag);RefreshManual();}});
        ActionButton(inspector,"保存",Save); ActionButton(inspector,"アーカイブ",Archive);
        inspector.Children.Add(status);
        viewport.Content=canvas;split.Children.Add(viewport);
        viewport.SizeChanged+=(sender,args)=>Draw();
        viewport.ScrollChanged+=(sender,args)=>{
            if(windowedDrawing && (args.HorizontalChange!=0 || args.VerticalChange!=0 || args.ViewportWidthChange!=0 || args.ViewportHeightChange!=0))Draw();
        };
        search.TextChanged+=(s,e)=>{searchExpanded.Clear();Draw();};
        depth.SelectionChanged+=(s,e)=>{expanded.Clear();searchExpanded.Clear();Draw();};
        canvas.MouseLeftButtonDown+=(s,e)=>{drag=e.GetPosition(viewport);startX=viewport.HorizontalOffset;startY=viewport.VerticalOffset;canvas.CaptureMouse();};
        canvas.MouseMove+=(s,e)=>{if(drag.HasValue){var p=e.GetPosition(viewport);viewport.ScrollToHorizontalOffset(startX+drag.Value.X-p.X);viewport.ScrollToVerticalOffset(startY+drag.Value.Y-p.Y);}};
        canvas.MouseLeftButtonUp+=(s,e)=>{drag=null;canvas.ReleaseMouseCapture();};
        var initial=Active();
        Edit(initial.FirstOrDefault(n=>child!=null && String.Equals(F(n,"folder"),child,StringComparison.OrdinalIgnoreCase))??initial.FirstOrDefault(),"");
    }
    internal void AddDocumentMap(Func<FrameworkElement> createMap){
        var structure=Content;
        Content=null;
        var views=new TabControl();
        views.Items.Add(new TabItem{Header="構成・属性",Content=structure});
        var documents=new TabItem{Header="ドキュメント・モジュール関連図"};
        views.SelectionChanged+=(s,e)=>{if(e.OriginalSource==views && views.SelectedItem==documents && documents.Content==null)documents.Content=createMap();};
        views.Items.Add(documents);views.SelectedIndex=0;Content=views;
    }
    void UpdateZoomLabel(){graphInfo.Text=graphInfo.Text.Split('　')[0]+"　　"+Math.Round(zoom*100)+"%";}
    void Scale(double factor){zoom=Math.Max(.25,Math.Min(3,zoom*factor));canvas.LayoutTransform=new ScaleTransform(zoom,zoom);UpdateZoomLabel();if(windowedDrawing)Draw();}
    void Edit(XElement n,string suggested) {
        selected=n==null?"":F(n,"id"); draftParent=n==null?suggested:F(n,"parent");
        name.Text=n==null?"":F(n,"name");kind.Text=n==null?"機能":F(n,"type");summary.Text=n==null?"":(string)n.Element("summary")??"";
        properties.Text=n==null?"{}":(string)n.Element("properties")??"{}";document.Text=String.Join(Environment.NewLine,Documents(n));
        manual.Clear();if(n!=null)manual.UnionWith(n.Elements("taskLink").Select(t=>F(t,"key")));
        RefreshManual();ShowLinks(n);tabs.SelectedIndex=n==null?1:0;
        parent.Items.Clear();parent.Items.Add(new ComboBoxItem{Content="（ルート）",Tag=""});parent.SelectedIndex=0;
        foreach(var item in Active().Where(x=>F(x,"id")!=selected)){
            var choice=new ComboBoxItem{Content=F(item,"name"),Tag=F(item,"id")};parent.Items.Add(choice);
            if((string)choice.Tag==draftParent)parent.SelectedItem=choice;
        }
        status.Text=n==null?"名称を入力して保存してください。":"";
        Draw();
    }
    void Save(){
        string id=selected==""?Guid.NewGuid().ToString("N"):selected;
        try {
            store.Update(graph=>{
                var n=graph.Elements("node").FirstOrDefault(x=>F(x,"id")==id);
                if(n==null){n=new XElement("node",new XAttribute("id",id));graph.Add(n);}
                n.SetAttributeValue("name",name.Text.Trim());n.SetAttributeValue("type",kind.Text.Trim());
                n.SetAttributeValue("parent",(string)((ComboBoxItem)parent.SelectedItem).Tag);
                if(!(new JavaScriptSerializer().DeserializeObject(properties.Text) is Dictionary<string,object>))
                    throw new InvalidDataException("属性はJSONオブジェクトで入力してください。");
                var docs=document.Text.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries).Select(d=>d.Trim()).Where(d=>d.Length>0).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
                foreach(var doc in docs)DocumentPath(doc);
                n.SetElementValue("properties",properties.Text);
                n.SetElementValue("summary",summary.Text);
                n.SetAttributeValue("document",docs.FirstOrDefault());
                n.Elements("relatedDoc").Remove();
                n.Add(docs.Skip(1).Select(d=>new XElement("relatedDoc",d)));
                n.Elements("taskLink").Remove();
                n.Add(manual.OrderBy(k=>k).Select(k=>new XElement("taskLink",new XAttribute("key",k))));
            });
            Edit(Active().First(x=>F(x,"id")==id),"");status.Text="保存しました。";
        }catch(Exception ex){status.Text=ex.Message;}
    }
    void Archive(){
        if(selected=="")return;
        if(Active().Any(n=>F(n,"parent")==selected)){status.Text="先に子ノードを移動またはアーカイブしてください。";return;}
        if(MessageBox.Show(this,"このノードをアーカイブしますか？","Project Graph",MessageBoxButton.YesNo)!=MessageBoxResult.Yes)return;
        try{store.Update(g=>g.Elements("node").First(n=>F(n,"id")==selected).SetAttributeValue("archived",DateTime.UtcNow.ToString("o")));Edit(Active().FirstOrDefault(),"");}
        catch(Exception ex){status.Text=ex.Message;}
    }
    string DocumentPath(string relative){
            if(System.IO.Path.IsPathRooted(relative))throw new IOException("相対パスを指定してください。");
            var path=System.IO.Path.GetFullPath(System.IO.Path.Combine(project,relative));
            if(!path.StartsWith(System.IO.Path.GetFullPath(project).TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase) || !(path.EndsWith(".md",StringComparison.OrdinalIgnoreCase) || path.EndsWith(".markdown",StringComparison.OrdinalIgnoreCase)) || !File.Exists(path))throw new IOException("プロジェクト内の資料を確認してください。");
            return path;
    }
    static IEnumerable<string> Documents(XElement n){
        return n==null?Enumerable.Empty<string>():new[]{F(n,"document")}.Concat(n.Elements("relatedDoc").Select(d=>d.Value)).Where(d=>d.Length>0);
    }
    static TextBlock TextRow(string text,double size){
        return new TextBlock{Text=text,FontSize=size,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,2,0,3)};
    }
    static void Section(Panel panel,string text){
        var heading=TextRow(text,14);heading.FontWeight=FontWeights.SemiBold;heading.Margin=new Thickness(0,15,0,4);panel.Children.Add(heading);
    }
    static Button Link(Panel panel,string label,string tip,Action action){
        var button=ActionButton(panel,label,action);button.Content=TextRow(label,13);button.HorizontalContentAlignment=HorizontalAlignment.Left;button.ToolTip=tip;return button;
    }
    void RefreshManual(){
        manualList.Items.Clear();
        foreach(string key in manual){
            var t=tasks.FirstOrDefault(x=>F(x,"key")==key);
            manualList.Items.Add(new ListBoxItem{Tag=key,Content=t==null?"参照先不明 · "+key:F(t,"title")});
        }
    }
    HashSet<string> DocPaths(XElement n){
        var paths=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(string doc in Documents(n)){
            try{paths.Add(System.IO.Path.GetFullPath(System.IO.Path.Combine(project,doc)));}catch(ArgumentException){}catch(NotSupportedException){}catch(IOException){}
        }
        return paths;
    }
    IEnumerable<XElement> RelatedTasks(XElement n,IEnumerable<string> paths){
        return paths.SelectMany(p=>tasksByDocument[p]).Concat(n.Elements("taskLink").Select(t=>F(t,"key")).Where(tasksByKey.ContainsKey).Select(k=>tasksByKey[k])).Distinct().OrderBy(t=>F(t,"title"));
    }
    void ShowLinks(XElement n){
        links.Children.Clear();if(n==null)return;
        links.Children.Add(TextRow(F(n,"type"),12));
        var title=TextRow(F(n,"name"),21);title.FontWeight=FontWeights.SemiBold;links.Children.Add(title);
        links.Children.Add(TextRow((string)n.Element("summary")??"",13));
        var docs=Documents(n).ToArray();
        Section(links,"仕様書・資料　"+docs.Length+"件");
        foreach(string doc in docs)Link(links,System.IO.Path.GetFileNameWithoutExtension(doc),"タスク資料で開く　"+doc,()=>OpenDocument(doc));
        if(docs.Length==0)links.Children.Add(TextRow("資料は未登録です。",13));
        var paths=DocPaths(n);
        var rows=new StackPanel();int count=0;
        foreach(var task in RelatedTasks(n,paths)){
            string key=F(task,"key");
            var reasons=task.Elements("doc").Where(d=>paths.Contains(d.Value)).Select(d=>F(d,"kind")+" · "+System.IO.Path.GetFileName(d.Value)).Distinct().ToList();
            if(manual.Contains(key))reasons.Insert(0,"ノードに直接登録");
            if(reasons.Count==0)continue;
            count++;Link(rows,F(task,"status")+"　"+F(task,"title"),"タスクを開く",()=>{RequestedTask=key;Close();});
            rows.Children.Add(TextRow(String.Join(" / ",reasons),12));
        }
        foreach(var key in manual.Except(tasks.Select(t=>F(t,"key")))){count++;rows.Children.Add(TextRow("参照先不明 · "+key,12));}
        Section(links,"関連タスク　"+count+"件");links.Children.Add(rows);
        if(count==0)links.Children.Add(TextRow("関連タスクはありません。属性編集から登録できます。",13));
        var neighbors=Active().Where(x=>F(x,"parent")==selected || F(x,"id")==F(n,"parent")).ToList();
        if(neighbors.Count>0)Section(links,"構成上のつながり");
        foreach(var other in neighbors)Link(links,(F(other,"id")==F(n,"parent")?"親　":"子　")+F(other,"name"),"このノードへ移動",()=>Edit(other,""));
    }
    internal void OpenDocument(string relative){
        try {
            RequestedDocument=DocumentPath(relative);
            Close();
        }catch(IOException ex){MessageBox.Show(this,ex.Message,"タスク資料");}
         catch(UnauthorizedAccessException ex){MessageBox.Show(this,ex.Message,"タスク資料");}
         catch(ArgumentException ex){MessageBox.Show(this,ex.Message,"タスク資料");}
         catch(NotSupportedException ex){MessageBox.Show(this,ex.Message,"タスク資料");}
    }
    void Draw(){
        canvas.Children.Clear();
        var nodes=Active();var byId=nodes.ToDictionary(n=>F(n,"id"));var children=nodes.ToLookup(n=>F(n,"parent"));
        var include=new HashSet<string>();bool filtering=search.Text.Trim().Length>0;
        if(filtering)foreach(var n in nodes.Where(x=>(F(x,"name")+" "+(string)x.Element("summary")).IndexOf(search.Text.Trim(),StringComparison.OrdinalIgnoreCase)>=0)){
            string id=F(n,"id");while(id!="" && include.Add(id))id=F(byId[id],"parent");
        }
        var overrides=filtering?searchExpanded:expanded;
        Func<string,int,bool> isExpanded=(id,level)=>{
            bool open;
            return overrides.TryGetValue(id,out open)?open:(depth.SelectedIndex<=0 || level<depth.SelectedIndex);
        };
        var visible=new List<Tuple<XElement,int>>();var pending=new Stack<Tuple<XElement,int>>();
        foreach(var n in children[""].Reverse())pending.Push(Tuple.Create(n,1));
        while(pending.Count>0){
            var row=pending.Pop();string id=F(row.Item1,"id");
            if(filtering && !include.Contains(id))continue;
            visible.Add(row);
            if(!isExpanded(id,row.Item2))continue;
            foreach(var child in children[id].Reverse())pending.Push(Tuple.Create(child,row.Item2+1));
        }
        var points=new Dictionary<string,Point>();double bottom=0,right=0;
        const double cardWidth=194,cardHeight=106,margin=20;
        int columns=visible.Count==0?1:visible.Max(r=>r.Item2);
        var parents=new HashSet<string>(visible.Select(r=>F(r.Item1,"parent")));
        int leaves=visible.Count(r=>!parents.Contains(F(r.Item1,"id")));
        double availableWidth=Math.Max(0,viewport.ActualWidth-22);
        double availableHeight=Math.Max(0,viewport.ActualHeight-22);
        double columnStep=Math.Max(cardWidth+52,Math.Min(520,(availableWidth-2*margin-cardWidth)/Math.Max(1,columns-1)));
        double rowStep=Math.Max(cardHeight+19,Math.Min(155,(availableHeight-2*margin-cardHeight)/Math.Max(1,leaves-1)));
        var bounds=new Dictionary<string,Tuple<double,double>>();
        foreach(var row in visible.AsEnumerable().Reverse()){
            string id=F(row.Item1,"id"),p=F(row.Item1,"parent");Tuple<double,double> span;
            double y=bounds.TryGetValue(id,out span)?(span.Item1+span.Item2)/2:(bottom+=rowStep);
            points[id]=new Point(margin+cardWidth/2+(row.Item2-1)*columnStep,y);right=Math.Max(right,points[id].X);
            bounds[p]=bounds.TryGetValue(p,out span)?Tuple.Create(Math.Min(span.Item1,y),Math.Max(span.Item2,y)):Tuple.Create(y,y);
        }
        graphInfo.Text="表示 "+visible.Count+" / "+nodes.Count+" ノード　　"+Math.Round(zoom*100)+"%";canvas.Width=Math.Max(cardWidth+margin*2,right+cardWidth/2+margin);canvas.Height=Math.Max(cardHeight+margin*2,bottom-rowStep+cardHeight+margin*2);
        foreach(var row in visible){
            string id=F(row.Item1,"id");var old=points[id];
            points[id]=new Point(old.X,bottom-old.Y+margin+cardHeight/2);
        }
        windowedDrawing=visible.Count>350;
        var view=new Rect(viewport.HorizontalOffset/zoom-cardWidth,viewport.VerticalOffset/zoom-cardHeight,
            Math.Max(availableWidth,viewport.ViewportWidth)/zoom+2*cardWidth,Math.Max(availableHeight,viewport.ViewportHeight)/zoom+2*cardHeight);
        foreach(var row in visible){
            Point from;var at=points[F(row.Item1,"id")];
            if(!points.TryGetValue(F(row.Item1,"parent"),out from))continue;
            var start=new Point(from.X+24,from.Y-cardHeight/2+26);var end=new Point(at.X-27,at.Y-cardHeight/2+26);
            if(windowedDrawing && !view.IntersectsWith(new Rect(start,end)))continue;
            double mid=(start.X+end.X)/2;
            var curve=new StreamGeometry();
            using(var ctx=curve.Open()){ctx.BeginFigure(start,false,false);ctx.BezierTo(new Point(mid,start.Y),new Point(mid,end.Y),end,true,false);ctx.BeginFigure(new Point(end.X-6,end.Y-3),false,false);ctx.LineTo(end,true,false);ctx.LineTo(new Point(end.X-6,end.Y+3),true,false);}
            curve.Freeze();
            bool active=F(row.Item1,"id")==selected || F(row.Item1,"parent")==selected;
            canvas.Children.Add(new System.Windows.Shapes.Path{Data=curve,Stroke=active?Accent:Brushes.LightSlateGray,StrokeThickness=active?1.7:1.2,IsHitTestVisible=false});
        }
        Brush[] palette={Tone(67,59,56),Tone(132,94,21),Tone(43,109,95),Brushes.MediumPurple};
        foreach(var row in visible){
            var n=row.Item1;string id=F(n,"id");var at=points[id];bool active=id==selected;
            if(windowedDrawing && !view.Contains(at))continue;
            var card=new Border{Width=cardWidth,Height=cardHeight,Background=Brushes.Transparent,
                Cursor=Cursors.Hand,ToolTip=F(n,"name"),Focusable=true};
            var line=new Grid();
            var icon=new Grid{Width=52,Height=52,VerticalAlignment=VerticalAlignment.Top};
            icon.Children.Add(new Ellipse{Stroke=active?Accent:Brushes.Transparent,StrokeThickness=2});
            icon.Children.Add(new Ellipse{Margin=new Thickness(4),Fill=palette[(row.Item2-1)%palette.Length]});
            string type=F(n,"type");
            string glyph=type=="プロジェクト"?"\uE821":type=="システム"?"\uE8B7":type=="仕様"?"\uE8A5":"\uE943";
            icon.Children.Add(new TextBlock{Text=glyph,FontFamily=new FontFamily("Segoe MDL2 Assets"),FontSize=20,Foreground=Brushes.White,
                HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center});
            line.Children.Add(icon);
            if(children[id].Any(c=>!filtering || include.Contains(F(c,"id")))){
                bool closed=!isExpanded(id,row.Item2);
                string action=closed?"子ノードを展開":"子ノードを折りたたむ";
                var badge=new Border{Width=19,Height=19,CornerRadius=new CornerRadius(10),Background=Brushes.White,
                    BorderBrush=palette[(row.Item2-1)%palette.Length],BorderThickness=new Thickness(1),
                    Child=new TextBlock{Text=closed?"+":"−",FontSize=14,FontWeight=FontWeights.Bold,Foreground=Ink,TextAlignment=TextAlignment.Center,VerticalAlignment=VerticalAlignment.Center}};
                var presenter=new FrameworkElementFactory(typeof(ContentPresenter));
                presenter.SetValue(ContentPresenter.HorizontalAlignmentProperty,HorizontalAlignment.Center);
                presenter.SetValue(ContentPresenter.VerticalAlignmentProperty,VerticalAlignment.Center);
                var toggle=new Button{Content=badge,Template=new ControlTemplate(typeof(Button)){VisualTree=presenter},
                    Width=25,Height=25,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Top,
                    Margin=new Thickness(36,33,0,0),ToolTip=action,Tag=id,Cursor=Cursors.Hand};
                System.Windows.Automation.AutomationProperties.SetName(toggle,F(n,"name")+"の"+action);
                toggle.Click+=(sender,args)=>{
                    args.Handled=true;
                    bool focused=toggle.IsKeyboardFocused;
                    overrides[id]=closed;
                    Draw();
                    if(focused){
                        var replacement=canvas.Children.OfType<Border>().Select(b=>b.Child).OfType<Grid>()
                            .SelectMany(panel=>panel.Children.OfType<Button>()).FirstOrDefault(b=>Equals(b.Tag,id));
                        if(replacement!=null)replacement.Focus();
                    }
                };
                line.Children.Add(toggle);
            }
            var labels=new StackPanel{VerticalAlignment=VerticalAlignment.Top,Margin=new Thickness(0,54,0,0)};
            labels.Children.Add(new TextBlock{Text=F(n,"name"),TextAlignment=TextAlignment.Center,FontSize=15,FontWeight=FontWeights.SemiBold,Foreground=Ink,TextTrimming=TextTrimming.CharacterEllipsis});
            labels.Children.Add(new TextBlock{Text=type+"　·　資料 "+Documents(n).Count()+"　·　タスク "+RelatedTasks(n,DocPaths(n)).Count(),TextAlignment=TextAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis,FontSize=12,Foreground=Muted,Margin=new Thickness(0,2,0,0)});
            line.Children.Add(labels);card.Child=line;
            System.Windows.Automation.AutomationProperties.SetName(card,F(n,"name"));
            card.MouseLeftButtonDown+=(s,e)=>{e.Handled=true;Edit(n,"");};
            card.KeyDown+=(s,e)=>{if(card.IsKeyboardFocused && (e.Key==Key.Enter || e.Key==Key.Space)){e.Handled=true;Edit(n,"");tabs.Focus();}};
            Canvas.SetLeft(card,at.X-cardWidth/2);Canvas.SetTop(card,at.Y-cardHeight/2);canvas.Children.Add(card);
        }
        if(visible.Count==0)canvas.Children.Add(new TextBlock{Text=filtering?"検索結果はありません。":"ルートを追加してください。",Margin=new Thickness(8)});
    }
}

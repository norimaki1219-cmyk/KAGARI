using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using System.Xml.Linq;

internal static class ProjectGraphCheck {
    static object Member(ProjectGraphWindow w,string key){return w.GetType().GetField(key,BindingFlags.Instance|BindingFlags.NonPublic).GetValue(w);}
    static void Call(ProjectGraphWindow w,string key,params object[] args){w.GetType().GetMethod(key,BindingFlags.Instance|BindingFlags.NonPublic).Invoke(w,args);}
    static void Assert(bool ok,string reason){if(!ok)throw new Exception(reason);}
    static void Run(string work){
        var store=new GraphStore(work);
        store.Update(g=>g.Add(new XElement("node",new XAttribute("id","root"),new XAttribute("name","Root"))));
        var stale=new GraphStore(work);
        var w=new ProjectGraphWindow(work);w.Show();w.UpdateLayout();
        Call(w,"Edit",null,"root");((TextBox)Member(w,"name")).Text="Child";((TextBox)Member(w,"properties")).Text="{\"count\":3}";Call(w,"Save");
        string child=(string)Member(w,"selected");Assert(child!="","save child");
        Call(w,"Edit",null,child);((TextBox)Member(w,"name")).Text="Leaf";Call(w,"Save");
        var fresh=new GraphStore(work);
        var root=fresh.Data.Elements().First();Call(w,"Edit",root,"");
        var parents=(ComboBox)Member(w,"parent");parents.SelectedIndex=2;Call(w,"Save");
        Assert(((TextBlock)Member(w,"status")).Text.Contains("子孫"),"cycle error");
        Assert(XNode.DeepEquals(new GraphStore(work).Data,fresh.Data),"failed edit changed disk");
        try{stale.Update(g=>{});throw new Exception("stale write accepted");}catch(IOException){}
        Assert(fresh.Data.Elements().Any(n=>(string)n.Element("properties")=="{\"count\":3}"),"attributes");
        var canvas=(Canvas)Member(w,"canvas");
        var depth=(ComboBox)Member(w,"depth");Assert(Equals(depth.SelectedItem,2) && canvas.Children.OfType<Border>().Count()==2,"default two levels");
        Func<Button[]> toggles=()=>canvas.Children.OfType<Border>().Select(b=>(Grid)b.Child).SelectMany(b=>b.Children.OfType<Button>()).ToArray();
        Action<string> clickBranch=key=>toggles().Single(b=>Equals(b.Tag,key)).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        clickBranch(child);Assert(canvas.Children.OfType<Border>().Count()==3 && Equals(depth.SelectedItem,2),"expand at depth boundary");
        clickBranch(child);Assert(canvas.Children.OfType<Border>().Count()==2,"collapse at depth boundary");
        depth.SelectedIndex=0;Assert(canvas.Children.OfType<Border>().Count()==3 && canvas.Children.OfType<System.Windows.Shapes.Path>().Count()==2,"three levels");
        Assert(toggles().Length==2,"only parents have disclosure buttons");
        clickBranch(child);Assert(canvas.Children.OfType<Border>().Count()==2 && (string)Member(w,"selected")=="root","toggle without changing inspector");
        clickBranch("root");clickBranch("root");Assert(canvas.Children.OfType<Border>().Count()==2,"nested collapse preserved");
        var searchBox=(TextBox)Member(w,"search");searchBox.Text="Leaf";Assert(canvas.Children.OfType<Border>().Count()==3,"search reveals matches");
        clickBranch("root");Assert(canvas.Children.OfType<Border>().Count()==1,"collapse search results");
        searchBox.Clear();Assert(canvas.Children.OfType<Border>().Count()==2,"restore folds after search");
        clickBranch(child);Assert(canvas.Children.OfType<Border>().Count()==3,"expand child");
        ((ComboBox)Member(w,"depth")).SelectedIndex=1;Assert(canvas.Children.OfType<Border>().Count()==1 && canvas.Children.Count==1,"depth");
        ((ComboBox)Member(w,"depth")).SelectedIndex=0;((TextBox)Member(w,"search")).Text="absent";Assert(canvas.Children.Count==1,"search");
        Call(w,"Scale",1.2);Assert(XNode.DeepEquals(new GraphStore(work).Data,fresh.Data),"view wrote graph");
        Call(w,"Edit",fresh.Data.Elements().First(n=>(string)n.Attribute("id")==child),"");
        ((TextBox)Member(w,"name")).Text="Renamed child";
        ((ComboBox)Member(w,"parent")).SelectedIndex=0;Call(w,"Save");
        var moved=new GraphStore(work).Data.Elements().Single(n=>(string)n.Attribute("id")==child);
        Assert((string)moved.Attribute("name")=="Renamed child" && (string)moved.Attribute("parent")=="" && (string)moved.Element("properties")=="{\"count\":3}","rename and move");
        Call(w,"Archive");Assert(((TextBlock)Member(w,"status")).Text.Contains("子ノード"),"archive parent with children");
        ((TextBox)Member(w,"properties")).Text="[]";Call(w,"Save");
        Assert(((TextBlock)Member(w,"status")).Text.Contains("JSON"),"reject wrong attribute type");
        w.Close();Console.WriteLine("CRUD, attributes, reload, stale revision, cycle, depth, search and zoom passed");
        string spec=Path.Combine(work,"spec.md");
        string second=Path.Combine(work,"acceptance.md");
        File.WriteAllText(spec,"# Spec");File.WriteAllText(second,"# Acceptance");
        var task=new XElement("task",new XAttribute("key","stable"),new XAttribute("title","Verify feature"),new XAttribute("status","確認待ち"),new XElement("doc",new XAttribute("kind","仕様書"),spec));
        var relations=new ProjectGraphWindow(work,null,new[]{task});relations.Show();
        ((TextBox)Member(relations,"document")).Text="spec.md"+Environment.NewLine+"acceptance.md";
        ((System.Collections.Generic.HashSet<string>)Member(relations,"manual")).Add("stable");
        Call(relations,"Save");
        var restored=new GraphStore(work).Data.Elements("node").First();
        Assert((string)restored.Attribute("document")=="spec.md" && restored.Element("relatedDoc").Value=="acceptance.md" && (string)restored.Element("taskLink").Attribute("key")=="stable","persist links");
        var panel=(StackPanel)Member(relations,"links");
        Assert(panel.Children.OfType<TextBlock>().Any(b=>b.Text=="関連タスク　1件"),"deduplicate task");
        var rows=panel.Children.OfType<StackPanel>().Single();
        Assert(rows.Children.OfType<TextBlock>().Single().Text.Contains("仕様書 · spec.md"),"show relationship source");
        var taskButton=rows.Children.OfType<Button>().Single();
        Assert(((TextBlock)taskButton.Content).Text.Contains("確認待ち"),"display task status");
        taskButton.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert(relations.RequestedTask=="stable","open task using stable key");
        var reader=new ProjectGraphWindow(work);reader.Show();
        var resources=(StackPanel)Member(reader,"links");
        var secondSpec=resources.Children.OfType<Button>().Single(b=>((TextBlock)b.Content).Text=="acceptance");
        secondSpec.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert(!reader.IsVisible && reader.RequestedDocument==second && reader.RequestedTask==null,"handoff selected document");
        Console.WriteLine("Multiple documents, persisted task link, matching, status, navigation passed");
        foreach(int count in new[]{100,1000,10000}){
            var folder=Path.Combine(work,count.ToString());var large=new GraphStore(folder);
            large.Update(g=>{for(int i=0;i<count;i++)g.Add(new XElement("node",new XAttribute("id","n"+i),new XAttribute("parent",i==0?"":"n"+((i-1)/4)),new XAttribute("name","Node "+i)));});
            var timer=Stopwatch.StartNew();var bench=new ProjectGraphWindow(folder);bench.Show();bench.UpdateLayout();long display=timer.ElapsedMilliseconds;
            timer.Restart();((TextBox)Member(bench,"search")).Text="Node "+(count-1);bench.UpdateLayout();long search=timer.ElapsedMilliseconds;
            timer.Restart();GraphStore.Validate(large.Data);Console.WriteLine("{0} nodes: display {1} ms, search {2} ms, validate hierarchy {3} ms",count,display,search,timer.ElapsedMilliseconds);bench.Close();
        }
    }
    [STAThread] public static int Main(){
        string folder=Path.Combine(Path.GetTempPath(),"kagari-graph-check-"+Guid.NewGuid().ToString("N"));
        try{Dispatcher.CurrentDispatcher.Invoke(new Action(()=>Run(folder)));return 0;}
        catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
        finally{if(Directory.Exists(folder))Directory.Delete(folder,true);}
    }
}

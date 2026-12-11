using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Xml.Linq;
using LR=LocalReconciliation;

internal sealed partial class Desktop {
 sealed class ReviewEntry {
  public LR.Profile Store;
  public LR.Job Job;
  public string Title;
  public override string ToString(){return Title+"　"+Job.message;}
 }
 IEnumerable<ReviewEntry> PendingReviews(){
  var entries=skillJobs.Values.Select(job=>new ReviewEntry{Store=sharedStore,Job=job})
   .Concat(reconcileRows.Select(job=>new ReviewEntry{Store=reconcileProfile,Job=job}));
  foreach(var entry in entries.Where(e=>e.Store!=null && e.Job.state=="要確認").OrderBy(e=>e.Job.started)){
   if(File.Exists(LR.ReviewReceipt(entry.Store,entry.Job)))continue;
   var task=data==null?null:data.Elements("task").FirstOrDefault(t=>Value(t,"key")==entry.Job.job_id);
   entry.Title=task==null?entry.Job.name:Value(task,"title");
   if(entry.Title==entry.Job.job_id)entry.Title=entry.Job.profile+"　"+entry.Job.started+"　"+entry.Job.job_id.Substring(0,8);
   yield return entry;
  }
 }
 void UpdateReviewCount(){
  var button=At<Button>("ReviewWork");
  button.Content="照合の要対応 "+PendingReviews().Count()+"件";
 }
 internal static string StocktakeEvidence(string report){
  XNamespace ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  using(var zip=ZipFile.OpenRead(report)){
   var sheet=zip.GetEntry("xl/worksheets/sheet1.xml");
   if(sheet==null)throw new InvalidDataException("照合明細シートを取得できません。");
   using(var stream=sheet.Open()){
    var lines=new List<string>();
    var conditions=new List<string>();
    bool detail=false;
    foreach(var row in XDocument.Load(stream).Descendants(ns+"row")){
     var cells=new Dictionary<string,string>();
     foreach(var cell in row.Elements(ns+"c")){
      string reference=(string)cell.Attribute("r")??"";
      string column=new string(reference.TakeWhile(Char.IsLetter).ToArray());
      cells[column]=cell.Element(ns+"v")!=null?(string)cell.Element(ns+"v"):String.Concat(cell.Descendants(ns+"t").Select(x=>x.Value));
     }
     Func<string,string> get=k=>cells.ContainsKey(k)?cells[k]:"";
     if(!detail && new[]{"基準日時","倉庫範囲","単位"}.Contains(get("A")))
      conditions.Add(get("A")+"　台帳 "+get("B")+" ／ 棚卸 "+get("C"));
     if(get("A")=="品番" && get("E")=="判定"){detail=true;continue;}
     string verdict=get("E");
     if(!detail || !new[]{"比較条件要確認","要確認","差異","片側のみ"}.Contains(verdict))continue;
     string action=verdict=="差異"?"元の台帳と棚卸記録で、この品番の数量を確認してください。":
      verdict=="片側のみ"?"両方の記録で品番を検索し、記載漏れや表記違いを確認してください。":
      verdict=="比較条件要確認"?"数量を判断する前に、台帳と棚卸の基準日時・倉庫範囲・単位を確認してください。":
      "判定理由を読み、該当する元の記録を確認してください。";
     string delta=verdict=="差異" && get("D")!=""?"　差分（棚卸－台帳） "+get("D"):"";
     lines.Add("品番 "+get("A")+"　"+verdict+"\n台帳 "+get("B")+" ／ 棚卸 "+get("C")+delta+
      "\n"+action+(get("F")==""?"":"\n判定理由　"+get("F")));

    }
    if(!detail)throw new InvalidDataException("明細の列を識別できません。成果物を確認してください。");
    if(lines.Count==0)lines.Add("照合結果を開き、要確認の内容を確認してください。");
    if(conditions.Count>0)lines.Add("照合に使った条件\n"+String.Join("\n",conditions));
    return String.Join("\n\n",lines);
   }
  }
 }
 void OpenReviewWork(){
  var dialog=new Window{Title="照合の要対応",Owner=window,Width=860,Height=530,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var panel=new DockPanel{Margin=new Thickness(16)};
  dialog.Content=panel;
  var footer=new WrapPanel();
  DockPanel.SetDock(footer,Dock.Bottom);panel.Children.Add(footer);
  var finish=new Button{Content="確認済みとして記録",ToolTip="確認した結果を要対応の一覧から外します",Margin=new Thickness(4)};
  var back=new Button{Content="閉じる",ToolTip="未確認の結果は次回も一覧に残ります",Margin=new Thickness(4),IsCancel=true};
  footer.Children.Add(finish);footer.Children.Add(back);
  var list=new ListBox{Width=265,Margin=new Thickness(0,0,12,0)};
  DockPanel.SetDock(list,Dock.Left);panel.Children.Add(list);
  var body=new DockPanel();panel.Children.Add(body);
  var heading=new TextBlock{FontSize=18,FontWeight=FontWeights.SemiBold,TextWrapping=TextWrapping.Wrap};
  DockPanel.SetDock(heading,Dock.Top);body.Children.Add(heading);
  var guide=new TextBlock{TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,6,0,10)};
  DockPanel.SetDock(guide,Dock.Top);body.Children.Add(guide);
  var evidence=new TextBox{IsReadOnly=true,TextWrapping=TextWrapping.Wrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Padding=new Thickness(10)};
  body.Children.Add(evidence);
  string inspectedHash=null;
  list.SelectionChanged+=(s,e)=>{
   var item=list.SelectedItem as ReviewEntry;
   finish.IsEnabled=false;inspectedHash=null;
   if(item==null){heading.Text="";guide.Text="";evidence.Text="確認待ちの照合結果はありません。";return;}
   heading.Text=item.Title+"　照合結果の確認";
   guide.Text=(item.Job.profile.definitions==null?"下の品番を元の記録と照らし合わせてください。":"照合結果を開き、指摘された項目を元の資料と照らし合わせてください。")+
    "確認が終わったら「確認済みとして記録」を選んでください。調査を続ける場合は「閉じる」で保留できます。";
   try{
    string report=LR.Report(item.Store,item.Job);
    evidence.Text=item.Job.message+"\n\n";
    if(item.Job.profile.definitions==null)evidence.Text+=StocktakeEvidence(report);
    else evidence.Text+="成果物　"+Path.GetFileName(report);
    inspectedHash=LR.Hash(report);finish.IsEnabled=true;
   }catch(Exception ex){evidence.Text=ex.Message;}
  };
  var open=new Button{Content="照合結果を開く",Margin=new Thickness(4)};
  footer.Children.Insert(0,open);
  open.Click+=(s,e)=>{
   var item=list.SelectedItem as ReviewEntry;if(item==null)return;
   try{var path=LR.Report(item.Store,item.Job);
    if(Path.GetExtension(path)==".xlsx")OpenLocalWorkbook(path);
    else System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(path){UseShellExecute=true});
   }catch(Exception ex){MessageBox.Show(dialog,ex.Message);}
  };
  finish.Click+=(s,e)=>{
   var item=list.SelectedItem as ReviewEntry;if(item==null || inspectedHash==null)return;
   try{
    var report=LR.Report(item.Store,item.Job);
    if(LR.Hash(report)!=inspectedHash)throw new IOException("成果物が更新されました。開き直してください。");
    LR.Save(LR.ReviewReceipt(item.Store,item.Job),new {attempt=item.Job.attempt,sha256=inspectedHash,reviewed_at=DateTimeOffset.Now});
    int index=list.SelectedIndex;list.Items.Remove(item);
    if(list.Items.Count>0)list.SelectedIndex=Math.Min(index,list.Items.Count-1);
    open.IsEnabled=list.Items.Count>0;UpdateReviewCount();
   }catch(Exception ex){MessageBox.Show(dialog,ex.Message);}
  };
  foreach(var entry in PendingReviews())list.Items.Add(entry);
  finish.IsEnabled=false;open.IsEnabled=list.Items.Count>0;
  if(list.Items.Count>0)list.SelectedIndex=0;else evidence.Text="確認待ちの照合結果はありません。";
  dialog.ShowDialog();
 }
}

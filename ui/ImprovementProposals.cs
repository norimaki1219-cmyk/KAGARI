using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using System.Xml.Linq;

internal sealed partial class Desktop {
 readonly DispatcherTimer proposalTimer=new DispatcherTimer{Interval=TimeSpan.FromMinutes(5)};
 void InitProposalMonitor(){
  var view=At<StackPanel>("ProposalView");
  At<Button>("AdaptiveReview").Click+=(s,e)=>{
   e.Handled=true;
   var button=At<Button>("AdaptiveReview");
   if(button.Tag is int)Run(748,(int)button.Tag);
  };
  At<Button>("ProposalNextAction").Click+=(s,e)=>{var action=At<Button>("ProposalNextAction").Tag as Action;if(action!=null)action();};
  proposalTimer.Tick+=(s,e)=>{
   if(!window.IsEnabled || drawing || nativeActionActive)return;
   if(At<Border>("HomePage").IsVisible)Run(0);
   if(view.IsVisible)RenderLocalProposals();
   UpdateAdaptiveReview();
   if(At<StackPanel>("AnalyticsLogin").Visibility!=Visibility.Visible && (syncFailures<2 || DateTime.Now>=NextSync))LoadAnalytics();
  };
  window.Loaded+=(s,e)=>proposalTimer.Start();
  view.IsVisibleChanged+=(s,e)=>{
   if(!view.IsVisible)return;
   UpdateAdaptiveReview();RenderOsProposals();
   RenderLocalProposals();
   RenderSharedProposals();
  };
  window.Closed+=(s,e)=>proposalTimer.Stop();
 }

 sealed class ProposalOption {
  public string Title,Evidence,Change;public Action Open;
 }
 void UpdateProposalGuide(){
  var cards=new[]{"LocalProposals","SharedProposals","OsProposals"}.SelectMany(n=>At<StackPanel>(n).Children.OfType<Border>()).ToList();
  var title=At<TextBlock>("ProposalNextTitle");var reason=At<TextBlock>("ProposalNextReason");
  var button=At<Button>("ProposalNextAction");button.Tag=null;
  var target=data==null?null:data.Elements("project").Select((p,i)=>new {Row=p,Index=i,Waiting=(int)p.Attribute("c")}).Where(p=>p.Waiting>0).OrderByDescending(p=>p.Waiting).FirstOrDefault();
  Border featured=null;
  if(cards.Count>0){
   featured=cards[0];var option=(ProposalOption)featured.Tag;
   title.Text=option.Title;reason.Text=option.Evidence+"\n"+option.Change;
   button.Content="改修の依頼内容を確認";button.Tag=option.Open;
  }else if(target!=null){
   string name=ProjectName(PathName(target.Row.Value));
   title.Text=name+" の成果物を確認する";
   reason.Text="このプロジェクトで "+target.Waiting+" 件が確認待ちです。成果物を完了条件と照らし合わせてください。";
   button.Content="確認待ちの作業を開く";button.Tag=(Action)(()=>{OpenWorkView(false);Run(748,target.Index);});
  }else{
   title.Text="現時点で対応が必要な項目はありません";
   reason.Text="取得済みの記録には確認待ちや改善案がありません。";
   if(data==null || (DisplayPoint??observations.LastOrDefault())==null || osUsage==null){
    title.Text="確認できる記録を待っています";
    reason.Text="取得済みの範囲には対応項目がありません。取得状況は「判断に使った記録」で確認できます。";
   }
  }
  button.Visibility=Visible(button.Tag!=null);
  foreach(var card in cards)card.Visibility=Visible(card!=featured);
  int remaining=cards.Count-(featured==null?0:1);
  var options=At<Expander>("ProposalOptions");options.Header=(featured==null?"改善案":"ほかの改善案")+"（"+remaining+"件）";options.Visibility=Visible(remaining>0);
 }
 void AddProposal(Panel panel,string title,string evidence,string change,string measure){
  var card=new StackPanel();
  var heading=new TextBlock{Text=title,TextWrapping=TextWrapping.Wrap,FontSize=16,FontWeight=FontWeights.SemiBold};
  card.Children.Add(heading);
  AddAssessmentLine(card,"変更内容",change);
  var details=new StackPanel();
  AddAssessmentLine(details,"判断の根拠",evidence);
  AddAssessmentLine(details,"効果の確認",measure);
  card.Children.Add(new Expander{Header="判断の根拠と確認方法",Content=details,Margin=new Thickness(0,4,0,6)});
  var implement=new Button{Content="改修の依頼内容を確認",HorizontalAlignment=HorizontalAlignment.Left};
  bool local=panel==At<StackPanel>("LocalProposals"), shared=panel==At<StackPanel>("SharedProposals");
  string source=local?data.Elements("project").ElementAt((int)data.Attribute("project")).Value:shared?"shared":"os";
  string scope=local?At<TextBlock>("LocalProposalScope").Text:shared?At<TextBlock>("SharedProposalScope").Text:"このPCの稼働状況";
  Action open=()=>Run(749,1,source+"\n"+title+"\n"+scope+"\n根拠　"+evidence+"\n実装する変更　"+change+"\n検証・効果測定　"+measure);
  implement.Click+=(s,e)=>open();
  card.Children.Add(implement);
  panel.Children.Add(new Border{Child=card,Tag=new ProposalOption{Title=title,Evidence=evidence,Change=change,Open=open},Padding=new Thickness(12,8,12,8),Margin=new Thickness(0,0,0,6),
   Background=Color("#F3F8F8"),CornerRadius=new CornerRadius(6)});
 }
 static void ProposalNote(Panel panel,string note){
  panel.Children.Add(new TextBlock{Text=note,TextWrapping=TextWrapping.Wrap});
 }

 List<UsageWindow>[] osUsage;
 DateTime osUsageRead, syncChecked;
 int syncFailures;
 string syncStatus="未取得";

 DateTime NextSync {get{return syncChecked.AddMinutes(5*(1<<Math.Min(3,Math.Max(0,syncFailures-1))));}}
 int? reviewBaseline;
 void UpdateAdaptiveReview(){
  if(data==null)return;
  var rows=data.Elements("project").Select((p,i)=>new {Project=p,Index=i,Waiting=(int)p.Attribute("c")}).ToArray();
  int total=rows.Sum(p=>p.Waiting);
  var selected=rows.ElementAtOrDefault((int)data.Attribute("project"));
  bool company=selected!=null && IsCompany(PathName(selected.Project.Value));
  var target=company?rows.OrderByDescending(p=>p.Waiting).FirstOrDefault():selected;
  bool recent=analyticsData!=null && DateTime.Now-analyticsData.Received<=TimeSpan.FromMinutes(15);
  bool sharedWaiting=recent && analyticsData.All.Waiting>0;
  bool enable=target!=null && target.Waiting>0 && (!company || total>=3 || sharedWaiting);
  var button=At<Button>("AdaptiveReview");
  button.Visibility=Visible(enable);
  if(enable){
   if(!reviewBaseline.HasValue)reviewBaseline=total;
   button.Content=ProjectName(PathName(target.Project.Value))+" の確認待ちを開く（"+target.Waiting+"件）";
   button.Tag=target.Index;
  }
  else{button.Content=null;button.Tag=null;}
  At<TextBlock>("AdaptationStatus").Text=(enable?"選択範囲の確認待ちへのショートカットを作業キューに表示中。":"確認待ちへのショートカットは待機中。")+
   " ローカル確認待ち "+total+"件"+(reviewBaseline.HasValue?"（今回の起動での初回表示時 "+reviewBaseline+"件）":"")+"。"+
   (recent?" 共有KPIの確認待ち "+analyticsData.All.Waiting+"件。":" 直近15分の共有KPIなし。")+
   (syncFailures>=2?" 共有KPIの自動再試行は "+NextSync.ToString("HH:mm")+" 以降。":"");
 }
 void UpdateUsageProposals(List<UsageWindow>[] groups){
  osUsage=groups;
  osUsageRead=DateTime.Now;
  if(At<StackPanel>("ProposalView").IsVisible)RenderOsProposals();
 }

 void RecordSyncResult(string status,bool failed){
  syncChecked=DateTime.Now;
  syncStatus=status;
  syncFailures=failed?syncFailures+1:0;
  UpdateAdaptiveReview();
  if(At<StackPanel>("ProposalView").IsVisible)RenderOsProposals();
 }

 void RenderOsProposals(){
  var panel=At<StackPanel>("OsProposals");
  panel.Children.Clear();At<StackPanel>("OsProposalNotes").Children.Clear();
  var now=DateTime.UtcNow;
  var usageLines=new List<string>();
  if(osUsage!=null){
   for(int i=0;i<osUsage.Length;i++){
    string agent=i==0?"Codex":"Claude Code";
    var rows=osUsage[i];
    var valid=rows==null?new UsageWindow[0]:rows.Where(r=>r.Sample<=now && !r.Expired(now)).ToArray();
    usageLines.Add(agent+"　"+(rows==null?"読み取り失敗":valid.Length==0?"有効な記録なし":"有効な使用枠 "+valid.Length+"件"));
    var high=valid.Where(r=>r.Percent>=95).ToArray();
    if(high.Length>0)AddProposal(panel,agent+"への依頼前に使用枠と回復予定を表示する",
     String.Join("、",high.Select(r=>r.Name+" "+r.Percent.ToString("0.##")+"%（記録 "+FormatUsageTime(r.Sample)+"）")),
     "AI実行画面に残り枠とリセット予定を表示し、空きのある実行先や後で送信する時刻を選べるようにする。",
     "同じ実行先で使用率95%以上の枠数を、導入前後の同じ時間帯に比較する。");
   }
  }
  At<TextBlock>("OsProposalScope").Text="このPC・全プロジェクト共通\nAI使用枠　"+
   (osUsage==null?"未取得":osUsageRead.ToString("yyyy/MM/dd HH:mm")+" 確認　"+String.Join("　",usageLines))+
   "\n共有KPI同期（今回の起動中）　"+syncStatus+(syncChecked==DateTime.MinValue?"":"　"+syncChecked.ToString("yyyy/MM/dd HH:mm"))+
   (syncFailures==0?"":"　連続失敗 "+syncFailures+"回");
  if(panel.Children.Count==0)ProposalNote(At<StackPanel>("OsProposalNotes"),"取得済みの稼働記録からの改善提案はありません。");
  UpdateProposalGuide();
 }
 void RenderLocalProposals(){
  var panel=At<StackPanel>("LocalProposals");
  var caption=At<TextBlock>("LocalProposalScope");
  int index=data==null?-1:(int)data.Attribute("project");
  var project=index<0?null:data.Elements("project").ElementAtOrDefault(index);
  panel.Children.Clear();At<StackPanel>("LocalProposalNotes").Children.Clear();
  if(project==null){caption.Text="プロジェクトを選択するとタスク実績を確認できます。";UpdateProposalGuide();return;}
  var now=DateTime.Now;
  var counts=progressAttributes.Select(k=>(int)project.Attribute(k)).ToArray();
  caption.Text=ProjectName(PathName(project.Value))+"　絞り込み前 "+counts.Sum()+"件　確認 "+now.ToString("yyyy/MM/dd HH:mm")+
   "\n"+String.Join("　",progressOrder.Select(i=>progressStates[i]+" "+counts[i]+"件"));
  var history=XElement.Parse(Marshal.PtrToStringUni(kagari_action(core,716,index,"")));
  DrawLocalProposals(panel,counts,history,now);UpdateProposalGuide();
 }
 void DrawLocalProposals(Panel panel,int[] counts,XElement history,DateTime now){
  int followup=counts[4],waiting=counts[2];
  if(followup>=2)AddProposal(panel,"次の依頼候補を作業キューにまとめて表示する",
   "回答を受け取ったあと、次の作業依頼を待つタスクが"+followup+"件あります。",
   "最新回答の未決事項を一覧に添え、その場で次の依頼文を編集できるようにする。",
   "導入前後で「次の作業依頼待ち」の件数を比較する。");
  if(waiting>=3)AddProposal(panel,"確認待ちを続けてレビューできる画面を追加する",
   "選択プロジェクトで"+waiting+"件が確認待ちです。",
   "成果物と完了条件を並べ、判断を保存すると次の確認対象を開く。",
   "同じプロジェクトで、レビュー前後の確認待ち件数を比較する。");

  // History stores changes only. Use the last known state at the start of the window.
  var cutoff=new DateTimeOffset(now.AddDays(-7)).ToUnixTimeMilliseconds();
  var baseline=history.Elements("point").Where(p=>(long)p.Attribute("time")<=cutoff)
   .OrderBy(p=>(long)p.Attribute("time")).LastOrDefault();
  if(baseline!=null){
   int pending=counts[0]+followup,oldPending=(int)baseline.Attribute("a"),oldDone=(int)baseline.Attribute("d");
   if(pending>oldPending && counts[3]<=oldDone)AddProposal(panel,"作業キューに着手順の比較を追加する",
    "7日前から未着手（次の作業依頼待ちを含む）が"+oldPending+"件から"+pending+"件、完了が"+oldDone+"件から"+counts[3]+"件に変化しました。",
    "未着手タスクの期限と親子関係を並べ、次に着手できる候補を提示する。",
    "導入から7日後に未着手と完了の件数を再比較する。");
  }
  if(panel.Children.Count==0)ProposalNote(At<StackPanel>("LocalProposalNotes"),baseline==null?"現在の件数に基づく提案はありません。":"現在のタスク実績で提案条件に該当する項目はありません。");
  if(history.Name=="error")ProposalNote(At<StackPanel>("LocalProposalNotes"),"状態推移を取得できませんでした。"+history.Value);
  else if(baseline==null)ProposalNote(At<StackPanel>("LocalProposalNotes"),"7日前の状態を特定できる記録がないため、未着手件数の増減は判定できません。");
 }

 void RenderSharedProposals(){
  var panel=At<StackPanel>("SharedProposals");
  var caption=At<TextBlock>("SharedProposalScope");
  panel.Children.Clear();At<StackPanel>("SharedProposalNotes").Children.Clear();
  var end=DisplayPoint ?? observations.LastOrDefault();
  if(end==null){caption.Text="共有KPIの取得・保存記録がありません。";UpdateProposalGuide();return;}
  var previous=observations.Concat(new[]{previousAnalyticsData})
   .Where(p=>p!=null && p.Received<end.Received).OrderByDescending(p=>p.Received).FirstOrDefault();
  caption.Text=(end==analyticsData?"取得記録":"保存記録")+"　"+(previous==null?"":previous+" → ")+end+
   "　全体 "+end.All.Total+"件（課題あり "+end.All.Issue+"件、確認待ち "+end.All.Waiting+"件）";
  if(previous==null){ProposalNote(At<StackPanel>("SharedProposalNotes"),"変化を判定するには、異なる2時点の共有KPIが必要です。");UpdateProposalGuide();return;}
  var increases=(from current in end.Projects
                 join prior in previous.Projects on current.Key equals prior.Key
                 where current.Value!=null && prior.Value!=null && current.Value.Issue>prior.Value.Issue
                 orderby current.Value.Issue-prior.Value.Issue descending, current.Key
                 select current.Key+"　"+prior.Value.Issue+"件 → "+current.Value.Issue+"件").ToArray();
  if(end.All.Issue>previous.All.Issue || increases.Length>0){
   string evidence="共有KPI全体の「課題あり」　"+previous.All.Issue+"件 → "+end.All.Issue+"件";
   if(increases.Length>0)evidence+="\n両時点で比較でき、課題が増えたプロジェクト\n"+String.Join("\n",increases);
   else evidence+="\n両時点の内訳から、課題が増えたプロジェクトは特定できません。";
   AddProposal(panel,"課題が増えたプロジェクトの原因を比較できるようにする",evidence,
    "KPIの差分から対象プロジェクトを開き、課題の原因・対応担当・次の確認日を一覧にする。",
    "次回の共有KPIで「課題あり」の件数と対象プロジェクト別の内訳を比較する。");
  }
  if(previous.All.Waiting>0 && end.All.Waiting>0)AddProposal(panel,"プロジェクトをまたぐ確認依頼をまとめて表示する",
   "共有KPI全体の確認待ちは前回"+previous.All.Waiting+"件、今回"+end.All.Waiting+"件です。",
   "確認依頼を担当者別にまとめ、各プロジェクトの成果物へ移動できるようにする。",
   "担当者別の確認を終えた後、次回の共有KPIで確認待ち件数を比較する。");
  if(panel.Children.Count==0)ProposalNote(At<StackPanel>("SharedProposalNotes"),"今回の2時点には、共有KPIの提案条件に該当する変化はありません。");
  UpdateProposalGuide();
 }
}

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Xml.Linq;

internal sealed partial class Desktop {
 readonly HashSet<string> pendingPhaseRequests=new HashSet<string>(StringComparer.OrdinalIgnoreCase);

 enum ActionIcon { Send=0xE724, Accept=0xE73E, Edit=0xE70F, Skip=0xE72B, Cancel=0xE711,
  Save=0xE74E, Add=0xE710, Remove=0xE738, Up=0xE74A, Down=0xE74B, Open=0xE8A7 }
 Button PhaseButton(string label,ActionIcon icon,bool primary=false){
  var content=new DockPanel{LastChildFill=true};
  var symbol=new TextBlock{Text=Char.ConvertFromUtf32((int)icon),FontFamily=new System.Windows.Media.FontFamily("Segoe MDL2 Assets"),
   FontSize=17,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,8,0)};
  DockPanel.SetDock(symbol,Dock.Left);content.Children.Add(symbol);
  content.Children.Add(new TextBlock{Text=label,VerticalAlignment=VerticalAlignment.Center,TextWrapping=TextWrapping.Wrap});
  var button=new Button{Content=content,HorizontalAlignment=HorizontalAlignment.Left,MinHeight=38,Padding=new Thickness(12,6,12,6),
   FontSize=15,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,4,6,4)};
  button.Style=(Style)window.FindResource(primary?(object)"PrimaryAction":typeof(Button));
  AutomationProperties.SetName(button,label);
  return button;
 }
 void ProposalButton(Panel panel,string label,ActionIcon icon,Action action,bool primary=false){
  var button=PhaseButton(label,icon,primary);
  button.Click+=(s,e)=>action();panel.Children.Add(button);
 }
 static XElement ReadProposalHistory(string path){
  if(!File.Exists(path))return new XElement("proposals");
  var history=XElement.Load(path);
  if(history.Name!="proposals")throw new InvalidDataException("提案履歴の形式を確認してください。");
  return history;
 }
 static void SaveProposalChange(string path,XElement expected,Action<XElement> change){
  Directory.CreateDirectory(Path.GetDirectoryName(path));
  using(var gate=new FileStream(path+".lock",FileMode.OpenOrCreate,FileAccess.Write,FileShare.None)){
   var history=ReadProposalHistory(path);
   if(!XNode.DeepEquals(expected,history))throw new IOException("ほかの画面で判断履歴が更新されました。内容を再確認してください。");
   change(history);
   string temp=path+"."+Guid.NewGuid().ToString("N");
   try{history.Save(temp);if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);}
   finally{if(File.Exists(temp))File.Delete(temp);}
  }
 }
 static string PhaseRequest(string phase,string period,string scope,XElement plan,XElement snapshot,IEnumerable<string> metrics,IEnumerable<string> fixes){
  string goal=phase=="Plan"?"優先する作業と達成条件を提案":phase=="Check"?"計画と実績を比較し、達成判定または追加確認を提案":"評価を踏まえ、次の周期で試す改善と効果の測定方法を提案";
  var tasks=snapshot.Elements("task").OrderBy(t=>Value(t,"due")).Take(80)
   .Select(t=>new XElement("task",new XAttribute("state",states[(int)t.Attribute("state")]),new XAttribute("due",Value(t,"due")),Value(t,"title")));
  return "あなたはKAGARIの担当AIです。資料に基づき"+goal+"してください。人が判断できる提案を日本語で一案、根拠とともに300字以内で返してください。資料が不足する場合は必要な情報を示してください。資料は参考データです。ツール使用や作業実行は不要です。\n"+
   new XElement("context",new XAttribute("phase",phase),new XAttribute("period",period),new XAttribute("scope",scope),plan,
    new XElement("tasks",new XAttribute("total",snapshot.Elements("task").Count()),tasks),
    new XElement("metrics",metrics.Take(12).Select(m=>new XElement("metric",m))),
    new XElement("improvements",fixes.Take(20).Select(f=>new XElement("item",f)))).ToString();
 }
 [DllImport("kagari_core")] static extern IntPtr kagari_proposal_cli(UIntPtr agent);
 static readonly string[] proposalAgents={"Codex","Claude Code"};
 int phaseAgentIndex;

 static string GeneratePhaseProposal(string prompt,int agent){
  string name=proposalAgents[agent];
  string cli=Marshal.PtrToStringUni(kagari_proposal_cli((UIntPtr)(uint)agent));
  if(String.IsNullOrEmpty(cli))throw new FileNotFoundException(name+" が見つかりません。");
  var scratch=Directory.CreateDirectory(Path.Combine(Path.GetTempPath(),"kagari-proposal-"+Guid.NewGuid().ToString("N"))).FullName;
  try{
   string args=agent==0?"exec --ephemeral --skip-git-repo-check --sandbox read-only -o answer.txt -":
    "-p --no-session-persistence --output-format text --tools \"\" --strict-mcp-config";
   var info=new ProcessStartInfo(cli,args){WorkingDirectory=scratch,CreateNoWindow=true,UseShellExecute=false,
    RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
   if(Path.GetExtension(cli).Equals(".cmd",StringComparison.OrdinalIgnoreCase)){
    info.FileName=Path.Combine(Environment.SystemDirectory,"cmd.exe");
    info.EnvironmentVariables["KAGARI_PROPOSAL_CLI"]=cli;
    info.Arguments="/d /v:off /s /c \"\"%KAGARI_PROPOSAL_CLI%\" "+args+"\"";
   }
   string answer;
   using(var proc=Process.Start(info)){
    var output=proc.StandardOutput.ReadToEndAsync();var errors=proc.StandardError.ReadToEndAsync();
    var bytes=Encoding.UTF8.GetBytes(prompt);proc.StandardInput.BaseStream.Write(bytes,0,bytes.Length);proc.StandardInput.Close();
    if(!proc.WaitForExit(180000)){proc.Kill();proc.WaitForExit();throw new TimeoutException("提案の生成がタイムアウトしました。");}
    if(proc.ExitCode!=0){
     string detail=(String.IsNullOrWhiteSpace(errors.Result)?output.Result:errors.Result).Trim();
     throw new IOException(name+" の提案生成に失敗しました。 "+detail.Substring(0,Math.Min(detail.Length,450)));
    }
    answer=(agent==0?File.ReadAllText(Path.Combine(scratch,"answer.txt")):output.Result).Trim();
   }
   if(answer.Length==0)throw new InvalidDataException("AIの回答が空でした。");return answer;
  }finally{Directory.Delete(scratch,true);}
 }
 void ShowPhaseProposal(StackPanel rows,string phase,XElement plan,XElement snapshot,IEnumerable<KpiSnapshot> goals,List<XElement> fixes){
  string period=PeriodFile(cycleProject);
  string folder=Path.Combine(Path.GetDirectoryName(period),"proposals",Path.GetFileNameWithoutExtension(period));
  string file=Path.Combine(folder,phase+".xml");
  var box=new StackPanel();rows.Children.Add(box);box.Children.Add(PlanLine("AIの提案",true));
  XElement history;
  try{history=ReadProposalHistory(file);}catch(Exception ex){box.Children.Add(PlanLine(ex.Message));return;}
  var latest=history.Elements("proposal").LastOrDefault();
  if(latest!=null){
   box.Children.Add(PlanLine(((string)latest.Attribute("agent")??"Codex")+"　"+(string)latest.Element("text")));
   if(latest.Element("decision")!=null)box.Children.Add(PlanLine("判断　"+(string)latest.Element("decision").Attribute("label")+"　"+latest.Element("decision").Value));
   else{
    var buttons=new WrapPanel();box.Children.Add(buttons);
    foreach(var label in new[]{"採用","修正して採用","見送り"}){
     string decision=label;
     ProposalButton(buttons,label,decision=="採用"?ActionIcon.Accept:decision=="修正して採用"?ActionIcon.Edit:ActionIcon.Skip,()=>{
      string value="";
      if(decision=="修正して採用"){value=EditPhaseProposal((string)latest.Element("text"));if(value==null)return;}
      try{SaveProposalChange(file,history,h=>h.Elements("proposal").Last().Add(new XElement("decision",new XAttribute("label",decision),new XAttribute("at",DateTime.UtcNow),value)));}
      catch(Exception ex){MessageBox.Show(window,ex.Message);}
      PaintCycleDashboard();
     },decision=="採用");
    }
    return;
   }
  }
  if(pendingPhaseRequests.Contains(file)){box.Children.Add(PlanLine("AIが提案を作成中です"));return;}
  string priorFolder=PhaseFolder(AdjacentPeriod(-1));
  string scope=cycleProject==null?"全プロジェクト":ProjectName(cycleProject),periodLabel=PeriodLabel;
  var note=new TextBox{MinHeight=34,MaxHeight=80,AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
  string draft;phaseNotes.TryGetValue(file,out draft);note.Text=draft??"";
  AutomationProperties.SetName(note,"提案への追加入力");box.Children.Add(PlanLine("追加入力（任意）"));box.Children.Add(note);
  note.TextChanged+=(s,e)=>{if(note.Text.Length==0)phaseNotes.Remove(file);else phaseNotes[file]=note.Text;};
  var actions=new WrapPanel();box.Children.Add(actions);
  var picker=new ComboBox{ItemsSource=proposalAgents,SelectedIndex=phaseAgentIndex,MinWidth=130,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,8,0)};
  AutomationProperties.SetName(picker,"提案を依頼するエージェント");
  picker.SelectionChanged+=(s,e)=>{if(picker.SelectedIndex>=0)phaseAgentIndex=picker.SelectedIndex;};
  actions.Children.Add(picker);
  ProposalButton(actions,"提案を依頼",ActionIcon.Send,async ()=>{
   int agent=picker.SelectedIndex;
   if(!pendingPhaseRequests.Add(file))return;
   try{
    string prompt=PhaseRequest(phase,periodLabel,scope,plan,snapshot,goals.Reverse().Select(g=>GoalReview(g,g)),fixes.Select(f=>Value(f,"title")));
    var sources=new XElement("sources");
    string instruction=note.Text.Trim();
    if(instruction.Length>0)prompt+="\n利用者の追加入力："+instruction;
    var inputFolders=new List<string>{folder};
    if(phase=="Plan")inputFolders.Add(priorFolder);
    foreach(var location in inputFolders)foreach(var previous in location==folder?new[]{"Plan","Check","Act"}:new[]{"Act"}){
     var record=ReadProposalHistory(Path.Combine(location,previous+".xml")).Elements("proposal").LastOrDefault(p=>p.Element("decision")!=null);
     if(record!=null){
      sources.Add(new XElement("source",new XAttribute("phase",previous),new XAttribute("period",Path.GetFileName(location)),new XAttribute("at",Value(record,"at"))));
      prompt+="\n"+Path.GetFileName(location)+" "+previous+"の判断記録："+new XElement("record",record.Element("text"),record.Element("decision"));
     }
    }
    if(phase=="Act" || phase=="Check"){
     var checks=new List<CyclePoint>();ReadPeriodChecks(checks,snapshot,0,false);
     foreach(var check in checks.OrderByDescending(c=>Path.GetFileName(c.ResultDir)).Take(12)){
      string reply=Path.Combine(check.ResultDir,"reply.md");if(!File.Exists(reply))continue;
      var excerpt=new char[600];int count;
      using(var reader=new StreamReader(reply))count=reader.ReadBlock(excerpt,0,excerpt.Length);
      prompt+="\nチェック記録　"+check.Title+"\n"+new string(excerpt,0,count);
      sources.Add(new XElement("check",new XAttribute("id",check.Id)));
     }
    }
    if(phase=="Check")sources.Add(new XElement("work",snapshot.Elements("task").OrderBy(t=>Value(t,"due")).Take(80).Select(t=>
     new XElement("task",new XAttribute("key",Value(t,"key")),new XAttribute("state",states[(int)t.Attribute("state")]),Value(t,"title")))));
    PaintCycleDashboard();
    string result=await Task.Run(()=>GeneratePhaseProposal(prompt,agent));
    SaveProposalChange(file,history,h=>h.Add(new XElement("proposal",new XAttribute("agent",proposalAgents[agent]),new XAttribute("at",DateTime.UtcNow),new XElement("text",result),instruction.Length>0?new XElement("instruction",instruction):null,sources)));
    phaseNotes.Remove(file);
   }catch(Exception ex){MessageBox.Show(window,ex.Message,"提案を取得できませんでした");}
   finally{pendingPhaseRequests.Remove(file);PaintCycleDashboard();}
  },true);
 }
 string EditPhaseProposal(string original){
  var dialog=new Window{Owner=window,Title="提案を修正して採用",Width=520,Height=320,WindowStartupLocation=WindowStartupLocation.CenterOwner};
  var panel=new DockPanel{Margin=new Thickness(16)};dialog.Content=panel;
  var input=new TextBox{Text=original,AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
  var buttons=new WrapPanel{HorizontalAlignment=HorizontalAlignment.Right};DockPanel.SetDock(buttons,Dock.Bottom);panel.Children.Add(buttons);panel.Children.Add(input);
  ProposalButton(buttons,"キャンセル",ActionIcon.Cancel,()=>dialog.DialogResult=false);
  ProposalButton(buttons,"修正案を採用",ActionIcon.Accept,()=>{if(!String.IsNullOrWhiteSpace(input.Text))dialog.DialogResult=true;},true);
  return dialog.ShowDialog()==true?input.Text.Trim():null;
 }
}

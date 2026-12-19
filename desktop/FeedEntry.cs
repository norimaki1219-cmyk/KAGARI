using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
internal sealed partial class Desktop {
 [System.Runtime.InteropServices.DllImport("user32.dll",EntryPoint="ShowWindow")]static extern bool ShowModelWindow(IntPtr h,int cmd);
 [System.Runtime.InteropServices.DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr h);
 public sealed class DeskArgs{public string action,key,time,text;public bool value;public string[] sources;}
 internal static object DeskJobs(DeskArgs req){
  if(req.action=="guard-services")return new[]{GuardService("LocalGuardAI"),GuardService("Sysmon64")};
  if(req.action.StartsWith("news-")){
   string who=req.key=="muse"?"muse":"dots";var feed=LoadNews();
   if(req.action=="news-state")return new{feed.sources,feed.lastPatrol,feed.readNewsUrls,pinned=(feed.pinnedJobs??new Dictionary<string,NewsItem>()).Keys.ToArray(),history=feed.patrolHistory.OrderByDescending(k=>k.Key).Select(k=>new{k.Key,k.Value.status,k.Value.count,k.Value.error}).ToArray()};
   if(req.action=="news-read"){UpdateNews(s=>{var keys=new HashSet<string>(s.readNewsUrls);foreach(var article in req.sources??new string[0])if(keys.Add(article))s.readNewsUrls.Add(article);});return true;}
   // 記事のピン。news.json の pinnedJobs を使う：前からある欄なので、旧版の画面や巡回が書き直しても消えない。
   if(req.action=="news-pin"){
    UpdateNews(s=>{
     if(s.pinnedJobs==null)s.pinnedJobs=new Dictionary<string,NewsItem>();
     if(!req.value){s.pinnedJobs.Remove(req.key??"");return;}
     var item=s.articles.FirstOrDefault(a=>a.ReadKey==req.key);if(item==null)throw new InvalidDataException("記事が見つかりません");
     s.pinnedJobs[req.key]=item;
    });return true;
   }
   if(req.action=="news-request")return NewsRequest(who,feed.sources);
   if(req.action=="news-schedule")return NewsScript<PatrolSettings>("news_schedule.ps1","get news",new{}).GetAwaiter().GetResult();
   if(req.action=="news-sources"){
    var urls=(req.sources??new string[0]).Where(v=>!String.IsNullOrWhiteSpace(v)).Select(v=>NewsUrl(v.Trim())).Distinct().ToArray();UpdateNews(s=>s.sources=urls);return true;
   }
   if(req.action=="news-import"){var items=ReadNews(req.text,who);UpdateNews(s=>{foreach(var j in items.AsEnumerable().Reverse()){s.articles.RemoveAll(old=>old.ReadKey==j.ReadKey&&old.collector==j.collector);s.articles.Insert(0,j);}});return items.Count+"件取り込みました";}
   throw new InvalidDataException("未対応の操作");
  }
  if(req.action=="model"){
   int index=req.key=="0"?0:req.key=="1"?1:-1;if(index<0)throw new InvalidDataException("個体を選んでください");
   if(index==1 && File.Exists(CutoverPath()))return new{url=Convert.ToString(ModelJson(CutoverPath())["url"])};
   string exe=ModelExe(index);var handle=ManagerWindow(index,exe);
   if(handle==IntPtr.Zero){
    bool active=Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exe)).Any(p=>{using(p)return String.Equals(p.MainModule.FileName,exe,StringComparison.OrdinalIgnoreCase);});
    if(!active)using(Process.Start(new ProcessStartInfo(exe){WorkingDirectory=ModelRoot(index),UseShellExecute=false})){}
    for(int n=0;n<50&&handle==IntPtr.Zero;n++){System.Threading.Thread.Sleep(150);handle=ManagerWindow(index,exe);}
   }
   if(handle==IntPtr.Zero)throw new IOException("個体管理が別の画面で使用中です。モデル培養を閉じてから開き直してください。");
   return new{handle=handle.ToInt64()};
  }
  var state=LoadFeed(jobsFile);
  if(req.action=="schedule")return NewsScript<PatrolSettings>("news_schedule.ps1","get jobs",new{}).GetAwaiter().GetResult();
  if(req.action=="settings"){
   var sites=(req.sources??new string[0]).Where(v=>!String.IsNullOrWhiteSpace(v)).Select(v=>NewsUrl(v.Trim())).Distinct().ToArray();
   if(req.value && sites.Length==0)throw new InvalidDataException("巡回先を入力してください");
   var cfg=NewsScript<PatrolSettings>("news_schedule.ps1","set jobs",new{time=req.time,agents="dots",enabled=req.value}).GetAwaiter().GetResult();
   UpdateFeed(jobsFile,s=>{if(!s.sources.SequenceEqual(sites)){s.pendingDots=null;s.articles.RemoveAll(j=>!sites.Contains(j.source));}s.sources=sites;});return cfg;
  }
  if(req.action=="run"){
   if(state.sources.Length==0)throw new InvalidDataException("巡回先を登録してください");
   if(!JobsRunning())using(Process.Start(new ProcessStartInfo(System.Reflection.Assembly.GetExecutingAssembly().Location,"--jobs-patrol"){UseShellExecute=false,CreateNoWindow=true})){}
   return true;
  }
  if(req.action=="pin"||req.action=="review"){
   state=UpdateFeed(jobsFile,s=>{
    var item=s.articles.Concat((s.pinnedJobs??new Dictionary<string,NewsItem>()).Values).FirstOrDefault(j=>JobKey(j.url)==req.key);if(item==null)throw new InvalidDataException("案件が見つかりません");
    if(req.action=="pin"){if(s.pinnedJobs==null)s.pinnedJobs=new Dictionary<string,NewsItem>();if(req.value)s.pinnedJobs[req.key]=item;else s.pinnedJobs.Remove(req.key);}
    else{if(s.reviewedJobs==null)s.reviewedJobs=new List<string>();if(!s.reviewedJobs.Contains(req.key))s.reviewedJobs.Add(req.key);}
   });
  }else if(req.action!="list")throw new InvalidDataException("未対応の操作");
  var pinned=state.pinnedJobs??new Dictionary<string,NewsItem>();var seen=state.jobFirstSeen??new Dictionary<string,string>();var reviewed=state.reviewedJobs??new List<string>();string today=JobsDay();
  return new{sources=state.sources,patrol=state.jobPatrol,running=JobsRunning(),rows=state.articles.Concat(pinned.Values).GroupBy(j=>JobKey(j.url)).Select(g=>{var j=g.First();string first;return new{key=g.Key,j.title,j.url,j.summary,j.significance,body=j.DisplayJobBody,skills=j.JobSkills,days=j.JobDays,work=j.JobWork,site=j.JobSite,pay=j.JobPay,payType=j.JobPayType,due=j.JobDeadline,time=j.JobTime,fresh=seen.TryGetValue(g.Key,out first)&&first==today,pinned=pinned.ContainsKey(g.Key),reviewed=reviewed.Contains(g.Key)};}).ToArray()};
 }
 internal static int DeskEntry(string[] args){
  if(args.Length==1&&args[0]=="--jobs-patrol")return RunJobsPatrol();
  if(args.Length==2&&args[0]=="--news-receive")return System.Threading.Tasks.Task.Run(()=>ReceiveScheduledDots(args[1])).GetAwaiter().GetResult();
  if(args.Length==2&&args[0]=="--news-patrol")return System.Threading.Tasks.Task.Run(()=>RunNewsPatrol(args[1])).GetAwaiter().GetResult();
  Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
  var json=new JavaScriptSerializer{MaxJsonLength=int.MaxValue};try{Console.Write(json.Serialize(DeskJobs(json.Deserialize<DeskArgs>(Console.In.ReadToEnd()))));return 0;}catch(Exception ex){Console.Error.Write(ex.GetBaseException().Message);return 1;}
 }
}
internal static class FeedEntry{[STAThread]static int Main(string[] args){return Desktop.DeskEntry(args);}}

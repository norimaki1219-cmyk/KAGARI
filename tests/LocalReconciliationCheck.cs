using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading;
using System.Diagnostics;
using LR=LocalReconciliation;

class LocalReconciliationCheck {
 static void Check(bool ok,string name){if(!ok)throw new Exception(name);Console.WriteLine("PASS "+name);}
 static int Main(string[] args){
  if(args.Length==4&&args[0]=="--request"){
   var req=LR.Read<LR.Request>(args[1]);string dest=args[3];
   string source=Path.Combine(Path.GetDirectoryName(args[1]),"input","ledger.csv");
   if(File.ReadAllText(source).Contains("missing")&&req.attempt==1)return 0;
   using(var z=ZipFile.Open(Path.Combine(dest,"report.xlsx"),ZipArchiveMode.Create)){
    foreach(var f in new[]{"xl/workbook.xml","xl/worksheets/sheet1.xml","[Content_Types].xml"})using(var w=new StreamWriter(z.CreateEntry(f).Open()))w.Write(f=="[Content_Types].xml"?"<Types xmlns='http://schemas.openxmlformats.org/package/2006/content-types'/>":"<"+(f=="xl/workbook.xml"?"workbook":"worksheet")+" xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'/>");
   }
   LR.Save(Path.Combine(dest,"result.json"),new {schema_version=1,req.job_id,req.attempt,req.input_hashes,outcome="review",report=new {path="report.xlsx",sha256=LR.Hash(Path.Combine(dest,"report.xlsx"))},counts=new {matched=0,different=0,left_only=0,right_only=0,review=0,condition_review=1,total=1}});
   return 0;
  }
  string root=Path.Combine(Path.GetTempPath(),"kagari-test-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
  var side=new LR.Side{key="id",quantity="qty",encoding="utf-8-sig"};
  var p=new LR.Profile{root=root,project=root,processor=Process.GetCurrentProcess().MainModule.FileName,ledger=side,stocktake=side,timeout_seconds=10};
  LR.Prepare(p);var worker=new LR();Action scan=()=>worker.Scan(p,false,()=>false);
  string dir=Directory.CreateDirectory(Path.Combine(LR.Inbox(p),"case")).FullName;
  File.WriteAllText(Path.Combine(dir,"ledger.csv"),"id,qty\nmissing,24");
  scan();Check(LR.List(p).Single().state=="データ待ち","partial intake");
  string stock=Path.Combine(dir,"stocktake.csv");
  File.WriteAllText(stock,"id,qty\nmissing,20");
  File.WriteAllText(Path.Combine(dir,"stocktake.xlsx"),"duplicate");scan();Check(LR.List(p).Single().state=="入力要修正","duplicate role");
  File.Delete(Path.Combine(dir,"stocktake.xlsx"));
  using(var held=File.Open(stock,FileMode.Open,FileAccess.Write,FileShare.Read)){
   scan();Thread.Sleep(2200);scan();Check(LR.List(p).Single().attempt==0,"writer lock");
  }
  scan();var j=LR.List(p).Single();Check(j.state=="失敗"&&j.attempt==1,"missing output");
  File.WriteAllText(stock,"changed source");LR.Retry(p,j);scan();j=LR.List(p).Single();
  Check(j.state=="要確認"&&j.attempt==2&&File.Exists(LR.Report(p,j)),"retry and validated publication");
  var request=LR.Read<LR.Request>(Path.Combine(root,"jobs",j.job_id,"request.json"));
  Check(request.input_hashes["stocktake.csv"]!=LR.Hash(stock),"immutable snapshot");
  new LR().Scan(p,true,()=>false);Check(LR.List(p).Single().attempt==2,"restart deduplication");
  File.AppendAllText(LR.Report(p,j),"changed");bool blocked=false;try{LR.Report(p,j);}catch(IOException){blocked=true;}Check(blocked,"modified report rejected");
  j.state="実行中";LR.Save(Path.Combine(root,"jobs",j.job_id,"state.json"),j);new LR().Scan(p,true,()=>false);
  Check(LR.List(p).Single().state=="中断","interrupted attempt");
  return 0;
 }
}
// 画面の検証の共通部分：隔離した保存フォルダーで新版を起動し、画面の中で式を実行する。
const {spawn}=require("node:child_process"),path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
// 待つ上限（ミリ秒）。そろえばすぐ進むので、長くしても成功時の速さは変わらない。
// PC が混むと、起動は24秒、補助（KAGARI.Feeds.exe）の初回起動を待つ画面は60秒を超えることがある。
// 画面からの返事も、読み込みの途中でつなぐと来ないことがあるので、上限を決めて待つ（ないと止まったままになる）。
const LAUNCH_LIMIT=180000,SHOW_LIMIT=180000,REPLY_LIMIT=180000,FIRST_REPLY_LIMIT=5000;
// 画面につなぐ。cdp は1回の呼び出し（上限までに返事がなければ失敗にする）
async function connect(url){
 const ws=new WebSocket(url),pending=new Map();let id=0;
 await new Promise((r,j)=>{const t=setTimeout(()=>{ws.close();j(Error('画面につながらない'))},FIRST_REPLY_LIMIT);ws.onopen=()=>{clearTimeout(t);r()};ws.onerror=()=>{clearTimeout(t);j(Error('画面につながらない'))}});
 ws.onmessage=e=>{const m=JSON.parse(e.data);pending.get(m.id)?.(m)};
 const cdp=(method,params={},limit=REPLY_LIMIT)=>new Promise((r,j)=>{
  const n=++id,t=setTimeout(()=>{pending.delete(n);j(Error('画面から '+limit/1000+' 秒返事がない：'+method+' '+String(params.expression||'').slice(0,200)))},limit);
  pending.set(n,m=>{clearTimeout(t);pending.delete(n);m.error?j(Error(JSON.stringify(m.error))):r(m.result)});
  ws.send(JSON.stringify({id:n,method,params}));
 });
 return {cdp,close:()=>ws.close()};
}
// T 行（workspace.tsv のタスク）を作る。state: 0 未着手・1 作業中・2 確認待ち・3 完了
function taskRow({project,title,state=0,id,parent='',history='',pinned=false,due='',note=''}){
 const r=new Array(22).fill('');
 r[0]='T';r[1]=project;r[2]=title;r[3]='0';r[4]=String(state);r[5]=due;r[11]=pinned?'1':'0';r[12]=history;r[16]=note;r[20]=id;r[21]=parent;
 return r.join('\t');
}
function writeSpace(rootDir,project,rows){
 fs.writeFileSync(path.join(rootDir,'local/RustAIWorkspace/workspace.tsv'),['V\t0','P\t'+project,...rows].join('\n')+'\n');
}
// 履歴の1回分（依頼と、あれば回答）
function writeRun(rootDir,folder,stamp,{request='依頼',reply=null,session=''}={}){
 const dir=path.join(rootDir,'local/RustAIWorkspace/history',folder,stamp);fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'meta.txt'),'Codex');fs.writeFileSync(path.join(dir,'request.md'),request);
 if(reply!=null)fs.writeFileSync(path.join(dir,'reply.md'),reply);
 if(session)fs.writeFileSync(path.join(dir,'session-id.txt'),session);
}
async function launch(rootDir,port,extraEnv={}){
 const exe=path.join(rootDir,'bin','KAGARI.exe');
 const child=spawn(exe,[],{cwd:path.dirname(exe),env:{...process.env,KAGARI_OPEN_FIXTURE:"1",KAGARI_AI_FIXTURE:"1",KAGARI_REPLY_FIXTURE:"1",CODEX_HOME:path.join(rootDir,"codex"),CLAUDE_CONFIG_DIR:path.join(rootDir,"claude"),...extraEnv,LOCALAPPDATA:path.join(rootDir,"local"),PATH:path.join(rootDir,"bin")+";"+process.env.SystemRoot+"\\System32;"+process.env.SystemRoot+"\\System32\\WindowsPowerShell\\v1.0",WEBVIEW2_USER_DATA_FOLDER:path.join(rootDir,"webview"),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port="+port},stdio:"ignore"});
 let page;
 try{
  for(const end=Date.now()+LAUNCH_LIMIT;;){
   let next;
   try{
    const tab=(await(await fetch("http://127.0.0.1:"+port+"/json/list")).json()).find(t=>t.url.includes("tauri.localhost"));
    if(tab){
     next=await connect(tab.webSocketDebuggerUrl);
     // 画面が読み終わって返事をするまで確かめる。返事がなければ、つなぎ直す
     if((await next.cdp("Runtime.evaluate",{expression:"document.readyState",returnByValue:true},FIRST_REPLY_LIMIT)).result.value==='complete'){page=next;break}
    }
   }catch{}
   next?.close();
   if(child.exitCode!=null)throw Error('KAGARI が起動せずに終わった（終了コード '+child.exitCode+'）');
   if(Date.now()>end)throw Error('KAGARI の画面が '+LAUNCH_LIMIT/1000+' 秒待っても出ない');
   await wait(150);
  }
 }catch(e){child.kill();throw e}
 const {cdp}=page;
 const ev=async expression=>{const m=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(m.exceptionDetails)throw Error(JSON.stringify(m.exceptionDetails));return m.result.value};
 const text=sel=>ev('document.querySelector('+JSON.stringify(sel)+')?.textContent');
 const texts=sel=>ev('Array.from(document.querySelectorAll('+JSON.stringify(sel)+'),e=>e.textContent)');
 async function until(expression,what){for(const end=Date.now()+SHOW_LIMIT;Date.now()<end;){if(await ev(expression))return;await wait(100)}assert.fail('表示待ち：'+what+'\n'+await ev("document.body.innerText.slice(0,600)"))}
 const click=label=>ev('document.querySelector('+JSON.stringify('[aria-label="'+label+'"]')+').click()');
 try{await until("!!document.querySelector('header')",'起動')}catch(e){page.close();child.kill();throw e}
 return {ev,cdp,text,texts,until,click,wait,close(){page.close();child.kill()}};
}
module.exports={launch,taskRow,writeSpace,writeRun,wait,assert,fs,path};

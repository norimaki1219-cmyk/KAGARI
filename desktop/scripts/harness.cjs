// 画面の検証の共通部分：隔離した保存フォルダーで新版を起動し、画面の中で式を実行する。
const {spawn}=require("node:child_process"),path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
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
 let ws;
 try{
  let tabs;
  for(let n=0;n<160;n++){try{tabs=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();if(tabs.some(t=>t.url.includes("tauri.localhost")))break}catch{} await wait(150)}
  ws=new WebSocket(tabs.find(t=>t.url.includes("tauri.localhost")).webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 }catch(e){child.kill();throw e}
 let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}};
 const ev=expression=>new Promise((r,j)=>{pending.set(++id,m=>m.result.exceptionDetails?j(Error(JSON.stringify(m.result.exceptionDetails))):r(m.result.result.value));ws.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression,returnByValue:true,awaitPromise:true}}))});
 const cdp=(method,params={})=>new Promise((r,j)=>{pending.set(++id,m=>m.error?j(Error(JSON.stringify(m.error))):r(m.result));ws.send(JSON.stringify({id,method,params}))});
 const text=sel=>ev('document.querySelector('+JSON.stringify(sel)+')?.textContent');
 const texts=sel=>ev('Array.from(document.querySelectorAll('+JSON.stringify(sel)+'),e=>e.textContent)');
 async function until(expression,what){for(let i=0;i<80;i++){if(await ev(expression))return;await wait(100)}assert.fail('表示待ち：'+what+'\n'+await ev("document.body.innerText.slice(0,600)"))}
 const click=label=>ev('document.querySelector('+JSON.stringify('[aria-label="'+label+'"]')+').click()');
 await until("!!document.querySelector('header')",'起動');
 return {ev,cdp,text,texts,until,click,wait,close(){ws.close();child.kill()}};
}
module.exports={launch,taskRow,writeSpace,writeRun,wait,assert,fs,path};

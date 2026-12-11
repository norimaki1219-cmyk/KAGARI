// @ai の入口の検証。隔離した保存フォルダーで新版を起動し、ブラウザを開く代わりに書き出された開く先を確かめる。
const {spawn}=require("node:child_process"),path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const rootDir=path.resolve(process.argv[2]),exe=path.join(rootDir,'bin','KAGARI.exe'),port=19082;
const child=spawn(exe,[],{cwd:path.dirname(exe),env:{...process.env,KAGARI_OPEN_FIXTURE:"1",LOCALAPPDATA:path.join(rootDir,"local"),PATH:path.join(rootDir,"bin")+";"+process.env.SystemRoot+"\\System32",WEBVIEW2_USER_DATA_FOLDER:path.join(rootDir,"webview"),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port="+port},stdio:"ignore"});
let ws;try{
let tabs;
for(let n=0;n<160;n++){try{tabs=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();if(tabs.some(t=>t.url.includes("tauri.localhost")))break}catch{} await wait(150)}
ws=new WebSocket(tabs.find(t=>t.url.includes("tauri.localhost")).webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}};
const ev=expression=>new Promise((r,j)=>{pending.set(++id,m=>m.result.exceptionDetails?j(Error(JSON.stringify(m.result.exceptionDetails))):r(m.result.result.value));ws.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression,returnByValue:true,awaitPromise:true}}))});
for(let n=0;n<100&&!await ev("!!document.querySelector('header')");n++)await wait(100);
assert(await ev("!!document.querySelector('header')"),await ev("document.body.innerText"));
const click=label=>ev('document.querySelector('+JSON.stringify('[aria-label="'+label+'"]')+').click()');
const opened=path.join(rootDir,'local/RustAIWorkspace/opened-url.txt');
async function openedUrl(){for(let i=0;i<50;i++){if(fs.existsSync(opened)){const v=fs.readFileSync(opened,'utf8');fs.rmSync(opened);return v}await wait(100)}assert.fail('開く先が書き出されません')}
// ホームの「ツール」に @ai がある
await click("ホーム");
assert(await ev("!!document.querySelector('.legacy-group button[aria-label=\"@ai\"]')"),'ツールに @ai がありません');
// 上の並びから @ai のページへ
await ev("document.querySelector('header button[aria-label=\"@ai\"]').click()");await wait(300);
assert.equal(await ev("document.querySelector('.feature-page h2').textContent"),'@ai');
assert.equal(await ev("document.querySelector('header button[aria-label=\"@ai\"]').getAttribute('aria-current')"),'page');
assert.equal(await ev("document.querySelector('.crumbs [aria-current=page]').textContent"),'@ai');
await click("@ai を開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai');
assert.equal(await ev("document.querySelector('.feature-status').textContent"),'ブラウザで @ai を開きました');
await click("判断待ちの提案を開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai?proposals=1');
// 開く先を変えられる値は断る
const refused=await ev("window.__TAURI__.core.invoke('open_ai',{target:'thread',place:'x&y=1',thread:'1'}).then(()=>'opened',e=>String(e))");
assert.equal(refused,'場所の名前を確認してください');
assert.equal(await ev("window.__TAURI__.core.invoke('open_ai',{target:'https://example.com'}).then(()=>'opened',e=>String(e))"),'開く先が不明です');
assert(!fs.existsSync(opened));
assert.equal(await ev("window.__TAURI__.core.invoke('open_ai',{target:'thread',place:'duet',thread:'57'})"),'https://progress.eda-edamap.workers.dev/#ai?place=duet&thread=57');
console.log('PASS @ai entry: tools widget, header, page, open, proposals, refusal');}finally{ws?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});

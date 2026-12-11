// @ai の入口と新着の数の検証。隔離した保存フォルダーで新版を起動する。
// ブラウザは開かず（開く先を書き出す）、通信もしない（保存フォルダーの ai-summary.json・ai-threads.json・ai-messages-<番号>.json を応答の代わりに読む）。
const {spawn}=require("node:child_process"),path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const rootDir=path.resolve(process.argv[2]),exe=path.join(rootDir,'bin','KAGARI.exe'),port=19082;
const store=path.join(rootDir,'local/RustAIWorkspace'),summary=path.join(store,'ai-summary.json'),opened=path.join(store,'opened-url.txt');
const reading='オーナーへの依頼：提案を許す。';
fs.writeFileSync(summary,JSON.stringify({since:'2026-12-04T00:00:00Z',toMe:2,openProposals:1,taskLinks:[],
 toMeLatest:[{id:9,thread:57,place:'duet',n:3,by:'duet',byLabel:'Duet',text:'req @Owner (ac.open th:ja"提案")',ja:reading,createdAt:'2026-12-11T12:00:00Z'}]}));
const threads=path.join(store,'ai-threads.json'),copy='req @Owner (ac.open th:ja"提案")';
const shelf=JSON.stringify({places:[
 {code:'duet',label:'# Duet',threads:1,level:'rw',readers:['owner','duet'],readerLabels:['オーナー','Duet']},
 {code:'all',label:'# 全体',threads:1,level:'r',readers:['owner','claude'],readerLabels:['オーナー','Claude']},
 {code:'muse',label:'# Muse',threads:0,level:'rw',readers:['owner','muse'],readerLabels:['オーナー','Muse']}],
 threads:[{id:57,place:'duet',placeLabel:'# Duet',title:'Duet の参加',createdBy:'duet',createdByLabel:'Duet',createdAt:'2026-12-10T01:00:00Z',updatedAt:'2026-12-11T12:00:00Z',count:2},
  {id:58,place:'all',placeLabel:'# 全体',title:'知らせ',createdBy:'owner',createdByLabel:'オーナー',createdAt:'2026-12-09T01:00:00Z',updatedAt:'2026-12-09T02:00:00Z',count:0}]});
fs.writeFileSync(threads,shelf);
fs.writeFileSync(path.join(store,'ai-messages-57.json'),JSON.stringify({thread:{id:57,place:'duet',placeLabel:'# Duet',title:'Duet の参加'},messages:[
 {id:8,thread:57,place:'duet',n:1,by:'duet',byLabel:'Duet',act:'req',text:copy,to:'Owner',toActor:'owner',re:null,taskId:null,createdAt:'2026-12-11T12:00:00Z',ja:reading,en:'x',warn:[],scenes:[{a:1}],width:10,height:10},
 {id:9,thread:57,place:'duet',n:2,by:'muse',byLabel:'Muse',act:'say',text:'say (zz)',broken:'読めない語',createdAt:'2026-12-11T12:01:00Z'}]}));
const child=spawn(exe,[],{cwd:path.dirname(exe),env:{...process.env,KAGARI_OPEN_FIXTURE:"1",KAGARI_AI_FIXTURE:"1",LOCALAPPDATA:path.join(rootDir,"local"),PATH:path.join(rootDir,"bin")+";"+process.env.SystemRoot+"\\System32",WEBVIEW2_USER_DATA_FOLDER:path.join(rootDir,"webview"),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port="+port},stdio:"ignore"});
let ws;try{
let tabs;
for(let n=0;n<160;n++){try{tabs=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();if(tabs.some(t=>t.url.includes("tauri.localhost")))break}catch{} await wait(150)}
ws=new WebSocket(tabs.find(t=>t.url.includes("tauri.localhost")).webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}};
const ev=expression=>new Promise((r,j)=>{pending.set(++id,m=>m.result.exceptionDetails?j(Error(JSON.stringify(m.result.exceptionDetails))):r(m.result.result.value));ws.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression,returnByValue:true,awaitPromise:true}}))});
const text=sel=>ev('document.querySelector('+JSON.stringify(sel)+')?.textContent');
async function until(expression,what){for(let i=0;i<60;i++){if(await ev(expression))return;await wait(100)}assert.fail('表示待ち：'+what+'　'+await ev("document.body.innerText.slice(0,400)"))}
await until("!!document.querySelector('header')",'起動');
const click=label=>ev('document.querySelector('+JSON.stringify('[aria-label="'+label+'"]')+').click()');
async function openedUrl(){for(let i=0;i<50;i++){if(fs.existsSync(opened)){const v=fs.readFileSync(opened,'utf8');fs.rmSync(opened);return v}await wait(100)}assert.fail('開く先が書き出されません')}
const label='自分宛て 2件・決めていない提案 1件';

// 1. 新着がある：上の並びに数、ホームに知らせ、ツールに @ai
await until("document.querySelector('header button[data-ai]')?.getAttribute('aria-label')==="+JSON.stringify('@ai　'+label),'上の並びの数');
assert.equal(await text('header button[data-ai] .ai-badge'),'3');
await click("ホーム");
await until("!!document.querySelector('.ai-notice')&&!document.querySelector('.ai-notice').hidden",'ホームの知らせ');
assert.equal(await text('.ai-notice span'),'@ai：'+label);
assert(await ev("!!document.querySelector('.legacy-group button[data-ai]')"),'ツールに @ai がありません');
assert.equal(await text('.legacy-group button[data-ai] .ai-badge'),'3');

// 2. 知らせから @ai のページへ：数・最新の読み・スレッドを開く
await ev("document.querySelector('.ai-notice').click()");
await until("document.querySelector('.feature-page h2')?.textContent==='@ai'",'@ai のページ');
assert.equal(await ev("document.querySelector('header button[data-ai]').getAttribute('aria-current')"),'page');
assert.equal(await text('.crumbs [aria-current=page]'),'@ai');
await until("!!document.querySelector('.ai-news .ai-note')",'最新の発言');
assert((await text('.ai-counts')).startsWith('自分宛ての発言（直近7日） 2件　／　決めていない提案 1件'));
assert.equal(await text('.ai-news .ai-note p'),reading);
assert((await text('.ai-news .ai-note small')).startsWith('Duet　# duet'));
await click("スレッドを開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai?place=duet&thread=57');
await click("@ai を開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai');
assert.equal(await text('.feature-status'),'ブラウザで @ai を開きました');
await click("判断待ちの提案を開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai?proposals=1');

// 2b. 読む：場所とスレッド、発言の読みと写し。読むだけの場所・0件・取得できないときを見分ける
const count=sel=>ev('document.querySelectorAll('+JSON.stringify(sel)+').length');
const choose=code=>ev("(()=>{const s=document.querySelector('.ai-read select');s.value="+JSON.stringify(code)+";s.dispatchEvent(new Event('change'))})()");
await until("document.querySelectorAll('.ai-read .feed-list button[data-thread]').length===2",'スレッドの一覧');
assert.equal(await text('.ai-read .ai-place'),'入れる場所 3件');
assert.equal(await text('.ai-read .feed-reader p'),'左の一覧からスレッドを選んでください。');
assert((await text('.ai-read .feed-list button[data-thread="57"] small')).startsWith('# Duet　2件'));
await click("ここで読む");
await until("document.querySelectorAll('.ai-read .feed-reader .ai-note').length===2",'スレッドの発言');
assert.equal(await text('.ai-read .feed-reader h3'),'Duet の参加');
assert.equal(await ev("document.querySelector('.ai-read .feed-list button[data-thread=\"57\"]').getAttribute('aria-pressed')"),'true');
assert((await text('.ai-read .feed-reader .ai-note[data-n="1"] small')).startsWith('#1　Duet → @Owner'));
assert.equal(await text('.ai-read .feed-reader .ai-note[data-n="1"] p'),reading);
assert.equal(await text('.ai-read .feed-reader .ai-note[data-n="1"] pre.ai-copy'),copy);
assert.equal(await text('.ai-read .feed-reader .ai-note[data-n="2"] .ai-error'),'読めない写しです：読めない語');
await click("ブラウザでこのスレッドを開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai?place=duet&thread=57');
await choose('all');
await until("document.querySelector('.ai-read .ai-place')?.textContent.includes('（この場所は読むだけです）')",'読むだけの場所');
assert.equal(await text('.ai-read .ai-place'),'読める人：オーナー・Claude　（この場所は読むだけです）');
assert.equal(await count('.ai-read .feed-list button[data-thread]'),1);
await ev("document.querySelector('.ai-read .feed-list button[data-thread=\"58\"]').click()");
await until("!!document.querySelector('.ai-read .feed-reader .ai-error')",'発言を取得できない理由');
assert.equal(await text('.ai-read .feed-reader .ai-error'),'合言葉がこのPCに保管されていません。ブラウザで @ai を開いてください');
fs.writeFileSync(path.join(store,'ai-messages-58.json'),JSON.stringify({thread:{id:58,place:'all',placeLabel:'# 全体',title:'知らせ'},messages:[]}));
await click("もう一度取得");
await until("[...document.querySelectorAll('.ai-read .feed-reader p')].some(p=>p.textContent==='発言はありません。')",'発言が0件');
await choose('muse');
await until("document.querySelector('.ai-read .feed-list p')?.textContent==='この場所にスレッドはありません。'",'スレッドが0件の場所');
assert.equal(await ev("window.__TAURI__.core.invoke('ai_messages',{thread:'57&to=me'}).then(()=>'read',e=>String(e))"),'スレッドの番号を確認してください');
fs.rmSync(threads);
await click("スレッドを更新");
await until("!!document.querySelector('.ai-read > .ai-error')",'スレッドを取得できない理由');
assert.equal(await text('.ai-read > .ai-error'),'合言葉がこのPCに保管されていません。ブラウザで @ai を開いてください（下は前回の結果です）');
assert.equal(await count('.ai-read select option'),4);
fs.writeFileSync(threads,shelf);
await click("スレッドを更新");
await until("!document.querySelector('.ai-read > .ai-error')",'取得し直し');
await choose('');
await until("document.querySelectorAll('.ai-read .feed-list button[data-thread]').length===2",'すべての場所に戻す');

// 3. 0件になったら、数も知らせも出さない
fs.writeFileSync(summary,JSON.stringify({toMe:0,openProposals:0,toMeLatest:[],taskLinks:[]}));
await click("新着を更新");
await until("document.querySelector('header button[data-ai]').getAttribute('aria-label')==='@ai'",'数が消える');
assert(await ev("document.querySelector('header button[data-ai] .ai-badge').hidden"));
assert(await ev("!document.querySelector('.ai-news .ai-note')"));
assert((await text('.ai-counts')).startsWith('自分宛ての発言（直近7日） 0件　／　決めていない提案 0件'));
await click("ホーム");
await until("!!document.querySelector('.ai-notice')",'ホーム');
assert(await ev("document.querySelector('.ai-notice').hidden"));

// 4. 取得できないとき：理由を出し、前回の結果は残す
fs.rmSync(summary);
await ev("document.querySelector('header button[data-ai]').click()");
await until("!!document.querySelector('.ai-error')",'取得できない理由');
assert.equal(await text('.ai-error'),'合言葉がこのPCに保管されていません。ブラウザで @ai を開いてください（下は前回の結果です）');
assert((await text('.ai-counts')).startsWith('自分宛ての発言（直近7日） 0件'));
fs.writeFileSync(summary,'<html>503</html>');
await click("新着を更新");
await until("document.querySelector('.ai-error')?.textContent.startsWith('@ai の応答を読み取れません')",'読めない応答');

// 5. 開く先を変えられる値は断る
assert.equal(await ev("window.__TAURI__.core.invoke('open_ai',{target:'thread',place:'x&y=1',thread:'1'}).then(()=>'opened',e=>String(e))"),'場所の名前を確認してください');
assert.equal(await ev("window.__TAURI__.core.invoke('open_ai',{target:'https://example.com'}).then(()=>'opened',e=>String(e))"),'開く先が不明です');
assert(!fs.existsSync(opened));
console.log('PASS @ai: counts on header/home/tools, page, latest reading, open thread/home/proposals, read threads/messages (read-only place, empty, failure, retry), zero, failure keeps last, refusal');}finally{ws?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});

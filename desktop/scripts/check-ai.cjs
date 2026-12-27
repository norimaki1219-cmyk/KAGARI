// @ai の入口と新着の数の検証。隔離した保存フォルダーで新版を起動する。
// ブラウザは開かず（開く先を書き出す）、通信もしない（保存フォルダーの ai-summary.json・ai-threads.json・ai-messages-<番号>.json を応答の代わりに読む）。
const {spawn}=require("node:child_process"),path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const rootDir=path.resolve(process.argv[2]),exe=path.join(rootDir,'bin','KAGARI.exe'),port=19082;
const store=path.join(rootDir,'local/RustAIWorkspace'),summary=path.join(store,'ai-summary.json'),opened=path.join(store,'opened-url.txt');
const reading='オーナーへの依頼：提案を許す。';
fs.writeFileSync(summary,JSON.stringify({since:'2026-12-04T00:00:00Z',toMe:2,unread:4,openProposals:1,taskLinks:[],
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
const texts=sel=>ev('Array.from(document.querySelectorAll('+JSON.stringify(sel)+'),e=>e.textContent)');
async function until(expression,what){for(let i=0;i<60;i++){if(await ev(expression))return;await wait(100)}assert.fail('表示待ち：'+what+'　'+await ev("document.body.innerText.slice(0,400)"))}
await until("!!document.querySelector('header')",'起動');
const click=label=>ev('document.querySelector('+JSON.stringify('[aria-label="'+label+'"]')+').click()');
async function openedUrl(){for(let i=0;i<50;i++){if(fs.existsSync(opened)){const v=fs.readFileSync(opened,'utf8');fs.rmSync(opened);return v}await wait(100)}assert.fail('開く先が書き出されません')}
const label='未読 4件・決めていない提案 1件';

// 1. 新着がある：上の並びに数、ホームに知らせ、ツールに @ai
await until("document.querySelector('header button[data-ai]')?.getAttribute('aria-label')==="+JSON.stringify('@ai　'+label),'上の並びの数');
assert.equal(await text('header button[data-ai] .ai-badge'),'5');
await click("ホーム");
await until("!!document.querySelector('.ai-notice')&&!document.querySelector('.ai-notice').hidden",'ホームの知らせ');
assert.equal(await text('.ai-notice span'),'@ai：'+label);
assert(await ev("!!document.querySelector('.legacy-group button[data-ai]')"),'ツールに @ai がありません');
assert.equal(await text('.legacy-group button[data-ai] .ai-badge'),'5');

// 2. 知らせから @ai のページへ：数・最新の読み・スレッドを開く
await ev("document.querySelector('.ai-notice').click()");
await until("document.querySelector('.feature-page h2')?.textContent==='@ai'",'@ai のページ');
assert.equal(await ev("document.querySelector('header button[data-ai]').getAttribute('aria-current')"),'page');
assert.equal(await text('.crumbs [aria-current=page]'),'@ai');
await until("!!document.querySelector('.ai-news .ai-note')",'最新の発言');
assert((await text('.ai-counts')).startsWith('自分宛ての未読 4件　／　決めていない提案 1件　／　直近7日の自分宛て 2件（下は新しい3つ）'));
// 赤い数が何の数かの説明（合計・内訳・減り方）
const help=await texts('.ai-badge-help p');
assert.equal(help[0],'左のメニューの赤い数（5）は、自分宛ての未読 4件 と 決めていない提案 1件 の合計です。');
assert(help[1].includes('「読んだ」を押すか、その発言に返事（re:^番号）を送ると減ります')&&help[1].includes('下に出ていない古い未読は、ブラウザの'),help[1]);
assert(help[2].includes('「判断待ちの提案を開く」'),help[2]);
assert.equal(await text('.ai-news .ai-note p'),reading);
assert((await text('.ai-news .ai-note small')).startsWith('Duet　# duet'));
await click("スレッドを開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai?place=duet&thread=57');
await click("@ai を開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai');
assert.equal(await text('.feature-status'),'ブラウザで @ai を開きました');
await click("判断待ちの提案を開く");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai?proposals=1');
// 左のメニューのゲーム：画面は切り替えず、決まった URL だけを開く
await click('ふわふわキャッチを開く');
assert.equal(await openedUrl(),'https://fuwafuwa-catch.eda-edamap.workers.dev/');

// 2a. 「読んだ」：押した発言の id だけを送り、数が減る。失敗したらボタンは残る（2026-12-24 オーナー決定 D2）
const readFile=path.join(store,'ai-read.json'),log=path.join(store,'ai-sent.jsonl'),before=fs.readFileSync(summary,'utf8');
const readSent=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(l=>JSON.parse(l)):[];
const said=what=>until("document.querySelector('.feature-status')?.textContent==="+JSON.stringify(what),what);
const readButton='.ai-news .ai-note [aria-label="読んだ"]';
assert(await ev("!!document.querySelector("+JSON.stringify(readButton)+")"),'未読があるのに「読んだ」がありません');
await click('読んだ');
await said('読んだ印を付けられたか分かりません。「新着を更新」で確かめてください');
assert(await ev("!document.querySelector("+JSON.stringify(readButton)+").disabled"),'失敗したら、もう一度押せる');
assert.equal(await text('header button[data-ai] .ai-badge'),'5','失敗したら数は変わらない');
fs.writeFileSync(readFile,JSON.stringify({ok:true,read:1,unread:3}));
fs.writeFileSync(summary,JSON.stringify({...JSON.parse(before),unread:3}));
await click('読んだ');
await said('読んだ印を付けました（残りの未読 3件）');
assert.equal(await text('header button[data-ai] .ai-badge'),'4');
assert.equal(await text('.ai-news .ai-marked'),'読んだ印あり');
assert(await ev("!document.querySelector("+JSON.stringify(readButton)+")"),'印を付けた発言に「読んだ」を残さない');
assert.deepEqual(readSent(),[{path:'mentions/read',body:{ids:[9]}},{path:'mentions/read',body:{ids:[9]}}]);
assert.equal(await ev("window.__TAURI__.core.invoke('ai_read',{id:'9,10'}).then(()=>'sent',e=>String(e))"),'発言の番号を確認してください');
assert.equal(readSent().length,2,'形の違う番号は送らない');
// もう印のある発言（read:0）は、そう伝える。開き直すと、未読が残っているあいだは「読んだ」が出る
await click('ホーム');await until("!!document.querySelector('.ai-notice')",'ホームへ');await ev("document.querySelector('header button[data-ai]').click()");
await until("!!document.querySelector("+JSON.stringify(readButton)+")",'開き直した新着');
fs.writeFileSync(readFile,JSON.stringify({ok:true,read:0,unread:3}));
await click('読んだ');
await said('この発言には、もう読んだ印が付いています（残りの未読 3件）');
fs.writeFileSync(summary,JSON.stringify({...JSON.parse(before),unread:0}));
await click('新着を更新');
await until("document.querySelector('.ai-counts')?.textContent.startsWith('自分宛ての未読 0件')",'未読 0');
assert(await ev("!!document.querySelector('.ai-news .ai-note')&&!document.querySelector("+JSON.stringify(readButton)+")"),'未読 0 なら「読んだ」を出さない');
fs.writeFileSync(summary,before);await click('新着を更新');
await until("document.querySelector('.ai-counts')?.textContent.startsWith('自分宛ての未読 4件')",'元に戻す');
fs.rmSync(log);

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

// 2c. 書く：読みを確かめてから、その読みと同じときだけ送る（通信はしない。送る本文は ai-sent.jsonl に書き出される）
const sentFile=path.join(store,'ai-sent.jsonl'),checkFile=path.join(store,'ai-check.json'),postFile=path.join(store,'ai-post.json');
const sent=()=>fs.existsSync(sentFile)?fs.readFileSync(sentFile,'utf8').trim().split('\n').map(l=>JSON.parse(l)):[];
const type=v=>ev("(()=>{const a=document.querySelector('.ai-write textarea');a.value="+JSON.stringify(v)+";a.dispatchEvent(new Event('input'))})()");
const status=what=>until("document.querySelector('.feature-status')?.textContent==="+JSON.stringify(what),what);
const draft='req @Duet (ac.eye th:th"見積もり")',draftReading='Duet への依頼：見積もりを確かめる。';
const checked=ja=>JSON.stringify({ok:true,text:'#1 '+draft,utterances:[{text:draft,act:'req',ja,en:'x',warn:['宛先を確かめる']}],scenes:[{a:1}],notes:[],roundTrip:true,
 advice:['#1：th"見積もり" の中に期限がある'],hints:[{n:1,quote:'th"見積もり"',time:['by:tm"08:54"'],words:['止める → ac.halt'],forms:[]},{n:1,quote:'th"空"',time:[],words:[],forms:[]}]});
assert((await text('.ai-write p')).includes('オーナーの名前で「# Duet」に出ます（読める人：オーナー・Duet）'));
assert(await ev("!document.querySelector('.ai-write [aria-label=\"この読みで送る\"]')"),'確かめる前は送れない');
fs.writeFileSync(checkFile,JSON.stringify({ok:false,reason:'1行目：語が読めません'}));
await type('say (zz)');await click("読みを確かめる");
await until("document.querySelector('.ai-draft .ai-error')?.textContent==='この写しは読めません：1行目：語が読めません'",'読めない写し');
assert(await ev("!document.querySelector('.ai-write [aria-label=\"この読みで送る\"]')"),'読めない写しは送れない');
assert(await ev("!document.querySelector('.ai-write [aria-label=\"この直しを欄に入れる\"]')"),'直しの案がなければ出さない');
// 読めない写しに @ai の直しの案が付いていたら見せる。欄に入れるだけで、送るには確かめ直す
fs.writeFileSync(checkFile,JSON.stringify({ok:false,reason:'#1：時の値は決まった形で書く',suggest:{text:'#1 req @Duet (ac.eye by:tm"08:54")',ja:['Duet への依頼：08:54 までに確かめる。'],en:['x']}}));
await type('req @Duet (ac.eye by:tm"8時54分")');await click("読みを確かめる");
await until("document.querySelector('.ai-draft .ai-reading')?.textContent==='Duet への依頼：08:54 までに確かめる。'",'直しの案');
assert.equal(await text('.ai-draft pre.ai-copy'),'#1 req @Duet (ac.eye by:tm"08:54")');
assert(await ev("!document.querySelector('.ai-write [aria-label=\"この読みで送る\"]')"),'直しの案はそのままでは送れない');
await click("この直しを欄に入れる");
assert.equal(await ev("document.querySelector('.ai-write textarea').value"),'#1 req @Duet (ac.eye by:tm"08:54")');
assert.equal(await ev("document.querySelector('.ai-draft').childElementCount"),0,'直しを入れると結果は消える（確かめ直す）');
fs.writeFileSync(checkFile,checked(draftReading));
await type(draft);
assert.equal(await ev("document.querySelector('.ai-draft').childElementCount"),0,'欄を直すと結果は消える');
await click("読みを確かめる");
await until("document.querySelector('.ai-draft .ai-reading')?.textContent==="+JSON.stringify(draftReading),'日本語の読み');
assert.equal(await text('.ai-draft pre.ai-copy'),'#1 '+draft);
assert.equal(await text('.ai-draft .ai-error'),'注意：宛先を確かめる');
assert((await text('.ai-draft .ai-effect')).startsWith('依頼です。送ると、進捗ダッシュボードの依頼の表に'));
// 勧めと手がかり（中身のない手がかりは出さない）
assert.equal(await text('.ai-draft .ai-advice'),'勧め：#1：th"見積もり" の中に期限がある');
assert.deepEqual(await texts('.ai-draft .ai-hint summary'),['手がかり：th"見積もり"']);
assert.deepEqual(await texts('.ai-draft .ai-hint p'),['時　by:tm"08:54"','語　止める → ac.halt']);
assert.deepEqual(sent().map(s=>s.path),['check','check','check']);
// 確かめたあとで読みが変わっていたら送らない
fs.writeFileSync(checkFile,checked('別の読み。'));
await click("この読みで送る");
await status('検査の結果が、確かめたときと違います。もう一度「読みを確かめる」を押してください');
assert(!sent().some(s=>s.path==='messages'),'読みが違うときは送らない');
// 断られたとき・送れたか分からないとき
fs.writeFileSync(checkFile,checked(draftReading));
fs.writeFileSync(postFile,JSON.stringify({error:'not_reader',message:'Duet は「# 全体」を読めないので、ここでは依頼できません'}));
await click("この読みで送る");
await status('Duet は「# 全体」を読めないので、ここでは依頼できません');
fs.rmSync(postFile);
await click("この読みで送る");
await status('送れたか分かりません。「スレッドを更新」で確かめてから、送り直してください');
// 送信ID：結果が分からなければ、自分では送り直さず番号で引く。人が送り直すと同じ番号になる（二重にならない）
const mails=()=>sent().filter(s=>s.path==='messages');
assert.equal(mails().length,2,'自分では送り直さない');
const [refusedId,lostId]=mails().map(s=>s.body.sendId);
assert(/^[0-9a-f]{32}$/.test(lostId)&&refusedId!==lostId,'断られた送信とは別の番号');
assert.deepEqual(sent().at(-1),{path:'sends',id:lostId},'番号で引く');
const sendsFile=path.join(store,'ai-sends.json');
fs.writeFileSync(sendsFile,JSON.stringify({error:'not_found',message:'x'}));
await click("この読みで送る");
await status('@ai に届いていませんでした（保存されていません）。もう一度「この読みで送る」を押してください');
assert.equal(mails().at(-1).body.sendId,lostId,'届いていなければ、同じ番号で送り直せる');
fs.rmSync(sendsFile);
assert.equal(await ev("document.querySelector('.ai-write textarea').value"),draft,'送れなかった写しは残す');
// 送る
fs.writeFileSync(postFile,JSON.stringify({ok:true,message:{n:3,ja:draftReading},thread:{id:57},task:{id:'t-261211-009',title:'x'},proposal:null,repeated:true}));
await click("この読みで送る");
await status('送りました（#3）　依頼 t-261211-009 ができました　前の送信で届いていました');
assert.deepEqual(sent().at(-1),{path:'messages',body:{text:'#1 '+draft,thread:57,sendId:lostId}});
await until("document.querySelector('.ai-write textarea')?.value===''",'送ったあとは欄が空');
assert.equal(await ev("window.__TAURI__.core.invoke('ai_post',{thread:'57&place=all',text:'say (ac.eye)',reading:'x'}).then(()=>'sent',e=>String(e))"),'スレッドの番号を確認してください');
assert.equal(await ev("window.__TAURI__.core.invoke('ai_post',{thread:'57',text:"+JSON.stringify(draft)+",reading:''}).then(()=>'sent',e=>String(e))"),'検査の結果が、確かめたときと違います。もう一度「読みを確かめる」を押してください');
assert.equal(sent().filter(s=>s.path==='messages').length,4,'送る本文が出たのは、断られた・分からない・届いていない・送れたの4回だけ');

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
assert.equal(await text('.ai-write p'),'この場所は読むだけです。ここからは書けません。');
assert(await ev("!document.querySelector('.ai-write textarea')"),'読むだけの場所に書く欄を出さない');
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
// 3a. 直近7日の自分宛てがあっても、読んだ印が付いて未読が 0 なら赤い数は出さない（2026-12-16 から未読で数える）
fs.writeFileSync(summary,JSON.stringify({toMe:2,unread:0,openProposals:0,toMeLatest:[],taskLinks:[]}));
await click("新着を更新");
await until("document.querySelector('header button[data-ai]').getAttribute('aria-label')==='@ai'",'未読 0 で数が消える');
await until("document.querySelector('.ai-counts')?.textContent.startsWith('自分宛ての未読 0件　／　決めていない提案 0件　／　直近7日の自分宛て 2件')",'未読 0・直近7日 2件の表示');
assert(await ev("document.querySelector('header button[data-ai] .ai-badge').hidden"));
assert(await ev("!document.querySelector('.ai-badge-help')"),'未読 0・提案 0 なのに赤い数の説明が出ています');
// 3b. すべて 0
fs.writeFileSync(summary,JSON.stringify({toMe:0,unread:0,openProposals:0,toMeLatest:[],taskLinks:[]}));
await click("新着を更新");
await until("document.querySelector('header button[data-ai]').getAttribute('aria-label')==='@ai'",'数が消える');
await until("document.querySelector('.ai-counts')?.textContent.startsWith('自分宛ての未読 0件　／　決めていない提案 0件　／　直近7日の自分宛て 0件')",'すべて 0 の表示');
assert(await ev("document.querySelector('header button[data-ai] .ai-badge').hidden"));
assert(await ev("!document.querySelector('.ai-news .ai-note')"));
assert(await ev("!document.querySelector('.ai-badge-help')"),'0件なのに赤い数の説明が出ています');
await click("ホーム");
await until("!!document.querySelector('.ai-notice')",'ホーム');
assert(await ev("document.querySelector('.ai-notice').hidden"));

// 4. 取得できないとき：理由を出し、前回の結果は残す
fs.rmSync(summary);
await ev("document.querySelector('header button[data-ai]').click()");
await until("!!document.querySelector('.ai-error')",'取得できない理由');
assert.equal(await text('.ai-error'),'合言葉がこのPCに保管されていません。ブラウザで @ai を開いてください（下は前回の結果です）');
assert((await text('.ai-counts')).startsWith('自分宛ての未読 0件'));
fs.writeFileSync(summary,'<html>503</html>');
await click("新着を更新");
await until("document.querySelector('.ai-error')?.textContent.startsWith('@ai の応答を読み取れません')",'読めない応答');

// 5. 開く先を変えられる値は断る
assert.equal(await ev("window.__TAURI__.core.invoke('open_ai',{target:'thread',place:'x&y=1',thread:'1'}).then(()=>'opened',e=>String(e))"),'場所の名前を確認してください');
assert.equal(await ev("window.__TAURI__.core.invoke('open_ai',{target:'https://example.com'}).then(()=>'opened',e=>String(e))"),'開く先が不明です');
assert(!fs.existsSync(opened));
console.log('PASS @ai: counts on header/home/tools, page, latest reading, mark read, open thread/home/proposals, read threads/messages (read-only place, empty, failure, retry), write (check, reading changed, refused, unsure, sent), zero, failure keeps last, refusal');}finally{ws?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});

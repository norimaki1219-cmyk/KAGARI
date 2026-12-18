// @ai とタスクのつながりの検証（改善点の整理 A4）。隔離した保存フォルダーで、通信もブラウザも使わない。
// 依頼の表とつながっているスレッド、KAGARI のタスクと結ぶ・外す、タスクから @ai のスレッドへ、スレッドからタスクを作る（発言の中身は入れない）。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const A='a'.repeat(32),B='b'.repeat(32),linksFile=path.join(store,'ai-links.json'),opened=path.join(store,'opened-url.txt');
const reading='オーナーへの依頼：提案を許す。',copy='req @Owner (ac.open th:ja"提案")';
const duet={thread:'57',place:'duet',placeLabel:'# Duet',title:'Duet の参加'};
writeSpace(rootDir,project,[taskRow({project,title:'見積もりを出す',state:1,id:A}),taskRow({project,title:'在庫を数える',state:0,id:B})]);
const link=(n)=>({task:'t-261211-001',thread:57,n,place:'duet',placeLabel:'# Duet',title:'Duet の参加'});
fs.writeFileSync(path.join(store,'ai-summary.json'),JSON.stringify({toMe:0,unread:0,openProposals:0,toMeLatest:[],taskLinks:[link(2),link(1),{task:'t x',thread:57,place:'duet'}]}));
fs.writeFileSync(path.join(store,'ai-threads.json'),JSON.stringify({places:[{code:'duet',label:'# Duet',threads:1,level:'rw',readerLabels:['オーナー','Duet']}],
 threads:[{id:57,place:'duet',placeLabel:'# Duet',title:'Duet の参加',createdByLabel:'Duet',updatedAt:'2026-12-11T12:00:00Z',count:1}]}));
fs.writeFileSync(path.join(store,'ai-messages-57.json'),JSON.stringify({thread:{id:57,place:'duet',placeLabel:'# Duet',title:'Duet の参加'},messages:[
 {id:8,n:1,by:'duet',byLabel:'Duet',act:'req',text:copy,to:'Owner',taskId:'t-261211-001',createdAt:'2026-12-11T12:00:00Z',ja:reading,warn:[]}]}));
const k=await launch(rootDir,19085);
try{
const {ev,text,texts,until,click,wait}=k;
const saved=()=>JSON.parse(fs.readFileSync(linksFile,'utf8'));
async function openedUrl(){for(let i=0;i<50;i++){if(fs.existsSync(opened)){const v=fs.readFileSync(opened,'utf8');fs.rmSync(opened);return v}await wait(100)}assert.fail('開く先が書き出されません')}
const openTie=()=>ev("document.querySelector('.ai-tie').open=true");
const inRead=label=>ev("[...document.querySelectorAll('.ai-read button,.ai-news button')].find(b=>b.getAttribute('aria-label')==="+JSON.stringify(label)+").click()");

// 1. 依頼の表とつながっているスレッド：同じ依頼は1行、読めない行は出さない。そこからスレッドを読む
await ev("document.querySelector('header button[data-ai]').click()");
await until("!!document.querySelector('.ai-asked')&&document.querySelectorAll('.ai-read .feed-list button[data-thread]').length===1",'依頼とのつながり');
assert.equal(await text('.ai-asked summary'),'依頼の表とつながっているスレッド　1件');
assert.equal(await text('.ai-asked .ai-note small'),'依頼 t-261211-001　# Duet');
assert(!fs.existsSync(linksFile),'結びの記録は、結ぶまで作らない');
await inRead('このスレッドを読む');
await until("document.querySelector('.ai-read .feed-reader .ai-note[data-n=\"1\"] p')?.textContent==="+JSON.stringify(reading),'スレッドの発言');
assert((await text('.ai-read .feed-reader .ai-note[data-n="1"] small')).includes('依頼 t-261211-001'));
assert.equal(await text('.ai-tie summary'),'KAGARI のタスクと結ぶ　0件');

// 2. タスクと結ぶ：保存するのは番号・場所・題だけ
await openTie();
assert.deepEqual(await texts('.ai-tie select[aria-label="結ぶタスク"] option'),['見積もりを出す','在庫を数える']);
await ev("document.querySelector('.ai-tie select[aria-label=\"結ぶタスク\"]').value="+JSON.stringify(B));
await inRead('このスレッドと結ぶ');
await until("document.querySelector('.ai-tie summary')?.textContent==='KAGARI のタスクと結ぶ　1件'",'結んだ数');
assert.equal(await text('.feature-status'),'結びました');
assert.deepEqual(saved(),{[B]:[duet]});
assert(!fs.readFileSync(linksFile,'utf8').includes('提案'),'発言の中身を保存しない');
assert.deepEqual(await texts('.ai-tie select[aria-label="結ぶタスク"] option'),['見積もりを出す']);
assert((await text('.ai-tie .ai-link[data-task="'+B+'"] button')).endsWith('在庫を数える'));

// 3. 結んだタスクへ → タスクの側に @ai のスレッドが出る → ブラウザで開く・@ai のページで読む
await ev("document.querySelector('.ai-tie .ai-link button').click()");
await until("document.querySelector('#detail .heading h2')?.textContent==='在庫を数える'&&!!document.querySelector('#detail .ai-links')",'タスクの側の結び');
assert.equal(await text('#detail .ai-links summary'),'@ai のスレッド　1件');
assert.equal(await ev("document.querySelector('#detail .ai-links .ai-link button').getAttribute('aria-label')"),'# Duet　Duet の参加');
await ev("document.querySelector('#detail .ai-links [aria-label=\"ブラウザで開く\"]').click()");
assert.equal(await openedUrl(),'https://progress.eda-edamap.workers.dev/#ai?place=duet&thread=57');
await ev("document.querySelector('#detail .ai-links .ai-link button').click()");
await until("document.querySelector('.feature-page h2')?.textContent==='@ai'&&document.querySelector('.ai-read .feed-reader h3')?.textContent==='Duet の参加'",'タスクから @ai のスレッドへ');
assert.equal(await ev("document.querySelector('.ai-read .feed-list button[data-thread=\"57\"]').getAttribute('aria-pressed')"),'true');

// 4. スレッドからタスクを作る：名前は題から（直せる）。依頼本文は参照の1行だけで、発言の中身は入れない
await until("!!document.querySelector('.ai-tie')",'結ぶ欄');await openTie();
assert.equal(await ev("document.querySelector('.ai-tie input').value"),'Duet の参加');
assert.equal(await text('.ai-tie-note'),'依頼本文に入るもの：@ai（# Duet）のスレッド 57 を参照。発言の中身は KAGARI の「@ai」のページで読む（依頼文には入れない）。');
await ev("document.querySelector('.ai-tie input').value=''");
await inRead('タスクを作って結ぶ');
await until("document.querySelector('.feature-status')?.textContent==='タスク名を入れてください'",'名前なしは作らない');
assert.equal(Object.keys(saved()).length,1);
await ev("document.querySelector('.ai-tie input').value='Duet の件を確かめる'");
await inRead('タスクを作って結ぶ');
await until("document.querySelector('#detail .heading h2')?.textContent==='Duet の件を確かめる'&&!!document.querySelector('#detail .ai-links')",'作ったタスクが開く');
assert.equal(await text('#detail .ai-links summary'),'@ai のスレッド　1件');
const made=Object.keys(saved()).find(key=>key!==B);
assert.match(made,/^[0-9a-f]{32}$/);assert.deepEqual(saved()[made],[duet]);
const tsv=fs.readFileSync(path.join(store,'workspace.tsv'),'utf8'),row=tsv.split('\n').find(l=>l.includes('Duet の件を確かめる'));
assert(row.includes('スレッド 57 を参照'),'参照の1行が入る');
assert(!tsv.includes('提案を許す')&&!tsv.includes('ac.open'),'発言の読み・写しをタスクに入れない');

// 5. タスクの側で結びを外す
await ev("document.querySelector('#detail .ai-links [aria-label=\"結びを外す\"]').click()");
await until("!document.querySelector('#detail .ai-links')",'結びを外す');
assert.deepEqual(saved(),{[B]:[duet]});

// 6. 記録が読めないとき：理由を出し、上書きしない
fs.writeFileSync(linksFile,'{broken');
await click('更新');
await until("!!document.querySelector('#detail .ai-links .ai-error')",'読めない記録');
assert.equal(await text('#detail .ai-links .ai-error'),'@ai との結びの記録（ai-links.json）を読み取れません');
assert.equal(await ev("window.__TAURI__.core.invoke('ai_link',{task:"+JSON.stringify(made)+",thread:'57',place:'duet',placeLabel:'# Duet',title:'x'}).then(()=>'saved',e=>String(e))"),'@ai との結びの記録（ai-links.json）を読み取れません');
assert.equal(fs.readFileSync(linksFile,'utf8'),'{broken');

// 7. 結んだスレッドが一覧から消えていたら、そう伝える
fs.writeFileSync(linksFile,JSON.stringify({[made]:[{thread:'99',place:'duet',placeLabel:'# Duet',title:'消えたスレッド'}]}));
await click('更新');
await until("document.querySelector('#detail .ai-links summary')?.textContent==='@ai のスレッド　1件'&&!document.querySelector('#detail .ai-links .ai-error')",'記録の読み直し');
await ev("document.querySelector('#detail .ai-links .ai-link button').click()");
await until("document.querySelector('.feature-status')?.textContent==='結んだスレッドが一覧にありません。ブラウザで確かめてください'",'消えたスレッド');
assert.equal(await text('.ai-read .feed-reader p'),'左の一覧からスレッドを選んでください。');

// 8. 結べない値は断る
const refuse=args=>ev("window.__TAURI__.core.invoke('ai_link',"+JSON.stringify({placeLabel:'',title:'',...args})+").then(()=>'saved',e=>String(e))");
assert.equal(await refuse({task:'old-3',thread:'57',place:'duet'}),'このタスクは @ai と結べません（番号のないタスクです）');
assert.equal(await refuse({task:A,thread:'5&x=1',place:'duet'}),'スレッドの番号を確認してください');
assert.equal(await refuse({task:A,thread:'57',place:'du et'}),'場所の名前を確認してください');
assert.deepEqual(Object.keys(saved()),[made]);
console.log('PASS @ai links: request-linked threads, tie/untie, task to thread, task from thread (reference only), unreadable record kept, missing thread, refusal');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

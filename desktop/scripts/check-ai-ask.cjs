// @ai：タスクから新しいスレッドで依頼する（改善の依頼 L15）の検証。
// 隔離した保存フォルダーと通信の代わりの応答（KAGARI_AI_FIXTURE）で動かし、実際の @ai には送らない。
// 送る本文は place・title・text だけ（thread なし）／読みを確かめたあとに直すと「送る」が消える／検査の結果が違うと送らない／
// 送れたらタスクに結びが1つ増える（2回で2つ）／断られたら説明が出て写しが残る・結びは増えない／読むだけの場所は選べない。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const A='a'.repeat(32),B='b'.repeat(32),linksFile=path.join(store,'ai-links.json'),sentFile=path.join(store,'ai-sent.jsonl');
const title='見積もりを"出す"',osLabel='os（KAGARI・SHIRANUI・Slack の Bot）';
const copy='req @Claude (ac.halt+fit th:th"見積もりを”出す”")',reading='Claude への依頼：見積もりを”出す”を終える。';
writeSpace(rootDir,project,[taskRow({project,title,state:1,id:A}),taskRow({project,title:'在庫を数える',state:0,id:B})]);
fs.writeFileSync(path.join(store,'ai-summary.json'),JSON.stringify({toMe:0,openProposals:0,toMeLatest:[],taskLinks:[]}));
fs.writeFileSync(path.join(store,'ai-threads.json'),JSON.stringify({places:[
 {code:'all',label:'全体',threads:0,level:'r',readers:['owner','claude_code'],readerLabels:['オーナー','Claude']},
 {code:'os',label:osLabel,threads:0,level:'rw',readers:['owner','claude_code','muse'],readerLabels:['オーナー','Claude','Muse']},
 {code:'duet',label:'Duet',threads:0,level:'rw',readers:['owner','duet'],readerLabels:['オーナー','Duet']}],threads:[]}));
const checked=(text='#1 '+copy,ja=reading)=>fs.writeFileSync(path.join(store,'ai-check.json'),JSON.stringify({ok:true,text,utterances:[{text,act:'req',ja,en:'x',warn:[]}],notes:[]}));
const posted=id=>fs.writeFileSync(path.join(store,'ai-post.json'),JSON.stringify({ok:true,message:{n:1,ja:reading},thread:{id,place:'os',placeLabel:osLabel,title},task:{id:'t-261214-0'+id,title:'依頼の題'},proposal:null}));
checked();posted(61);
const k=await launch(rootDir,19091);
try{
const {ev,text,texts,until}=k;
const sent=()=>fs.existsSync(sentFile)?fs.readFileSync(sentFile,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l)):[];
const posts=()=>sent().filter(s=>s.path==='messages');
const saved=()=>JSON.parse(fs.readFileSync(linksFile,'utf8'));
const box='#detail .ai-ask';
// 詳細は履歴を読んだあとで描き直すので、閉じていたら開き直して待つ
const opened=cond=>"(()=>{const f=document.querySelector('"+box+"');if(!f)return false;if(!f.open)f.open=true;return "+cond+"})()";
const press=label=>ev("[...document.querySelectorAll('"+box+" button')].find(b=>b.getAttribute('aria-label')==="+JSON.stringify(label)+").click()");
const has=label=>ev("[...document.querySelectorAll('"+box+" button')].some(b=>b.getAttribute('aria-label')==="+JSON.stringify(label)+")");
const choose=(label,value)=>ev("(()=>{const s=document.querySelector('"+box+" select[aria-label=\""+label+"\"]');s.value="+JSON.stringify(value)+";s.dispatchEvent(new Event('change'))})()");
const type=value=>ev("(()=>{const t=document.querySelector('"+box+" textarea');t.value="+JSON.stringify(value)+";t.dispatchEvent(new Event('input'))})()");
const area=()=>ev("document.querySelector('"+box+" textarea')?.value");
const status=()=>text('#status');
const ready=opened("!!document.querySelector('"+box+" textarea')");
async function openTask(name){
 await ev("(()=>{const i=document.querySelector('.global-find input');i.value="+JSON.stringify(name)+";i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))})()");
 await until("!!document.querySelector('.hit')",'検索結果');await ev("document.querySelector('.hit').click()");
 await until("document.querySelector('#detail .heading h2')?.textContent.includes("+JSON.stringify(name)+")&&!!document.querySelector('"+box+"')",'タスク');
}
async function checkCopy(){await press('読みを確かめる');await until("document.querySelector('"+box+" .ai-reading')?.textContent==="+JSON.stringify(reading)+"&&[...document.querySelectorAll('"+box+" button')].some(b=>b.getAttribute('aria-label')==='この読みで送る')",'読み')}

// 1. 書ける場所だけ・宛先はその場所を読めるエージェントだけ・題と写しの最初の型（" は ” に）
await openTask('見積もり');
await until(ready,'依頼の欄');
assert.deepEqual(await texts(box+' select[aria-label="依頼する場所"] option'),['# '+osLabel,'# Duet'],'読むだけの場所（# 全体）は選べない');
assert.deepEqual(await texts(box+' select[aria-label="宛先"] option'),['@Claude','@Muse']);
assert.equal(await ev("document.querySelector('"+box+" input[aria-label=\"スレッドの題\"]').value"),title);
assert.equal(await area(),copy);
assert.equal(await text(box+' .ai-place'),'読める人：オーナー・Claude・Muse');
// 宛先・場所を変えると、直していない写しは型が付き直す
await choose('宛先','Muse');await until(opened("document.querySelector('"+box+" textarea')?.value.startsWith('req @Muse ')"),'宛先の型');
await choose('依頼する場所','duet');await until(opened("document.querySelector('"+box+" textarea')?.value.startsWith('req @Duet ')"),'場所の型');
assert.deepEqual(await texts(box+' select[aria-label="宛先"] option'),['@Duet']);
await choose('依頼する場所','os');await until(opened("document.querySelector('"+box+" textarea')?.value.startsWith('req @Claude ')"),'場所を戻す');

// 2. 読みを確かめたあとに写しを直すと「送る」が消える。直した写しは、宛先を変えても型に戻さない
await checkCopy();
assert((await text(box+' .ai-effect')).startsWith('新しいスレッドができ、このタスクに結びます。依頼です。'));
await type(copy+' ');
assert.equal(await has('この読みで送る'),false,'直すと送れない');
await choose('宛先','Muse');await until(opened("!!document.querySelector('"+box+" select[aria-label=\"宛先\"]')"),'宛先');
assert.equal(await area(),copy+' ','直した写しは残す');
await choose('宛先','Claude');await type(copy);

// 3. 送る直前の検査が、見せた読みと違えば送らない
await checkCopy();
checked('#1 '+copy,'違う読み');
await press('この読みで送る');
await until("document.querySelector('#status')?.textContent==='検査の結果が、確かめたときと違います。もう一度「読みを確かめる」を押してください'",'検査のやり直し');
assert.equal(posts().length,0);assert(!fs.existsSync(linksFile),'送っていないので結ばない');
checked();

// 4. 送る：本文は place・title・text だけ。できたスレッドをこのタスクに結ぶ（番号・場所・題だけ）
await until(ready,'依頼の欄');await checkCopy();
await press('この読みで送る');
await until("(document.querySelector('#status')?.textContent||'').startsWith('送りました')",'送った');
assert.equal(await status(),'送りました（新しいスレッド 61 の #1）　依頼 t-261214-061 ができました');
assert.deepEqual(posts(),[{path:'messages',body:{place:'os',title,text:'#1 '+copy}}],'thread を付けない');
assert.deepEqual(saved(),{[A]:[{thread:'61',place:'os',placeLabel:osLabel,title}]});
await until("document.querySelector('#detail .ai-links summary')?.textContent==='@ai のスレッド　1件'",'タスクの側の結び');
const tsv=fs.readFileSync(path.join(store,'workspace.tsv'),'utf8');
assert(!tsv.includes('ac.halt')&&!tsv.includes('を終える')&&!fs.readFileSync(linksFile,'utf8').includes('ac.halt'),'発言の読み・写しを保存しない');

// 5. 同じタスクから2回目：結びは2つになる
posted(62);
await until(ready,'依頼の欄');
assert.equal(await area(),copy,'送ったあとは最初の型に戻る');
await checkCopy();await press('この読みで送る');
await until("document.querySelector('#detail .ai-links summary')?.textContent==='@ai のスレッド　2件'",'2つ目の結び');
assert.deepEqual(saved()[A].map(l=>l.thread),['61','62']);assert.equal(posts().length,2);

// 6. 断られたとき：@ai の説明をそのまま出し、写しを残す。結びは増えない
fs.writeFileSync(path.join(store,'ai-post.json'),JSON.stringify({error:'not_reader',message:'Muse は「# Duet」を読めないので、ここでは依頼できません（読める相手：オーナー・Duet）'}));
await until(ready,'依頼の欄');await type(copy+'　');checked('#1 '+copy+'　');await checkCopy();
await press('この読みで送る');
await until("document.querySelector('#status')?.textContent==='Muse は「# Duet」を読めないので、ここでは依頼できません（読める相手：オーナー・Duet）'",'断られた');
assert.equal(await area(),copy+'　','写しを残す');
assert.equal(saved()[A].length,2);assert.equal(posts().length,3);

// 7. 前の発言を指す ^n は新しいスレッドでは送らない（@ai に送ると空のスレッドだけが残るため）
checked('#1 say (ac.halt+fit th:^1)','見積もりを終えた。');await type('say (ac.halt+fit th:^1)');
await press('読みを確かめる');await until("document.querySelector('"+box+" .ai-reading')?.textContent==='見積もりを終えた。'",'読み（^n）');
await press('この読みで送る');
await until("document.querySelector('#status')?.textContent==='新しいスレッドには前の発言がないので、^n（前の発言を指す書き方）は使えません'",'^n');
assert.equal(posts().length,3);

// 7b. 返信の欄の文を添えて送ったら、返信の欄の文を消す。添えたあとに欄を書き換えていたら消さない
const reply=value=>ev("(()=>{const t=document.querySelector('.composer textarea');t.value="+JSON.stringify(value)+";t.dispatchEvent(new Event('input'))})()");
const replyText=()=>ev("document.querySelector('.composer textarea')?.value");
const viaReply=async words=>{
 await until("[...(document.querySelectorAll('.composer select')[0]?.options||[])].some(o=>o.value==='Muse')",'返信の欄');
 await reply(words);
 await ev("(()=>{const s=document.querySelectorAll('.composer select')[0];s.value='Muse';s.dispatchEvent(new Event('change'))})()");
 await ev("document.querySelector('.composer .bar button.primary').click()");
 const made='req @Muse (ac.halt+fit th:th"見積もりを”出す”" on:th"'+words+'")';
 await until(opened("document.querySelector('"+box+" textarea')?.value==="+JSON.stringify(made)),'添えた写し');
 checked('#1 '+made);await checkCopy();return made;
};
posted(63);let made=await viaReply('ここを見てください');
await reply('書き換えた文');await new Promise(r=>setTimeout(r,300));
await press('この読みで送る');
await until("(document.querySelector('#status')?.textContent||'').startsWith('送りました（新しいスレッド 63 ')",'送った（書き換えたあと）');
assert.equal(posts().length,4);assert.equal(posts()[3].body.text,'#1 '+made);
await until("document.querySelector('.composer textarea')?.value==='書き換えた文'",'書き換えた文は残る');
posted(64);made=await viaReply('色は青で');
await press('この読みで送る');
await until("(document.querySelector('#status')?.textContent||'').startsWith('送りました（新しいスレッド 64 ')",'送った（添えた文のまま）');
assert.equal(posts().length,5);assert.equal(posts()[4].body.text,'#1 '+made);
await until("document.querySelector('.composer textarea')?.value===''",'返信の欄の文が消える');
assert.equal(await replyText(),'');

// 8.結べないものには送らない（番号のないタスク・場所の名前・題・記録が読めない・結びが20）
const call=args=>ev("window.__TAURI__.core.invoke('ai_ask',"+JSON.stringify({task:B,place:'os',title:'題',text:copy,reading,...args})+").then(()=>'sent',e=>String(e))");
checked();
assert.equal(await call({task:'old-3'}),'このタスクは @ai と結べません（番号のないタスクです）');
assert.equal(await call({place:'os&thread=1'}),'場所の名前を確認してください');
assert.equal(await call({title:' '}),'スレッドの題を入れてください');
fs.writeFileSync(linksFile,'{broken');
assert.equal(await call({}),'@ai との結びの記録（ai-links.json）を読み取れません');
assert.equal(fs.readFileSync(linksFile,'utf8'),'{broken');
fs.writeFileSync(linksFile,JSON.stringify({[B]:Array.from({length:20},(_,i)=>({thread:String(i+1),place:'os'}))}));
assert.equal(await call({}),'1つのタスクに結べるスレッドは20までです');
assert.equal(posts().length,5,'どれも送っていない');
assert.equal(await ev("window.__TAURI__.core.invoke('ai_template',{to:'Owner',title:'x'}).then(v=>v,e=>String(e))"),'宛先を選んでください');
console.log('PASS @ai ask: writable places and readers only, template, edit hides send, recheck, new thread body, linked once per send, refusal keeps copy, ^n refused, unlinkable refused');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

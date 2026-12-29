// @ai：タスクから新しいスレッドで依頼する（改善の依頼 L15）の検証。
// 隔離した保存フォルダーと通信の代わりの応答（KAGARI_AI_FIXTURE）で動かし、実際の @ai には送らない。
// 送る本文は place・title・text と照合の値だけ（thread なし。照合の値は、同じ本文を検査して返った物）／読みを確かめたあとに直すと「送る」が消える／検査の結果が違うと送らない／
// 送れたらタスクに結びが1つ増える（2回で2つ）／断られたら説明が出て写しが残る・結びは増えない／読むだけの場所は選べない。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const A='a'.repeat(32),B='b'.repeat(32),linksFile=path.join(store,'ai-links.json'),sentFile=path.join(store,'ai-sent.jsonl');
const title='見積もりを"出す"',osLabel='os（KAGARI・SHIRANUI・Slack の Bot）';
const copy='req @Claude (ac.halt+fit th:th.take"見積もりを”出す”")',reading='Claude への依頼：タスク 見積もりを”出す”を終える。';
writeSpace(rootDir,project,[taskRow({project,title,state:1,id:A}),taskRow({project,title:'在庫を数える',state:0,id:B})]);
fs.writeFileSync(path.join(store,'ai-summary.json'),JSON.stringify({toMe:0,unread:0,openProposals:0,toMeLatest:[],taskLinks:[]}));
fs.writeFileSync(path.join(store,'ai-threads.json'),JSON.stringify({places:[
 {code:'all',label:'全体',threads:0,level:'r',readers:['owner','claude_code'],readerLabels:['オーナー','Claude']},
 {code:'os',label:osLabel,threads:0,level:'rw',readers:['owner','claude_code','muse'],readerLabels:['オーナー','Claude','Muse']},
 {code:'duet',label:'Duet',threads:0,level:'rw',readers:['owner','duet'],readerLabels:['オーナー','Duet']}],threads:[]}));
const checked=(text='#1 '+copy,ja=reading)=>fs.writeFileSync(path.join(store,'ai-check.json'),JSON.stringify({ok:true,text,utterances:[{text,act:'req',ja,en:'x',warn:[]}],notes:[],digest:'pv1-ask',effectsKey:'ef2-ask'}));
const posted=id=>fs.writeFileSync(path.join(store,'ai-post.json'),JSON.stringify({ok:true,message:{n:1,ja:reading},thread:{id,place:'os',placeLabel:osLabel,title},task:{id:'t-261214-0'+id,title:'依頼の題'},proposal:null}));
checked();posted(61);
const k=await launch(rootDir,19091);
try{
const {ev,text,texts,until}=k;
const sent=()=>fs.existsSync(sentFile)?fs.readFileSync(sentFile,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l)):[];
// 送信ID（sendId）は送信ごとに違うので、形を確かめてから外して比べる
const mails=()=>sent().filter(s=>s.path==='messages');
// 送る前に、同じ本文（場所・題・写し・画像）を検査し、返った照合の値を付けている（progress の公開 Issue #129）
const posts=()=>{const all=sent();return all.flatMap((s,i)=>{if(s.path!=='messages')return [];const {sendId,expect,expectEffects,...body}=s.body;assert(/^[0-9a-f]{32}$/.test(sendId),'送信ID');assert.deepEqual([expect,expectEffects],['pv1-ask','ef2-ask'],'照合の値');assert.deepEqual(all.slice(0,i).findLast(x=>x.path==='check').body,body,'検査した本文と同じ');return [{path:s.path,body}]})};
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
 const made='req @Muse (ac.halt+fit th:th.take"見積もりを”出す”" on:txt"'+words+'")';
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

// 7c. 返信の欄の画像を依頼に付ける：先に1枚ずつ上げ、発言の images に番号を入れる。大きい画像は縮める（JPEG）。送れたら返信の欄の文と画像を消す
const tiny=n=>"await new Promise(r=>{const c=document.createElement('canvas');c.width=c.height=8;const g=c.getContext('2d');g.fillStyle='rgb("+n+",0,0)';g.fillRect(0,0,8,8);c.toBlob(b=>r(new File([b],'s"+n+".png',{type:'image/png'})),'image/png')})";
const big="await new Promise(r=>{const c=document.createElement('canvas');c.width=c.height=1100;const g=c.getContext('2d'),d=g.createImageData(1100,1100);for(let i=0;i<d.data.length;i++)d.data[i]=i%4===3?255:Math.random()*256;g.putImageData(d,0,0);c.toBlob(b=>r(new File([b],'big.png',{type:'image/png'})),'image/png')})";
const drop=async(files,count)=>{
 await until("(()=>{const t=document.querySelector('.composer textarea');return !!t&&!t.disabled})()",'返信の欄（画像の前）');
 await ev("(async()=>{const dt=new DataTransfer();for(const f of ["+files.join(',')+"])dt.items.add(f);document.querySelector('.composer').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))})()");
 await until("document.querySelectorAll('.composer .thumbnails img').length==="+count,'返信の欄の画像 '+count+'枚');
};
const uploads=()=>sent().filter(s=>s.path==='images');
const images=list=>fs.writeFileSync(path.join(store,'ai-image.json'),JSON.stringify(list));
const pics=()=>ev("document.querySelectorAll('"+box+" .ai-pics img').length");
images([{ok:true,id:71,type:'image/png',bytes:1},{ok:true,id:72,type:'image/jpeg',bytes:1}]);
await drop([tiny(10),big],2);
assert(await ev("document.querySelectorAll('.composer .thumbnails img')[1].src.length")>1400000,'2枚目は 1MB より大きい');
posted(65);made=await viaReply('この画面です');
assert.equal(await pics(),2);
assert((await text(box+' .ai-pics-note')).includes('返信の欄の画像 2枚を、依頼に付けます（3枚まで・1枚 1MB まで）。大きい 1枚は、送るときに縮めます。'));
assert((await text(box+' .ai-effect')).includes('画像 2枚を付けます。'));
await press('この読みで送る');
await until("(document.querySelector('#status')?.textContent||'').startsWith('送りました（新しいスレッド 65 ')",'送った（画像つき）');
assert((await status()).includes('　画像 2枚を付けました'));
assert.equal(uploads().length,2);
assert.equal(uploads()[0].type,'image/png');assert(uploads()[0].bytes<2000);
assert.equal(uploads()[1].type,'image/jpeg','大きい画像は JPEG に縮める');assert(uploads()[1].bytes>10000&&uploads()[1].bytes<=1048576,'1MB に収まる');
assert.equal(posts().length,6);assert.deepEqual(posts()[5].body,{place:'os',title,text:'#1 '+made,images:[71,72]});
await until("document.querySelector('.composer textarea')?.value===''&&document.querySelectorAll('.composer .thumbnails img').length===0",'返信の欄の文と画像が消える');
assert(!fs.readFileSync(sentFile,'utf8').includes('base64')&&!fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').includes('data:image'),'画像の中身は記録に書かない');

// 7d. 2枚目が断られたら、1枚目を消して、依頼は送らない。返信の欄の画像は残る
images([{},{},{ok:true,id:81},{error:'too_large',message:'画像は1枚 1MB（1048576 バイト）までです。小さくしてから送ってください'}]);
await drop([tiny(20),tiny(30)],2);
posted(66);made=await viaReply('二枚目が断られる');
await press('この読みで送る');
await until("document.querySelector('#status')?.textContent==='2枚目の画像を送れなかったので、依頼は送っていません：画像は1枚 1MB（1048576 バイト）までです。小さくしてから送ってください'",'画像が断られた');
assert.equal(posts().length,6,'依頼は送っていない');assert.equal(uploads().length,4);
assert.deepEqual(sent().filter(s=>s.method==='delete'),[{path:'images/81',method:'delete'}],'上げた分を消す');
assert.equal(await ev("document.querySelectorAll('.composer .thumbnails img').length"),2);

// 7e. 4枚は送らない。外すと送れる。付けなかった画像は返信の欄に残る
await drop([tiny(40),tiny(50)],4);
made=await viaReply('四枚ある');
assert.equal(await pics(),4);
assert.equal(await text(box+' .ai-pics-over'),'付けられる画像は 3枚までです。× で外してください（外しても、返信の欄の画像は消えません）');
await press('この読みで送る');
await until("document.querySelector('#status')?.textContent==='付けられる画像は 3枚までです。外してから送ってください'",'4枚');
assert.equal(uploads().length,4,'1枚も上げていない');
await press('s20.png を外す');
await until("document.querySelectorAll('"+box+" .ai-pics img').length===3&&!document.querySelector('"+box+" .ai-pics-over')",'3枚に減らす');
images([{},{},{},{},{ok:true,id:91},{ok:true,id:92},{ok:true,id:93}]);
await until("[...document.querySelectorAll('"+box+" button')].some(b=>b.getAttribute('aria-label')==='この読みで送る')",'読みは残る');
await press('この読みで送る');
await until("(document.querySelector('#status')?.textContent||'').startsWith('送りました（新しいスレッド 66 ')",'送った（3枚）');
assert.deepEqual(posts()[6].body.images,[91,92,93]);assert.equal(posts().length,7);
await until("document.querySelectorAll('.composer .thumbnails img').length===1&&document.querySelector('.composer .thumbnails img').alt==='s20.png'",'付けなかった画像は残る');
// 画像の決まり（処理の側）：合わない画像が1枚でもあれば、検査にも進まず何も送らない
const before=sent().length;
const ask=pictures=>ev("window.__TAURI__.core.invoke('ai_ask',"+JSON.stringify({task:A,place:'os',title:'題',text:copy,reading,pictures})+").then(()=>'sent',e=>String(e))");
assert.equal(await ask([{data:Buffer.from('<svg xmlns="x"/>').toString('base64')}]),'1枚目の画像は PNG・JPEG・GIF・WebP のどれでもありません');
assert.equal(await ask(Array(4).fill({data:'iVBORw0KGgo='})),'依頼に付けられる画像は3枚までです。外してから送ってください');
assert.equal(sent().length,before);

// 7f. 送れたか分からないとき：自分では送り直さず番号で引く。人が送り直すと、同じ番号・同じ画像で送る（画像は上げ直さない）
{
 const m0=mails().length,u0=uploads().length,png=[{data:'iVBORw0KGgo='}],postFile=path.join(store,'ai-post.json'),links0=saved()[A].length;
 checked();images([{ok:true,id:95}]);fs.rmSync(postFile);
 assert.equal(await ask(png),'送れたか分かりません。「スレッドを更新」で確かめてから、送り直してください');
 assert.deepEqual([mails().length-m0,uploads().length-u0,sent().at(-1).path],[1,1,'sends']);
 images([{ok:true,id:96}]);
 // 番号で引いて保存済みと分かれば、送れたことにして結ぶ
 fs.writeFileSync(path.join(store,'ai-sends.json'),JSON.stringify({ok:true,message:{n:1},thread:{id:67,place:'os',placeLabel:osLabel,title:'題'},task:null,proposal:null}));
 assert.equal(await ask(png),'sent');
 assert.deepEqual([mails().length-m0,uploads().length-u0],[2,1],'画像は上げ直さない');
 const [a,b]=mails().slice(-2).map(m=>m.body);
 assert.deepEqual(b,a,'同じ番号・同じ中身');assert.deepEqual(b.images,[95]);
 assert.deepEqual([saved()[A].length,saved()[A].at(-1).thread],[links0+1,'67']);
 fs.rmSync(path.join(store,'ai-sends.json'));posted(68);
}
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
assert.equal(posts().length,9,'どれも送っていない');
assert.equal(await ev("window.__TAURI__.core.invoke('ai_template',{to:'Owner',title:'x'}).then(v=>v,e=>String(e))"),'宛先を選んでください');
console.log('PASS @ai ask: writable places and readers only, template, edit hides send, recheck, new thread body, linked once per send, refusal keeps copy, ^n refused, unlinkable refused');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

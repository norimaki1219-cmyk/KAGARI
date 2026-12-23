// 返信の欄の並びと「再送」の検証。隔離した保存フォルダーと架空の履歴を使い、送り先は検証用の codex.cmd（実際の AI は動かさない）。
// 並び：画像は左端、依頼先・モデル・エフォート・下書きを保存・再送・送信は右に詰める。「送信」はいつも右端で、使えない再送は出さない（2026-12-23）。狭い幅でもはみ出さない。
// 再送：失敗した直前の依頼を同じ文・同じ画像で送り直す。書きかけの返信は残す。回答あり・依頼前は押せない。画像が読めなければ送らない。
const {launch,taskRow,writeSpace,writeRun,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),shots=process.argv[3],project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const id=c=>c.repeat(32),[A,B,C,D]=['a','b','c','d'].map(id);
const row=(v,run)=>{const r=taskRow({project,...v}).split('\t');r[19]=run||'';return r.join('\t')};
writeSpace(rootDir,project,[
 row({title:'失敗した作業',state:1,id:A,history:'100-01'},'100-01/01797200000000000000-00'),
 row({title:'回答のある作業',state:2,id:B,history:'200-01'},'200-01/01797100000000000000-00'),
 row({title:'依頼前の作業',state:0,id:C}),
 row({title:'画像のない作業',state:1,id:D,history:'400-01'},'400-01/01797000000000000000-00')]);
const dir=(folder,stamp)=>path.join(store,'history',folder,stamp);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFz8AAAAASUVORK5CYII=','base64');
const ask='架空の依頼\n\n二段目の文',sent=ask+'\n\n![添付画像 1](images/0001.png)\n\n![添付画像 2](images/0002.png)';
writeRun(rootDir,'100-01','01797200000000000000-00',{request:sent});
fs.mkdirSync(path.join(dir('100-01','01797200000000000000-00'),'images'));
for(const n of ['0001.png','0002.png'])fs.writeFileSync(path.join(dir('100-01','01797200000000000000-00'),'images',n),png);
fs.writeFileSync(path.join(dir('100-01','01797200000000000000-00'),'error.txt'),'架空のエラー');
writeRun(rootDir,'200-01','01797100000000000000-00',{request:'架空の依頼',reply:'架空の回答'});
writeRun(rootDir,'400-01','01797000000000000000-00',{request:sent});
fs.writeFileSync(path.join(dir('400-01','01797000000000000000-00'),'error.txt'),'架空のエラー');
const k=await launch(rootDir,19099);
try{
const {ev,cdp,text,until,click,wait}=k,q=s=>JSON.stringify(s);
const shot=async name=>{if(shots){const r=await cdp('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,name+'.png'),Buffer.from(r.data,'base64'))}};
const size=(width,height)=>cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
const again=()=>ev("(()=>{const b=document.querySelector('.composer .resend');return [b.disabled,b.title]})()");
async function open(key,title){
 await ev("document.querySelector('.task[data-key="+q(key)+"]').click()");
 await until("document.querySelector('#detail h2')?.textContent.includes("+q(title)+")&&document.querySelectorAll('.composer select')[0]?.options.length>0&&!document.querySelector('.composer textarea').disabled",title+'の返信の欄');
}
// 見えている部品の並び（左から）と、となりとの間隔・枠からのはみ出し
const layout=()=>ev(`(()=>{const c=document.querySelector('.composer'),box=c.getBoundingClientRect();
 const items=[c.querySelector('.bar label'),...c.querySelectorAll('.send-row>*')].filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return {name:e.getAttribute('aria-label')||e.textContent.trim().slice(0,6),l:r.left,r:r.right,t:r.top,b:r.bottom}});
 return {left:box.left,right:box.right,items}})()`);
const names=v=>v.items.map(i=>i.name);
function inside(v,what){
 assert(Math.abs(v.items[0].l-v.left)<2,what+'：画像は左端');
 for(const i of v.items)assert(i.l>=v.left-1&&i.r<=v.right+1,what+'：はみ出し '+i.name);
 v.items.forEach((a,n)=>v.items.slice(n+1).forEach(b=>assert(a.r<=b.l+.5||b.r<=a.l+.5||a.b<=b.t+.5||b.b<=a.t+.5,what+'：重なり '+a.name+'・'+b.name)));
}
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
await until("document.querySelectorAll('.task .run-badge').length===3",'一覧');

// 1. 依頼前：並びと間隔。再送は押せない
await size(1600,900);await open(C,'依頼前の作業');
await until("document.querySelector('.composer .resend').title==='送った依頼がありません'",'依頼前の再送');
let v=await layout();
assert.deepEqual(names(v),['画像','依頼先の AI','モデル','エフォート','下書きを保存','返信を送信']);
inside(v,'広い幅');
for(let i=2;i<v.items.length;i++){const gap=v.items[i].l-v.items[i-1].r;assert(gap>=0&&gap<=4.5,'間隔 '+v.items[i].name+' '+gap)}
assert(Math.abs(v.items.at(-1).r-v.right)<2,'右の組は右端にそろう');
assert.equal((await again())[0],true);await shot('wide');
await size(1280,800);await wait(200);v=await layout();inside(v,'ふつうの幅');const mid=i=>(i.t+i.b)/2;assert(v.items.slice(1).every(i=>Math.abs(mid(i)-mid(v.items[1]))<2),'ふつうの幅は1行');await shot('normal');
await size(760,700);await wait(200);inside(await layout(),'狭い幅');await shot('narrow');
await size(1280,800);

// 2. 回答のある依頼は再送できない
await open(B,'回答のある作業');await until("document.querySelector('.composer .resend').title==='直前の依頼には回答が届いています'",'回答ありの再送');
assert.equal((await again())[0],true);

// 3. 画像が読めないときは、何も送らず、理由を出す
await open(D,'画像のない作業');await until("!document.querySelector('.composer .resend').disabled",'画像のない作業の再送');
await ev("document.querySelector('.composer .resend').click()");
await until("document.querySelector('.composer small[role=status]').textContent.startsWith('直前の依頼の画像を読めないので、再送していません')",'画像が読めない理由');
assert.deepEqual(fs.readdirSync(path.join(store,'history/400-01')),['01797000000000000000-00']);assert(!fs.existsSync(path.join(rootDir,'local/calls')));
assert.equal((await again())[0],false);

// 4. 失敗した依頼を再送する：同じ文・同じ画像で1回だけ（続けて押しても二重に送らない）。書きかけの返信は残る
await open(A,'失敗した作業');
await ev("(()=>{const t=document.querySelector('.composer textarea');t.value='書きかけの返信';t.dispatchEvent(new Event('input'));const s=document.querySelectorAll('.composer select')[2];s.value='high';s.dispatchEvent(new Event('change'))})()");
await until("!document.querySelector('.composer .resend').disabled",'失敗した作業の再送');await wait(200);
assert.deepEqual(names(await layout()).slice(-2),['直前の依頼を再送','返信を送信'],'再送が出ても送信は右端');await shot('failed');
await ev("(()=>{const b=document.querySelector('.composer .resend');b.click();b.click()})()");
const calls=path.join(rootDir,'local/calls');
for(let i=0;i<150&&!fs.existsSync(calls);i++)await wait(200);
assert(fs.existsSync(calls),'送っていない：'+await text('.composer small'));
const runs=fs.readdirSync(path.join(store,'history/100-01')).sort();assert.equal(runs.length,2);
const made=dir('100-01',runs[1]);
assert.equal(fs.readFileSync(path.join(made,'request.md'),'utf8'),sent);
for(const n of ['0001.png','0002.png'])assert(fs.readFileSync(path.join(made,'images',n)).equals(png));
const task=fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split(/\r?\n/).find(l=>l.startsWith('T\t')&&l.includes(A)).split('\t');
assert.equal(task[15],'high');assert.equal(task[19],'100-01/'+runs[1]);
await until("document.querySelector('.composer textarea')?.value==='書きかけの返信'&&!document.querySelector('.composer textarea').disabled",'書きかけの返信');
// 回答が届くと、再送は押せなくなる（読み直しを待つ）
for(let i=0;i<300&&(await again())[1]!=='直前の依頼には回答が届いています';i++)await wait(100);
assert.deepEqual(await again(),[true,'直前の依頼には回答が届いています']);
assert.equal(fs.readFileSync(calls,'utf8').trim(),'fixture');assert.equal(fs.readdirSync(path.join(store,'history/100-01')).length,2);
console.log('PASS resend: image at the left edge, agent/model/effort/send/resend/draft packed at the right, no overflow when narrow, same text and images sent once, typed reply kept, refused for answered/unsent/missing images');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
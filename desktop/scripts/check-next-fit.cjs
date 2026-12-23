// 次にすることの候補が5つとも見えるかの検証（上下に分けた表示で2つほどしか見えなかった。2026-12-16）。
// 隔離した保存フォルダーと架空の回答を使う。実際の AI は起動しない。
// 窓の高さ 800・640 の上下分割、左右分割（狭い欄では題を折り返す）で、候補の5行と、開いている候補の中身の「送る」ボタンが、欄の見えている範囲に収まる
// （開いたときに、詳細の欄を広げ、足りなければ候補まで送る）。
// 候補の中身（2026-12-17）：左右に分けず、見せている候補の行のすぐ下に開く。ほかの案を選ぶと、その行の下に移り、前の行の下からは消える。
// 候補は1行ずつ。関連図は 25% より小さくしない。合わせた高さは覚えない（候補のないタスクでは元の割合）。境界を人が動かしたら、その高さを残す。
const {launch,taskRow,writeSpace,writeRun,assert,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project');
const C='c'.repeat(32),E='e'.repeat(32);
writeSpace(rootDir,project,[
 taskRow({project,title:'回答のある作業',state:2,id:C,history:'300-01'}),
 taskRow({project,title:'依頼前の作業',state:0,id:E})]);
const reply=['| 項目 | 結果 |','|---|---|','| 画面の直し | 済み |','','画面の並べ方を直しました。','',
 '## 次の候補',
 '1. 【最優先】利用者｜新しい版で見え方を確かめる — 再起動して、上下に分けた表示で候補が5つとも見えるかを見ます。いちばん確かな確認です。',
 '2. 【高】AI｜検証を全部回す — 画面の検証をまとめて回し、ほかの表示が崩れていないことを確かめます。',
 '3. 【高】AI｜PR を出してマージする — 変更を main に入れて、ふだんの EXE と揃えます。',
 '4. 【中】AI｜小さい窓でも測る — 高さの低い窓で、候補と返信の欄の両方が見えるかを測ります。',
 '5. 【低】利用者｜境界を好みの高さに動かす — 動かした高さはそのまま残るので、見やすい位置に合わせられます。'].join('\n');
writeRun(rootDir,'300-01','20261216-070000',{request:'架空の依頼',reply});
const k=await launch(rootDir,Number(process.env.KAGARI_PORT||19097));
try{
const {ev,cdp,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const size=async(width,height)=>{await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await wait(300)};
const open=async key=>{await ev("document.querySelector('.task[data-key="+q(key)+"]').click()");await wait(200)};
const now=()=>ev("Number(document.querySelector('.pane-divider')?.getAttribute('aria-valuenow'))");
const shot=async name=>{if(!process.env.KAGARI_SHOT)return;const {data}=await cdp('Page.captureScreenshot',{format:'png'});require('node:fs').writeFileSync(path.join(process.env.KAGARI_SHOT,name+'.png'),Buffer.from(data,'base64'))};
// 窓・スクロールする欄の見えている範囲から少しでも出ている物：候補の行（1〜5）と、中身の欄の「送る」ボタン（'送る'）
const hidden=()=>ev(`(()=>{const out=[];const seen=e=>{const r=e.getBoundingClientRect();let ok=r.top>=0&&r.bottom<=innerHeight+.5&&r.height>0;
 for(let p=e.parentElement;p&&ok;p=p.parentElement){const s=getComputedStyle(p);if(!/auto|scroll|hidden|clip/.test(s.overflowY))continue;const b=p.getBoundingClientRect(),top=b.top+p.clientTop,bottom=top+p.clientHeight;if(r.top<top-.5||r.bottom>bottom+.5)ok=false}
 return ok};
 [...document.querySelectorAll('.next-choice')].forEach((b,i)=>{if(!seen(b))out.push(i+1)});
 const sends=[...document.querySelectorAll('.choice-card .card-actions button')];if(!sends.length||!sends.every(seen))out.push('送る');return out})()`);
const measure=()=>ev(`(()=>{const d=document.querySelector('#task-diagram').getBoundingClientRect(),r=document.querySelector('#task-inspector'),b=document.querySelector('.pane-divider').getBoundingClientRect();return {diagram:d.height,reader:r.getBoundingClientRect().height,bar:b.height,scroll:r.scrollTop,body:document.querySelector('.details').getBoundingClientRect().height,card:document.querySelector('.choice-card')?.getBoundingClientRect().height}})()`);
const choices=async what=>{await until("document.querySelectorAll('.next-choice').length===4",what+'：回答から読んだ候補が4つ（KAGARI の操作は下の1行）');await wait(400)};
const allShown=async what=>{
 const h=await hidden(),m=await measure();
 assert.deepEqual(h,[],what+'：見えていない候補・送るボタン '+JSON.stringify({hidden:h,...m}));
 const span=m.diagram+m.reader;
 assert(m.diagram>=span*.25-1,what+'：関連図は 25% より小さくしない '+JSON.stringify(m));
 return m;
};
// 中身の欄：[開いている行の番号（0 から）, 中身の欄の数, 開いている行の数, 説明, 送るボタン]
const cardAt=()=>ev(`(()=>{const c=document.querySelector('.choice-card'),rows=[...document.querySelectorAll('.next-choices > li')];
 return [rows.findIndex(li=>li.contains(c)),document.querySelectorAll('.choice-card').length,document.querySelectorAll('.next-choices > li.open').length,c?.querySelector('.card-detail')?.textContent||'',c?.querySelector('.card-actions button')?.getAttribute('aria-label')||'']})()`);
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
await until("document.querySelectorAll('.tasklist .task').length===2",'一覧');

// 1. 上下分割・窓 1280×800：候補を出すと、5つとも見え、いちばん上の候補の行の下に中身が開いて送るボタンまで見える
await size(1280,800);await open(C);await choices('1280×800');
await shot('next-1280x800');
const big=await allShown('1280×800');
const rows=await ev("[...document.querySelectorAll('.next-choice')].map(b=>Math.round(b.getBoundingClientRect().height))");
// だれの番かの札（色付き）と、急がない追加の案の「任意」（2026-12-23）
assert.deepEqual(await ev("(()=>{const b=document.querySelector('.next-badge');return [b.textContent,b.dataset.tone]})()"),['あなたが選ぶ番','rest']);
assert.deepEqual(await ev("[...document.querySelectorAll('.next-choice')].map(b=>b.querySelector('.choice-rank').textContent)"),['任意','任意','任意','任意']);
// KAGARI の操作は、いつも同じ順で下の1行（2026-12-23）
assert.deepEqual(await ev("[...document.querySelectorAll('.next-step>.actions button')].map(b=>b.getAttribute('aria-label'))"),['成果をチェックする','完了にする','今の状態を聞く']);
assert(rows.slice(1).every(h=>h<=36),'候補の行が高すぎる '+JSON.stringify(rows));
assert(await ev("[...document.querySelectorAll('.next-choice')].every(b=>b.title.startsWith(b.querySelector('strong').textContent))"),'候補の題の全文はツールチップで読める');
assert.deepEqual(await cardAt(),[0,1,1,'いちばん確かな確認です。','済んだと送る'],'1280×800：中身はいちばん上の行の下');
assert(await ev("(()=>{const c=document.querySelector('.choice-card').getBoundingClientRect(),l=document.querySelector('.next-choices').getBoundingClientRect();return c.right<=l.right+1&&c.left>=l.left-1})()"),'左右に分けない（中身は候補の欄の中）');
assert(await ev("document.querySelector('.full-reply').open"),'回答全文は初めから開く');
// 重ねただけでは替えない。ほかの案を選ぶと、その行の下に移り、前の行の下からは消える。送るボタンまで見える
await ev("document.querySelectorAll('.next-choice')[1].dispatchEvent(new MouseEvent('mouseenter'))");
assert.equal((await cardAt())[0],0,'重ねただけでは中身を替えない');
await ev("document.querySelectorAll('.next-choice')[2].click()");
for(let i=0;i<30&&(await cardAt())[0]!==2;i++)await wait(100);
assert.deepEqual(await cardAt(),[2,1,1,'','AI に頼む'],'選んだ案の下に移る');
await wait(300);await shot('next-1280x800-picked');
assert.deepEqual((await hidden()).filter(v=>v==='送る'),[],'選んだ案でも送るボタンが見える');
// あなたがする作業（2026-12-19）：行を押しただけでは文を入れず、前に入れた候補の文も外す。「済んだ」「まだ」を選んで初めて、その文を送る（送る所だけ差し替えて確かめる）
const box=()=>ev("document.querySelector('.composer textarea').value"),untilBox=async(test,what)=>{for(let i=0;i<30&&!test(await box());i++)await wait(100);assert(test(await box()),what+' '+await box())};
await untilBox(v=>v.startsWith('次の作業を進めてください。'),'AI に頼む候補の文');
await ev("document.querySelectorAll('.next-choice')[0].click()");for(let i=0;i<30&&(await cardAt())[0]!==0;i++)await wait(100);
assert.equal(await box(),'','行を押しただけでは文を入れない');
assert.deepEqual(await ev("[...document.querySelectorAll('.choice-card .card-actions button')].map(b=>[b.getAttribute('aria-label'),b.classList.contains('primary')])"),[['済んだと送る',false],['やり方を聞く',false],['結果を書く',false]],'どちらも初めから選んだ形にしない');
await wait(300);await shot('next-1280x800-you');
await ev("(()=>{const f=document.querySelector('.composer');window.__sent=[];f.send=async()=>{window.__sent.push(f.querySelector('textarea').value);return true}})()");
const sent=async n=>{for(let i=0;i<30&&await ev('window.__sent.length')<n;i++)await wait(100);return ev('window.__sent')};
await click('やり方を聞く');let out=await sent(1);assert.equal(out.length,1);assert(out[0].startsWith('次のことは、まだ済んでいません。')&&!out[0].includes('済ませました'),out[0]);
await click('結果を書く');await untilBox(v=>v.endsWith('結果・答え：'),'結果・答えの文');assert.equal((await ev('window.__sent')).length,1,'結果・答えは、書いてから送る');
await click('済んだと送る');out=await sent(2);assert.equal(out.length,2);assert(out[1].startsWith('次のことを済ませました。')&&!out[1].includes('まだ済んでいません')&&!out[1].includes('結果・答え：'),out[1]);
await ev("document.querySelectorAll('.next-choice')[0].click()");await untilBox(v=>v==='','選び直すと外れる');

// 2. 窓 1280×640：関連図を縮める（25% まで）。詳細の欄が 216px しかなく、5行と中身の欄は同時に収まらないので、
//    いちばん上の行と、その下に開いた中身の「送る」ボタンが見えることを確かめる（残りの行は欄をスクロールすると見える）
await size(1280,640);await open(E);await open(C);await choices('1280×640');
const small=await measure(),lowHidden=await hidden();
assert(!lowHidden.includes(1)&&!lowHidden.includes('送る'),'1280×640：いちばん上の行と送るボタンは見える '+JSON.stringify({hidden:lowHidden,...small}));
assert(small.diagram>=(small.diagram+small.reader)*.25-1,'1280×640：関連図は 25% より小さくしない');
assert(await now()<50,'低い窓では関連図の側を縮めて合わせる '+await now()+' '+JSON.stringify(small));
await shot('next-1280x640');

// 3. 合わせた高さは覚えない：候補のないタスクを開くと元の割合（50）
await open(E);await until("!!document.querySelector('.pane-divider')",'候補のないタスクの境界');
assert.equal(await now(),50,'候補のないタスクは元の割合');

// 4. 境界を人が動かしたら（キー）、今見えている割合から動き、その割合を残す。候補に合わせて広げ直さない
await open(C);await choices('動かす前');
const fitted=await now();
await ev("document.querySelector('.pane-divider').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))");
assert.equal(await now(),fitted+5,'キーは今見えている割合から動く（覚えている 50 からではない）');
await open(E);assert.equal(await now(),fitted+5,'動かした割合を覚える');
await open(C);await choices('動かしたあと');
assert.equal(await now(),fitted+5,'人が動かしたあとは候補に合わせて変えない');

// 5. 左右分割・窓 1280×800：中身は同じく行の下。右の欄は幅が狭く（題が2行になる）、5行と中身の欄は同時に収まらないので、
//    いちばん上の行と送るボタンが見えることを確かめる（残りの行は欄をスクロールすると見える）
await size(1280,800);await click('左右分割');await wait(300);await open(E);await open(C);await choices('左右分割');
await shot('next-side');
const side=await measure(),sideHidden=await hidden();
// 5行が入りきらないときは、だれの番かの札を見える所に残す（2026-12-23）
assert(await ev("(()=>{const b=document.querySelector('.next-badge').getBoundingClientRect(),r=document.querySelector('#task-inspector').getBoundingClientRect();return b.top>=r.top&&b.bottom<=r.bottom})()"),'左右分割：だれの番かの札が見える');
assert(!sideHidden.includes(1)&&!sideHidden.includes('送る'),'左右分割：いちばん上の行と送るボタンは見える '+JSON.stringify({hidden:sideHidden,...side}));
const cut=await ev("[...document.querySelectorAll('.next-choices strong')].filter(s=>s.scrollWidth>s.clientWidth+1||s.getBoundingClientRect().width<40).map(s=>s.textContent)");
assert.deepEqual(cut,[],'狭い欄でも題は切らずに見せる');
assert.deepEqual((await cardAt()).slice(0,3),[0,1,1],'左右分割：中身はいちばん上の行の下');
// 回答全文を閉じたら、ほかのタスクを開いて戻っても閉じたまま
await ev("document.querySelector('.full-reply').open=false");await wait(200);await open(E);await open(C);await choices('閉じたあと');
assert.equal(await ev("document.querySelector('.full-reply').open"),false,'閉じた回答全文は閉じたまま');
console.log('次にすることの候補の見え方：PASS',JSON.stringify({big:Math.round(big.diagram)+'/'+Math.round(big.reader),small:Math.round(small.diagram)+'/'+Math.round(small.reader),smallHidden:lowHidden,side:Math.round(side.reader),sideHidden,card:Math.round(big.card),rows}));
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});

// 次にすることの候補が5つとも見えるかの検証（上下に分けた表示で2つほどしか見えなかった。2026-12-16）。
// 隔離した保存フォルダーと架空の回答を使う。実際の AI は起動しない。
// 窓の高さ 800・640 の上下分割、左右分割（狭い欄では題を折り返す）で、候補の5行がどれも欄の見えている範囲に収まる（開いたときに、詳細の欄を広げ、足りなければ候補まで送る）。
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
const k=await launch(rootDir,19097);
try{
const {ev,cdp,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const size=async(width,height)=>{await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await wait(300)};
const open=async key=>{await ev("document.querySelector('.task[data-key="+q(key)+"]').click()");await wait(200)};
const now=()=>ev("Number(document.querySelector('.pane-divider')?.getAttribute('aria-valuenow'))");
// 候補の行のうち、窓・スクロールする欄の見えている範囲から少しでも出ている物の番号
const hidden=()=>ev(`(()=>{const out=[];[...document.querySelectorAll('.next-choices li')].forEach((li,i)=>{const r=li.getBoundingClientRect();let ok=r.top>=0&&r.bottom<=innerHeight+.5&&r.height>0;
 for(let e=li.parentElement;e&&ok;e=e.parentElement){const s=getComputedStyle(e);if(!/auto|scroll|hidden|clip/.test(s.overflowY))continue;const b=e.getBoundingClientRect(),top=b.top+e.clientTop,bottom=top+e.clientHeight;if(r.top<top-.5||r.bottom>bottom+.5)ok=false}
 if(!ok)out.push(i+1)});return out})()`);
const measure=()=>ev(`(()=>{const d=document.querySelector('#task-diagram').getBoundingClientRect(),r=document.querySelector('#task-inspector'),b=document.querySelector('.pane-divider').getBoundingClientRect();return {diagram:d.height,reader:r.getBoundingClientRect().height,bar:b.height,scroll:r.scrollTop,body:document.querySelector('.details').getBoundingClientRect().height}})()`);
const choices=async what=>{await until("document.querySelectorAll('.next-choices button').length===5",what+'：候補が5つ');await wait(400)};
const allShown=async what=>{
 const h=await hidden(),m=await measure();
 assert.deepEqual(h,[],what+'：見えていない候補 '+JSON.stringify({hidden:h,...m}));
 const span=m.diagram+m.reader;
 assert(m.diagram>=span*.25-1,what+'：関連図は 25% より小さくしない '+JSON.stringify(m));
 return m;
};
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
await until("document.querySelectorAll('.tasklist .task').length===2",'一覧');

// 1. 上下分割・窓 1280×800：候補を出すと、5つとも見える。候補の行は1行ずつ（題・説明・担当が横に並ぶ）
await size(1280,800);await open(C);await choices('1280×800');
const big=await allShown('1280×800');
const rows=await ev("[...document.querySelectorAll('.next-choices li')].map(li=>Math.round(li.getBoundingClientRect().height))");
assert(rows.every(h=>h<=36),'候補の行が高すぎる '+JSON.stringify(rows));
assert(await ev("[...document.querySelectorAll('.next-choice')].every(b=>b.title.includes('\\n'))"),'候補の説明の全文はツールチップで読める');
assert.equal(await ev("new Set([...document.querySelectorAll('.next-choices li')].map(li=>Math.round(li.querySelector('strong').getBoundingClientRect().top))).size"),5,'題は行ごとに1行');
// 候補の中身の欄（2026-12-17）：広い欄では候補の右に並べ、押す前からいちばん上の候補の説明の全文と「送る」ボタンが見える
const cardBox=()=>ev(`(()=>{const c=document.querySelector('.choice-card'),l=document.querySelector('.next-choices'),r=document.querySelector('#task-inspector');if(!c)return null;const a=c.getBoundingClientRect(),b=l.getBoundingClientRect(),v=r.getBoundingClientRect();
 return {beside:a.left>=b.right-1,inside:a.top>=v.top-.5&&a.bottom<=v.top+r.clientTop+r.clientHeight+.5,title:c.querySelector('h4').textContent,detail:c.querySelector('.card-detail')?.textContent||'',send:c.querySelector('.card-actions button')?.getAttribute('aria-label')}})()`);
if(process.env.KAGARI_SHOT){const {data}=await cdp('Page.captureScreenshot',{format:'png'});require('node:fs').writeFileSync(path.join(process.env.KAGARI_SHOT,'next-1280x800.png'),Buffer.from(data,'base64'))}
const wide=await cardBox();
assert.deepEqual(wide,{beside:true,inside:true,title:'新しい版で見え方を確かめる',detail:'再起動して、上下に分けた表示で候補が5つとも見えるかを見ます。いちばん確かな確認です。',send:'済んだので AI に知らせる'},'1280×800：候補の中身の欄');
assert(await ev("document.querySelector('.full-reply').open"),'回答全文は初めから開く');

// 2. 窓 1280×640：低い窓でも5つとも見える（関連図を縮める。25% まで）
await size(1280,640);await open(E);await open(C);await choices('1280×640');
const small=await allShown('1280×640');
assert(await now()<50,'低い窓では関連図の側を縮めて合わせる '+await now()+' '+JSON.stringify(small));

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

// 5. 左右分割・窓 1280×800：右の欄に5つとも見える
await size(1280,800);await click('左右分割');await wait(300);await open(E);await open(C);await choices('左右分割');
const side=await allShown('左右分割');
const cut=await ev("[...document.querySelectorAll('.next-choices strong')].filter(s=>s.scrollWidth>s.clientWidth+1||s.getBoundingClientRect().width<40).map(s=>s.textContent)");
assert.deepEqual(cut,[],'狭い欄でも題は切らずに見せる');
// 狭い欄では、候補の中身の欄は候補の下に出る
assert.equal((await cardBox()).beside,false,'狭い欄では候補の中身は候補の下');
if(process.env.KAGARI_SHOT){const {data}=await cdp('Page.captureScreenshot',{format:'png'});require('node:fs').writeFileSync(path.join(process.env.KAGARI_SHOT,'next-side.png'),Buffer.from(data,'base64'))}
// 回答全文を閉じたら、ほかのタスクを開いて戻っても閉じたまま
await ev("document.querySelector('.full-reply').open=false");await wait(200);await open(E);await open(C);await choices('閉じたあと');
assert.equal(await ev("document.querySelector('.full-reply').open"),false,'閉じた回答全文は閉じたまま');
console.log('次にすることの候補の見え方：PASS',JSON.stringify({big:Math.round(big.diagram)+'/'+Math.round(big.reader),small:Math.round(small.diagram)+'/'+Math.round(small.reader),side:Math.round(side.reader),rows}));
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});

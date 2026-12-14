// 左の欄（プロジェクト一覧・タスク一覧）の幅の検証。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 初めの幅で「すぐ足す欄」が見切れない・区切りのキーとドラッグで幅が変わる・下限と上限（詳細に幅を残す）・
// 描き直しても起動し直しても同じ幅・ダブルクリックと Home で初めの幅・覚えた幅が画面より広くても詳細が残る。
const {launch,taskRow,writeSpace,assert,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project');
const long='とても長い名前の親タスク：'+'工程の見直しと確認の手順をそろえる。'.repeat(6);
writeSpace(rootDir,project,[taskRow({project,title:long,state:0,id:'a'.repeat(32)}),taskRow({project,title:'別の作業',state:1,id:'b'.repeat(32)})]);
const PORT=19097;
let k=await launch(rootDir,PORT);
try{
let {ev,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const LIST='タスク一覧の幅',TREE='プロジェクト一覧の幅';
const bar=label=>"document.querySelector('.pane-sizer[aria-label="+q(label).replace(/"/g,'\\"')+"]')";
const width=sel=>ev("Math.round(document.querySelector("+q(sel)+").getBoundingClientRect().width)");
const layout=()=>ev("JSON.parse(localStorage.getItem('kagari.layout')||'{}')");
const now=label=>ev("Number("+bar(label)+".getAttribute('aria-valuenow'))");
const press=(label,key)=>ev(bar(label)+".dispatchEvent(new KeyboardEvent('keydown',{key:"+q(key)+",bubbles:true,cancelable:true}))");
// 一覧の中で、欄の外にはみ出している物（横のスクロールが出ていれば scroll が正）
const spill=()=>ev("(()=>{const l=document.querySelector('.tasklist'),r=l.getBoundingClientRect(),left=r.left+l.clientLeft,right=left+l.clientWidth;return {scroll:l.scrollWidth-l.clientWidth,out:[...l.querySelectorAll('*')].filter(e=>e.offsetParent&&!e.closest('svg')&&(e.getBoundingClientRect().right>right+.5||e.getBoundingClientRect().left<left-.5)).map(e=>e.tagName.toLowerCase()+'.'+e.className+' '+(e.getAttribute('aria-label')||e.textContent||'').slice(0,16))}})()");
const fits=async what=>{const s=await spill();assert.deepEqual(s,{scroll:0,out:[]},what+'：一覧の中身がはみ出している '+JSON.stringify(s))};
// 区切りをつかんで、画面の x まで動かして放す
const drag=(label,to)=>ev("(()=>{const b="+bar(label)+",r=b.getBoundingClientRect(),o={bubbles:true,cancelable:true,button:0,pointerId:7,clientY:r.top+40};b.dispatchEvent(new PointerEvent('pointerdown',{...o,clientX:r.left+r.width/2}));window.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:"+to+"}));window.dispatchEvent(new PointerEvent('pointerup',{...o,clientX:"+to+"}))})()");
const center=label=>ev("(()=>{const r="+bar(label)+".getBoundingClientRect();return r.left+r.width/2})()");
const ready=async()=>{await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');await until("document.querySelectorAll('.tasklist .task').length===2",'一覧')};
await ready();

// 1. 初めの幅：窓の幅から決まる（240〜340px）。区切りは2本あり、幅はまだ覚えていない
const inner=await ev('innerWidth'),first=Math.round(Math.min(340,Math.max(240,inner*.26))),firstTree=Math.round(Math.min(190,Math.max(120,inner*.13)));
assert(Math.abs(await width('.tasklist')-first)<=1,'タスク一覧の初めの幅 '+await width('.tasklist')+' ≠ '+first+'（窓 '+inner+'）');
assert(Math.abs(await width('.workspace .projects')-firstTree)<=1,'プロジェクト一覧の初めの幅');
assert.deepEqual(await ev("[...document.querySelectorAll('.pane-sizer')].map(b=>[b.getAttribute('role'),b.getAttribute('aria-orientation'),b.getAttribute('aria-label'),b.tabIndex])"),[['separator','vertical',TREE,0],['separator','vertical',LIST,0]]);
assert.equal((await layout()).listWidth??null,null);assert.equal(await ev("document.querySelector('.tasklist').style.width"),'');
assert.equal(await now(LIST),await width('.tasklist'));
await fits('初めの表示');

// 2. 「すぐ足す欄」を開いても、見出し・入力・3つのボタン・説明が欄の中に収まる。長い名前の親タスクを選んでも、くわしくを開いても同じ
await ev("document.querySelector('.tasklist .bar .quick-open').click()");await until("!!document.querySelector('.quick-add input')",'すぐ足す欄');
assert.deepEqual(await ev("[...document.querySelectorAll('.quick-actions button')].map(b=>b.textContent.trim())"),['登録','登録して開く','閉じる']);
await fits('すぐ足す欄');
await ev("(()=>{const s=document.querySelector('.quick-add select[aria-label=\"親タスク\"]');s.value="+q('a'.repeat(32))+";s.dispatchEvent(new Event('change'))})()");
await fits('長い名前の親タスク');
await ev("[...document.querySelectorAll('.quick-add button')].find(b=>b.textContent.includes('くわしく')).click()");await until("!!document.querySelector('.quick-add textarea')",'くわしく');
await fits('くわしく');

// 3. キーボード：右で 16px 広がり、左で 16px 狭まる。幅は覚える。下限（180px）より狭くならない
await press(LIST,'ArrowRight');
assert.equal(await width('.tasklist'),first+16);assert.equal((await layout()).listWidth,first+16);assert.equal(await now(LIST),first+16);
await press(LIST,'ArrowLeft');await press(LIST,'ArrowLeft');
assert.equal(await width('.tasklist'),first-16);
for(let i=0;i<20;i++)await press(LIST,'ArrowLeft');
assert.equal(await width('.tasklist'),180);assert.equal((await layout()).listWidth,180);
await fits('いちばん狭い幅');

// 4. ドラッグ：動かした分だけ変わる。右いっぱいへ動かしても、詳細に 320px 残る。左いっぱいは下限
let x=await center(LIST);await drag(LIST,x+75);
assert.equal(await width('.tasklist'),255);assert.equal((await layout()).listWidth,255);
assert.equal(await ev("document.body.classList.contains('pane-sizing')"),false);
await drag(LIST,5000);
const widest=await width('.tasklist');
assert(widest>340,'初めの幅より広げられる '+widest);assert(Math.abs(await width('.detail')-320)<=1,'詳細に 320px 残る '+await width('.detail'));
assert.equal(await ev("Number("+bar(LIST)+".getAttribute('aria-valuemax'))"),widest);
await fits('いちばん広い幅');
await drag(LIST,0);assert.equal(await width('.tasklist'),180);
x=await center(LIST);await drag(LIST,x+120);assert.equal(await width('.tasklist'),300);

// 5. プロジェクト一覧も同じ区切り。下限は 100px
await press(TREE,'ArrowRight');
assert.equal(await width('.workspace .projects'),firstTree+16);assert.equal((await layout()).projectWidth,firstTree+16);
assert.equal(await width('.tasklist'),300,'隣の欄の幅は変わらない');
await drag(TREE,0);assert.equal(await width('.workspace .projects'),100);
await press(TREE,'ArrowRight');assert.equal(await width('.workspace .projects'),116);

// 6. 描き直しても（更新）、起動し直しても同じ幅
await click('更新');await wait(600);await until("!!document.querySelector('.tasklist')",'更新のあとの一覧');
assert.equal(await width('.tasklist'),300);assert.equal(await width('.workspace .projects'),116);
await wait(3000);k.close();await wait(1500);
k=await launch(rootDir,PORT);({ev,until,click,wait}=k);await ready();
assert.equal(await width('.tasklist'),300,'起動し直しても同じ幅');assert.equal(await width('.workspace .projects'),116);
assert.equal(await now(LIST),300);

// 7. ダブルクリック・Home で初めの幅に戻る（覚えた幅も消える）
await ev(bar(LIST)+".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
assert(Math.abs(await width('.tasklist')-first)<=1,'ダブルクリックで初めの幅');assert.equal((await layout()).listWidth,null);
assert.equal(await ev("document.querySelector('.tasklist').style.width"),'');
await press(TREE,'Home');
assert(Math.abs(await width('.workspace .projects')-firstTree)<=1,'Home で初めの幅');assert.equal((await layout()).projectWidth,null);

// 8. 覚えた幅が画面より広くても（窓を小さくしたあとなど）、欄のほうが縮んで詳細が残る。けた外れの値は初めの幅にする
await ev("localStorage.setItem('kagari.layout',JSON.stringify({...JSON.parse(localStorage.getItem('kagari.layout')),listWidth:3000,projectWidth:'広い'}))");
await wait(3000);k.close();await wait(1500);
k=await launch(rootDir,PORT);({ev,until,click,wait}=k);await ready();
const space=await width('.workspace'),rest=await width('.detail');
assert(rest>=Math.floor(Math.min(320,space*.45))-1,'詳細が残る '+rest+' / '+space);
assert(await width('.tasklist')>=180);
assert.equal(await ev("document.querySelector('.workspace .projects').style.width"),'','けた外れの値は使わない（初めの幅）');assert(await width('.workspace .projects')>=100);
assert.equal(await ev("(()=>{const w=document.querySelector('.workspace');return w.scrollWidth-w.clientWidth})()"),0,'画面からはみ出さない');
await press(LIST,'ArrowLeft'); // 動かすと、今の画面に収まる幅に直る
assert((await layout()).listWidth<space,'動かしたら収まる幅を覚える');
console.log('PASS: 左の欄の幅（初めの幅・すぐ足す欄が収まる・キーとドラッグ・下限と上限・次の起動に残る・初めの幅に戻す）');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});

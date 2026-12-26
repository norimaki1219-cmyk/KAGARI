// 親タスクの候補の検証。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 「親タスクを変更」の候補が、初めは左の一覧に出ているタスクだけで、同じ並びであること、一覧に出ていないタスク（別のフェーズ）は
// 検索したときにフェーズと状態つきで出ること、「すぐ足す欄」では分けて後ろに出ること、完了したタスクはどちらにも出ないことを、画面の一覧と突き合わせて見る。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const id=c=>c.repeat(32);
const [PLAN,CHECK,MOVE,KID,DONE,LEFT,TOP,SUB,OLD]=['a','b','c','d','e','f','1','2','3'].map(id);
// 登録順は、一覧の並び（親の下に子）とわざと変える
writeSpace(rootDir,project,[
 taskRow({project,title:'計画｜方針を決める',state:1,id:PLAN}),
 taskRow({project,title:'チェック｜結果を照合する',state:0,id:CHECK}),
 taskRow({project,title:'下の作業',state:0,id:SUB,parent:TOP}),
 taskRow({project,title:'移す作業',state:1,id:MOVE}),
 taskRow({project,title:'移す作業の子',state:0,id:KID,parent:MOVE}),
 taskRow({project,title:'終わった親',state:3,id:DONE}),
 taskRow({project,title:'残った子',state:2,id:LEFT,parent:DONE}),
 taskRow({project,title:'まとめの作業',state:1,id:TOP}),
 taskRow({project,title:'計画｜終わった計画',state:3,id:OLD})]);
const rowOf=title=>fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split('\n').map(l=>l.split('\t')).find(r=>r[0]==='T'&&r[2]===title);
const k=await launch(rootDir,19133);
try{
const {ev,text,texts,until,click}=k;
const q=s=>JSON.stringify(s);
const listed=()=>ev("[...document.querySelectorAll('.tasklist .task')].map(b=>b.dataset.key)");
// 候補を [まとまり, 名前, キー] で読む（まとまりのない「親なし」は ''）
const options=sel=>ev("[...document.querySelectorAll("+q(sel+' option')+")].map(o=>[o.parentElement.label||'',o.textContent,o.value])");
const row=key=>"document.querySelector('.task[data-key=\""+key+"\"]')";
async function menu(key,label){
 await until('!!'+row(key),'行');
 await ev("(()=>{const b="+row(key)+",r=b.getBoundingClientRect();b.closest('.task-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))})()");
 await until("!!document.querySelector('.task-menu')",'行のメニュー');
 await ev("[...document.querySelectorAll('.task-menu button')].find(b=>b.getAttribute('aria-label')==="+q(label)+").click()");
}
const phase=async label=>{await ev("[...document.querySelectorAll('.cycle button')].find(b=>b.getAttribute('aria-label')==="+q(label)+").click()");await until("[...document.querySelectorAll('.cycle button')].find(b=>b.getAttribute('aria-label')==="+q(label)+").classList.contains('active')",label+'の一覧')};
const IN='左の一覧に出ているタスク',OUT='左の一覧に出ていないタスク',picker='.parent-picker select';
const search=v=>ev("(()=>{const s=document.querySelector('.parent-picker input');s.value="+q(v)+";s.dispatchEvent(new Event('input'))})()");

// 1. 「実行」の一覧：初めの候補は、左の一覧に出ているタスクだけ・同じ並び（自分とその子は除く）。出していない件数を知らせる
await until("!!document.querySelector('.cycle')",'フェーズの切り替え');await phase('実行');
assert.deepEqual(await listed(),[MOVE,KID,LEFT,TOP,SUB]);
await menu(MOVE,'親タスクを変更…');
assert.deepEqual(await options(picker),[
 ['','最上位（親なし）',''],
 [IN,'終わった親（完了） › 残った子（確認待ち）',LEFT],
 [IN,'まとめの作業（作業中）',TOP],
 [IN,'まとめの作業 › 下の作業（未着手）',SUB]]);
const more=()=>ev("(()=>{const p=document.querySelector('.parent-more');return p.offsetParent?p.textContent:''})()");
assert.equal(await more(),'左の一覧に出ていないタスク（別のフェーズなど）2件は、名前で検索すると出ます');
assert.deepEqual((await options(picker)).filter(o=>o[0]===IN).map(o=>o[2]),(await listed()).filter(key=>![MOVE,KID].includes(key)),'左の一覧と同じ並び');
// 検索：一覧に出ていないタスクも、フェーズと状態つきで出る。合うものがないまとまりは出さない。完了したタスクは検索しても出ない
await search('方針');assert.deepEqual(await options(picker),[['','最上位（親なし）',''],[OUT,'計画｜方針を決める（作業中）',PLAN]]);
assert.equal(await more(),'','検索中は、出していない件数の知らせを消す');
// 検索で選んだものは、検索を消しても残る
await ev("(()=>{const s=document.querySelector('"+picker+"');s.value="+q(PLAN)+";s.dispatchEvent(new Event('change'))})()");
await search('');assert.equal(await ev("document.querySelector('"+picker+"').value"),PLAN);
assert.deepEqual((await options(picker)).filter(o=>o[0]===OUT).map(o=>o[2]),[PLAN]);
await search('終わった計画');assert.deepEqual((await options(picker)).map(o=>o[2]),['']);
await search('');
// 選んで変更できる。次に開くと「現在の親」に出る
await ev("(()=>{const s=document.querySelector('"+picker+"');s.value="+q(TOP)+";s.dispatchEvent(new Event('change'))})()");
await ev("document.querySelector('.parent-picker [aria-label=\"変更する\"]').click()");
await until("!document.querySelector('.parent-picker')",'変更の窓が閉じる');
assert.equal(rowOf('移す作業')[21],TOP);
await menu(MOVE,'親タスクを変更…');
assert.equal(await text('.parent-picker p.muted'),'現在の親　まとめの作業');
assert.equal(await ev("document.querySelector('"+picker+"').value"),TOP);
await ev("document.querySelector('.parent-picker').close()");
await until("!document.querySelector('.parent-picker')",'窓が閉じる');
// 完了した親の下にあるタスク：今の親が完了だと分かる。候補には出ない
await menu(LEFT,'親タスクを変更…');
assert.equal(await text('.parent-picker p.muted'),'現在の親　終わった親（完了）');
assert.equal((await options(picker)).some(o=>o[2]===DONE),false);
await ev("document.querySelector('.parent-picker').close()");
await until("!document.querySelector('.parent-picker')",'窓が閉じる');

// 2. すぐ足す欄の親：同じ決まりと並び。完了したタスクは出ない
const quickParent='.quick-add select[aria-label="親タスク"]';
await ev("document.querySelector('.quick-open').click()");
await until("!!document.querySelector("+q(quickParent)+")",'すぐ足す欄');
let found=await options(quickParent);
assert.deepEqual(found[0],['','親なし（最上位）','']);
assert.deepEqual(found.filter(o=>o[0]===IN).map(o=>o[2]),await listed());
assert.deepEqual(found.filter(o=>o[0]===OUT).map(o=>o[1]),['計画｜方針を決める（作業中）','チェック｜結果を照合する（未着手）']);

// 3. 左の一覧を変えると、候補の並びも変わる（計画の一覧では、計画のタスクが先）
await click('閉じる');await phase('計画');assert.deepEqual(await listed(),[PLAN],'初めは未完了だけ');await click('完了 1件も表示');
assert.deepEqual(await listed(),[PLAN,OLD]);
await menu(PLAN,'親タスクを変更…');
assert.deepEqual((await texts('.parent-picker optgroup')).length,1,'一覧に親にできるタスクがなければ、一覧のまとまりは出さない');
assert.equal((await options(picker)).some(o=>o[2]===OLD),false,'一覧に出ていても、完了したタスクは親の候補に出さない');
await ev("document.querySelector('.parent-picker').close()");
await until("!document.querySelector('.parent-picker')",'窓が閉じる');

// 4. 完了した行の「子タスクを足す」：その親だけは「（完了）」つきで残り、黙って最上位にならない
await menu(OLD,'子タスクを足す…');
await until("document.querySelector("+q(quickParent)+")?.value==="+q(OLD),'親が入った欄');
found=await options(quickParent);
assert.deepEqual(found.filter(o=>o[1].endsWith('（完了）')).map(o=>[o[1],o[2]]),[['終わった計画（完了）',OLD]]);
console.log('PASS parent choices: only listed tasks at first in list order, other phases by search with phase and state, done tasks never offered, search, move, quick-add uses the same list, explicit done parent kept');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

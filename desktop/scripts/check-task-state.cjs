// タスクの状態の変更・削除の検証（改善の依頼 L15・Issue #28）。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 行のメニュー・詳細の見出しで状態を変える、「元に戻す」、絞った一覧で行が外れる、削除する、断る場面（実行中・子タスクあり・旧版の形）。
const {launch,taskRow,writeSpace,writeRun,assert,fs,path}=require('./harness.cjs');
const {execFileSync}=require('node:child_process');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const id=c=>c.repeat(32);
const [A,B,C,P,E,R,L]=['a','b','c','d','e','f','1'].map(id);
writeSpace(rootDir,project,[
 taskRow({project,title:'ログの整理',state:2,id:A}),
 taskRow({project,title:'画面の直し',state:2,id:B}),
 taskRow({project,title:'資料の見直し',state:0,id:C}),
 taskRow({project,title:'親の作業',state:1,id:P}),
 taskRow({project,title:'子の作業',state:0,id:E,parent:P}),
 taskRow({project,title:'実行中の作業',state:1,id:R,history:'100-01'}),
 taskRow({project,title:'結んだ作業',state:0,id:L,history:'200-01'})]);
// 実行中の依頼：返信がなく、生きているプロセス（この検証の node）の印がある
writeRun(rootDir,'100-01','20261214-090000',{request:'架空の依頼'});
const created=execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+process.pid+').StartTime.ToFileTimeUtc()'],{encoding:'utf8'}).trim();
fs.writeFileSync(path.join(store,'history/100-01/20261214-090000/worker.id'),process.pid+' '+created);
// 結んだ作業：終わった依頼の履歴と @ai のスレッドとの結び（ほかのタスクの結びは残ることも見る）
writeRun(rootDir,'200-01','20261214-080000',{request:'架空の依頼',reply:'架空の回答'});
const linksFile=path.join(store,'ai-links.json');
fs.writeFileSync(linksFile,JSON.stringify({[L]:[{thread:'57',place:'duet',placeLabel:'# Duet',title:'架空の相談'}],[A]:[{thread:'58',place:'duet',placeLabel:'# Duet',title:'別の相談'}]}));
const rows=()=>fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split('\n').filter(l=>l.startsWith('T\t')).map(l=>l.split('\t'));
const stateOf=key=>rows().find(r=>r[20]===key)?.[4];
const k=await launch(rootDir,19094);
try{
const {ev,text,texts,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const row=name=>"document.querySelector('.task[aria-label="+q(name).replace(/"/g,'\\"')+"]')";
const status=()=>ev("document.querySelector('#status .status-text')?.textContent??document.querySelector('#status')?.textContent");
const statusIs=v=>until("(document.querySelector('#status .status-text')?.textContent??document.querySelector('#status')?.textContent)==="+q(v),'知らせ：'+v);
const listed=()=>texts('.tasklist .task .list-name');
async function open(name){await until('!!'+row(name),name+'の行');await ev(row(name)+'.click()');await until("document.querySelector('#detail h2')?.textContent==="+q(name),name+'の詳細')}
async function menu(name){await until('!!'+row(name),name+'の行');await ev("(()=>{const b="+row(name)+";const r=b.getBoundingClientRect();b.closest('.task-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))})()");await until("!!document.querySelector('.task-menu')",name+'のメニュー')}
const pickMenu=label=>ev("[...document.querySelectorAll('.task-menu button')].find(b=>b.getAttribute('aria-label')==="+q(label)+").click()");
const pickState=v=>ev("(()=>{const s=document.querySelector('#detail .state-pick');s.value="+q(String(v))+";s.dispatchEvent(new Event('change'))})()");
const call=(name,args)=>ev("window.__TAURI__.core.invoke("+q(name)+","+JSON.stringify(args)+").then(()=>'ok',e=>String(e))");
// 起動した直後は「計画」で絞った一覧なので、全タスクにする
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');

// 1. 行のメニュー：状態・親・削除が並ぶ（削除はいちばん下）。今の状態は押せない。状態は1回の操作で変わる
await menu('資料の見直し');
assert.deepEqual(await texts('.task-menu button'),['未着手','作業中','確認待ち','完了','親タスクを変更…','プロジェクトを変更…','子タスクを足す…','タスクを削除…']);
assert.deepEqual(await ev("[...document.querySelectorAll('.task-menu [role=menuitemradio]')].map(b=>[b.getAttribute('aria-checked'),b.disabled])"),[['true',true],['false',false],['false',false],['false',false]]);
assert.equal(await ev("document.activeElement.getAttribute('aria-label')"),'作業中'); // 押せる最初の項目に移る
await pickMenu('作業中');
await statusIs('「資料の見直し」を作業中にしました');
assert.equal(stateOf(C),'1');
assert.equal(await ev(row('資料の見直し')+".querySelector('.task-state-icon').classList.contains('state-1')"),true);
// メニューのキーでも開く。矢印で動き、Esc で閉じて行に戻る
await ev(row('資料の見直し')+".focus()");
await ev(row('資料の見直し')+".dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu',bubbles:true}))");
await until("!!document.querySelector('.task-menu')",'キーで開いたメニュー');
assert.equal(await ev("document.activeElement.getAttribute('aria-label')"),'未着手');
await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
assert.equal(await ev("document.activeElement.getAttribute('aria-label')"),'確認待ち'); // 今の状態（作業中）は飛ばす
await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
assert.equal(await ev("!!document.querySelector('.task-menu')"),false);
assert.equal(await ev("document.activeElement.getAttribute('aria-label')"),'資料の見直し');

// 2. 詳細の見出し：状態をその場で選ぶ。「元に戻す」で戻る
await open('資料の見直し');
assert.equal(await ev("document.querySelector('#detail .state-pick').value"),'1');
await pickState(2);
await statusIs('「資料の見直し」を確認待ちにしました');
assert.equal(stateOf(C),'2');
assert.equal(await text('#status .undo'),'元に戻す');
await ev("document.querySelector('#status .undo').click()");
await statusIs('「資料の見直し」を作業中に戻しました');
assert.equal(stateOf(C),'1');
assert.equal(await ev("document.querySelector('#detail .state-pick').value"),'1');
// 「元に戻す」は次の操作をするまで：ほかの所を押すと消える（状態はそのまま）
await pickState(3);await statusIs('「資料の見直し」を完了にしました');
await ev("document.querySelector('#detail h2').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
assert.equal(await ev("!!document.querySelector('#status .undo')"),false);
assert.equal(stateOf(C),'3');

// 完了したタスクは、親の変更先にも検索結果にも出さない。古い候補からの変更も拒否する。
await menu('画面の直し');
await pickMenu('親タスクを変更…');
const destinations=()=>texts('.parent-picker option');
assert.ok((await destinations()).includes('ログの整理（確認待ち）'));
assert.ok(!(await destinations()).some(v=>v.includes('資料の見直し')));
await ev("(()=>{const s=document.querySelector('.parent-picker input');s.value='資料の見直し';s.dispatchEvent(new Event('input'))})()");
assert.deepEqual(await destinations(),['最上位（親なし）']);
await ev("document.querySelector('.parent-picker').close()");
assert.match(await call('move_task',{child:B,parent:C,expected:''}),/完了したタスク/);
assert.equal(rows().find(r=>r[20]===B)[21],'');

// 3. 絞った一覧（確認待ちだけ）で状態を変えると、その行は外れ、次の行を選ぶ。元に戻すと戻る
await ev("(()=>{const d=document.querySelector('.task-filters');d.open=true;const s=d.querySelector('select[aria-label=\"状態\"]');s.value='2';s.dispatchEvent(new Event('change'))})()");
await until("document.querySelectorAll('.tasklist .task').length===2",'確認待ちの一覧');
assert.deepEqual(await listed(),['ログの整理','画面の直し']);
await open('ログの整理');
await pickState(3);
await statusIs('「ログの整理」を完了にしました。確認待ちの一覧から外れました');
assert.deepEqual(await listed(),['画面の直し']);
assert.equal(await text('#detail h2'),'画面の直し');
assert.equal(stateOf(A),'3');
await ev("document.querySelector('#status .undo').click()");
await statusIs('「ログの整理」を確認待ちに戻しました');
assert.deepEqual(await listed(),['ログの整理','画面の直し']);
assert.equal(await text('#detail h2'),'ログの整理');
// 行のメニューからでも外れる（選んでいない行）
await menu('画面の直し');await pickMenu('作業中');
await statusIs('「画面の直し」を作業中にしました。確認待ちの一覧から外れました');
assert.deepEqual(await listed(),['ログの整理']);
assert.equal(await text('#detail h2'),'ログの整理');
await ev("(()=>{const s=document.querySelector('.task-filters select[aria-label=\"状態\"]');s.value='-1';s.dispatchEvent(new Event('change'))})()");
await until("document.querySelectorAll('.tasklist .task').length===7",'全タスクの一覧');

// 4. 削除する：確かめの画面でタスク名を見せる。キャンセルでは消えない。消したら次の行を選ぶ
await open('資料の見直し');
await menu('資料の見直し');await pickMenu('タスクを削除…');
await until("!!document.querySelector('dialog.delete-task[open]')",'削除の確かめ');
assert.equal(await text('dialog.delete-task strong'),'資料の見直し');
assert.equal(await ev("document.activeElement.getAttribute('aria-label')"),'キャンセル');
await ev("document.querySelector('dialog.delete-task [aria-label=\"キャンセル\"]').click()");
await until("!document.querySelector('dialog.delete-task')",'確かめの窓が閉じる');
assert.equal(stateOf(C),'3');
await menu('資料の見直し');await pickMenu('タスクを削除…');
await until("!!document.querySelector('dialog.delete-task[open]')",'削除の確かめ');
await ev("document.querySelector('dialog.delete-task [aria-label=\"削除する\"]').click()");
await statusIs('「資料の見直し」を削除しました（会話の履歴のフォルダーは残しています）');
assert.equal(stateOf(C),undefined);
assert.equal(await text('#detail h2'),'親の作業');
assert.equal((await listed()).includes('資料の見直し'),false);

// 5. @ai のスレッドと結んであるタスク：確かめに結びが外れることを書く。消すと結びも外れ、履歴のフォルダーは残る
await open('結んだ作業');
await ev("document.querySelector('#detail [aria-label=\"その他の操作\"]').click()");
await until("!!document.querySelector('.task-menu')",'詳細の […]');
assert.deepEqual(await texts('.task-menu button'),['タスクを削除…']);
await pickMenu('タスクを削除…');
await until("!!document.querySelector('dialog.delete-task[open]')",'削除の確かめ');
assert.deepEqual(await texts('dialog.delete-task li'),['台帳からこのタスクを消します。会話の履歴のフォルダーは残します。','@ai のスレッドとの結び（1件）が外れます。']);
await ev("document.querySelector('dialog.delete-task [aria-label=\"削除する\"]').click()");
await statusIs('「結んだ作業」を削除しました（会話の履歴のフォルダーは残しています）');
assert.equal(stateOf(L),undefined);
assert(fs.existsSync(path.join(store,'history/200-01/20261214-080000/reply.md')),'削除したタスクの履歴のフォルダーが残る');
const links=JSON.parse(fs.readFileSync(linksFile,'utf8'));
assert.equal(links[L],undefined);assert.equal(links[A].length,1); // 消したタスクの結びだけ外れる

// 6. 断る場面
// 子タスクのあるタスク：確かめの画面で理由を出し、削除を押せない（口でも断る）
await menu('親の作業');await pickMenu('タスクを削除…');
await until("!!document.querySelector('dialog.delete-task[open]')",'削除の確かめ');
assert.equal(await text('dialog.delete-task [role=status]'),'子タスクが1件あるので削除できません。先に子タスクを移すか消してください');
assert.equal(await ev("document.querySelector('dialog.delete-task [aria-label=\"削除する\"]').disabled"),true);
await ev("document.querySelector('dialog.delete-task [aria-label=\"キャンセル\"]').click()");
assert.equal(await call('delete_task',{key:P,expected:'親の作業'}),'子タスクが1件あるので削除できません。先に子タスクを移すか消してください');
assert.equal(stateOf(P),'1');
// 依頼を実行中のタスク：削除は断る。状態は変えられる
await menu('実行中の作業');await pickMenu('タスクを削除…');
await until("!!document.querySelector('dialog.delete-task[open]')",'削除の確かめ');
await ev("document.querySelector('dialog.delete-task [aria-label=\"削除する\"]').click()");
await until("document.querySelector('dialog.delete-task [role=status]')?.textContent==='AI が依頼を実行中なので削除できません。終わってから削除してください（状態は変えられます）'",'実行中の断り');
await ev("document.querySelector('dialog.delete-task [aria-label=\"キャンセル\"]').click()");
assert.equal(stateOf(R),'1');
await open('実行中の作業');await pickState(2);
await statusIs('「実行中の作業」を確認待ちにしました');
assert.equal(stateOf(R),'2');
// 旧版の形のタスク（番号のない行）：どちらも断る
const oldNote='番号のない旧版の形のタスクは、ここでは変えられません。一覧を更新してください';
assert.equal(await call('set_task_state',{key:'old-3',state:3,expected:0}),oldNote);
assert.equal(await call('delete_task',{key:'old-3',expected:'x'}),oldNote);
// 画面が見ていた状態・名前とちがえば断る（ほかの所で変わったのに、古い表示から上書きしない）
assert.equal(await call('set_task_state',{key:A,state:0,expected:1}),'状態が変更されています。一覧を更新してください');
assert.equal(await call('delete_task',{key:A,expected:'ちがう名前'}),'タスクが更新されています。一覧を更新してください');
assert.equal(await call('set_task_state',{key:A,state:9,expected:2}),'状態が不正です');
assert.equal(stateOf(A),'2');

// 台帳に残った行・送っていないこと
assert.deepEqual(rows().map(r=>r[2]),['ログの整理','画面の直し','親の作業','子の作業','実行中の作業']);
assert.equal(fs.existsSync(path.join(store,'desktop-replies')),false);
console.log('PASS task-state: row menu and detail picker change state, undo until the next action, filtered row leaves and the next is chosen, delete with confirmation keeps history and drops @ai links, refusals for children, running request, old rows and stale views');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});

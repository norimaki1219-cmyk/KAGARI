// AI が作業中かどうかの表示と、自動の読み直しの検証（改善の依頼 L20・Issue #34）。
// 隔離した保存フォルダーと架空の履歴を使う。実際の AI は起動しない（「実行中」の印は、この検証の node のプロセス）。
// 行の札（実行中・止まった・回答あり・エラー）、見出しの数と絞り込み、押さずに待つと進む途中経過と札、
// 入れている途中の文・カーソル・開いた折りたたみが残ること、入力から離れると台帳ごと読み直すこと。
const {launch,taskRow,writeSpace,writeRun,assert,fs,path}=require('./harness.cjs');
const {execFileSync}=require('node:child_process');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const id=c=>c.repeat(32);
const [A,B,C,D,E,F]=['a','b','c','d','e','f'].map(id);
const rows=state=>[
 taskRow({project,title:'実行中の作業',state,id:A,history:'100-01'}),
 taskRow({project,title:'止まった作業',state:1,id:B,history:'200-01'}),
 taskRow({project,title:'回答のある作業',state:2,id:C,history:'300-01'}),
 taskRow({project,title:'エラーの作業',state:2,id:D,history:'400-01'}),
 taskRow({project,title:'依頼前の作業',state:0,id:E}),
 taskRow({project,title:'完了の作業',state:3,id:F,history:'500-01'})];
writeSpace(rootDir,project,rows(1));
const run=(folder,stamp)=>path.join(store,'history',folder,stamp);
const created=BigInt(execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+process.pid+').StartTime.ToFileTimeUtc()'],{encoding:'utf8'}).trim());
// 実行中：回答もエラーもなく、生きているプロセスの印がある
writeRun(rootDir,'100-01','20261214-090000',{request:'架空の依頼'});
fs.writeFileSync(path.join(run('100-01','20261214-090000'),'worker.id'),process.pid+' '+created);
fs.writeFileSync(path.join(run('100-01','20261214-090000'),'partial.txt'),'AI　はじめの記録');
// 止まった：印のプロセスがもう無い（番号は同じでも、始まった時刻がちがう）
writeRun(rootDir,'200-01','20261214-080000',{request:'架空の依頼'});
fs.writeFileSync(path.join(run('200-01','20261214-080000'),'worker.id'),process.pid+' '+(created+1n));
// 回答あり・エラー・完了（完了のタスクには札を出さない）
writeRun(rootDir,'300-01','20261214-070000',{request:'架空の依頼',reply:'架空の回答'});
writeRun(rootDir,'400-01','20261214-060000',{request:'架空の依頼'});
fs.writeFileSync(path.join(run('400-01','20261214-060000'),'error.txt'),'invalid model');
writeRun(rootDir,'500-01','20261214-050000',{request:'架空の依頼',reply:'架空の回答'});
const k=await launch(rootDir,19097);
try{
const {ev,text,texts,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const badge=key=>ev("document.querySelector('.task[data-key="+q(key)+"] .run-badge')?.textContent??null");
const counts=()=>ev("Array.from(document.querySelectorAll('.run-counts button'),b=>[b.getAttribute('aria-label'),b.getAttribute('aria-pressed')])");
const names=()=>texts('.task .list-name');
// ここから先は「更新」も行も押さずに待つ場面がある。待つのは読み直しの間隔（実行中があれば5秒）より長く
async function waitFor(expression,what,seconds=12){for(let i=0;i<seconds*10;i++){if(await ev(expression))return;await wait(100)}assert.fail('待ち：'+what+'\n'+await ev("document.body.innerText.slice(0,800)"))}

// 1. 行の札：実行中（始まってからの時間つき）・止まった・回答あり（確認待ちのタスクだけ）・エラー。依頼前と完了には出さない
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
await until("document.querySelectorAll('.task .run-badge').length===4",'行の札');
assert.match(await badge(A),/^▶ 実行中 /);
assert.equal(await badge(B),'■ 止まった');
assert.equal(await badge(C),'● 回答あり');
assert.equal(await badge(D),'！ エラー');
assert.equal(await badge(E),null);
assert.equal(await badge(F),null);
assert.match(await ev("document.querySelector('.task[data-key="+q(B)+"] .run-badge').title"),/実行のプロセスが終わっています/);

// 2. 見出しの数：押すと、その様子のタスクだけになる。もう一度押す・「前の表示に戻る」で戻る
assert.deepEqual(await counts(),[['実行中 1件','false'],['止まった 1件','false']]);
await click('止まった 1件');
await until("document.querySelectorAll('.task').length===1",'止まっただけの一覧');
assert.deepEqual(await names(),['止まった作業']);
assert.deepEqual(await counts(),[['実行中 1件','false'],['止まった 1件','true']]);
await click('止まった 1件');
await until("document.querySelectorAll('.task').length===6",'絞り込みを外す');
// 詳細の読み込みが終わってから次を押す（「前の表示に戻る」は、押したときの姿を覚える）
await until("document.querySelector('.execution-brief h3')?.textContent==='■ 止まった'",'絞り込みを外したあとの詳細');
await click('実行中 1件');
await until("document.querySelectorAll('.task').length===1",'実行中だけの一覧');
assert.deepEqual(await names(),['実行中の作業']);
await click('前の表示に戻る');
await until("document.querySelectorAll('.task').length===6",'前の表示に戻る');
assert.deepEqual(await counts(),[['実行中 1件','false'],['止まった 1件','false']]);

// 3. 詳細の途中経過：止まった回は「止まった」と返信の案内、実行中の回は時間・最後の記録・ログの末尾（開いている）
await ev("document.querySelector('.task[data-key="+q(B)+"]').click()");
await until("document.querySelector('.execution-brief h3')?.textContent==='■ 止まった'",'止まった回の途中経過');
assert.equal(await text('.next-lead'),'回答を受け取る前に、AI の実行が止まりました。次にすることを選んでください（上ほど優先）。');
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.next-choice'),b=>b.getAttribute('aria-label'))"),['同じ依頼をもう一度送る','別の AI・モデルで続きを頼む','作業を小さく分けて頼む','止まった理由と直し方を説明してもらう','経過を読み直す']);
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.next-step .actions button'),b=>b.getAttribute('aria-label'))"),['自分で返信を書く']);
await ev("document.querySelector('.task[data-key="+q(A)+"]').click()");
await until("document.querySelector('.execution-brief h3')?.textContent==='▶ 実行中'",'実行中の回の途中経過');
assert.match(await text('.brief-conclusion'),/^開始 \d\d:\d\d（.+）　最後の記録 \d\d:\d\d$/);
assert.equal(await text('.next-lead'),'AI が作業中です。終わると、ここに結果と次にすることが出ます（自動で読み直します）。');
assert(await ev("document.querySelector('.technical-log').open&&document.querySelector('.live-log').textContent.includes('はじめの記録')"));

// 最新の状況の1行：時刻の記録がまだ無いときは処理履歴から。実行中は、進まない「作業」の行を出さない
const latest=()=>texts('.run-latest span');
assert.deepEqual(await latest(),['AIの報告','はじめの記録']);
assert.equal(await ev("document.querySelectorAll('.run-facts').length"),0);

// 4. 入れている途中の物を置く：返信の欄の文とカーソル、開いた折りたたみ（詳細の中と途中経過の中）
await ev("document.querySelector('.operation-details').open=true");
await until("!!document.querySelector('.composer textarea')&&!document.querySelector('.composer textarea').disabled",'返信の欄');
await ev("(()=>{const t=document.querySelector('.composer textarea');t.focus();t.value='かきかけの返信';t.dispatchEvent(new Event('input',{bubbles:true}));t.setSelectionRange(3,3)})()");
const typing=()=>ev("(()=>{const t=document.querySelector('.composer textarea');return [t.value,t.selectionStart,document.activeElement===t,document.querySelector('.operation-details').open]})()");
assert.deepEqual(await typing(),['かきかけの返信',3,true,true]);

// 5. 押さずに待つと、ログの末尾が進む。入れている途中の物は残る
fs.writeFileSync(path.join(run('100-01','20261214-090000'),'partial.txt'),'AI　はじめの記録\nAI　つぎの記録');
await waitFor("document.querySelector('.live-log')?.textContent.includes('つぎの記録')",'ログの末尾が自動で進む');
assert.deepEqual(await typing(),['かきかけの返信',3,true,true]);

// 最新の状況の1行：押さずに待つと、その行だけが書き換わる（同じ要素のまま）。ツールの出力は出さず、AI の最後の報告を残す。長くても1行
const latestFile=path.join(run('100-01','20261214-090000'),'latest-event.txt'),long='つぎの記録'.repeat(40);
await ev("window.latestRow=document.querySelector('.run-latest')");
fs.writeFileSync(latestFile,'09:01:02　AI　**'+long+'**');
await waitFor("document.querySelector('.run-latest .latest-time')?.textContent==='09:01:02'",'最新の状況が進む');
assert.deepEqual(await latest(),['09:01:02','AIの報告',long]);
assert(await ev("(()=>{const r=document.querySelector('.run-latest');return r===window.latestRow&&r.getClientRects().length===1&&r.clientHeight<30&&r.scrollWidth>r.clientWidth&&r.title.includes("+q(long)+")})()"));
fs.writeFileSync(latestFile,'09:01:09　file_change　{"id":"item_1","changes":[]}');
await waitFor("document.querySelector('.run-latest .latest-time')?.textContent==='09:01:09'",'ツールの動きで進む');
assert.deepEqual(await latest(),['09:01:09','ファイル変更','つぎの記録']);
fs.writeFileSync(latestFile,'');await wait(6500); // 書き込みの途中で空に見えても、前の行を残す
assert.deepEqual(await latest(),['09:01:09','ファイル変更','つぎの記録']);
assert(await ev("document.querySelector('.run-latest')===window.latestRow"));
assert.deepEqual(await typing(),['かきかけの返信',3,true,true]);

// 6. 履歴に回答を置く → 押さずに待つと、行の札と見出しの数が変わり、途中経過が結果に替わる。
//    入力の途中なので画面は描き直さない：文・カーソル・開いた折りたたみは残る
fs.writeFileSync(path.join(run('100-01','20261214-090000'),'reply.md'),'架空の作業を終えました。\n\nこのまま進めてよいですか？');
// この回答は返事を待っている（問いがある）ので、作業中のままの行でも「あなたの回答待ち」になる
await waitFor("document.querySelector('.task[data-key="+q(A)+"] .run-badge')?.textContent==='◆ あなたの回答待ち'",'作業中の行の札が回答待ちに変わる');
await waitFor("!document.querySelector('.run-counts .run-running')",'見出しの数が変わる');
assert.deepEqual(await counts(),[['あなたの回答待ち 1件','false'],['止まった 1件','false']]);
await waitFor("document.querySelector('.execution-brief h3')?.textContent==='AIが報告した結果'",'途中経過が結果に替わる');
assert.equal(await text('.brief-conclusion'),'架空の作業を終えました。');
assert.equal(await text('.next-lead'),'AI が返事を待っています。答えを選んでください（上ほど優先）。');
assert.deepEqual((await texts('.next-choices strong')).slice(0,2),['「はい」と答える','「いいえ」と答えて、理由を伝える']);
assert.deepEqual(await typing(),['かきかけの返信',3,true,true]);
assert.equal(await ev("document.querySelectorAll('.run-latest').length"),0); // 終わったら1行は消え、「作業」の行に戻る
assert.equal(await ev("document.querySelectorAll('.run-facts').length"),1);

// 7. 台帳がほかの所で変わる（確認待ちになる）→ 入力の途中は描き直さない。入力から離れて窓を前に出すと、すぐ読み直す。
//    選んでいるタスクと会話・開いた折りたたみ・返信の欄の文は残る
writeSpace(rootDir,project,rows(2));
await wait(6500); // 読み直しの間隔より長く待っても、入力の途中は行の状態が古いまま
assert.equal(await ev("document.querySelector('.task[data-key="+q(A)+"] .task-state-icon').title"),'作業中');
assert.deepEqual(await typing(),['かきかけの返信',3,true,true]);
await ev("document.activeElement.blur()");await wait(1100);
await ev("window.dispatchEvent(new Event('focus'))");
await waitFor("document.querySelector('.task[data-key="+q(A)+"] .task-state-icon')?.title==='確認待ち'",'台帳の読み直し');
assert.equal(await ev("document.querySelector('.task.active')?.dataset.key"),A);
assert.equal(await text('.map-title h3'),'会話履歴　1件');
await waitFor("document.querySelector('.execution-brief h3')?.textContent==='AIが報告した結果'",'読み直したあとの途中経過');
await waitFor("document.querySelector('.operation-details')?.open===true",'開いていた折りたたみ');
await waitFor("document.querySelector('.composer textarea')?.value==='かきかけの返信'",'返信の欄の文');
assert.equal(await badge(A),'◆ あなたの回答待ち');

// 8. 読むだけ：台帳は書き換えていない（検証が書いた中身のまま）
assert.equal(fs.readFileSync(path.join(store,'workspace.tsv'),'utf8'),['V\t0','P\t'+project,...rows(2)].join('\n')+'\n');
console.log('PASS run glance: row badges (running/stopped/answered/error, none for unsent and done), counts filter and back, live progress and stopped guidance, log tail, one-line latest status and badges advance without clicking, typing/caret/open folds kept, ledger reread after leaving the field, read-only');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

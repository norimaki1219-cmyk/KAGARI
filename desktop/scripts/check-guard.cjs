// SHIRANUI の検知 → 調査タスク の検証（旧版の「作業キューで調査」の移し替え）。
// 隔離した保存フォルダーと検証用の検知記録を使う。実際の SHIRANUI の記録・設定には触れない（ProgramData も検証用に向ける）。
// 開いた直後は「確認する」だけなので、元の一覧（まとめない「すべて」）に切り替えて見る。まとめ方の検証は check-guard-focus。
// 登録だけでは送らないこと、同じ検知は作り直さないこと、SHIRANUI のプロジェクトがなければ作らないこと。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),guard=path.join(rootDir,'shiranui'),store=path.join(rootDir,'local/RustAIWorkspace');
const shared=path.join(rootDir,'programdata'),tsv=path.join(store,'workspace.tsv');
fs.mkdirSync(path.join(shared,'LocalGuardAI'),{recursive:true});
fs.writeFileSync(path.join(shared,'LocalGuardAI/alert-feed.json'),JSON.stringify({generatedUtc:'2026-12-11T12:30:00Z',alerts:[
 {id:41,severity:'high',rule:'encoded-command',image:'C:\\Windows\\System32\\powershell.exe',reason:'エンコードされたコマンド',last_utc:'2026-12-11T12:00:00Z',occurrences:3,score:80},
 {id:42,severity:'low',rule:'new-binary',image:'C:\\Tools\\sample.exe',reason:'初めて見る実行ファイル',last_utc:'2026-12-11T11:00:00Z',occurrences:1,score:20}]}));
const space=withGuard=>fs.writeFileSync(tsv,['V\t0','P\t'+project,...(withGuard?['P\t'+guard]:[]),taskRow({project,title:'ふだんの仕事',state:1,id:'a'.repeat(32)})].join('\n')+'\n');
space(false);
const k=await launch(rootDir,19087,{ProgramData:shared});
try{
const {ev,text,texts,until,click,wait}=k;
const tasks=()=>fs.readFileSync(tsv,'utf8').split(/\r?\n/).filter(l=>l.startsWith('T\t')).map(l=>l.split('\t'));
const sent=()=>fs.existsSync(path.join(rootDir,'local/calls'))||fs.existsSync(path.join(store,'desktop-replies'));
const key='53484952414e5549'+(41).toString(16).padStart(16,'0');
async function openPage(){await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('SHIRANUI');await until("!!document.querySelector('.guard-tab[data-view=all]')",'見せ方の切り替え');await ev("document.querySelector('.guard-tab[data-view=all]').click()");await until("document.querySelectorAll('.feed-list button').length===2",'検知の一覧')}
const press=()=>ev("document.querySelector('.guard-task button').click()");

// 1. SHIRANUI のプロジェクトが登録されていなければ、作らずに理由を出す
await openPage();
assert.deepEqual(await texts('.feed-list button'),['powershell.exe','sample.exe']);
assert.equal(await text('.guard-task button'),'作業キューで調査');
assert((await text('.guard-task small')).includes('登録だけでは AI に送りません'));
await press();
await until("document.querySelector('.feature-status')?.textContent.includes('SHIRANUIプロジェクトが登録されていません')",'登録なしの知らせ');
assert.equal(tasks().length,1);

// 2. 検知 → 調査タスク（下書き）。登録だけでは送らない
space(true);await click('更新');await openPage();
await press();
await until("document.querySelector('.heading h2')?.textContent.includes('検知 #41')",'調査タスク');
const body='SHIRANUIの検知 #41 を調査してください。以下は検知記録です。\n\n2026-12-11T12:00:00Z　高　encoded-command\nエンコードされたコマンド\nC:\\Windows\\System32\\powershell.exe';
await until("document.querySelector('.composer textarea')?.value==="+JSON.stringify(body),'下書き'); // 詳細は履歴を読んだあとで描き直すので、入るまで待つ
assert.equal(await text('.composer h3'),'この内容で AI に依頼（まだ送っていません）');
assert.equal(await text('#status'),'調査タスクを作りました（まだ AI には送っていません）');
let made=tasks().filter(t=>t[20]===key);
assert.equal(made.length,1);assert.equal(made[0][1],guard);assert.equal(made[0][2],'検知 #41　powershell.exe');assert.equal(made[0][4],'0');assert.equal(made[0][19],'');
assert(!sent(),'登録しただけで送っている');
// SHIRANUI の検知記録は書き換えていない
assert.deepEqual(fs.readdirSync(path.join(shared,'LocalGuardAI')),['alert-feed.json']);

// 3. 再訪：同じ検知は作り直さず、そのタスクを開く。別の検知はまだ「作業キューで調査」
await openPage();
assert.equal(await text('.guard-task small'),'この検知の調査タスクがあります（未着手）。');
assert.equal(await text('.guard-task button'),'調査タスクを開く');
await ev("document.querySelectorAll('.feed-list button')[1].click()");await wait(200);
assert.equal(await text('.guard-task button'),'作業キューで調査');
await ev("document.querySelectorAll('.feed-list button')[0].click()");await wait(200);
await press();
await until("document.querySelector('.heading h2')?.textContent.includes('検知 #41')",'同じタスク');
assert.equal(await text('#status'),'登録済みの調査タスクを開きました');
assert.equal(tasks().length,2);assert.equal(tasks().filter(t=>t[20]===key).length,1);
assert(!sent());

// 4. 履歴にない検知の番号・不正な番号は受け付けない
const call=alert=>ev("window.__TAURI__.core.invoke('guard_task',"+JSON.stringify({alert})+").then(()=>'made',e=>String(e))");
assert.equal(await call('99'),'この検知は現在の履歴にありません。表示を更新してください');
for(const bad of ['0','-1','41x',''])assert.equal(await call(bad),'検知IDを取得できません');
assert.equal(tasks().length,2);
console.log('PASS guard: no project refused, alert to draft task without sending, alert records untouched, revisit opens the same task, unknown/bad ids refused');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

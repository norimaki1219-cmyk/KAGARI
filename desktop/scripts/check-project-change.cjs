// タスクのプロジェクトを変える窓の検証（project-change.js・set_task_project）。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 変えると行が新しいプロジェクトへ移り、会話の履歴・状態・下書きが残ること。子タスクあり・実行中・画面が古いときは断り、台帳を変えないこと。
const {launch,taskRow,writeRun,assert,fs,path}=require('./harness.cjs');
const {execFileSync}=require('node:child_process');
(async()=>{
const rootDir=path.resolve(process.argv[2]),one=path.join(rootDir,'project'),two=path.join(rootDir,'second'),store=path.join(rootDir,'local/RustAIWorkspace'),file=path.join(store,'workspace.tsv');
const [MOVE,TOP,KID,RUN]=['a','b','c','d'].map(c=>c.repeat(32));
fs.writeFileSync(file,['V\t0','P\t'+one,'P\t'+two,
 taskRow({project:one,title:'登録先ちがい',state:1,id:MOVE,parent:TOP,history:'100-01'}),
 taskRow({project:one,title:'親の作業',state:1,id:TOP}),
 taskRow({project:one,title:'子の作業',state:1,id:KID,parent:TOP}),
 taskRow({project:one,title:'実行中の作業',state:1,id:RUN,history:'200-01'})].join('\n')+'\n');
writeRun(rootDir,'100-01','20261214-080000',{request:'架空の依頼',reply:'架空の回答'});
writeRun(rootDir,'200-01','20261214-090000',{request:'架空の依頼'});
const born=execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+process.pid+').StartTime.ToFileTimeUtc()'],{encoding:'utf8'}).trim();
fs.writeFileSync(path.join(store,'history/200-01/20261214-090000/worker.id'),process.pid+' '+born);
const row=id=>fs.readFileSync(file,'utf8').split('\n').map(l=>l.split('\t')).find(r=>r[0]==='T'&&r[20]===id);
const k=await launch(rootDir,19142);
try{
const {ev,text,until,click}=k,q=s=>JSON.stringify(s);
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
const line=id=>"document.querySelector('.task[data-key=\""+id+"\"]')";
async function open(id){
 await until('!!'+line(id),'行');
 await ev("(()=>{const b="+line(id)+",r=b.getBoundingClientRect();b.closest('.task-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))})()");
 await until("!!document.querySelector('.task-menu')",'行のメニュー');
 await ev("[...document.querySelectorAll('.task-menu button')].find(b=>b.getAttribute('aria-label')==='プロジェクトを変更…').click()");
 await until("!!document.querySelector('.project-picker[open]')",'プロジェクトを変更する窓');
}
const options=()=>ev("[...document.querySelectorAll('.project-picker option')].map(o=>o.value)");
const save="[...document.querySelectorAll('.project-picker button')].find(b=>b.getAttribute('aria-label')==='変更する')";
const choose=p=>ev("(()=>{const l=document.querySelector('.project-picker select');l.value="+q(p)+";l.dispatchEvent(new Event('change'))})()");
const close=async()=>{await ev("document.querySelector('.project-picker').close()");await until("!document.querySelector('.project-picker')",'閉じる')};

// 1. 今のプロジェクトは候補に出ない。選ぶまで押せない。親から外れることを先に見せる
await open(MOVE);
assert.deepEqual(await options(),[two]);assert.equal(await ev(save+'.disabled'),true);
assert((await text('.project-picker')).includes('今の親タスクからは外れます'));
// 2. 変える：台帳のプロジェクトだけが変わり、親から外れ、状態・履歴は残る。画面にも出る
await choose(two);assert.equal(await ev(save+'.disabled'),false);await ev(save+'.click()');
await until("(document.querySelector('#status')?.textContent||'').includes('「登録先ちがい」のプロジェクトを')",'変えた知らせ');
let r=row(MOVE);assert.equal(r[1],two);assert.equal(r[21]||'','');assert.equal(r[4],'1');assert.equal(r[12],'100-01');
assert.equal(row(KID)[1],one);
await ev(line(MOVE)+'.click()');await until("(document.querySelector('#detail')?.textContent||'').includes('架空の回答')",'前の会話');

// 3. 断る：子タスクあり・実行中。理由を窓に出し、台帳は変えない
for(const [id,why] of [[TOP,'子タスクが1件'],[RUN,'実行中']]){
 const was=row(id).join('\t');await open(id);await choose(two);await ev(save+'.click()');
 await until("(document.querySelector('.project-picker')?.textContent||'').includes("+q(why)+")",why);
 assert.equal(row(id).join('\t'),was);await close();
}
// 4. 画面が古いとき・ないプロジェクトは断る
const call=args=>ev("window.__TAURI__.core.invoke('set_task_project',"+JSON.stringify(args)+").then(()=>'ok',e=>String(e))");
assert((await call({key:MOVE,project:one,expected:one})).includes('ほかの所で変更されています'));
assert((await call({key:MOVE,project:path.join(rootDir,'none'),expected:two})).includes('プロジェクトが見つかりません'));
assert.equal(row(MOVE)[1],two);
console.log('PASS project-change: moved with history and state kept, parent dropped, children/running/stale/unknown refused without touching the store');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

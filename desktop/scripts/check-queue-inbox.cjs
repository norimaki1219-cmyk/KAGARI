// 受け箱（queue-inbox）の取り込みの検証。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 起動の前に届いていた分割登録と、開いたまま届いた分割登録・完了の知らせが、押さなくても台帳と一覧に入ること、
// 親の下に付くこと、同じ名前は二重に入らないこと、形の合わない行だけが失敗に数えられること、元の行が変わらないことを見る。
const {launch,taskRow,writeSpace,wait,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const inbox=path.join(store,'queue-inbox'),PARENT='a'.repeat(32),OTHER='b'.repeat(32),HISTORY='100-01';
const kept=taskRow({project,title:'関係のない作業',state:1,id:OTHER,note:'残る%0Aメモ'});
writeSpace(rootDir,project,[taskRow({project,title:'親の作業',state:1,id:PARENT,history:HISTORY}),kept]);
fs.mkdirSync(inbox,{recursive:true});
// 本物の書き手（queue_result.ps1）と同じく、書き終えてから名前を変えて届ける
const put=(name,body)=>{const tmp=path.join(inbox,name+'.tmp');fs.writeFileSync(tmp,body);fs.renameSync(tmp,path.join(inbox,name))};
const queue=(name,rows)=>put(name+'.queue',[project,'claude','parent:'+HISTORY,...rows.map(r=>r.join('\t'))].join('\r\n')+'\r\n');
const lines=()=>fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split(/\r?\n/);
const tasks=()=>lines().map(l=>l.split('\t')).filter(r=>r[0]==='T');
const find=title=>tasks().filter(r=>r[2]===title);
const left=()=>fs.readdirSync(inbox).filter(n=>/\.(queue|status)$/.test(n));
queue('before-start',[['#1 先に届いた作業','手順1','条件1'],['#2 先に届いた作業','手順2','']]);
const k=await launch(rootDir,19151);
try{
const {ev,cdp}=k;
const shown=title=>ev("[...document.querySelectorAll('.tasklist .task')].some(b=>b.textContent.includes("+JSON.stringify(title)+"))");
async function eventually(test,what){for(let i=0;i<450;i++){if(await test())return;await wait(100)}assert.fail(what+'\n'+left().join()+'\n'+await ev('document.body.innerText.slice(0,800)'))}
await cdp('Page.bringToFront');
// 1. 起動の前に届いていた物
await eventually(()=>find('#1 先に届いた作業').length===1&&!left().length,'起動の前に届いた分割登録が入らない');
// 印のない作業は「実行」の一覧に出る（開いた直後は「計画」）
await k.until("!!document.querySelector('.cycle')",'フェーズの切り替え');await ev("[...document.querySelectorAll('.cycle button')].find(b=>b.getAttribute('aria-label')==='実行').click()");
await eventually(()=>shown('#2 先に届いた作業'),'起動の前に届いた分が一覧に出ない');
const first=find('#1 先に届いた作業')[0];
assert.deepEqual([first[3],first[4],first[16],first[21]],['1','0','手順1',PARENT],'担当・未着手・手順・親');
assert.ok(lines().includes('CC\t条件1'),'完了条件');
// 2. 開いたまま届いた物（画面には触らない）。同じ名前は足さず、手順のない行だけ失敗に数える
queue('while-open',[['#1 先に届いた作業','別の手順',''],['#3 あとから届いた作業','手順3',''],['#4 手順がない','','']]);
await eventually(()=>find('#3 あとから届いた作業').length===1&&!left().length,'開いたまま届いた分割登録が入らない');
await eventually(()=>shown('#3 あとから届いた作業'),'開いたまま届いた分が一覧に出ない');
assert.equal(find('#3 あとから届いた作業')[0][21],PARENT);
assert.equal(find('#1 先に届いた作業').length,1,'二重に入らない');assert.equal(find('#1 先に届いた作業')[0][16],'手順1');
assert.equal(find('#4 手順がない').length,0);
assert.deepEqual(lines().filter(l=>l.startsWith('QR\t')).map(l=>l.split('\t').slice(3)),[['0','0','#1 先に届いた作業','#2 先に届いた作業'],['1','1','#3 あとから届いた作業']]);
// 3. 状態の知らせ
const key='c'.repeat(32);put(key+'.status',[key,first[20],'0','3'].join('\t'));
await eventually(()=>find('#1 先に届いた作業')[0][4]==='3'&&!left().length,'完了の知らせが入らない');
assert.equal(fs.readFileSync(path.join(inbox,key+'.receipt'),'utf8'),'saved');
// 4. 元の行はそのまま
assert.ok(lines().includes(kept),'関係のない行が変わった');assert.equal(tasks().length,5);
console.log('PASS queue inbox: items delivered before start and while open are imported and shown without a click, parent and condition kept, no duplicates, bad row counted, status applied, other rows untouched');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
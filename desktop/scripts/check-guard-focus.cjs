// SHIRANUI の検知の見せ方の検証（guard-focus.js）。隔離した保存フォルダーと架空の検知記録を使う。実際の SHIRANUI の記録・設定には触れない。
// 同じ動きが何十件あっても1行にまとまり、高い検知が先頭に出ること、低い検知は「記録のみ」に分かれること、
// まとめても1件も消えないこと（中身・「すべて」）、「要確認」「重要度が不明」は低くても「確認する」に出ることを見る。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),guard=path.join(rootDir,'shiranui'),store=path.join(rootDir,'local/RustAIWorkspace');
const shared=path.join(rootDir,'programdata'),feed=path.join(shared,'LocalGuardAI/alert-feed.json');
fs.mkdirSync(path.dirname(feed),{recursive:true});
let next=1000;
const at=min=>new Date(Date.UTC(2026,11,11,12)-min*60000).toISOString();
const alert=(min,severity,score,rule,image,parent,more={})=>({id:next--,first_utc:at(min+1),last_utc:at(min),severity,score,rule,image,target:'',reason:'架空の理由',occurrences:1,verdict:null,path:{nodes:[{image:'C:\\Apps\\'+parent,start:at(min+2)},{image,start:at(min+1)}],events:[]},...more});
const temp=n=>'C:\\Users\\sample\\AppData\\Local\\Temp\\'+n;
const rows=[
 ...Array.from({length:30},(_,i)=>alert(i*10,'medium',50,'script_network','C:\\Tools\\v'+(i%3)+'\\pwsh.exe','agent.exe',{occurrences:5})),
 ...['aqwz.k1p','rtyx.m2n','plok.j3h'].map((n,i)=>alert(i*7+3,'medium',50,'novel_program',temp(n)+'\\bin\\updater.exe','setup.exe')),
 alert(5,'medium',50,'novel_program',temp('aqwz.k1p')+'\\bin\\other.exe','setup.exe'), // 同じ場所でも、別のプログラムは別の行
 alert(400,'high',80,'office_script','C:\\Windows\\System32\\wscript.exe','WINWORD.EXE'), // いちばん古い
 alert(8,'low',25,'novel_launch','C:\\Tools\\marked.exe','shell.exe',{verdict:'suspicious'}),
 alert(9,undefined,undefined,'new_rule','C:\\Tools\\unknown.exe','shell.exe'),
 ...Array.from({length:163},(_,i)=>alert(i,'low',25,'novel_program','D:\\work\\crate-'+i+'\\build-script-build.exe','cargo.exe'))];
assert.equal(rows.length,200);
const write=list=>fs.writeFileSync(feed,JSON.stringify({generatedUtc:'2026-12-11T12:30:00Z',alerts:list}));write(rows);
const before=fs.readFileSync(feed,'utf8');
fs.writeFileSync(path.join(store,'workspace.tsv'),['V\t0','P\t'+project,'P\t'+guard,taskRow({project,title:'ふだんの仕事',state:1,id:'a'.repeat(32)})].join('\n')+'\n');
const k=await launch(rootDir,19141,{ProgramData:shared});
try{
const {ev,text,texts,until,click}=k,q=s=>JSON.stringify(s);
const open=async()=>{await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('SHIRANUI');await until("!!document.querySelector('.guard-tab')",'検知の画面')};
const tab=id=>ev("document.querySelector('.guard-tab[data-view="+id+"]').click()");
const names=()=>ev("[...document.querySelectorAll('.guard-row')].map(b=>b.getAttribute('aria-label'))");
await open();

// 1. 開いた直後は「確認する」だけ。いちばん古くても、高い検知が先頭。同じ動きは1行。「要確認」と重要度が不明の物も出る
assert.equal(await ev("document.querySelector('.guard-tab[aria-pressed=true]').dataset.view"),'look');
assert.deepEqual(await texts('.guard-tab'),['確認する6種類（37件）','記録のみ1種類（163件）','すべて200件']);
const look=await names();
assert.equal(look[0],'高　Officeからスクリプト起動　wscript.exe　1 回');
assert.deepEqual([...look].sort(),['高　Officeからスクリプト起動　wscript.exe　1 回','注意　スクリプトの外部通信　pwsh.exe　150 回','注意　初めてのプログラム　updater.exe　3 回','注意　初めてのプログラム　other.exe　1 回','低　初めての起動の組み合わせ　marked.exe　1 回','未分類　new_rule　unknown.exe　1 回'].sort());
assert.equal(await text('.feed-reader h3'),'wscript.exe');
// 高い検知の行は、ほかの行と違う色で出る
const color=label=>ev("getComputedStyle([...document.querySelectorAll('.guard-row')].find(b=>b.getAttribute('aria-label').startsWith("+q(label)+"))).borderLeftColor");
assert.notEqual(await color('高'),await color('注意'));
// 件数のない古い書き出しでは、200件の上限に当たっていることを、いつからの記録かと一緒に知らせる
assert((await text('.guard-span')).includes('新しい200件だけ'));

// 2. まとめた中身は1件も消えない。場所も全部見える。一時フォルダーの物には「問題なし」で減ると書かない
const pick=label=>ev("[...document.querySelectorAll('.guard-row')].find(b=>b.getAttribute('aria-label').includes("+q(label)+")).click()");
await pick('updater.exe');
assert.equal(await ev("document.querySelectorAll('.guard-member').length"),3);
for(const n of ['aqwz.k1p','rtyx.m2n','plok.j3h'])assert((await text('.guard-members')).includes(n),n);
assert((await text('.guard-advice')).includes('次の起動はまた新しい検知になります'));
await pick('pwsh.exe');assert.equal(await ev("document.querySelectorAll('.guard-member').length"),30);
assert((await text('.guard-advice')).includes('アラートを判断する'));

// 3. 「記録のみ」と「すべて」。検索はまとめた中身にも当たる
await tab('quiet');assert.deepEqual(await names(),['低　初めてのプログラム　build-script-build.exe　163 回']);
assert.equal(await ev("!!document.querySelector('.guard-advice')"),false);
const find=v=>ev("(()=>{const i=document.querySelector('.feed-filters input');i.value="+q(v)+";i.dispatchEvent(new Event('input'))})()");
await find('crate-77');assert.equal((await names()).length,1);await find('crate-999');assert.equal((await names()).length,0);await find('');
await tab('all');assert.equal(await ev("document.querySelectorAll('.feed-list button').length"),200);

// 4. まとめた検知から調査タスクを作ると、同じ形の新しい検知が増えても、そのタスクに戻れる
await tab('look');await pick('pwsh.exe');await ev("document.querySelector('.guard-task button').click()");
await until("document.querySelector('.heading h2')?.textContent.includes('pwsh.exe')",'調査タスク');
write([{...rows[0],id:2000,last_utc:at(-5)},...rows.slice(0,199)]);
await open();await pick('pwsh.exe');
assert.equal(await text('.guard-task button'),'調査タスクを開く');
assert.equal(fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split('\n').filter(l=>l.startsWith('T\t')).length,2);

// 5. 「問題なし」でも注意以上に残った物は、理由と一緒に「確認する」に出す（隠さない）
write([{...rows[0],verdict:'benign'}]);await open();assert.equal((await names()).length,1);assert((await text('.guard-advice')).includes('まだ判断していない起動元'));

// 6. 確認する物がなければ、そう言う（空の一覧で終わらせない）
write(rows.slice(-3));await open();
assert.equal(await text('.feed-reader'),'確認が必要な検知はありません。');assert.equal(await ev("!!document.querySelector('.guard-span')"),false);
// 7. 段ごとの件数がある書き出しでは、SHIRANUI の履歴の足元と同じ文で出す（「新しい200件だけ」とは言わない）
const reopen=async(list,scope)=>{fs.writeFileSync(feed,JSON.stringify({generatedUtc:'2026-12-11T12:30:00Z',scope,alerts:list}));await click('ホーム');await until("!document.querySelector('.guard-tab')",'検知の画面を離れる');await open()};
const scope={important:{shown:2,total:2},medium:{shown:34,total:1234},low:{shown:164,total:5678}};
await reopen(rows,scope);
assert.equal(await text('.guard-span'),'保存している記録のうち、新しい順に 緊急・高・要確認 2 / 2件、注意 34 / 1,234件、低 164 / 5,678件 を表示。');
assert.equal((await text('body')).includes('新しい200件だけ'),false);
// 全部出ているときも件数は出すが、注意の色にはしない。形の合わない件数は使わず、これまでの知らせに戻る
await reopen(rows,{important:{shown:2,total:2},medium:{shown:34,total:34},low:{shown:164,total:164}});
assert.equal(await ev("!!document.querySelector('.guard-span')"),false);assert((await text('.guard-scope')).includes('低 164 / 164件'));
await reopen(rows,{important:{shown:3,total:2},medium:{shown:34,total:34}});
assert.equal(await ev("!!document.querySelector('.guard-scope')"),false);assert((await text('.guard-span')).includes('新しい200件だけ'));
assert.deepEqual(fs.readdirSync(path.dirname(feed)),['alert-feed.json']);
console.log('PASS guard-focus: '+JSON.parse(before).alerts.length+' alerts -> 6 rows to check, highest first, nothing dropped, low kept apart, unknown/suspicious shown, counts per level told (200 limit for old feeds), task reused');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

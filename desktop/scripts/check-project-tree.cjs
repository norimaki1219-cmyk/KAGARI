// プロジェクトの階層の検証（改善点の整理 B4。旧版の「エクスプローラーを階層化」の移し替え）。
// 実際のフォルダーの親子のとおりに並ぶこと、登録のない途中のフォルダーは見出しになること、選ぶと親が自動で開くこと、
// 開閉・選択・「自分で隠した」が次の起動に残ること、登録が消えたプロジェクトは選び直さないこと。隔離した保存フォルダーで確かめる。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
const {pathToFileURL}=require('node:url');
(async()=>{
// 0. 木の作り方（画面なし）：\\?\ 付き・大文字小文字・別の根・登録のない途中のフォルダー
const {projectForest}=await import(pathToFileURL(path.join(__dirname,'../src/project-tree.js')).href);
const shape=nodes=>nodes.map(n=>(n.path?'':'('+n.name+')')+(n.path?n.name:'')+(n.children.length?'['+shape(n.children)+']':'')).join(',');
assert.equal(shape(projectForest(['\\\\?\\D:\\.company','\\\\?\\D:\\.company\\os\\kagari','\\\\?\\d:\\.company\\OS\\shiranui','\\\\?\\D:\\.company\\eda','\\\\?\\D:\\.company\\dots\\game_creator','\\\\?\\D:\\.company\\dots','\\\\?\\D:\\.company\\dots\\game_creator\\TurfWars','C:\\work\\solo'])),
 'solo,.company[dots[game_creator[chromarch]],eda,(os)[kagari,shiranui]]'); // TurfWars は別名「chromarch」で出す
assert.equal(shape(projectForest(['D:\\work\\TurfWars'])),'TurfWars'); // .company の外の同じ名前は別名にしない
assert.equal(shape(projectForest(['D:\\a\\x','D:\\b\\y'])),'x,y'); // 共通の親が登録されていなければ、別々の根
assert.equal(shape(projectForest([])),'');

const rootDir=path.resolve(process.argv[2]),store=path.join(rootDir,'local/RustAIWorkspace'),tsv=path.join(store,'workspace.tsv');
const co=path.join(rootDir,'co'),kagari=path.join(co,'os','kagari'),shiranui=path.join(co,'os','shiranui'),eda=path.join(co,'eda'),solo=path.join(rootDir,'other','solo');
for(const d of [kagari,shiranui,eda,solo])fs.mkdirSync(d,{recursive:true});
const id=c=>c.repeat(32);
const space=projects=>fs.writeFileSync(tsv,['V\t0',...projects.map(p=>'P\t'+p),
 ...[[co,'全体の仕事','a'],[kagari,'KAGARIの仕事','b'],[shiranui,'SHIRANUIの仕事','c'],[eda,'EDAの仕事','d'],[solo,'別の根の仕事','e']].filter(([p])=>projects.includes(p)).map(([project,title,c])=>taskRow({project,title,state:1,id:id(c)}))].join('\n')+'\n');
space([kagari,co,solo,shiranui,eda]); // 登録の順はばらばら
let k=await launch(rootDir,19089);
try{
let {ev,text,texts,until,click,wait}=k;
const labels=()=>texts('.projects .project-label, .projects .project-group');
const tasksShown=()=>texts('.tasklist .task strong, .tasklist .task .title').then(v=>v.length?v:texts('.tasklist .task'));
const press=label=>ev("document.querySelector("+JSON.stringify('.projects [aria-label="'+label+'"]')+").click()");
const active=()=>text('.projects .active .project-label');
const pad=name=>ev("[...document.querySelectorAll('.projects .project-row')].find(r=>r.textContent.includes("+JSON.stringify(name)+"))?.style.paddingLeft");
const showAll=async()=>{await click('タスク');await until("!!document.querySelector('.projects')",'プロジェクト一覧');await ev("document.querySelector('[aria-label=全タスク]')?.click()");await wait(200)};

// 1. 親子のとおりに並ぶ。根は開いていて、その下は閉じている。登録のない os は見出し
await showAll();
assert.deepEqual(await labels(),['すべて','co','eda','os','solo']);
assert.deepEqual(await texts('.projects .project-group'),['os']);
assert.equal(await pad('eda'),'12px');assert.equal(await pad('solo'),'0px');
assert.equal(await ev("document.querySelector('.projects [aria-label=\"os を開く\"]').getAttribute('aria-expanded')"),'false');

// 2. 開く・閉じる。開き直しても項目は重ならない
await press('os を開く');
assert.deepEqual(await labels(),['すべて','co','eda','os','kagari','shiranui','solo']);
assert.equal(await pad('kagari'),'24px');
await press('os を閉じる');await press('os を開く');
assert.deepEqual(await labels(),['すべて','co','eda','os','kagari','shiranui','solo']);
await press('co を閉じる');assert.deepEqual(await labels(),['すべて','co','solo']);
await press('co を開く');assert.deepEqual(await labels(),['すべて','co','eda','os','kagari','shiranui','solo']);

// 3. 選ぶ：そのプロジェクトのタスクだけになる。閉じてあっても、選び替えると親が自動で開く
await press('kagari');await until("document.querySelector('.projects .active .project-label')?.textContent==='kagari'",'選択');
assert((await text('.tasklist')).includes('KAGARIの仕事')&&!(await text('.tasklist')).includes('EDAの仕事'));
await press('os を閉じる');assert.deepEqual(await labels(),['すべて','co','eda','os','solo']); // 自分で閉じることはできる
await ev("(()=>{const i=document.querySelector('.global-find input');i.value='SHIRANUIの仕事';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))})()");
await until("!!document.querySelector('.hit')",'検索結果');await ev("document.querySelector('.hit').click()");
await until("document.querySelector('.projects .active .project-label')?.textContent==='shiranui'",'親が自動で開く');
assert.deepEqual(await labels(),['すべて','co','eda','os','kagari','shiranui','solo']);

// 4. 次の起動に残る：選んだプロジェクト・開閉。「自分で隠した」一覧も隠れたまま
await press('kagari');await until("document.querySelector('.projects .active .project-label')?.textContent==='kagari'",'選択');
await wait(3000);k.close();await wait(1500);
k=await launch(rootDir,19089);({ev,text,texts,until,click,wait}=k);
await until("!!document.querySelector('.projects')",'再起動後の一覧');
assert.equal(await active(),'kagari');
assert.deepEqual(await labels(),['すべて','co','eda','os','kagari','shiranui','solo']);
await ev("document.querySelector('[aria-label=全タスク]')?.click()");await wait(300); // 起動直後は「計画」の絞り込みなので、全タスクにして確かめる
assert.equal(await active(),'kagari');
assert((await text('.tasklist')).includes('KAGARIの仕事')&&!(await text('.tasklist')).includes('EDAの仕事'));
await click('プロジェクト一覧');await until("!document.querySelector('.projects')",'一覧を隠す');
await wait(3000);k.close();await wait(1500);

// 5. 登録が消えたプロジェクトは選び直さない（すべてに戻る）。隠した一覧は隠れたままで、押せば戻る
space([co,solo,shiranui,eda]);
k=await launch(rootDir,19089);({ev,text,texts,until,click,wait}=k);
await until("!!document.querySelector('.tasklist')",'再起動後');
assert(await ev("!document.querySelector('.projects')"),'隠した一覧が出ている');
await click('プロジェクト一覧');await until("!!document.querySelector('.projects')",'一覧を出す');
assert.equal(await active(),'すべて');
assert.deepEqual(await labels(),['すべて','co','eda','os','shiranui','solo']);
console.log('PASS project tree: forest shape, nested by real folders, group headings, open/close without duplicates, select filters, auto-open on select, state kept across restart, user-hidden pane kept, removed project not reselected');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

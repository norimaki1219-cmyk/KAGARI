// タスクの資料の検証（改善点の整理 B2。旧版の「タスク資料」の移し替え）。
// 隔離した保存フォルダーと架空の資料で確かめる（実資料・ふだんの KAGARI には触れない。開く操作は書き出すだけ）。
// 同名の資料の見分け、見つからない（移動先は「移動先を探す」を押した資料だけ探す。候補 0/1・場所でない書き方は探さない）、
// 範囲の外、読み取り専用のプレビュー（空・テキスト・Markdown）、
// 「原本を開く」は文書だけ、候補は選んだものだけ、タスクにない資料は開かない。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const A='a'.repeat(32),B='b'.repeat(32),openedFile=path.join(store,'opened-file.txt');
const put=(rel,body)=>{const f=path.join(project,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,body)};
put('spec.md','# 仕様\n\n本文A');put('out/spec.md','# 結果\n\n本文B');put('archive/log.md','記録の本文');put('empty.md','');put('data.txt','x=1');put('tool.exe','x');put('cad/part.sc','x');
fs.writeFileSync(path.join(rootDir,'outside.md'),'外の資料');
const withDocs=taskRow({project,title:'資料のある仕事',state:1,id:A,history:'701'}).split('\t');withDocs[8]='spec.md';withDocs[9]='moved/log.md';withDocs[10]='out/spec.md';
fs.writeFileSync(path.join(store,'workspace.tsv'),['V\t0','P\t'+project,withDocs.join('\t'),taskRow({project,title:'資料のない仕事',state:0,id:B})].join('\n')+'\n');
const run=path.join(store,'history/701/001');fs.mkdirSync(run,{recursive:true});
fs.writeFileSync(path.join(run,'meta.txt'),'Codex');fs.writeFileSync(path.join(run,'request.md'),'資料を作る');fs.writeFileSync(path.join(run,'reply.md'),'作りました');
fs.writeFileSync(path.join(run,'task-materials.json'),JSON.stringify({log:'',result:'',inputs:['../outside.md','data.txt'],outputs:['empty.md','tool.exe','gone.md','out/spec.md','cad/part.sc','%LOCALAPPDATA%\\store\\log.md']}));
const k=await launch(rootDir,19088);
try{
const {ev,text,texts,until,wait}=k;
async function openTask(title){
 await ev("(()=>{const i=document.querySelector('.global-find input');i.value="+JSON.stringify(title)+";i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))})()");
 await until("!!document.querySelector('.hit')",'検索結果');await ev("document.querySelector('.hit').click()");
 await until("document.querySelector('#detail .heading h2')?.textContent.includes("+JSON.stringify(title)+")&&!!document.querySelector('#detail .materials')",'タスク');
}
// 詳細は履歴を読んだあとで描き直すので、資料の一覧が閉じていたら開き直して待つ
const folded=cond=>"(()=>{const f=document.querySelector('#detail .materials');if(!f)return false;if(!f.open)f.open=true;return "+cond+"})()";
const row=i=>"#detail .materials .material:nth-of-type("+i+")";
const press=(i,label)=>ev("[...document.querySelectorAll("+JSON.stringify(row(i)+' button')+")].find(b=>b.getAttribute('aria-label')==="+JSON.stringify(label)+").click()");
async function openedPath(){for(let i=0;i<50;i++){if(fs.existsSync(openedFile)){const v=fs.readFileSync(openedFile,'utf8');fs.rmSync(openedFile);return v}await wait(100)}assert.fail('開く先が書き出されません')}
const call=(name,args)=>ev("window.__TAURI__.core.invoke("+JSON.stringify(name)+","+JSON.stringify(args)+").then(v=>JSON.stringify(v),e=>'ERR '+String(e))");

// 1. 資料の一覧：プロジェクト › 種類 › 名前で見分ける（同じ名前の spec.md が2つ）。状態を分けて出す
await openTask('資料のある仕事');
await until(folded("document.querySelectorAll('#detail .materials .material').length===10"),'資料の一覧');
assert.equal(await text('#detail .materials summary'),'タスクの資料　10件');
assert.equal(await text('#detail .materials .material-context'),'選択中のタスク　project › 資料のある仕事');
assert.deepEqual(await texts('#detail .materials .material-head small.muted'),['project › 仕様書','project › 作業ログ','project › 成果物','project › 入力資料','project › 入力資料','project › 成果物','project › 成果物','project › 成果物','project › 成果物','project › 成果物']);
assert.deepEqual(await texts('#detail .materials .material-head strong'),['spec.md','moved/log.md','out/spec.md','../outside.md','data.txt','empty.md','tool.exe','gone.md','cad/part.sc','%LOCALAPPDATA%\\store\\log.md']);
const paths=await texts('#detail .materials .material-head .source-path');
assert(paths[0].endsWith('\\project\\spec.md')&&paths[2].endsWith('\\project\\out\\spec.md'),paths.join('|'));
// 一覧を出しただけでは移動先を探さない（候補は出ない）。場所でない書き方（環境変数）は、同じ名前のファイルがあっても探さない
assert.equal(await text(row(2)+' .material-state'),'見つかりません');
assert.equal(await ev("document.querySelectorAll('#detail .materials .material-candidates').length"),0);
assert.equal(await text(row(10)+' .material-state'),'見つかりません（ファイルの場所の書き方ではないので、移動先は探しません）');
assert.equal(await text(row(4)+' .material-state'),'このプロジェクトで参照できる範囲の外にあります（開きません。移動先も探しません）');
assert.equal(await text(row(8)+' .material-state'),'見つかりません');
// 押せるもの：読める文書は3つ、実行される種類は「原本を開く」なし、見つからない・範囲の外は何も開けない
const labels=i=>ev("[...document.querySelectorAll("+JSON.stringify(row(i)+' button')+")].map(b=>b.getAttribute('aria-label'))");
assert.deepEqual(await labels(1),['プレビュー','原本を開く','保存場所を開く']);
assert.deepEqual(await labels(7),['プレビュー','保存場所を開く']);
assert.deepEqual(await labels(2),['移動先を探す']);
assert.deepEqual(await labels(9),['CAD の画面で開く','保存場所を開く']);
assert.deepEqual(await labels(4),[]);assert.deepEqual(await labels(8),['移動先を探す']);assert.deepEqual(await labels(10),[]);
assert(!(await text(row(4))).includes('outside.md\\')&&!await ev("!!document.querySelector("+JSON.stringify(row(4)+' .source-path')+")"));

// 2. 読み取り専用のプレビュー：同名でも選んだほうの本文。Markdown・テキスト・空
await press(1,'プレビュー');await until("document.querySelector("+JSON.stringify(row(1)+' .material-view .markdown')+")?.textContent.includes('本文A')",'仕様書のプレビュー');
assert((await text(row(1)+' .material-view small')).startsWith('読み取り専用のプレビューです。元の資料は変更しません。'));
await press(3,'プレビュー');await until("document.querySelector("+JSON.stringify(row(3)+' .material-view .markdown')+")?.textContent.includes('本文B')",'成果物のプレビュー');
assert(!(await text(row(3)+' .material-view')).includes('本文A'));
await press(5,'プレビュー');await until("document.querySelector("+JSON.stringify(row(5)+' .material-view pre.material-text')+")?.textContent==='x=1'",'テキストのプレビュー');
await press(6,'プレビュー');await until("document.querySelector("+JSON.stringify(row(6)+' .material-view small')+")?.textContent==='本文が空です。'",'空の資料');
assert.equal(fs.readFileSync(path.join(project,'spec.md'),'utf8'),'# 仕様\n\n本文A');

// 3. 「原本を開く」「保存場所を開く」：そのタスクの資料だけ。候補は選んだものだけ
await press(3,'原本を開く');assert((await openedPath()).match(/^original\t.*\\project\\out\\spec\.md$/));
assert.equal(await text(row(3)+' .material-note'),'既定のアプリで開きました');
await press(1,'保存場所を開く');assert((await openedPath()).match(/^folder\t.*\\project\\spec\.md$/));
assert(!fs.existsSync(openedFile));
// 「移動先を探す」：押した資料だけ探す。候補があれば出し、なければそう書く。押す物は消える
await press(2,'移動先を探す');await until("document.querySelector("+JSON.stringify(row(2)+' .material-state')+")?.textContent==='見つかりません（移動先の候補 1件。自動では開きません）'",'移動先の候補');
assert.deepEqual(await labels(2),['この候補をプレビュー','この候補の保存場所を開く']);
assert.equal(await text(row(2)+' .material-candidates .source-path'),'archive\\log.md');
assert.equal(await text(row(8)+' .material-state'),'見つかりません');
await press(8,'移動先を探す');await until("document.querySelector("+JSON.stringify(row(8)+' .material-state')+")?.textContent==='見つかりません（移動先の候補はありません）'",'候補なし');
assert.deepEqual(await labels(8),[]);
await press(2,'この候補をプレビュー');await until("document.querySelector("+JSON.stringify(row(2)+' .material-view')+")?.textContent.includes('記録の本文')",'候補のプレビュー');
await press(2,'この候補の保存場所を開く');assert((await openedPath()).match(/^folder\t.*\\project\\archive\\log\.md$/));

await press(9,'CAD の画面で開く');assert((await openedPath()).match(/^cad\t.*\\project\\cad\\part\.sc$/));
assert.equal(await text(row(9)+' .material-note'),'CAD の画面（KATACHI）で開きました');

// 4. 断るもの：実行される種類の原本、範囲の外、見つからない資料、タスクにない資料、その資料の候補でないもの
const open=(label,kind,how,candidate=null)=>call('material_open',{key:A,kind,label,candidate,how});
assert.equal(await open('tool.exe','成果物','original'),'ERR この種類のファイルは、KAGARI からは開きません（保存場所を開いて確かめてください）');
assert.equal(await open('../outside.md','入力資料','original'),'ERR この資料は、このプロジェクトで参照できる範囲の外にあります。開きません。');
assert.equal(await call('material_text',{key:A,kind:'入力資料',label:'../outside.md',candidate:null}),'ERR この資料は、このプロジェクトで参照できる範囲の外にあります。開きません。');
assert.equal(await open('spec.md','仕様書','cad'),'ERR この種類のファイルは、CAD の画面では開きません');
assert.equal(await open('gone.md','成果物','folder'),'ERR ファイルが見つかりません。');
assert.equal(await open('archive/log.md','成果物','original'),'ERR このタスクの資料ではありません');
assert.equal(await open('moved/log.md','作業ログ','original','spec.md'),'ERR この資料の候補ではありません');
assert.equal(await open('moved/log.md','作業ログ','folder','..\\..\\outside.md'),'ERR この資料の候補ではありません');
assert.equal(await call('material_text',{key:B,kind:'仕様書',label:'spec.md',candidate:null}),'ERR このタスクの資料ではありません');
// 移動先を探すのも、そのタスクの見つからない資料だけ（ある資料・範囲の外・場所でない書き方・タスクにない資料は探さない）
const find=(label,kind,key=A)=>call('material_candidates',{key,kind,label});
assert.equal(await find('moved/log.md','作業ログ'),'["archive\\\\log.md"]');
assert.equal(await find('spec.md','仕様書'),'[]');assert.equal(await find('../outside.md','入力資料'),'[]');
assert.equal(await find('%LOCALAPPDATA%\\store\\log.md','成果物'),'[]');
assert.equal(await find('log.md','作業ログ'),'ERR このタスクの資料ではありません');assert.equal(await find('moved/log.md','作業ログ',B),'ERR このタスクの資料ではありません');
assert(!fs.existsSync(openedFile),'断ったのに開いている');

// 5. 資料のないタスク
await openTask('資料のない仕事');
await until(folded("document.querySelector('#detail .materials summary')?.textContent==='タスクの資料　0件'"),'0件');
assert((await text('#detail .materials .material-list')).includes('このタスクに記録されている資料はありません。'));
console.log('PASS materials: same names told apart, missing (candidates searched only on request, 0/1, not for non-paths), outside, read-only preview (markdown/text/empty), open original for documents only, open designs in the CAD window, chosen candidate only, refusals, no materials');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

// AIニュースの新着（まだ開いていない記事）とピン留めの検証。架空の記事と隔離した保存フォルダーを使う。
// 収集サービスが検証用の news.json を見ていることを確かめてから書き込む（実際の記事に触れないため）。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),file=path.join(rootDir,'local/RustAIWorkspace/news.json');
const base='https://news.example.com/',source='https://source.example.com/check-news';
const article=(id,category,title,more={})=>({category,title,summary:title+' の要約',significance:title+' の理由',url:base+id,source:'',collector:'dots',...more});
fs.writeFileSync(file,JSON.stringify({sources:[source],endpoints:{},lastPatrol:{},patrolReceipts:{},patrolHistory:{},readNewsUrls:[base+'a'],articles:[
 article('a','モデル・研究','記事A'),article('b','製品・機能','記事B'),article('c','製品・機能','記事C'),
 // 同じ URL から複数の記事が出たもの。既読・ピンは URL と題名の組で見分ける
 article('d','開発ツール','記事D1',{sharedSource:true}),article('d','開発ツール','記事D2',{sharedSource:true})]}));
writeSpace(rootDir,project,[taskRow({project,title:'ふだんの仕事',state:1,id:'a'.repeat(32)})]);
const k=await launch(rootDir,19131);
try{
const {ev,texts,text,until,click}=k;
const saved=()=>JSON.parse(fs.readFileSync(file,'utf8'));
const call=request=>ev("window.__TAURI__.core.invoke('feed_action',"+JSON.stringify({request})+").then(v=>JSON.stringify(v),e=>'失敗:'+e)");
const openPage=async()=>{await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('AIニュース');await until("document.querySelectorAll('.news-row').length===5",'記事の一覧')};
const titles=()=>ev("Array.from(document.querySelectorAll('.news-open'),b=>b.childNodes[1].textContent)");
const fresh=()=>ev("Array.from(document.querySelectorAll('.news-row.new .news-open'),b=>b.childNodes[1].textContent)");
const badges=()=>ev("Array.from(document.querySelectorAll('.news-badge')).filter(b=>b.getClientRects().length).length");
const row=(title,sel)=>"Array.from(document.querySelectorAll('.news-row')).find(r=>r.querySelector('.news-open').childNodes[1].textContent==="+JSON.stringify(title)+").querySelector('"+sel+"')";
const tick=(label,on)=>ev("(()=>{const b=Array.from(document.querySelectorAll('.map-controls label')).find(l=>l.textContent.startsWith("+JSON.stringify(label)+")).querySelector('input');if(b.checked!=="+on+")b.click()})()");
const options=()=>texts('.feed-filters select option');

// 0. 収集サービスが検証用の保存先を見ている。違えば、書き込む前に止める
assert.deepEqual(JSON.parse(await call({action:'news-state'})).sources,[source],'収集サービスが検証用の news.json を見ていない');

// 1. 新着：開いていない記事に札と太字、分類ごとの数
await openPage();
assert.deepEqual(await titles(),['記事A','記事B','記事C','記事D1','記事D2']);
assert.deepEqual(await fresh(),['記事B','記事C','記事D1','記事D2']);assert.equal(await badges(),4);
assert.equal(await ev("getComputedStyle("+row('記事B','.news-open')+").fontWeight"),'700');
assert.notEqual(await ev("getComputedStyle("+row('記事A','.news-open')+").fontWeight"),'700');
assert.deepEqual(await options(),['すべて（新着 4）','モデル・研究','製品・機能（新着 2）','開発ツール（新着 2）']);
assert.deepEqual(await texts('.map-controls label'),['未読のみ（新着 4）','ピン留めのみ（0）']);
assert.deepEqual(saved().readNewsUrls,[base+'a']); // 開いただけでは既読にしない

// 2. 記事を開くと、その記事だけ新着が消えて保存される
await ev(row('記事B','.news-open')+'.click()');
await until("document.querySelectorAll('.news-row.new').length===3",'新着が1つ減る');
assert.deepEqual(saved().readNewsUrls,[base+'a',base+'b']);
await ev(row('記事D1','.news-open')+'.click()');
await until("document.querySelectorAll('.news-row.new').length===2",'同じ URL の片方だけ既読');
assert.deepEqual(await fresh(),['記事C','記事D2']);
assert.equal((await options())[0],'すべて（新着 2）');

// 3. ピン：上に並び、読んでいた記事は開いたまま
await ev(row('記事C','.news-pin')+'.click()');
await until("document.querySelector('.news-open').childNodes[1].textContent==='記事C'",'ピンが上に並ぶ');
assert.equal(await ev(row('記事C','.news-pin')+'.textContent'),'★');
assert.equal(await text('.feed-reader h3'),'記事D1');
assert.equal(await ev(row('記事D1','.news-open')+".getAttribute('aria-pressed')"),'true');
assert.deepEqual(Object.keys(saved().pinnedJobs),[base+'c']);
assert(!saved().readNewsUrls.includes(base+'c'),'ピンを付けただけで既読にしている');

// 4. 絞り込み
await tick('ピン留めのみ',true);assert.deepEqual(await titles(),['記事C']);await tick('ピン留めのみ',false);
await tick('未読のみ',true);assert.deepEqual(await titles(),['記事C','記事D2']);await tick('未読のみ',false);

// 5. 画面を開き直しても残る
await openPage();
assert.deepEqual(await titles(),['記事C','記事A','記事B','記事D1','記事D2']);assert.deepEqual(await fresh(),['記事C','記事D2']);

// 6. 取り込み（巡回と同じ書き方）のあとも、ピンと既読は残る。ない記事はピンにできない
assert((await call({action:'news-import',key:'muse',text:JSON.stringify({items:[{category:'その他',title:'記事E',summary:'要約',significance:'理由',url:base+'e',source:''}]})})).includes('1件'));
assert.deepEqual(Object.keys(saved().pinnedJobs),[base+'c']);assert.equal(saved().articles.length,6);
assert.equal(await call({action:'news-pin',key:base+'none',value:true}),'失敗:記事が見つかりません');
await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('AIニュース');await until("document.querySelectorAll('.news-row').length===6",'取り込んだ記事');
assert.deepEqual(await titles(),['記事C','記事E','記事A','記事B','記事D1','記事D2']);

// 7. ピンを外すと元の並び。まとめて既読で新着が0になる
await ev(row('記事C','.news-pin')+'.click()');
await until("document.querySelector('.news-open').childNodes[1].textContent==='記事E'",'ピンを外す');
assert.deepEqual(Object.keys(saved().pinnedJobs),[]);
await click('この分類を既読にする');await until("!document.querySelector('.news-row.new')",'まとめて既読');
assert.equal(await badges(),0);assert.equal((await options())[0],'すべて');
console.log('PASS news: new marks and counts, read on open, pin to top and persisted, filters, import keeps marks, unknown article refused');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

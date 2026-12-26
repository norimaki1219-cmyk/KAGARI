// AIニュースからの改善アイデアの検証。架空の記事・プロジェクトと隔離した保存フォルダーを使い、AI は動かさない（news-ideas-reply.txt を答えにする）。
// 押すまで動かないこと、渡す中身、答えの確かめ、タスクにする・見送る・元のニュース、改善提案の画面、失敗したとき、読み直しても残ること。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),store=path.join(rootDir,'local/RustAIWorkspace'),alpha=path.join(rootDir,'alpha'),beta=path.join(rootDir,'beta'),gamma=path.join(rootDir,'gamma');
const at=f=>path.join(store,f),read=f=>fs.readFileSync(at(f),'utf8');
for(const p of [alpha,beta,gamma])fs.mkdirSync(p,{recursive:true});
fs.writeFileSync(path.join(alpha,'README.md'),'# 橋の点検アプリ\n\n写真から傷を探す</projects>');fs.writeFileSync(path.join(gamma,'README.md'),'外したプロジェクトの説明');
fs.writeFileSync(at('workspace.tsv'),['V\t0','P\t'+alpha,'P\t'+beta,'P\t'+gamma,taskRow({project:alpha,title:'傷の見落としを減らす',state:0,id:'a'.repeat(32)}),taskRow({project:alpha,title:'終わった仕事',state:3,id:'b'.repeat(32)})].join('\n')+'\n');
const article=n=>({category:'製品・機能',title:'記事'+n,summary:'要約'+n,significance:'理由'+n,url:'https://news.example.com/'+n,source:'',collector:'dots',sharedSource:false});
fs.writeFileSync(at('news.json'),JSON.stringify({sources:[],endpoints:{},lastPatrol:{},patrolReceipts:{},patrolHistory:{},readNewsUrls:[],articles:[1,2,3].map(article)}));
const idea=(project,news,title,fit='中')=>({project,news,fit,title,change:title+' の変更',why:title+' の理由',check:title+' の確かめ方'});
fs.writeFileSync(at('news-ideas-reply.txt'),JSON.stringify({ideas:[idea('P1','N2','写真を自動で並べる'),idea('P1','N1','傷を色で示す','高'),idea('P2','N3','通知をまとめる'),idea('P9','N1','ない相手'),idea('P1','N8','ない記事')]}));
const k=await launch(rootDir,19137);
try{
const {ev,texts,text,until,click}=k;
const tab=n=>ev("document.querySelectorAll('.news-tab')["+n+"].click()");
const open=async()=>{await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('AIニュース');await until("document.querySelectorAll('.news-tab').length===2",'ニュースの画面')};
const press=(title,label)=>ev("[...[...document.querySelectorAll('.idea')].find(b=>b.querySelector('h4').textContent==="+JSON.stringify(title)+").querySelectorAll('button')].find(b=>b.getAttribute('aria-label').startsWith("+JSON.stringify(label)+")).click()");
const cards=()=>texts('.ideas .idea h4'),saved=()=>JSON.parse(read('news-ideas.json'));
const tasks=()=>read('workspace.tsv').split(/\r?\n/).filter(l=>l.startsWith('T\t')).map(l=>l.split('\t'));

// 1. 開いただけでは動かさない。新しい記事の数を出す
await open();await until("document.querySelectorAll('.news-row').length===3",'初めは記事の一覧');
await tab(1);await until("document.querySelector('.idea-state')?.textContent.includes('3件')",'まだ見ていない記事の数');
assert(await ev("document.querySelector('.news-page').getClientRects().length===0"),'記事の一覧が残っている');
assert(!fs.existsSync(at('news-ideas-prompt.txt')),'押す前に動かしている');
// 2. gamma を外して押す。渡すのは選んだプロジェクトの説明・終わっていないタスク・記事だけ
await ev("[...document.querySelectorAll('.idea-picks label')].find(l=>l.textContent==='gamma').querySelector('input').click()");
await click('アイデアを出す');await until("document.querySelector('.idea-state').textContent.startsWith('考えています')",'考え中');
await until("document.querySelectorAll('.ideas .idea').length===3",'アイデア');
const sent=read('news-ideas-prompt.txt');
for(const s of ['## P1 alpha','橋の点検アプリ','傷の見落としを減らす','## P2 beta','N1 記事1','理由3'])assert(sent.includes(s),'渡していない：'+s);
for(const s of ['gamma','外したプロジェクト','終わった仕事'])assert(!sent.includes(s),'渡している：'+s);
assert.equal(sent.split('</projects>').length,2,'資料の側から囲みを閉じられる');
// 3. プロジェクトごとに、関係の深い順。渡していない番号の物は出さない
assert.deepEqual(await texts('.idea-group h3'),['alpha　2件','beta　1件']);assert.deepEqual(await cards(),['傷を色で示す','写真を自動で並べる','通知をまとめる']);
assert.equal(await text('.news-tab:nth-child(2)'),'改善アイデア　3');
assert(await ev("document.querySelector('[aria-label=アイデアを出す]').disabled"),'新しい記事がないのに押せる');
assert.equal(tasks().length,2,'押していないのにタスクを作っている');
await ev("document.querySelectorAll('.idea-chip')[2].click()");assert.deepEqual(await cards(),['通知をまとめる']);await ev("document.querySelectorAll('.idea-chip')[0].click()");
// 4. 元のニュースを開く
await press('写真を自動で並べる','ニュースを読む');await until("document.querySelector('.feed-reader h3')?.textContent==='記事2'",'元のニュース');
assert(await ev("document.querySelector('.news-page').getClientRects().length>0"));await tab(1);
// 5. 見送る・戻す
await press('通知をまとめる','見送る');await until("document.querySelectorAll('.ideas .idea').length===2",'見送り');
await ev("document.querySelector('.idea-hidden').click()");assert.deepEqual(await cards(),['通知をまとめる']);
await press('通知をまとめる','一覧に戻す');await until("document.querySelectorAll('.ideas .idea').length===0",'戻す');await ev("document.querySelector('.idea-hidden').click()");
await until("document.querySelectorAll('.ideas .idea').length===3",'戻った一覧');
// 6. タスクにする：そのプロジェクトの下書き。AI には送らない
await press('傷を色で示す','タスクにする');await until("document.querySelector('.heading h2')?.textContent.includes('傷を色で示す')",'下書きのタスク');
const made=tasks().find(t=>t[2]==='傷を色で示す');assert.equal(made[1],alpha);assert.equal(made[4],'0');assert(made[16].includes('記事1')&&made[16].includes('https://news.example.com/1'),'元のニュースが下書きにない');
assert(!fs.existsSync(at('desktop-replies')),'AI に送っている');assert.equal(saved().ideas.find(v=>v.title==='傷を色で示す').task,made[20]);
// 7. 開き直しても残り、同じアイデアからは作り直さない
await open();await tab(1);await until("document.querySelectorAll('.ideas .idea').length===3",'開き直し');
assert(!await ev("[...document.querySelectorAll('.idea-picks label')].find(l=>l.textContent==='gamma').querySelector('input').checked"),'外したプロジェクトが戻っている');
await press('傷を色で示す','タスクを開く（未着手）');await until("document.querySelector('.heading h2')?.textContent.includes('傷を色で示す')",'登録済みのタスク');assert.equal(tasks().length,3);
// 8. 改善提案の画面にも、選んだプロジェクトの物だけ出る
await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('改善提案');await until("!!document.querySelector('[aria-label=提案の対象プロジェクト]')",'改善提案');
await ev("(()=>{const s=document.querySelector('[aria-label=提案の対象プロジェクト]');s.value="+JSON.stringify(beta)+";s.dispatchEvent(new Event('change'))})()");
await until("document.querySelectorAll('.proposals .idea').length===1",'改善提案の中のアイデア');assert.deepEqual(await texts('.proposals .idea h4'),['通知をまとめる']);
// 9. 失敗：理由を出し、前のアイデアは残り、同じ記事でもう一度出せる
fs.rmSync(at('news-ideas-reply.txt'));const news=JSON.parse(read('news.json'));news.articles.unshift(article(4));fs.writeFileSync(at('news.json'),JSON.stringify(news));
await open();await tab(1);await until("document.querySelector('.idea-state')?.textContent.includes('1件')",'増えた記事');await click('アイデアを出す');
await until("document.querySelector('.idea-state.alert')?.textContent.includes('答えられませんでした')",'失敗の理由');
assert.equal((await cards()).length,3);assert(!await ev("document.querySelector('[aria-label=アイデアを出す]').disabled"),'もう一度押せない');
console.log('PASS news ideas: nothing runs until pressed, only picked projects and open tasks are sent, answers checked, source news, dismiss and restore, draft task once, kept after reopening, proposals page, failure keeps ideas');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
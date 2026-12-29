// KAGARI の中のブラウザの検証。隔離した保存フォルダーと、この PC の中だけの見本ページを使う。
// 見るもの：開くまで作らない・1枚だけ・離れても読み直さずに続きから出る・隠れたら止まる・KAGARI の命令が届かない・http(s) 以外を開かない。
const http=require('node:http');
const {launch,taskRow,writeSpace,wait,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace'),PORT=19147;
writeSpace(rootDir,project,[taskRow({project,title:'ブラウザの仕事',id:'c'.repeat(32)})]);
const hits={};
const server=http.createServer((q,r)=>{hits[q.url]=(hits[q.url]||0)+1;r.writeHead(200,{'content-type':'text/html; charset=utf-8'});
 r.write('<title>見本 '+q.url+'</title><body style="margin:0"><a id="new" target="_blank" href="/b" style="display:block;height:200px">次</a><script>window.n=0;setInterval(()=>window.n++,50)</script>');
 // /slow は、読み込みが3秒終わらないページ
 setTimeout(()=>r.end(),q.url==='/slow'?3000:0)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const k=await launch(rootDir,PORT);
// 見本ページの一覧（KAGARI の画面と同じ WebView2 の中に出る）
const pages=async()=>(await(await fetch('http://127.0.0.1:'+PORT+'/json/list')).json()).filter(t=>t.type==='page'&&!t.url.includes('tauri.localhost'));
async function count(n,what){for(let i=0;i<100;i++){if((await pages()).length===n)return;await wait(100)}assert.fail(what+'：'+JSON.stringify((await pages()).map(p=>p.url)))}
async function inPage(run){
 const ws=new WebSocket((await pages())[0].webSocketDebuggerUrl),waiting=new Map();let id=0;
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});ws.onmessage=e=>{const m=JSON.parse(e.data);waiting.get(m.id)?.(m.result)};
 const cdp=(method,params={})=>new Promise(r=>{waiting.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
 try{return await run(cdp,async expression=>(await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result?.value)}finally{ws.close()}
}
try{
const {ev,click}=k;
const until=(expression,what)=>Promise.race([k.until(expression,what),wait(30000).then(()=>assert.fail('30秒待っても出ない：'+what))]);
const address="document.querySelector('.browser-bar input').value",said="document.querySelector('.browser-page .feature-status').textContent";
const type=v=>ev("(()=>{const i=document.querySelector('.browser-bar input');i.value="+JSON.stringify(v)+";i.form.requestSubmit()})()");
// 1. 画面を出しただけでは、ページを作らない
await click('ブラウザ');
await until("!!document.querySelector('.browser-page .browser-area button')",'開く前の画面');
assert.equal((await pages()).length,0,'開く前は0枚');
// 2. http(s) 以外は開かない
for(const bad of ['file:///C:/Windows/win.ini','http://tauri.localhost/']){await type(bad);await until(said+"==='開けるのは http・https のページだけです'",bad)}
assert.equal((await pages()).length,0);
// 3. 開く
await type(base+'/a');await count(1,'1枚開く');
await until(address+"==="+JSON.stringify(base+'/a')+"&&document.querySelector('.browser-area').title==='見本 /a'",'アドレスと題');
// 4. ページの大きさが置き場所と同じで、知らせの文が出ても変わらない（変わるとページが読み込みのたびに揺れる）
const box=()=>ev("(()=>{const r=document.querySelector('.browser-area').getBoundingClientRect();return [r.width,r.height].map(Math.round).join()})()");
const area=await box();
await type('file:///C:/');await until(said+"!==''",'知らせ');assert.equal(await box(),area,'知らせで大きさが変わった');
await inPage(async(cdp,run)=>{
 const size=()=>run("innerWidth+','+innerHeight");
 for(let i=0;i<50&&await size()!==area;i++)await wait(100);
 assert.equal(await size(),area,'大きさ');
 // 5. KAGARI の命令は届かない
 assert.equal(await run("typeof window.__TAURI__+typeof window.__TAURI_INTERNALS__+typeof window.ipc"),'undefinedundefinedundefined');
 assert.equal(await run("fetch('http://ipc.localhost/workspace',{method:'POST',body:'{}'}).then(r=>r.text(),()=>'届かない')"),'届かない');
 // 6. 新しいタブを求めるリンクも、同じ1枚で開く
 // （描いた直後は押しても空振りすることがあるので、移るまで押し直す）
 for(let i=0;i<20&&!hits['/b'];i++){for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x:40,y:40,button:'left',clickCount:1});await wait(500)}
 assert.ok(hits['/b'],'リンクの先を読みに来ない');
});
await until(address+"==="+JSON.stringify(base+'/b'),'リンクの先');
assert.equal((await pages()).length,1,'1枚のまま');
await click('前のページ');await until(address+"==="+JSON.stringify(base+'/a')+"&&!document.querySelector('[aria-label=\"次のページ\"]').disabled",'戻る');
// 7. 「更新」を押しても読み直しにならない
await inPage((_,run)=>run('window.mark=1'));await click('更新');await wait(1500);
assert.equal(await inPage((_,run)=>run('window.mark')),1,'更新でページが読み直しになった');
// 8. 検索の結果が出ているあいだは隠れて止まり、閉じたら続きから動く（ページは手前に重なるので、隠さないと結果が見えない）
const ticks=()=>inPage((_,run)=>run('window.n')),from=await ticks();
await ev("(()=>{const i=document.querySelector('.global-find input');i.focus();i.value='ブラウザ';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()");
await until("!!document.querySelector('.search-results:not([hidden])')",'検索の結果');await wait(4000);
await ev("document.querySelector('.search-results').hidden=true");await wait(300);
const ran=await ticks()-from;assert.ok(ran>=0&&ran<45,'隠れているあいだも動いていた（50ミリ秒ごとの数え '+ran+'）');
await wait(1000);assert.ok(await ticks()-from>ran,'閉じても動き出さない');
// 9. いつものブラウザで開く
await click('いつものブラウザで開く');
// （PC が混んでいると、ファイルができてから中身が書かれるまで間があく。中身が入るまで待つ）
const out=path.join(store,'opened-url.txt'),opened=()=>fs.existsSync(out)?fs.readFileSync(out,'utf8'):'';
for(let i=0;i<100&&!opened();i++)await wait(100);
assert.equal(opened(),base+'/a');
// 10. サイドメニューで離れると隠れて止まり、戻ると読み直さずに続きから出る（2026-12-27 オーナーの依頼）
const reads=hits['/a'],left=await ticks();
for(const other of ['ホーム','AIニュース']){
 await click(other);await until("!document.querySelector('.browser-page')",other);await wait(4000);
 await click('ブラウザ');
 await until(address+"==="+JSON.stringify(base+'/a')+"&&document.querySelector('.browser-area').title==='見本 /a'&&!document.querySelector('[aria-label=\"次のページ\"]').disabled",'続きのアドレス・題・ボタン');
}
const stayed=await ticks()-left;
assert.equal(await inPage((_,run)=>run('window.mark')),1,'戻ったらページが読み直しになった');assert.equal(hits['/a'],reads,'戻ったら読みに行った');
assert.ok(stayed>=0&&stayed<90,'離れているあいだも動いていた（50ミリ秒ごとの数え '+stayed+'）');
await wait(1000);assert.ok(await ticks()-left>stayed,'戻っても動き出さない');
await inPage(async(_,run)=>{let size;for(let i=0;i<50&&(size=await run("innerWidth+','+innerHeight"))!==area;i++)await wait(100);assert.equal(size,area,'戻ったあとの大きさ')});
// 11. 開いてすぐ離れても1枚のまま。戻ると、そのページが読み直さずに出る
await type(base+'/c');await click('ホーム');await wait(2000);assert.equal((await pages()).length,1,'すぐ離れても1枚');assert.equal(hits['/c'],1);
await click('ブラウザ');await until(address+"==="+JSON.stringify(base+'/c')+"&&document.querySelector('.browser-area').title==='見本 /c'",'離れているあいだに開いたページ');
assert.equal(hits['/c'],1,'戻ったら読みに行った');
// 12. 読み込み中に開けないアドレスを入れたら、読み込みが終わっても理由の文が残り、次に開くと消える
const done=()=>inPage((_,run)=>run('document.readyState'));
await type(base+'/slow');await until(said+"==='読み込み中…'",'読み込み中の文');await type('file:///C:/');
await until(said+"==='開けるのは http・https のページだけです'",'読み込み中のエラー');assert.notEqual(await done(),'complete','読み込みが先に終わった');
for(let i=0;i<100&&await done()!=='complete';i++)await wait(100);assert.equal(await done(),'complete');await wait(500);
assert.equal(await ev(said),'開けるのは http・https のページだけです','読み込みが終わったらエラーの文が消えた');
await type(base+'/d');await until(address+"==="+JSON.stringify(base+'/d')+"&&"+said+"===''",'次に開くと文が消える');
if(process.env.KAGARI_BROWSER_MORE)await require(process.env.KAGARI_BROWSER_MORE)({k,pages,inPage,count,type,base,wait,rootDir});
console.log('KAGARI の中のブラウザの検証：PASS');
}finally{k.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)});

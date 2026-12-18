// コマンドの承認に新版から答える検証（改善の依頼 L16・Issue #29）。
// 隔離した保存フォルダーと架空の履歴を使う。実際の AI・CLI は起動しない。
// 依頼の実行プロセスの代わりは、この検証の node：worker.id に自分の番号を書き、承認の口（名前付きパイプ）を開いて答えを受け取る。
// 受け取った答えが「許可」なら架空のコマンドを実行した印を置いて回答を書き、「拒否」なら実行せずに回答を書く（本物の実行の側と同じく、答えのあとで承認の印を消す）。
// 確かめること：承認待ちの札・見出しの数・ホームの確認待ち、詳細に実行先とコマンドが出る、許可すると進む、拒否すると止まる、同じ承認に2回答えられない、
// プロセスがもう無い回の承認の印は承認待ちにしない。
const {launch,taskRow,writeSpace,writeRun,assert,fs,path}=require('./harness.cjs');
const {execFileSync}=require('node:child_process');
const net=require('node:net');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const id=c=>c.repeat(32);
const [A,B,C,D]=['a','b','c','d'].map(id);
writeSpace(rootDir,project,[
 taskRow({project,title:'許可する作業',state:1,id:A,history:'700-01'}),
 taskRow({project,title:'拒否する作業',state:1,id:B,history:'800-01'}),
 taskRow({project,title:'回答のある作業',state:2,id:C,history:'300-01'}),
 taskRow({project,title:'止まった作業',state:1,id:D,history:'900-01'})]);
const stamp='20261216-090000',run=folder=>path.join(store,'history',folder,stamp);
const created=BigInt(execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+process.pid+').StartTime.ToFileTimeUtc()'],{encoding:'utf8'}).trim());
// 承認の番号（32桁の小文字の16進）と、見せる文（実行の側 claude_approval.ps1 が書く形）
const prompts={
 [A]:{folder:'700-01',id:'0123456789abcdef0123456789abcd01',summary:'実行先　'+project+'\r\nツール　PowerShell\r\n\r\nWrite-Output 架空のコマンド（許可する）'},
 [B]:{folder:'800-01',id:'0123456789abcdef0123456789abcd02',summary:'実行先　'+project+'\r\nツール　Bash\r\n\r\nrm -rf ./架空のフォルダー'},
};
const answers={[A]:[],[B]:[]};
const servers=[];
for(const [key,p] of Object.entries(prompts)){
 writeRun(rootDir,p.folder,stamp,{request:'架空の依頼'});
 const dir=run(p.folder);
 fs.writeFileSync(path.join(dir,'meta.txt'),'Claude Code');
 fs.writeFileSync(path.join(dir,'worker.id'),process.pid+' '+created);
 fs.writeFileSync(path.join(dir,'approval-'+p.id+'.pending'),p.summary);
 const server=net.createServer(socket=>{
  const parts=[];socket.on('data',c=>parts.push(c));
  socket.on('end',()=>{
   const answer=Buffer.concat(parts).toString('utf8');answers[key].push(answer);
   // 実行の側：少し待ってから（そのあいだに押し直されても2回目は届かないことを見る）承認の印を消し、続きを進める
   setTimeout(()=>{
    fs.rmSync(path.join(dir,'approval-'+p.id+'.pending'),{force:true});
    if(answer==='A'+p.summary){fs.writeFileSync(path.join(dir,'ran.txt'),'架空のコマンドを実行した');fs.writeFileSync(path.join(dir,'reply.md'),'許可されたコマンドを実行して、作業を終えました。')}
    else fs.writeFileSync(path.join(dir,'reply.md'),'コマンドは拒否されたので、実行せずに作業を終えました。');
   },1500);
  });
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen('\\\\.\\pipe\\kagari-approval-'+p.id,ok)});
 servers.push(server);
}
// 回答のある作業（ふつうの確認待ち）
writeRun(rootDir,'300-01',stamp,{request:'架空の依頼',reply:'架空の回答'});
// 止まった作業：承認の印は残っているが、印のプロセスはもう無い（番号は同じでも、始まった時刻がちがう）→ 承認待ちにしない
writeRun(rootDir,'900-01',stamp,{request:'架空の依頼'});
fs.writeFileSync(path.join(run('900-01'),'worker.id'),process.pid+' '+(created+1n));
fs.writeFileSync(path.join(run('900-01'),'approval-0123456789abcdef0123456789abcd03.pending'),'実行先　x\r\nツール　Bash\r\n\r\necho 古い承認');

const k=await launch(rootDir,19121);
try{
const {ev,text,texts,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const badge=key=>ev("document.querySelector('.task[data-key="+q(key)+"] .run-badge')?.textContent??null");
async function waitFor(expression,what,seconds=15){for(let i=0;i<seconds*10;i++){if(await ev(expression))return;await wait(100)}assert.fail('待ち：'+what+'\n'+await ev("document.body.innerText.slice(0,900)"))}

// 1. ホーム：承認待ちを「次にすること」の先頭と、確認待ちの一覧の先頭に出す。数に含める。止まった回の古い承認は出さない
await until("!!document.querySelector('[aria-label=\"ホーム\"]')",'起動した直後の画面');
await click('ホーム');
await until("document.querySelector('.next-action h2')?.textContent==='許可する作業'",'ホームの次にすること');
assert.match(await text('.next-action .muted'),/　·　コマンドの承認待ち$/);
assert.equal(await text('.next-action button'),'承認の内容を確認');
assert.deepEqual(await texts('.home-queue .queue-task strong'),['許可する作業','拒否する作業','回答のある作業']);
assert.deepEqual(await texts('.home-queue .queue-task .reason'),['コマンドの承認待ち','コマンドの承認待ち','回答を確認']);
assert.equal(await text('.home-queue h3'),'確認待ち 3件');
assert.deepEqual(await texts('.home-queue .bar button'),['承認待ち 2件を開く','確認待ち 1件を開く']);

// 2. ホームの行を押すと、そのタスクの途中経過が開き、承認の内容（実行先・ツール・コマンド）と答えるボタンが出る
await ev("document.querySelector('.home-queue .queue-approval').click()");
await until("document.querySelector('.execution-brief h3')?.textContent==='？ 承認待ち'",'承認待ちの途中経過');
await until("!!document.querySelector('.approval-summary')",'承認の内容');
assert.equal(await text('.approval-summary'),prompts[A].summary);
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.approval-request button'),b=>[b.getAttribute('aria-label'),b.disabled])"),[['今回だけ許可',false],['拒否',false]]);
assert.equal(await text('.next-lead'),'AI がコマンドの承認を待っています。上の内容を確かめて、「今回だけ許可」か「拒否」を選びます。');
assert.match(await text('.brief-conclusion'),/^AI がコマンドを実行してよいか、あなたの承認を待っています（答えるまで作業は進みません）。開始 \d\d:\d\d/);
// 一覧の札と見出しの数。止まった回は「止まった」のまま
await until("document.querySelectorAll('.task .run-badge').length===4",'行の札');
assert.equal(await badge(A),'？ 承認待ち');
assert.equal(await badge(B),'？ 承認待ち');
assert.equal(await badge(C),'● 回答あり');
assert.equal(await badge(D),'■ 止まった');
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.run-counts button'),b=>b.getAttribute('aria-label'))"),['承認待ち 2件','止まった 1件']);
// 止まった回の古い承認には、画面からも答えられない（待っている承認として返らない）
assert.deepEqual(await ev("window.__TAURI__.core.invoke('approvals',{key:"+q(D)+"})"),[]);
assert.match(await ev("window.__TAURI__.core.invoke('answer_approval',{key:"+q(D)+",approval:'900-01~0123456789abcdef0123456789abcd03',summary:'x',allow:true}).then(()=>'ok',e=>String(e))"),/変更または終了/);
// 見せていた文とちがう文では答えられない（何も送らない）
assert.match(await ev("window.__TAURI__.core.invoke('answer_approval',{key:"+q(A)+",approval:"+q(prompts[A].folder+'~'+prompts[A].id)+",summary:'ちがう文',allow:true}).then(()=>'ok',e=>String(e))"),/内容が変わりました/);
assert.equal(answers[A].length,0);

// 3. 「今回だけ許可」：答えが実行の側に1回だけ届く。押し直し・2回目の呼び出しは断る。押さずに待つと回答に進む（作業中の行なので札は消える）
await click('今回だけ許可');
await until("document.querySelector('.approval-status')?.textContent==='許可しました。AI が続きを進めます。'",'許可の知らせ');
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.approval-request button'),b=>b.disabled)"),[true,true]);
assert.match(await ev("window.__TAURI__.core.invoke('answer_approval',{key:"+q(A)+",approval:"+q(prompts[A].folder+'~'+prompts[A].id)+",summary:"+q(prompts[A].summary)+",allow:false}).then(()=>'ok',e=>String(e))"),/もう答えました/);
await wait(400);
assert.deepEqual(answers[A],['A'+prompts[A].summary]);
// 「回答あり」の札は確認待ちのタスクだけ：作業中のままのこの行からは、承認待ちの札が消える
await waitFor("!document.querySelector('.task[data-key="+q(A)+"] .run-badge')",'許可のあとの回答');
assert(fs.existsSync(path.join(run(prompts[A].folder),'ran.txt')),'許可したコマンドが実行されていない');
await waitFor("document.querySelector('.execution-brief h3')?.textContent==='AIが報告した結果'",'許可のあとの途中経過');
assert.equal(await ev("document.querySelectorAll('.approval-request').length"),0);
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.run-counts button'),b=>b.getAttribute('aria-label'))"),['承認待ち 1件','止まった 1件']);

// 4. 「拒否」：拒否が届き、コマンドは実行されない。押さずに待つと回答に進む（作業中の行なので札は消える）
await click('承認待ち 1件');
await until("document.querySelectorAll('.task').length===1",'承認待ちだけの一覧');
assert.deepEqual(await texts('.task .list-name'),['拒否する作業']);
await ev("document.querySelector('.task[data-key="+q(B)+"]').click()");
await until("document.querySelector('.execution-brief h3')?.textContent==='？ 承認待ち'",'拒否する作業の途中経過');
await until("document.querySelector('.approval-summary')?.textContent==="+q(prompts[B].summary),'拒否する作業の承認の内容');
await click('拒否');
await until("document.querySelector('.approval-status')?.textContent==='拒否しました。AI はこのコマンドを実行しません。'",'拒否の知らせ');
await wait(400);
assert.deepEqual(answers[B],['D'+prompts[B].summary]);
// 承認待ちで絞った一覧からは外れる（数は0件。押すと絞り込みを外す）
await waitFor("document.querySelector('[aria-label=\"承認待ち 0件\"]')?.getAttribute('aria-pressed')==='true'&&document.querySelectorAll('.task').length===0",'拒否のあと、承認待ちの一覧から外れる');
await click('承認待ち 0件');
await until("document.querySelectorAll('.task').length===4",'絞り込みを外す');
assert.equal(await badge(B),null); // 作業中のままなので「回答あり」の札は出ない
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.run-counts button'),b=>b.getAttribute('aria-label'))"),['止まった 1件']);
assert(!fs.existsSync(path.join(run(prompts[B].folder),'ran.txt')),'拒否したコマンドが実行された');
assert.deepEqual(answers[A].length+answers[B].length,2);
console.log('コマンドの承認の検証：成功');
}finally{k.close();for(const s of servers)s.close()}
})().catch(e=>{console.error(e);process.exit(1)});

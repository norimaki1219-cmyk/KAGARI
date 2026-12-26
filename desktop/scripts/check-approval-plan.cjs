// 複数件の事前確認から実行時の照合までを、架空の CLI と名前付きパイプで確かめる。
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawnSync}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');

function plan(n){
 return Array.from({length:n},(_,i)=>({
  tool:i%2?'Bash':'PowerShell',command:i%2?'echo '+i:'Write-Output '+i,purpose:'検証 '+i,
  ...(i%2?{}:{timeout:30000})
 }));
}
function summary(items,dir){
 const lines=['今回の依頼のコマンド計画　'+items.length+'件','実行先　'+dir];
 items.forEach(({tool,command,purpose,timeout},i)=>{
  lines.push('【'+(i+1)+'】'+tool+'　'+purpose,command);
  if(timeout)lines.push('タイムアウト　'+timeout+' ms');
 });
 return lines.join('\r\n');
}

// 待つ上限（ミリ秒）。そろえばすぐ進むので、長くしても成功時の速さは変わらない。PC が混むと PowerShell の起動だけで10秒を超える。
const PROMPT_LIMIT=120000,WORKER_LIMIT=300000,CLEANUP_LIMIT=60000;

async function answer(items,decision){
 // 不正な計画は承認を出さずに終了する。
 if(!decision)return;
 let file;
 for(const end=Date.now()+PROMPT_LIMIT;!file&&Date.now()<end;){
  await wait(25);
  file=fs.readdirSync('.').find(name=>/^approval-[0-9a-f]{32}\.pending$/.test(name));
 }
 assert.ok(file,'承認が出なかった');
 const text=fs.readFileSync(file,'utf8');
 assert.equal(text,summary(items,process.cwd()));
 await reply(file,decision+text);
}
function reply(file,message){
 return new Promise((resolve,reject)=>{
  const pipe=net.connect('\\\\.\\pipe\\kagari-'+file.slice(0,-8),()=>pipe.end(message));
  pipe.once('error',reject).once('close',resolve);
 });
}
// 架空の CLI の側で検証に失敗したら、理由を残し、出ている承認を断って Worker を終わらせる（答えを待ち続けて、理由が時間切れに化けるため）。
async function giveUp(e){
 fs.writeFileSync('cli-error.txt',e.stack);
 for(const file of fs.readdirSync('.').filter(name=>name.endsWith('.pending')))await reply(file,'X').catch(()=>{});
 // Worker が相手（この node）を確かめてから答えを読み終えるまで残る
 for(const end=Date.now()+PROMPT_LIMIT;Date.now()<end&&fs.readdirSync('.').some(name=>name.endsWith('.pending'));)await wait(25);
 process.exit(1);
}

async function fakeCli(){
 const input=require('node:readline').createInterface({input:process.stdin})[Symbol.asyncIterator]();
 const receive=async()=>JSON.parse((await input.next()).value);
 const send=event=>console.log(JSON.stringify(event));
 const {items,decision,changes}=JSON.parse(fs.readFileSync('case.json','utf8'));
 const session_id='test-session',cwd=process.cwd();
 async function review(commands){
  send({type:'result',session_id,result:'```kagari-command-plan\n'+JSON.stringify(commands)+'\n```'});
  await answer(commands,decision);
  if(decision==='A')assert.equal((await receive()).type,'user');
 }
 let call=0;
 async function request(item,expected){
  const {tool:tool_name,purpose,...args}=item;
  const id='call-'+(++call);
  fs.writeFileSync('context-'+id+'.json',JSON.stringify({session_id,cwd,tool_name,tool_input:args,permission_mode:'default'}));
  send({type:'control_request',request_id:id,request:{subtype:'can_use_tool',tool_name,tool_use_id:id,input:args}});
  const {response}=await receive();
  assert.equal(response.request_id,id);
  assert.equal(response.response.behavior,expected);
 }
 await receive();
 await review(items);
 if(decision!=='A')return;
 for(const item of items)await request(item,'allow');
 // 変更分だけ追加の計画に出し、許可を得るまで通らないことを確かめる。
 if(changes.length){
  for(const item of changes)await request(item,'deny');
  await review(changes);
  for(const item of changes)await request(item,'allow');
 }
 send({type:'result',session_id,result:'ok'});
}

// 終わった直後の作業フォルダーは、ほかのプログラムがつかんでいて消せないことがある（EPERM）。放すのを待って消す。
// ここに来た時は CLI も終わっている（spawnSync は出力が閉じるまで待つ）ので、上限まで消せなくても、知らせるだけで失敗にはしない。
function remove(cwd){
 for(const end=Date.now()+CLEANUP_LIMIT;;){
  try{return fs.rmSync(cwd,{recursive:true,force:true})}
  catch(e){
   if(!['EPERM','EBUSY','ENOTEMPTY'].includes(e.code))throw e;
   if(Date.now()>end)return console.warn('検証用の一時フォルダーを消せませんでした（'+e.code+'）：'+cwd);
   Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);
  }
 }
}

function check(items,decision,problem,changes=[]){
 // TEMP の書き方（大文字小文字・短い名前）が実際のフォルダー名と違うと、CLI から見た場所と食い違うので、実際の名前にそろえる
 const cwd=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'kg-plan-')));
 try{
  fs.writeFileSync(path.join(cwd,'case.json'),JSON.stringify({items,decision,changes}));
  const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'check-approval-plan.ps1'),'-Worker'],{cwd,encoding:'utf8',timeout:WORKER_LIMIT,windowsHide:true});
  const cliError=path.join(cwd,'cli-error.txt');
  if(fs.existsSync(cliError))throw Error('架空の CLI の側で失敗：'+fs.readFileSync(cliError,'utf8'));
  if(run.error)throw run.error;
  assert.equal(run.status,problem?1:0,run.stderr+run.stdout);
  if(problem)assert.match(run.stderr,problem);
  else assert.equal(run.stdout.trim(),'ok '+(items.length+changes.length));
  const files=fs.readdirSync(cwd);
  assert.ok(!files.some(f=>f.endsWith('.pending')));
  const records=files.filter(f=>f.startsWith('human-decision-')).sort();
  const batches=decision?[items]:[];
  if(changes.length)batches.push(changes);
  assert.equal(records.length,batches.length);
  for(const [i,batch] of batches.entries()){
   const record=fs.readFileSync(path.join(cwd,records[i]),'utf8');
   assert.equal(record.split('\n')[0],decision==='A'?'許可':'拒否');
   assert.ok(record.endsWith(summary(batch,cwd)));
  }
 }finally{remove(cwd)}
}
if(process.argv[2]==='--cli')fakeCli().then(()=>process.stdin.destroy()).catch(giveUp);
else{
 for(const n of [1,2,32])check(plan(n),'A');
 const items=plan(4);
 check(items,'A',null,[{...items[0],timeout:1},{...items[1],command:'echo changed'}]);
 check(plan(2),'D',/利用者が事前計画を拒否/);
 for(const items of [[],plan(33),plan(1)[0]])check(items,null,/1～32件/);
 check([plan(1)],null,/表示できない操作/);
 check([...plan(1),{...plan(2)[1],timeout:0}],null,/タイムアウト値が不正/);
 console.log('コマンド計画の一括承認・拒否・件数・入力の検証：成功');
}

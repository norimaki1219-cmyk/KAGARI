import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 「次の作業依頼待ち」（未着手のうち、最新の依頼に回答が届いている物）を未着手と分けて見せる。状態ごとに文字とアイコンの色を変える。
async function check(){
 const task=(i,title,state,followup)=>({key:String(i).repeat(32),title,project:'demo',state,followup,named:0,linked:0,improvement:false,agent:'Codex'});
 const tasks=[task(1,'まだ',0,false),task(2,'回答受領',0,true),task(3,'進行',1,false),task(4,'確認',2,false),task(5,'済み',3,false),task(6,'済みの回答',3,true)];
 const calls=[];
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async name=>{
  calls.push(name);
  if(name==='workspace')return {tasks,projects:['demo'],links:[]};
  if(name==='run_glances')return {stamp:1,runs:[]};
  if(name==='take_activation')return '';
  return [];
 }}};
 const wait=async(test,what)=>{for(let i=0;i<150;i++){if(test())return;await new Promise(r=>setTimeout(r,30))}throw Error(what+' '+document.body.innerText.slice(0,160))};
 const same=(a,b,what)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(what+' '+JSON.stringify(a))};
 const rows=()=>[...document.querySelectorAll('.task-row .task')].map(b=>{
  const mark=b.querySelector('.task-state-icon'),name=b.querySelector('.list-name');
  return {name:name.textContent,state:mark.title,icon:getComputedStyle(mark).color,ink:getComputedStyle(name).color};
 });
 // 初めは未完了だけなので、全タスクにして確かめる（初めの表示は check-hide-done）
 await wait(()=>document.querySelector('[aria-label="全タスク"]'),'起動');document.querySelector('[aria-label="全タスク"]').click();
 await wait(()=>rows().length===6,'一覧が出ません');
 const all=rows(),follow='次の作業依頼待ち';
 // 確認待ちなどの状態は、回答が届いていても変えない
 same(all.map(r=>r.state),['未着手',follow,'作業中','確認待ち','完了','完了'],'状態の名前が違います');
 if(all.some(r=>r.icon!==r.ink))throw Error('文字とアイコンの色が違います '+JSON.stringify(all));
 if(new Set(all.slice(0,5).map(r=>r.ink)).size!==5)throw Error('状態ごとの色が分かれていません '+JSON.stringify(all.map(r=>r.ink)));
 const filter=async(value,names)=>{
  const s=document.querySelector('.task-filters select[aria-label="状態"]');s.value=value;s.dispatchEvent(new Event('change'));
  await wait(()=>rows().length===names.length,'絞り込み '+value);same(rows().map(r=>r.name),names,'絞り込み '+value);
 };
 const options=[...document.querySelectorAll('.task-filters select[aria-label="状態"] option')].map(o=>o.textContent);
 same(options,['未完了','すべての状態','未着手','作業中','確認待ち','完了',follow],'絞り込みの選択肢が違います');
 await filter('4',['回答受領']);await filter('0',['まだ']);await filter('-1',tasks.map(t=>t.title));
 // 依頼待ちは表示だけ。状態を選ぶ欄は4つのままで、保存されている「未着手」を指す
 document.querySelectorAll('.task-row .task')[1].click();
 await wait(()=>document.querySelector('.state-pick'),'状態の欄が出ません');
 const pick=document.querySelector('.state-pick'),select=pick.matches('select')?pick:pick.querySelector('select');
 same([select.value,...[...select.options].map(o=>o.textContent)],['0','未着手','作業中','確認待ち','完了'],'状態の欄が違います');
 return 'PASS '+all.slice(0,5).map(r=>r.ink.replace(/\s/g,'')).join(' ');
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-followup-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'followup-test',transformIndexHtml:{order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=8000','--window-size=1280,1000',
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:60000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

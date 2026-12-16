import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

async function check(){
 const tasks=Array.from({length:100},(_,i)=>({key:i.toString(16).padStart(32,'0'),title:'Task '+i,project:'demo',state:0,named:0,linked:0,improvement:false,agent:'demo'}));
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async(name,args)=>{
  if(name==='workspace')return {tasks,projects:['demo'],links:[]};
  if(name==='set_task_state')tasks.find(t=>t.key===args.key).state=args.state;
  if(name==='take_activation')return '';
  return [];
 }}};
 const list=()=>document.querySelector('.tasklist');
 const wait=async test=>{for(let i=0;i<100;i++){if(test())return;await new Promise(r=>setTimeout(r,30))}throw Error(document.body.innerText.slice(0,140))};
 await wait(()=>document.querySelectorAll('.task').length===100);
 const row=document.querySelectorAll('.task')[50];
 row.scrollIntoView({block:'center'});
 const before=list().scrollTop;
 if(before<500)throw Error('fixture too short');
 row.click();
 await wait(()=>document.querySelector('.task.active')?.title.startsWith('Task 50 '));
 const selected=list().scrollTop;
 list().scrollTop=640;
 const old=list(),pick=document.querySelector('.state-pick');
 pick.value='1';pick.dispatchEvent(new Event('change'));
 await wait(()=>old!==list());
 await new Promise(r=>setTimeout(r,100));
 const changed=list().scrollTop;
 document.querySelector('.heading [aria-label="詳細を広げる"]').click();
 if(list())throw Error('一覧が閉じていません');
 document.querySelector('.heading .actions button[aria-pressed]').click();
 const restored=list().scrollTop;
 if(selected!==before||changed!==640||restored!==640)throw Error(JSON.stringify({before,selected,changed,restored}));
 const filter=list().querySelector('input[type=search]');
 filter.value='Task';filter.dispatchEvent(new Event('input'));
 if(list().scrollTop!==0)throw Error('検索結果が先頭から表示されません');
 return 'PASS '+[before,selected,changed,restored,list().scrollTop].join(',');
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-scroll-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'scroll-test',transformIndexHtml: {order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=6000','--window-size=1280,800',
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:60000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}




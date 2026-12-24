import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// タスク一覧は、初めは未完了だけを出す（2026-12-24 オーナーの依頼）。架空の7件で確かめる。
async function check(){
 const task=(i,title,state,project='alpha')=>({key:String(i).repeat(32),title,project,state,followup:false,named:-1,linked:0,improvement:false,agent:'Codex',parent:''});
 const tasks=[task(1,'未着手の仕事',0),task(2,'作業中の仕事',1),task(3,'確認待ちの仕事',2),task(4,'済んだ仕事',3),task(5,'済んだ子',3),task(6,'ほかの仕事',0,'beta'),task(7,'済んだ別件',3,'gamma')];
 tasks[4].parent=tasks[0].key;
 let stamp=1;
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async(name,args)=>{
  if(name==='workspace')return {tasks:tasks.map(t=>({...t})),projects:['alpha','beta','gamma'],links:[]};
  if(name==='run_glances')return {stamp,runs:[]};
  if(name==='take_activation')return '';
  if(name==='set_task_state'){tasks.find(t=>t.key===args.key).state=args.state;stamp++;return null}
  return [];
 }}};
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const q=s=>document.querySelector(s),label=s=>q('[aria-label="'+s+'"]');
 const names=()=>[...document.querySelectorAll('.tasklist .task .list-name')].map(e=>e.textContent).sort();
 const wait=async(test,what)=>{for(let i=0;i<150;i++){if(test())return;await sleep(30)}throw Error(what+' ｜ '+names()+' ｜ '+document.body.innerText.replace(/\s+/g,' ').slice(0,200))};
 const list=(want,what)=>{const w=JSON.stringify([...want].sort());return wait(()=>JSON.stringify(names())===w,what)};
 const same=(a,b,what)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(what+' '+JSON.stringify(a))};
 const state=()=>q('.task-filters select[aria-label="状態"]'),pick=v=>{const s=state();s.value=[...s.options].find(o=>o.textContent===v).value;s.dispatchEvent(new Event('change'))};
 const project=name=>[...document.querySelectorAll('.projects button')].find(b=>b.textContent.trim()===name||b.getAttribute('aria-label')===name).click();
 const open=['未着手の仕事','作業中の仕事','確認待ちの仕事','ほかの仕事'],all=tasks.map(t=>t.title);
 await wait(()=>label('タスク'),'起動');
 // 起動した直後（計画で絞った一覧）も、状態は未完了
 same([state().selectedOptions[0].textContent,q('.task-filters').open],['未完了',false],'起動した直後の状態');
 // 1. タスクの一覧：完了は出ない。件数も未完了だけ。隠した件数を出す
 label('タスク').click();await list(open,'初めの一覧');
 same(q('.tasklist .count').textContent,'4件','見出しの件数');
 // 2. 「完了 n件も表示」・「すべての状態」・「完了」・「全タスク」では完了も出る。戻せる
 label('完了 3件も表示').click();await list(all,'完了も表示');
 same([state().selectedOptions[0].textContent,!!q('.done-note')],['すべての状態',false],'完了も出したあと');
 pick('未完了');await list(open,'未完了に戻す');
 pick('完了');await list(['済んだ仕事','済んだ子','済んだ別件'],'完了だけ');
 label('全タスク').click();await list(all,'全タスク');
 label('タスク').click();await list(open,'タスクを押すと初めの表示');
 // 3. 検索：完了の一致は件数で知らせる
 const search=v=>{const e=q('.tasklist input[type=search]');e.value=v;e.dispatchEvent(new InputEvent('input'))};
 search('済んだ仕事');await list([],'検索');await wait(()=>label('完了 1件も表示'),'検索で隠れた完了');
 label('完了 1件も表示').click();await list(['済んだ仕事'],'検索の結果に完了も出す');
 search('');label('タスク').click();await list(open,'検索を消す');
 // 4. 完了にすると一覧から外れ、「元に戻す」で戻る
 q('.task[aria-label="作業中の仕事"]').click();await wait(()=>q('#detail .state-pick')&&q('#detail h2').textContent==='作業中の仕事','詳細');
 {const e=q('#detail .state-pick'),s=e.matches('select')?e:e.querySelector('select');s.value='3';s.dispatchEvent(new Event('change'))}
 await list(open.filter(n=>n!=='作業中の仕事'),'完了にした行が外れる');
 await wait(()=>q('#status .undo'),'元に戻す');
 same(q('#status .status-text').textContent,'「作業中の仕事」を完了にしました。未完了の一覧から外れました','知らせ');
 q('#status .undo').click();await list(open,'元に戻す');await wait(()=>q('#detail h2').textContent==='作業中の仕事','元のタスク');
 // 5. 見ている間にほかの所で完了になっても、読んでいる詳細は閉じない
 tasks[1].state=3;stamp++;label('更新').click();
 await list(open.filter(n=>n!=='作業中の仕事'),'外で完了になった行');await sleep(200);
 same(q('#detail h2').textContent,'作業中の仕事','読んでいる詳細');
 // 6. 完了だけのプロジェクト：0件の理由と、完了を出すボタン
 project('gamma');await list([],'完了だけのプロジェクト');
 await wait(()=>q('#detail .empty')?.textContent==='gammaの未完了は0件です','0件の文');
 label('gammaの全タスクを表示').click();await list(['済んだ別件'],'全タスクを表示');
 project('beta');await list(['ほかの仕事'],'プロジェクトを変えると未完了に戻る');
 same(state().selectedOptions[0].textContent,'未完了','プロジェクトを変えたあとの状態');
 return 'PASS 初めは未完了だけ・完了も出せる・検索・元に戻す・詳細・完了だけのプロジェクト';
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-hide-done-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'hide-done-test',transformIndexHtml:{order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=40000','--window-size=1280,1000',
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:60000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

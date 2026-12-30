import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 作業の途中で書かれた質問（2026-12-30：回答は実行が終わるまで届かず、「終わるまで待ってください」とだけ出ていた）。
// 架空のデータで画面だけを動かす（本体・AI・保存フォルダーには触れない）。
// 1. 実行中に質問が書かれると、押さずに待つだけで、札・見出しの数・「次にすること」・質問の全文が出る。答えは返信の欄に入るだけで、送らない
// 2. 質問を残して止まった回は、選んだ答えをそのまま送れる
async function check(){
 const key='b'.repeat(32),run='342/000',question='途中の報告です。\n\n| ID | 課題 | 決めること | 選択肢 |\n|---|---|---|---|\n| T1 | 設定 | 設定を書き換えてよいか | おすすめ：書き換える<br>そのまま |';
 let kind='running';const sent=[];
 const turn={key:run,group:run,stamp:'1797400000000000000-0',request:'調べる依頼',reply:'',session:'s1',work_note:'',result_note:'',outputs:[],failed:false,agent:'Codex'};
 // 返信の下書きの置き場所（IndexedDB）は、時間を早回しする検証では読み終わらないので、同じ形の手元の入れ物に替える
 const drafts=new Map(),store={get:k=>({result:drafts.get(k)}),put:(v,k)=>(drafts.set(k,v),{}),delete:k=>(drafts.delete(k),{})};
 Object.defineProperty(window,'indexedDB',{value:{open:()=>{const r={result:{transaction:()=>{const tx={objectStore:()=>store};setTimeout(()=>tx.oncomplete());return tx}}};setTimeout(()=>r.onsuccess());return r}}});
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async(name,args)=>{
  if(name==='workspace')return {tasks:[{key,title:'途中で聞く作業',project:'demo',state:1,named:0,linked:0,improvement:false,agent:'Codex'}],projects:['demo'],links:[]};
  if(name==='history')return [turn];
  if(name==='run_glances')return {stamp:1,runs:[{key,run,kind,started:Date.now()-60000,last:Date.now()}]};
  if(name==='inspect_run')return {operations:[],stage:'',tool:'',latest:'',question:kind==='running'?'':question,log:'',plan:'',output:'',revision:'',review:null,check:null};
  if(name==='take_activation')return '';
  if(/reply|send|submit/.test(name))sent.push([name,JSON.stringify(args||{})]);
  return [];
 }}};
 const wait=async(test,what)=>{for(let i=0;i<400;i++){if(test())return;await new Promise(r=>setTimeout(r,50))}throw Error('待ち：'+what+' / '+document.body.innerText.slice(0,600))};
 const $=s=>document.querySelector(s),buttons=()=>[...document.querySelectorAll('.card-actions button')],named=s=>buttons().find(b=>(b.getAttribute('aria-label')||b.textContent).includes(s));
 await wait(()=>$('.task'),'一覧');$('.task').click();
 await wait(()=>$('.next-lead')?.textContent.startsWith('終わるまで'),'質問のない実行中');
 if($('.task .run-badge').textContent.includes('回答待ち'))throw Error('質問がないのに回答待ち');
 // 1. 質問が書かれる
 kind='asking';
 await wait(()=>$('.next-badge')?.textContent==='あなたの答え待ち','質問の案内');
 await wait(()=>$('.task .run-badge').textContent.startsWith('◆ あなたの回答待ち'),'行の札');
 await wait(()=>[...document.querySelectorAll('.run-counts button')].some(b=>b.textContent.includes('あなたの回答待ち 1件')),'見出しの数');
 if(!/^AI から質問があります。/.test($('.next-lead').textContent))throw Error('案内 '+$('.next-lead').textContent);
 if(!$('.full-reply')?.textContent.includes('設定を書き換えてよいか'))throw Error('質問の全文がありません');
 if(named('この答えを送る'))throw Error('実行中なのに送るボタンがあります');
 named('答えを書く').click();
 await wait(()=>$('.composer textarea').value.includes('書き換える'),'返信の欄');
 if(sent.some(([name])=>name==='submit_reply'))throw Error('実行中に送りました '+JSON.stringify(sent));
 $('.composer textarea').blur();
 // 2. 質問を残して止まる
 kind='asked';
 await wait(()=>$('.next-lead')?.textContent.startsWith('AI は質問を残して止まりました'),'止まったあとの案内');
 if($('.task .run-badge').textContent!=='◆ あなたの回答待ち')throw Error('止まったあとの札');
 named('この答えを送る').click();
 await wait(()=>sent.some(([name,v])=>name==='submit_reply'&&JSON.parse(v).body.includes('書き換える')),'止まったあとの送信');
 return 'PASS question: shown while running, badge, count, draft only, sendable after stop';
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-question-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'question-test',transformIndexHtml: {order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=30000','--window-size=1280,1000',
  ...(process.env.KAGARI_SHOT?['--screenshot='+process.env.KAGARI_SHOT]:[]),
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:90000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

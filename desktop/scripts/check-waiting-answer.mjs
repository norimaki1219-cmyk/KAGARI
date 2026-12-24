import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 一覧で、次に動くのは誰かを見分ける（2026-12-19：作業中の行では、AI が返事を待っているのか報告だけなのか分からず、報告だけの行は札が空だった）。
// 架空のデータで画面だけを動かす（本体・AI・保存フォルダーには触れない）。
// 1. 作業中・確認待ちの行には、必ずどれかの札が出る（回答待ち・作業待ち・回答あり・実行中・未依頼）。未着手で依頼のない行と完了の行には出さない
// 2. 見出しの数・絞り込み・ホームのボタン
// 3. 本文は回ごとに1回だけ読む。返信を送って新しい回が始まると、押さずに待つだけで札と数が変わる
async function check(){
 const ask='| ID | 決めること | 選択肢 |\n|---|---|---|\n| Q1 | 色 | おすすめ：青<br>赤 |',report='直しました。検証も成功しました。';
 const rows=[['a','表で聞かれた作業',1,ask],['b','文で聞かれた作業',1,'終えました。このまま進めてよいですか？'],['c','報告だけの作業',1,report],['d','報告だけの確認待ち',2,report],['e','聞かれた確認待ち',2,ask],['f','動いている作業',1,''],
  ['a1','手が要る作業',1,'直しました。\n\n## 次にすること\n- 利用者｜開き直し — アプリを開き直す。\n- AI｜検証 — 残りを回す。'],['b1','まだ頼んでいない作業',1,null],['c1','着手前の作業',0,null],['d1','済んだ作業',3,null]];
 const key=c=>c.padEnd(32,c[0]),sent=rows.filter(r=>r[3]!==null);
 const tasks=rows.map(([c,title,state])=>({key:key(c),title,project:'demo',state,followup:false,named:0,linked:0,improvement:false,agent:'Codex'}));
 const runs=sent.map(([c,,,reply],i)=>({key:key(c),run:'10'+i+'/1',kind:reply?'answered':'running',started:Date.now()-60000,last:Date.now()}));
 const texts=Object.fromEntries(sent.map(([,,,reply],i)=>['10'+i+'/1',reply]));
 const read=[];
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async(name,args)=>{
  if(name==='workspace')return {tasks,projects:['demo'],links:[]};
  if(name==='run_glances')return {stamp:1,runs:runs.map(g=>({...g}))};
  if(name==='run_replies'){read.push(...args.runs);return args.runs.map(run=>({run,text:texts[run]}))}
  if(name==='take_activation')return '';
  return [];
 }}};
 const wait=async(test,what)=>{for(let i=0;i<400;i++){if(test())return;await new Promise(r=>setTimeout(r,50))}throw Error('待ち：'+what+' / '+document.body.innerText.slice(0,200))};
 const same=(a,b,what)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(what+' '+JSON.stringify(a))};
 const label=s=>document.querySelector('[aria-label="'+s+'"]');
 const badges=()=>[...document.querySelectorAll('.task')].map(b=>b.querySelector('.run-badge')?.textContent.replace(/ (?:1分未満|\d+分)$/,'')??'');
 const names=()=>[...document.querySelectorAll('.task .list-name')].map(b=>b.textContent);
 const counts=()=>[...document.querySelectorAll('.run-counts button')].map(b=>b.getAttribute('aria-label'));
 const mark='◆ あなたの回答待ち';
 // 初めは未完了だけなので、完了の行の札も見るために全タスクにする
 await wait(()=>label('全タスク'),'起動');label('全タスク').click();
 await wait(()=>badges().filter(Boolean).length===8,'行の札');
 // 1. 札
 same(badges(),[mark,mark,'● 回答あり','● 回答あり',mark,'▶ 実行中','◇ あなたの作業待ち','－ AI 未依頼','',''],'行の札が違います');
 const badge=document.querySelector('.run-badge.run-waiting');
 if(!badge.title.startsWith('AI があなたの返事を待っています'))throw Error('札の説明 '+badge.title);
 if(badge.getClientRects().length!==1||badge.scrollWidth>badge.clientWidth)throw Error('札が切れています');
 // 2. 見出しの数・絞り込み・外す
 same(counts(),['あなたの回答待ち 3件','あなたの作業待ち 1件','実行中 1件'],'見出しの数が違います');
 label('あなたの回答待ち 3件').click();
 await wait(()=>names().length===3,'回答待ちだけの一覧');
 same(names(),['表で聞かれた作業','文で聞かれた作業','聞かれた確認待ち'],'絞り込みが違います');
 label('あなたの回答待ち 3件').click();
 await wait(()=>names().length===10,'絞り込みを外す');
 label('あなたの作業待ち 1件').click();
 await wait(()=>names().length===1,'作業待ちだけの一覧');
 same(names(),['手が要る作業'],'作業待ちの絞り込みが違います');
 label('あなたの作業待ち 1件').click();
 await wait(()=>names().length===10,'作業待ちの絞り込みを外す');
 // 3. 本文を読むのは、回答のある回を1回ずつ。画面を描き直しても読み直さない
 same([...read].sort(),['100/1','101/1','102/1','103/1','104/1','106/1'],'本文の読み方が違います');
 // 返信を送って新しい回が始まる → 押さずに待つと、札が「実行中」になり、数が減る
 runs[0]={...runs[0],run:'100/2',kind:'running'};
 await wait(()=>counts()[0]==='あなたの回答待ち 2件','返信のあとの数');
 same(badges().slice(0,2),['▶ 実行中',mark],'返信のあとの札が違います');
 // その回に報告だけが届く → 「回答あり」（作業中のまま）
 texts['100/2']=report;runs[0]={...runs[0],kind:'answered'};
 await wait(()=>badges()[0]==='● 回答あり','報告が届いたあとの札');
 same(read.filter(v=>v==='100/2').length,1,'新しい回の読み方が違います');
 // ホーム：回答待ちの数。押すと、その一覧が開く
 label('ホーム').click();
 await wait(()=>label('あなたの回答待ち 2件を開く'),'ホームのボタン');
 label('あなたの回答待ち 2件を開く').click();
 await wait(()=>names().length===2,'ホームから開いた一覧');
 same(names(),['文で聞かれた作業','聞かれた確認待ち'],'ホームから開いた一覧が違います');
 return 'PASS waiting answer: every active row has a badge, counts, filter, home, reads each reply once, changes after a new run';
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-waiting-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'waiting-test',transformIndexHtml:{order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=60000','--window-size=1280,1000',
  ...(process.env.KAGARI_SHOT?['--screenshot='+process.env.KAGARI_SHOT]:[]),
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:90000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

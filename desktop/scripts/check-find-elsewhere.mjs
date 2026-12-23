import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 検索：選んでいるプロジェクトの外にある一致を「行き先の欄」で見せる（どこにあるか・何件か・押すと移る・戻ると元の検索に戻る）。
async function check(){
 const R='C:\\w',A='C:\\w\\alpha',B='C:\\w\\beta',I='C:\\w\\beta\\inner';
 let n=0;const task=(project,title)=>({key:(++n).toString(16).padStart(32,'0'),title,project,state:0,followup:false,named:-1,linked:0,improvement:false,agent:'Codex',parent:''});
 const tasks=[task(A,'道の調査'),task(A,'道の設計'),task(B,'橋の調査'),task(B,'橋の設計'),task(B,'橋の検査'),task(B,'川の調査'),task(I,'橋の点検')];
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async name=>{
  if(name==='workspace')return {tasks,projects:[R,A,B,I],links:[]};
  if(name==='run_glances')return {stamp:1,runs:[]};
  if(name==='take_activation')return '';
  return [];
 }}};
 const wait=async(test,what)=>{for(let i=0;i<150;i++){if(test())return;await new Promise(r=>setTimeout(r,30))}throw Error(what+' ｜ '+document.body.innerText.replace(/\s+/g,' ').slice(0,260))};
 const same=(a,b,what)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(what+' '+JSON.stringify(a))};
 const rows=()=>[...document.querySelectorAll('.tasklist .task-row .list-name')].map(e=>e.textContent);
 const active=()=>document.querySelector('.projects button.active .project-label')?.textContent;
 const box=()=>document.querySelector('.tasklist .elsewhere');
 const hits=()=>[...document.querySelectorAll('.tasklist .elsewhere-go')].map(b=>[b.querySelector('.elsewhere-name').textContent,b.querySelector('.elsewhere-count').textContent]);
 const title=()=>box()?.querySelector('.elsewhere-title').textContent;
 const pick=name=>[...document.querySelectorAll('.projects .project-row button')].find(b=>b.querySelector('.project-label')?.textContent===name).click();
 const type=text=>{const f=document.querySelector('.tasklist input[type=search]');f.value=text;f.dispatchEvent(new Event('input'))};
 const go=name=>[...document.querySelectorAll('.tasklist .elsewhere-go')].find(b=>b.querySelector('.elsewhere-name').textContent===name).click();
 await wait(()=>document.querySelector('[aria-label="全タスク"]'),'起動');document.querySelector('[aria-label="全タスク"]').click();
 await wait(()=>rows().length===7,'一覧が出ません');
 // 0. プロジェクトを選ばない検索・検索なしでは、欄を出さない
 type('橋');await wait(()=>rows().length===4,'全プロジェクトの検索');if(box())throw Error('全プロジェクトの検索で欄が出ました');
 type('');await wait(()=>rows().length===7,'検索の解除');
 pick('alpha');await wait(()=>active()==='alpha'&&rows().length===2,'alpha を選ぶ');if(box())throw Error('検索なしで欄が出ました');
 // 1. alpha には無い言葉：どのプロジェクトに何件あるかを出す（閉じた階層の中の inner も）。詳細の側にも同じ欄
 type('橋');await wait(()=>rows().length===0&&box(),'行き先の欄');
 same(title(),'ほかのプロジェクトに 4件あります','見出し');same(hits(),[['beta','3件'],['inner','1件']],'行き先');
 if(!document.querySelector('#detail .elsewhere'))throw Error('詳細の側に欄がありません');
 if(!document.querySelector('#detail h2.empty').textContent.includes('一致するタスクはありません'))throw Error('詳細の見出し');
 const paint=getComputedStyle(box()),list=getComputedStyle(document.querySelector('.tasklist'));
 if(paint.backgroundColor===list.backgroundColor||paint.backgroundColor==='rgba(0, 0, 0, 0)')throw Error('欄の色が一覧と同じです '+paint.backgroundColor);
 const tint=paint.backgroundColor.replace(/\s/g,'');
 // 2. 押すと、そのプロジェクトへ移り、同じ言葉で絞られたまま出る
 go('beta');await wait(()=>active()==='beta'&&rows().length===3,'beta へ移る');
 same(rows(),['橋の調査','橋の設計','橋の検査'],'beta の一致');same(document.querySelector('.tasklist input[type=search]').value,'橋','検索の言葉');
 same(hits(),[['inner','1件']],'beta から見た行き先');
 // 3. 「前の表示に戻る」で、元のプロジェクトと検索に戻る
 document.querySelector('[aria-label="前の表示に戻る"]').click();
 await wait(()=>active()==='alpha'&&rows().length===0&&box(),'戻る');
 same([document.querySelector('.tasklist input[type=search]').value,title()],['橋','ほかのプロジェクトに 4件あります'],'戻ったあとの検索');
 // 4. プロジェクトの名前で探す：閉じた階層の中でも候補に出る。押すと開いて、検索は外す
 type('inn');await wait(()=>title()==='名前が一致するプロジェクトがあります','名前の一致');
 same(hits(),[['inner','開く']],'名前の候補');
 if([...document.querySelectorAll('.projects .project-label')].some(e=>e.textContent==='inner'))throw Error('inner が初めから見えています（閉じた階層の確かめにならない）');
 go('inner');await wait(()=>active()==='inner'&&rows().length===1,'inner を開く');
 same([rows()[0],document.querySelector('.tasklist input[type=search]').value],['橋の点検',''],'inner の一覧');if(box())throw Error('開いたあとに欄が残りました');
 // 5. 「全プロジェクトで検索」
 pick('alpha');await wait(()=>active()==='alpha','alpha に戻す');type('橋');await wait(()=>box(),'もう一度');
 document.querySelector('.tasklist .elsewhere-all').click();await wait(()=>rows().length===4&&active()==='すべて','全プロジェクトで検索');
 return 'PASS '+tint;
}const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-elsewhere-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'elsewhere-test',transformIndexHtml:{order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=12000','--window-size=1280,1000',
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:60000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

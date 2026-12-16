import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 会話履歴は新しい会話を上に並べる（2026-12-16 利用者の依頼）。番号は時系列のまま、開いたときに最新が見えること。
async function check(){
 const key='a'.repeat(32),base=1797400000000000000n;
 // 最新の会話には「次の候補」を付ける。候補を全部見せるために関連図の側が縮んでも（PR #64）、最新の番号が見えること。
 const ideas='\n\n## 次の候補\n'+['高','高','中','中','低'].map((r,i)=>(i+1)+'. 【'+r+'】AI｜操作'+(i+1)+' — 候補 '+(i+1)+' の内容と理由').join('\n');
 const turns=Array.from({length:16},(_,i)=>({key:'341/'+String(i).padStart(3,'0'),group:'341/000',stamp:String(base+BigInt(i)*60000000000n)+'-'+i,
  request:'依頼 '+(i+1),reply:'回答 '+(i+1)+(i===15?ideas:''),session:'s1',work_note:'',result_note:'',outputs:[],failed:false,agent:'Codex'}));
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async name=>{
  if(name==='workspace')return {tasks:[{key,title:'計画｜会話の並び',project:'demo',state:0,named:0,linked:0,improvement:false,agent:'Codex'}],projects:['demo'],links:[]};
  if(name==='history')return turns;
  if(name==='take_activation')return '';
  if(name==='inspect_run')return {output:'',revision:'1',plan:''};
  return [];
 }}};
 const wait=async test=>{for(let i=0;i<150;i++){if(test())return;await new Promise(r=>setTimeout(r,30))}throw Error(document.body.innerText.slice(0,160))};
 await wait(()=>document.querySelector('.task'));
 document.querySelector('.task').click();
 // タスクを選ぶと最新の会話が開く。依頼一覧に戻って依頼を選び直しても、同じく最新が上に見える。
 const opened=async()=>{
  await wait(()=>document.querySelectorAll('.conversation-record').length===16);
  await new Promise(r=>setTimeout(r,400));
  return verify();
 };
 const first=await opened();
 if(!document.querySelector('.next-choices'))throw Error('次にすることの候補が出ていません（関連図が縮む場合を確かめられない）');
 document.querySelector('[aria-label="依頼一覧に戻る"]').click();
 await wait(()=>document.querySelector('.request-group'));
 document.querySelector('.request-group').click();
 return 'PASS '+first+' / '+await opened();
 function verify(){
 const lane=document.querySelector('.request-map .self');
 const numbers=[...document.querySelectorAll('.conversation-record .turn-number')].map(b=>b.textContent);
 const expected=Array.from({length:16},(_,i)=>String(16-i));
 if(numbers.join()!==expected.join())throw Error('並びが新しい順ではありません '+numbers.join());
 const records=document.querySelectorAll('.conversation-record');
 if(!records[0].classList.contains('selected'))throw Error('最新の会話が選ばれていません');
 if(records[0].querySelector('.phase-flow').hidden||!records[1].querySelector('.phase-flow').hidden)throw Error('展開されているのが最新の会話だけではありません');
 // 送られる枠（時系列の枠か、その外側の詳細のカード）で、最新の番号が手で送らずに見え、最古は枠の外にあること。
 // 窓が低いと、開いたときに要る分だけ自動で送る（2026-12-16。800px で最新の番号がカードの下に約 20px 隠れていた）。
 let scroller=lane;while(scroller&&!(/auto|scroll/.test(getComputedStyle(scroller).overflowY)&&scroller.scrollHeight>scroller.clientHeight))scroller=scroller.parentElement;
 if(!scroller)throw Error('並びが短く、送りの検証になりません');
 const box=scroller.getBoundingClientRect(),first=records[0].querySelector('.turn-number').getBoundingClientRect(),last=records[15].getBoundingClientRect();
 if(first.top<box.top||first.bottom>box.bottom||last.top<box.bottom)throw Error('最新の会話が見えていません '+JSON.stringify({box:scroller.className,top:scroller.scrollTop,first:[first.top,first.bottom],last:last.top,view:[box.top,box.bottom]}));
 const when=records[0].querySelector('small').textContent,older=records[15].querySelector('small').textContent;
 if(!(when>older))throw Error('時刻が新しい順ではありません '+when+' / '+older);
 return [numbers[0],numbers.at(-1),scroller.className,scroller.scrollTop,scroller.scrollHeight,scroller.clientHeight].join(',');
 }
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-turn-order-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'turn-order-test',transformIndexHtml: {order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 // 窓の高さ 1000px と 800px（低い窓）の両方で確かめる。
 for(const height of (process.env.KAGARI_CHECK_HEIGHT||'1000,800').split(',')){
  const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
   '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
   '--user-data-dir='+join(temp,'profile-'+height),'--virtual-time-budget=8000','--window-size=1280,'+height,
   '--dump-dom',server.resolvedUrls.local[0]
  ],{maxBuffer:4000000,timeout:60000});
  const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
  if(!title?.startsWith('PASS '))throw Error(height+'px: '+title);
  console.log(height+'px '+title);
 }
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

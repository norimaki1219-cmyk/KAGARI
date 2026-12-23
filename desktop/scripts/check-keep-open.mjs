import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 読み直しで、開いた物・打っている文・見ている位置が消えないこと（改善の依頼 L10）。架空のタスク 40件で確かめる。
// 1. タスクを開いた直後（履歴が届く前）に、資料を開く・返信欄に打つ・スクロールする → 履歴が届いたあとも、そのまま
// 2. 自動の読み直しのあとも、一覧の位置と選んでいるタスクが変わらない
// 3. 削除の確認を開いているあいだは、自動の読み直しで確認が消えない（閉じたあとに読み直す）
async function check(){
 const P='C:\\w\\alpha';let n=0,stamp=1,slow=0;
 const tasks=Array.from({length:40},(_,i)=>({key:(++n).toString(16).padStart(32,'0'),title:'仕事'+String(i+1).padStart(2,'0'),project:P,state:0,followup:false,named:-1,linked:0,improvement:false,agent:'Codex',parent:''}));
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async name=>{
  if(name==='workspace')return {tasks:tasks.map(t=>({...t})),projects:[P],links:[]};
  if(name==='run_glances')return {stamp,runs:[]};
  if(name==='take_activation')return '';
  if(name==='history'){await sleep(slow);return []}
  return [];
 }}};
 const wait=async(test,what,tries=150)=>{for(let i=0;i<tries;i++){if(test())return;await sleep(30)}throw Error(what+' ｜ '+document.body.innerText.replace(/\s+/g,' ').slice(0,200))};
 const same=(a,b,what)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(what+' '+JSON.stringify(a))};
 const names=()=>[...document.querySelectorAll('.tasklist .task-row .list-name')].map(e=>e.textContent);
 const q=s=>document.querySelector(s),field=()=>q('#detail textarea[aria-label="返信本文"]');
 const reload=async()=>{stamp++;await sleep(1100);window.dispatchEvent(new Event('focus'))};   // 窓を前に出したときの読み直し（決まった間隔の読み直しと同じ道）
 await wait(()=>q('[aria-label="全タスク"]'),'起動');q('[aria-label="全タスク"]').click();
 await wait(()=>names().length===40,'一覧が出ません');

 // 1. 履歴が届く前に、資料を開く・返信欄に打つ・スクロールする
 slow=700;
 q('.tasklist button[aria-label="仕事30"]').click();
 await wait(()=>q('#detail .heading h2')?.textContent.includes('仕事30')&&q('#detail .materials')&&field()&&!field().disabled,'1回目の表示');
 const first=q('#detail .heading');first.dataset.first='1';
 const detail=q('#detail');
 if(detail.scrollHeight<detail.clientHeight+20)throw Error('詳細がスクロールできる高さになっていません（確かめにならない）'+detail.scrollHeight+'/'+detail.clientHeight);
 q('#detail .materials').open=true;
 const f=field();f.focus();f.value='打ちかけの文です';f.dispatchEvent(new Event('input',{bubbles:true}));f.setSelectionRange(3,3);
 detail.scrollTop=20;
 await wait(()=>!q('#detail [data-first]'),'履歴が届いたあとの描き直し');
 await wait(()=>q('#detail .materials')?.open,'資料の一覧が閉じました');
 await wait(()=>field()&&!field().disabled&&field().value==='打ちかけの文です','打った文字が消えました：'+JSON.stringify(field()?.value));
 await wait(()=>document.activeElement===field(),'返信欄から入力の位置が外れました');
 same([field().selectionStart,field().selectionEnd],[3,3],'文字を打つ位置');
 await wait(()=>q('#detail').scrollTop===20,'スクロールの位置が変わりました：'+q('#detail').scrollTop);
 await sleep(400);same([q('#detail .materials').open,q('#detail').scrollTop,field().value],[true,20,'打ちかけの文です'],'少し待ったあと');
 slow=0;

 // 2. 自動の読み直しのあとも、一覧の位置と選んでいるタスクが変わらない（打っている途中は読み直さないので、欄から出てから）
 field().blur();
 const list=q('.tasklist');if(list.scrollHeight<list.clientHeight+120)throw Error('一覧がスクロールできる高さになっていません');
 list.scrollTop=120;tasks[0].title='仕事01改';await reload();
 await wait(()=>names().includes('仕事01改'),'自動の読み直し',300);
 same([q('.tasklist .task.active')?.getAttribute('aria-label'),q('.tasklist').scrollTop],['仕事30',120],'一覧の選択と位置');
 await wait(()=>q('#detail .materials')?.open&&field()?.value==='打ちかけの文です','読み直しのあとの資料と返信欄');

 // 3. 削除の確認を開いているあいだは読み直さない。閉じたら読み直す
 q('#detail [aria-label="その他の操作"]').click();
 await wait(()=>q('.task-menu'),'メニュー');[...document.querySelectorAll('.task-menu button')].find(b=>b.textContent.includes('タスクを削除')).click();
 await wait(()=>q('dialog.delete-task[open]'),'削除の確認');
 tasks[1].title='仕事02改';await reload();await sleep(1500);
 if(!q('dialog.delete-task[open]'))throw Error('読み直しで削除の確認が消えました');
 same(q('dialog.delete-task strong').textContent,'仕事30','確認の相手');
 if(names().includes('仕事02改'))throw Error('削除の確認を開いているあいだに一覧を描き直しました');
 [...document.querySelectorAll('dialog.delete-task button')].find(b=>b.textContent.includes('キャンセル')).click();
 await sleep(1100);window.dispatchEvent(new Event('focus'));
 await wait(()=>names().includes('仕事02改'),'確認を閉じたあとの読み直し',300);
 same(names().length,40,'消していないこと');
 return 'PASS 資料・返信欄・位置・削除の確認';
}const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-keep-open-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'keep-open-test',transformIndexHtml:{order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=40000','--window-size=1280,480',
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:60000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

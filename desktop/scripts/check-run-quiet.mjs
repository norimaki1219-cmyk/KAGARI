import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 実行中のまま長く記録が増えない回（2026-12-16：Codex が「00:00 まで待機」と報告したあと約10時間「▶ 実行中」とだけ出ていた）。
// 架空のデータで画面だけを動かす（本体・AI・保存フォルダーには触れない）。
// 1. 最後の記録から30分以上たつと、途中経過に「何分前」と案内、一覧の札の重ねた説明に「新しい記録なし」を出す
// 2. 記録が進むと、押さずに待つだけで案内が消え、「何分前」も外れる
async function check(){
 const key='a'.repeat(32),run='341/000',origin=Date.now(),min=60000;
 let fresh=false;
 const turn={key:run,group:run,stamp:'1797400000000000000-0',request:'待機する依頼',reply:'',session:'s1',work_note:'',result_note:'',outputs:[],failed:false,agent:'Codex'};
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async name=>{
  if(name==='workspace')return {tasks:[{key,title:'Q302 実行中のまま待つ',project:'demo',state:1,named:0,linked:0,improvement:false,agent:'Codex'}],projects:['demo'],links:[]};
  if(name==='history')return [turn];
  if(name==='run_glances')return {stamp:1,runs:[{key,run,kind:'running',started:origin-585*min,last:fresh?Date.now()-min:origin-583*min}]};
  if(name==='inspect_run')return {operations:[['AIの報告','12月17日00:00 JSTまで待機します。']],stage:'',tool:'',latest:'09:49:30　AI　12月17日00:00 JSTまで待機します。',log:'Waiting for 00:00 to 04:57 JST start window',plan:'',output:'',revision:'',review:null,check:null};
  if(name==='take_activation')return '';
  return [];
 }}};
 const wait=async(test,what)=>{for(let i=0;i<400;i++){if(test())return;await new Promise(r=>setTimeout(r,50))}throw Error('待ち：'+what+' / '+document.body.innerText.slice(0,200))};
 const $=s=>document.querySelector(s);
 await wait(()=>$('.task'),'一覧');
 $('.task').click();
 await wait(()=>$('.execution-brief h3')?.textContent==='▶ 実行中','実行中の途中経過');
 // 1. 長く記録がない：結論の行に「何分前」、案内が出る。札の重ねた説明にも出る
 const line=$('.brief-conclusion').textContent,hint=$('.run-quiet');
 if(!/^開始 \d\d:\d\d（9時間45分）　最後の記録 \d\d:\d\d（9時間43分前）$/.test(line))throw Error('結論の行 '+line);
 if(!hint||hint.hidden||!hint.textContent.startsWith('最後の記録から 9時間43分、新しい記録がありません。'))throw Error('案内 '+(hint&&[hint.hidden,hint.textContent]));
 if(!$('.run-latest')?.title.includes('00:00 JSTまで待機'))throw Error('最新の状況の全文 '+$('.run-latest')?.title);
 await wait(()=>$('.task .run-badge'),'行の札');
 const title=$('.task .run-badge').title;
 if(!/最後の記録 \d\d:\d\d（9時間43分、新しい記録なし）/.test(title))throw Error('札の説明 '+title);
 // 2. 記録が進む：押さずに待つと（実行中は5秒ごと）案内が消え、「何分前」も外れる。要素は同じまま
 window.hintRow=hint;fresh=true;
 await wait(()=>$('.run-quiet')?.hidden===true,'案内が消える');
 if($('.run-quiet')!==window.hintRow)throw Error('途中経過を描き直しました');
 const after=$('.brief-conclusion').textContent;
 if(!/^開始 \d\d:\d\d（9時間4\d分）　最後の記録 \d\d:\d\d$/.test(after))throw Error('進んだあとの結論の行 '+after);
 if(/新しい記録なし/.test($('.task .run-badge').title))throw Error('進んだあとの札の説明 '+$('.task .run-badge').title);
 return 'PASS run quiet: '+line+' / '+after;
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-run-quiet-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'run-quiet-test',transformIndexHtml: {order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const {stdout}=await promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile'),'--virtual-time-budget=30000','--window-size=1280,1000',
  '--dump-dom',server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:90000});
 const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
 if(!title?.startsWith('PASS '))throw Error(title);
 console.log(title);
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

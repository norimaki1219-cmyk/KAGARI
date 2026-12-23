import assert from 'node:assert/strict';
import {build,preview} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {turnTitle} from '../src/turn-title.js';

// 1. 題の作り方：決まり文句を外し、何の会話かが分かる中身を出す
for(const [request,title] of [
 ['次の作業を進めてください。\n・AI｜見出しの余白を直す','見出しの余白を直す'],
 ['次の作業を進めてください。\r\n・余白：見出しの下を詰める','余白：見出しの下を詰める'],
 ['次の作業を、上から順にできる所まで進めてください。\n・余白を直す\n・色を直す\n・文字を直す','余白を直す　ほか2件'],
 ['次のことを済ませました。続きを進めてください。\n・鍵を登録する','済ませた：鍵を登録する'],
 ['次の点がまだ済んでいません。続きを進めてください。\n・実機の確認','残り：実機の確認'],
 ['次のことは、まだ済んでいません。やり方を教えてください。\n・鍵を登録する\nどの画面を開くかを書いてください。','やり方：鍵を登録する'],
 ['次の所を直してください。\n・見出しの色','直す：見出しの色'],
 ['次の作業を進めてください。','次の作業を進めてください。'],
 ['前の作業は途中で止まりました。ここまでに済んだことを確かめて、残りを続けてください。','途中で止まった作業の続き'],
 ['![添付画像 1](images/0001.png)\n\n番号しか出ない','番号しか出ない'],
 ['![添付画像 1](images/0001.png)','画像付きの依頼'],
 ['今回の依頼：**一覧**を直す','一覧を直す'],
 ['- `main.js` を直す','main.js を直す'],
 ['','依頼']
])assert.equal(turnTitle(request),title);

// 2. 画面：閉じている会話にも、番号・時刻のほかに題と結果の1行が見える。題を押すとその会話が開く
async function check(){
 const key='a'.repeat(32),base=1797400000000000000n;
 const asks=['会話履歴の余白を直してください','次の作業を進めてください。\n・AI｜見出しの色を濃くする','次の作業を進めてください。\n・一覧の幅を広げる：'+'長い説明'.repeat(30),'go','次のことを済ませました。続きを進めてください。\n・鍵を登録する'];
 const turns=asks.map((request,i)=>({key:'341/'+String(i).padStart(3,'0'),group:'341/000',stamp:String(base+BigInt(i)*60000000000n)+'-'+i,
  request,reply:'結果その'+(i+1)+'を報告します。',session:'s1',work_note:'',result_note:'',outputs:[],failed:false,agent:'Codex'}));
 window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async name=>{
  if(name==='workspace')return {tasks:[{key,title:'計画｜会話の題',project:'demo',state:0,named:0,linked:0,improvement:false,agent:'Codex'}],projects:['demo'],links:[]};
  if(name==='history')return turns;
  if(name==='take_activation')return '';
  if(name==='inspect_run')return {output:'',revision:'1',plan:''};
  return [];
 }}};
 const wait=async test=>{for(let i=0;i<150;i++){if(test())return;await new Promise(r=>setTimeout(r,30))}throw Error(document.body.innerText.slice(0,160))};
 const must=(ok,what)=>{if(!ok)throw Error(what)};
 const records=()=>[...document.querySelectorAll('.conversation-record')];
 await wait(()=>document.querySelector('.task'));
 document.querySelector('.task').click();
 await wait(()=>records().length===5);await new Promise(r=>setTimeout(r,300));
 const titles=records().map(r=>r.querySelector('.turn-title').textContent);
 must(titles[0]==='済ませた：鍵を登録する'&&titles[1]==='go'&&titles[2].startsWith('一覧の幅を広げる：')&&titles[3]==='見出しの色を濃くする'&&titles[4]==='会話履歴の余白を直してください','題がちがいます '+titles.join(' / '));
 records().forEach((r,i)=>{
  const open=!r.querySelector('.phase-flow').hidden,title=r.querySelector('.turn-title'),gist=r.querySelector('.turn-result'),when=r.querySelector('small');
  const box=r.getBoundingClientRect(),a=title.getBoundingClientRect(),b=when.getBoundingClientRect(),c=gist.getBoundingClientRect(),n=r.querySelector('.turn-number').getBoundingClientRect();
  must(open===(i===0),'開いているのが最新の会話だけではありません');
  must(a.height>12&&a.height<30&&a.width>100,'題が1行で見えていません '+i+' '+a.width+'x'+a.height);
  must(a.right<=box.right+1&&a.left>=n.right-1,'題が枠からはみ出すか、番号に重なっています '+i);
  must(b.top>=a.bottom-1,'時刻が題に重なっています '+i);
  must(open?c.width===0:gist.textContent==='→ 結果その'+(5-i)+'を報告します。'&&c.width>40&&c.right<=box.right+1&&c.right>=box.right-12&&Math.abs(c.top-b.top)<4,'結果の1行が時刻の横に見えていません '+i+' '+JSON.stringify([c,b]));
 });
 // 長い題が、会話の並びの枠を横に広げないこと（グリッドの列は中身に合わせて伸びる）
 const lane=document.querySelector('.request-map .self');
 must(lane.scrollWidth<=lane.clientWidth+1,'長い題で会話の並びが横に広がっています '+lane.scrollWidth+'/'+lane.clientWidth);
 const long=records()[2].querySelector('.turn-title');
 must(long.scrollWidth>long.clientWidth&&long.title.includes('長い説明長い説明'),'長い題が省略されていないか、全文が説明に出ません '+[long.scrollWidth,long.clientWidth,getComputedStyle(long).display,long.title.slice(0,60)].join('|'));
 long.click();await new Promise(r=>setTimeout(r,200));
 const picked=document.querySelector('.conversation-record.selected');
 must(picked?.dataset.run==='341/002'&&!picked.querySelector('.phase-flow').hidden,'題を押しても、その会話が開きません');
 return 'PASS '+titles.length+'件';
}
const root=fileURLToPath(new URL('../',import.meta.url)),temp=mkdtempSync(join(tmpdir(),'kagari-turn-title-'));
let server;
try{
 const config={root,logLevel:'error',build:{outDir:join(temp,'dist')}};
 await build({...config,plugins:[{name:'turn-title-test',transformIndexHtml:{order:'post',handler:()=>[{tag:'script',injectTo:'head-prepend',children:'('+check.toString()+')().then(x=>document.title=x,e=>document.title="FAIL "+e)'}]}}]});
 server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
 const chrome=(width,args)=>promisify(execFile)(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless','--disable-gpu','--in-process-gpu','--no-first-run','--disable-background-networking',
  '--user-data-dir='+join(temp,'profile-'+width),'--virtual-time-budget=8000','--window-size='+width+',1000',...args,server.resolvedUrls.local[0]
 ],{maxBuffer:4000000,timeout:60000});
 // 広い窓と狭い窓の両方で確かめる。KAGARI_CHECK_SHOT にフォルダーを渡すと、画面の写真も残す
 await Promise.all([1500,1000].map(async width=>{
  const {stdout}=await chrome(width,['--dump-dom']);
  const title=stdout.match(/<title>(.*?)<\/title>/s)?.[1];
  if(!title?.startsWith('PASS '))throw Error(width+'px: '+title);
  console.log(width+'px '+title);
  if(process.env.KAGARI_CHECK_SHOT)await chrome(width,['--window-size='+width+',1700','--screenshot='+join(process.env.KAGARI_CHECK_SHOT,'turn-title-'+width+'.png')]);
 }));
}finally{await server?.close();rmSync(temp,{force:true,recursive:true,maxRetries:4})}

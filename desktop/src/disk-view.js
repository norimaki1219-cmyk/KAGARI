// ホームの「C ドライブの空き」。空きを目標以上に保つための、様子・自動の片付け・大きいフォルダーの一覧。
// 消す物の決まりは src-tauri/src/disk.rs（作り直せる物だけ）。ここにないフォルダーは、見せて開くだけで消さない。
import {tell} from './alert-text.js';
import {stampShort} from './usage-view.js';
const GB=2**30;
export function size(bytes){return bytes>=GB?(bytes/GB).toFixed(1)+' GB':bytes>=1048576?Math.round(bytes/1048576)+' MB':bytes>0?'1 MB 未満':'0 MB'}
export function levelText(s){
 const lack=size(s.target*GB-s.free);
 return s.level==='ok'?'目標 '+s.target+' GB 以上を保っています':s.level==='low'?'目標まで あと '+lack:'空きが少なくなっています（目標まで あと '+lack+'）';
}
export const total=kinds=>kinds.reduce((n,k)=>n+k.bytes,0);
export function diskCard({doc,btn,selector,invoke}){
 const box=doc('section','card home-disk');box.setAttribute('aria-label','C ドライブの空き');
 const head=doc('div','bar'),free=doc('strong','disk-free','読み込み中…'),note=doc('span','disk-note'),bar=doc('div','disk-bar'),fill=doc('span'),line=doc('p','feature-status');
 bar.setAttribute('role','img');bar.append(fill);
 const more=doc('details','disk-more'),body=doc('div','disk-body');more.append(doc('summary','','片付けと設定'),body);
 head.append(doc('h3','','C ドライブの空き'),free,note);box.append(head,bar,more,line);
 let state=null,sure=false,busy=false;
 // 操作の間は、ほかの操作を受けない。終わったら新しい様子で描き直す
 async function run(name,args,done){
  if(busy)return;busy=true;sure=false;tell(line,'');for(const e of body.querySelectorAll('button,select,input'))e.disabled=true;
  try{const before=state;state=await invoke(name,args);paint();if(done)tell(line,done(before))}
  catch(e){paint();tell(line,String(e),true)}
  finally{busy=false}
 }
 function targets(){return [...new Set([20,30,50,80,100,state.target])].sort((a,b)=>a-b).map(n=>[String(n),n+' GB'])}
 function settings(){
  const row=doc('div','disk-row'),auto=doc('input'),label=doc('label'),goal=doc('label','','目標の空き ');auto.type='checkbox';auto.checked=state.auto;
  auto.onchange=()=>run('disk_setting',{target:state.target,auto:auto.checked});
  label.append(auto,doc('span','',' 目標を下回ったら自動で片付ける'));
  goal.append(selector('目標の空き',targets(),String(state.target),v=>run('disk_setting',{target:Number(v),auto:auto.checked})));
  row.append(goal,label);return row;
 }
 function cleaning(){
  const part=doc('div','disk-part'),bytes=total(state.kinds);part.append(doc('h4','','片付けられる物（作り直せる古い物だけ）'));
  if(!state.kinds.length){part.append(doc('p','muted','いまはありません'));return part}
  const list=doc('ul','disk-list');for(const k of state.kinds){const li=doc('li');li.append(doc('span','',k.name),doc('span','muted',k.files+' 件'),doc('strong','',size(k.bytes)));list.append(li)}
  const row=doc('div','disk-row'),clean=()=>run('disk_clean',{},before=>{const failed=state.log.filter(r=>r.at===state.log[0]?.at&&r.at!==before.log[0]?.at).reduce((n,r)=>n+r.failed,0);return size(Math.max(0,bytes-total(state.kinds)))+' 片付けました'+(failed?'（使用中などで '+failed+' 件は残しました）':'')});
  // 消すと戻せないので、もう一度押して決める
  if(sure)row.append(doc('span','','ごみ箱に入らず、元に戻せません。'),btn('片付ける（'+size(bytes)+'）',clean,'check','primary'),btn('やめる',()=>{sure=false;paint()},'back'));
  else row.append(btn('今すぐ片付ける…',()=>{sure=true;paint();body.querySelector('.primary')?.focus()},'check'));
  part.append(list,row);return part;
 }
 let bigs=null;
 function folders(){
  const part=doc('div','disk-part'),out=doc('div');part.append(doc('h4','','大きいフォルダー（自動では消しません）'));
  const find=btn(bigs?'調べ直す':'調べる',async()=>{
   find.disabled=true;tell(line,'大きいフォルダーを調べています（数分かかることがあります）…');
   try{bigs=await invoke('disk_big');tell(line,'');if(!busy)paint()}catch(e){find.disabled=false;tell(line,String(e),true)}
  },'search');
  if(bigs){
   const list=doc('ul','disk-list');
   for(const f of bigs){const li=doc('li');li.append(doc('span','',f.name),doc('span','muted','更新 '+stampShort(f.modified)),doc('strong','',size(f.bytes)),btn(f.name+' を開く',()=>invoke('disk_open',{name:f.name}).catch(e=>tell(line,String(e),true)),'folder','',true));list.append(li)}
   out.append(bigs.length?list:doc('p','muted','1 GB 以上のフォルダーはありません'));
  }else out.append(doc('p','muted','ユーザーのフォルダーの中から、1 GB 以上のものを探します。使い終わったビルド一式などを見つけるときに使います。'));
  part.append(out,find);return part;
 }
 function record(){
  const part=doc('details','disk-part');part.append(doc('summary','','片付けの記録（'+state.log.length+'件）'));
  const list=doc('ul','disk-list');for(const r of state.log){const li=doc('li');li.append(doc('span','',stampShort(r.at)+'　'+r.name+(r.auto?'（自動）':'')),doc('span','muted',r.files+' 件'+(r.failed?'・残した物 '+r.failed+' 件':'')),doc('strong','',size(r.bytes)));list.append(li)}
  part.append(state.log.length?list:doc('p','muted','まだありません'));return part;
 }
 function paint(){
  if(!state)return;
  box.dataset.level=state.level;free.textContent=size(state.free);note.textContent=levelText(state);
  const used=state.total?100-100*state.free/state.total:0;fill.style.width=used.toFixed(1)+'%';bar.setAttribute('aria-label','使用 '+used.toFixed(0)+'%（全体 '+size(state.total)+'）');
  body.replaceChildren(settings(),cleaning(),folders(),record());
  if(state.issue)tell(line,state.issue,true);
 }
 // 確かめの途中・設定を触っている間は描き直さない
 async function load(){
  if(busy||sure||body.contains(document.activeElement))return;
  try{const next=await invoke('disk_state');if(busy||sure)return;state=next;paint()}catch(e){if(!state)free.textContent='—';tell(line,String(e),true)}
 }
 const timer=setInterval(()=>{if(!box.isConnected){clearInterval(timer);return}if(!document.hidden)load()},5*60*1000);
 load();return box;
}
// どの画面にいても、空きが目標の4割を切ったら1度だけ知らせる（戻ったら、次に切ったときにまた知らせる）
export function diskWatch({invoke,say}){
 let told=false;
 async function look(){
  try{const s=await invoke('disk_state');if(s.level!=='critical'){told=false;return}
   if(!told){told=true;say('C ドライブの空きが '+size(s.free)+' です（目標 '+s.target+' GB）。ホームの「C ドライブの空き」で片付けられます')}
  }catch{}
 }
 look();setInterval(look,10*60*1000);
}

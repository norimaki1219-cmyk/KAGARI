// 左の欄（プロジェクト一覧・タスク一覧）の幅を変える区切り。境界のドラッグ・左右キーで変え、ダブルクリック・Home で初めの幅に戻す。
// 幅（px）は呼ぶ側が覚える（kagari.layout）。null は「初めの幅」（style.css の決まり）。
// 右の詳細には REST を残す：それより広げられない。画面が狭くて入らないときは、欄のほうが縮む（style.css）。
const REST=320,STEP=16;
// 保存してあった値の確かめ（数でなければ・けた外れなら、初めの幅にする）
export const savedWidth=v=>typeof v==='number'&&Number.isFinite(v)&&v>=60&&v<=4000?Math.round(v):null;
// pane：幅を変える欄。width：覚えている幅（null は初めの幅）。onChange(width)：変え終わったときに呼ぶ
export function paneSizer({doc,pane,label,min,width=null,onChange}){
 const bar=doc('div','pane-sizer');
 bar.tabIndex=0;bar.setAttribute('role','separator');bar.setAttribute('aria-orientation','vertical');bar.setAttribute('aria-label',label);
 bar.title='ドラッグで幅を調整（左右キーでも変えられます。ダブルクリックで初めの幅）';
 // 今の画面で広げられる上限：右の詳細に REST を残す
 const room=()=>{const rest=pane.parentElement?.querySelector('.detail');return Math.max(min,Math.round(pane.offsetWidth+(rest?rest.offsetWidth-REST:0)))};
 const report=()=>{if(!pane.isConnected)return;bar.setAttribute('aria-valuemin',String(min));bar.setAttribute('aria-valuemax',String(room()));bar.setAttribute('aria-valuenow',String(Math.round(pane.offsetWidth)))};
 function apply(value){
  if(value==null)pane.style.removeProperty('width');
  else{value=Math.round(Math.max(min,Math.min(room(),value)));pane.style.width=value+'px'}
  width=value;report();return value;
 }
 let pointer=null;
 bar.addEventListener('pointerdown',e=>{
  if(e.button!==0||pointer!==null)return;
  pointer=e.pointerId;
  const grab=e.clientX-pane.getBoundingClientRect().right,before=width;
  const events=new AbortController(),options={capture:true,signal:events.signal};
  bar.classList.add('dragging');document.body.classList.add('pane-sizing');
  function finish(){events.abort();pointer=null;bar.classList.remove('dragging');document.body.classList.remove('pane-sizing');if(width!==before)onChange(width)}
  window.addEventListener('pointermove',move=>{if(move.pointerId===pointer)apply(move.clientX-grab-pane.getBoundingClientRect().left)},options);
  for(const name of ['pointerup','pointercancel'])window.addEventListener(name,end=>{if(end.pointerId===pointer)finish()},options);
  window.addEventListener('blur',finish,{signal:events.signal});
  bar.focus({preventScroll:true});e.preventDefault();
  try{bar.setPointerCapture(e.pointerId)}catch{}
 });
 bar.ondblclick=()=>{onChange(apply(null))};
 bar.onkeydown=e=>{
  const delta=e.key==='ArrowLeft'?-STEP:e.key==='ArrowRight'?STEP:0;
  if(!delta&&e.key!=='Home')return;
  e.preventDefault();onChange(apply(delta?pane.offsetWidth+delta:null));
 };
 if(width!=null)pane.style.width=width+'px';
 queueMicrotask(report);
 return bar;
}

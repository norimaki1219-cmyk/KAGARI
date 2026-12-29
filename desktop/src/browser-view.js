// KAGARI の中のブラウザの画面（上の操作の並びと、ページを出す場所）。ページそのものは browser.rs がこの場所に重ねて出す。
// メモリを増やさないため、アドレスを開くまでページを作らない。この画面を離れたら隠して止め、戻ったら読み直さずに続きから出す。
import {tell} from './alert-text.js';
export const GAME='https://fuwafuwa-catch.eda-edamap.workers.dev/';
// 読み込みが終わったときに消すのは、この文だけ。エラーの文は、次に開くまで残す
const LOADING='読み込み中…';
// kept は残してあるページの状態（無ければ null）。離れているあいだの変化も受け取る
let last='',wanted='',shown=null,kept=null,paint=null,hearing=false;
// 開くアドレスを決める。そのページが残っていれば、読み直さずに続きを出す
export function browse(url){
 if(kept&&last.startsWith(url))return;
 if(shown)shown(url);else wanted=url;
}
function hear({payload:s}){
 if(!kept)return;
 if(s.error)kept.note=[s.error,true];
 else{
  if(/^https?:/.test(s.url))last=s.url;
  Object.assign(kept,{back:s.back,forward:s.forward,title:s.title||''});
  if(s.loading)kept.note=[LOADING,false];
  else if(s.loading===false&&kept.note[0]===LOADING)kept.note=['',false];
 }
 const note=kept.note;
 // ページを作れなかったときは、次に画面を出したときに開き直す
 if(s.gone){kept=null;if(!shown)wanted=last}
 paint?.(s,note);
}
export function browserView({page,doc,btn,invoke}){
 page.classList.add('browser-page');
 const bar=doc('form','browser-bar'),field=doc('input'),area=doc('div','browser-area'),status=doc('p','feature-status');
 field.type='text';field.inputMode='url';field.spellcheck=false;field.placeholder='アドレス（例：example.com）';field.setAttribute('aria-label','アドレス');
 const act=(label,action,glyph)=>btn(label,()=>invoke('browser_act',{action}).catch(fail),glyph,'',true);
 const back=act('前のページ','back','back'),forward=act('次のページ','forward','back'),reload=act('再読み込み','reload','retry');
 forward.classList.add('flip');
 const go=doc('button','','開く');go.type='submit';
 const outside=btn('いつものブラウザで開く',()=>invoke('browser_outside',{url:last}).then(()=>tell(status,'いつものブラウザで開きました'),fail),'external','',true);
 bar.append(back,forward,reload,field,go,outside);page.append(bar,area,status);
 if(!hearing){hearing=true;window.__TAURI__.event.listen('browser-state',hear)}
 let live=true,sent='';
 function fail(e){if(live)tell(status,String(e),true)}
 function buttons(){back.disabled=!kept?.back;forward.disabled=!kept?.forward;reload.disabled=!kept;outside.disabled=!last;area.title=kept?.title||''}
 function blank(){area.replaceChildren(doc('p','muted','アドレスを入れて「開く」を押してください。'),btn('ふわふわキャッチ',()=>open(GAME),'game'))}
 // ページは KAGARI の画面より手前に重なる。検索の結果・ダイアログが出ているあいだと、窓が見えないあいだは隠す（隠れているあいだは止まる）
 function place(){
  if(!live||!kept)return;
  const covered=document.visibilityState!=='visible'||document.querySelector('dialog[open],.search-results:not([hidden])');
  const r=area.getBoundingClientRect(),d=devicePixelRatio;
  const rect=covered||r.width<1||r.height<1?null:[r.x,r.y,r.width,r.height].map(n=>Math.round(n*d));
  const key=JSON.stringify(rect);if(key===sent)return;sent=key;
  invoke('browser_bounds',{rect}).catch(fail);
 }
 async function open(url){
  tell(status,'');
  try{
   const next=await invoke('browser_open',{url});
   last=next;kept||={note:['',false]};if(!live)return;
   field.value=next;area.replaceChildren();buttons();place();
  }catch(e){fail(e)}
 }
 bar.onsubmit=e=>{e.preventDefault();open(field.value)};
 const sizes=new ResizeObserver(place),covers=new MutationObserver(place);
 sizes.observe(area);covers.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','open']});
 window.addEventListener('resize',place);document.addEventListener('visibilitychange',place);
 paint=(s,note)=>{
  if(s.error||s.loading||s.loading===false&&status.textContent===LOADING)tell(status,...note);
  if(!s.error&&document.activeElement!==field)field.value=last;
  buttons();
 };
 page.addEventListener('close',()=>{
  live=false;shown=paint=null;sizes.disconnect();covers.disconnect();
  window.removeEventListener('resize',place);document.removeEventListener('visibilitychange',place);
  invoke('browser_leave').catch(()=>{});
 },{once:true});
 shown=open;buttons();
 if(kept){field.value=last;tell(status,...kept.note);place()}
 if(wanted){const url=wanted;wanted='';open(url)}else if(!kept)blank();
}

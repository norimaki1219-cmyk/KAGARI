// KAGARI の中のブラウザの画面（上の操作の並びと、ページを出す場所）。ページそのものは browser.rs がこの場所に重ねて出す。
// メモリを増やさないため、アドレスを開くまでページを作らず、この画面を離れたら破棄する。残すのは最後のアドレスだけ。
import {tell} from './alert-text.js';
export const GAME='https://fuwafuwa-catch.eda-edamap.workers.dev/';
let last='',shown=null;
// 次に画面を出したときに開くアドレスを決める。もう出ていれば、そのまま開く
export function browse(url){last=url;shown?.(url)}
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
 let live=true,opened=false,sent='';
 function fail(e){if(live)tell(status,String(e),true)}
 function buttons(s={}){back.disabled=!s.back;forward.disabled=!s.forward;reload.disabled=outside.disabled=!opened}
 function blank(){area.replaceChildren(doc('p','muted','アドレスを入れて「開く」を押してください。'),btn('ふわふわキャッチ',()=>open(GAME),'game'))}
 // ページは KAGARI の画面より手前に重なる。検索の結果・ダイアログが出ているあいだと、窓が見えないあいだは隠す（隠れているあいだは止まる）
 function place(){
  if(!live||!opened)return;
  const covered=document.visibilityState!=='visible'||document.querySelector('dialog[open],.search-results:not([hidden])');
  const r=area.getBoundingClientRect(),d=devicePixelRatio;
  const rect=covered||r.width<1||r.height<1?null:[r.x,r.y,r.width,r.height].map(n=>Math.round(n*d));
  const key=JSON.stringify(rect);if(key===sent)return;sent=key;
  invoke('browser_bounds',{rect}).catch(fail);
 }
 async function open(url){
  tell(status,'');
  try{
   const next=await invoke('browser_open',{url});if(!live)return;
   last=field.value=next;opened=true;area.replaceChildren();buttons();place();
  }catch(e){fail(e)}
 }
 bar.onsubmit=e=>{e.preventDefault();open(field.value)};
 const sizes=new ResizeObserver(place),covers=new MutationObserver(place);
 sizes.observe(area);covers.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','open']});
 window.addEventListener('resize',place);document.addEventListener('visibilitychange',place);
 const heard=window.__TAURI__.event.listen('browser-state',({payload:s})=>{
  if(!live||!opened)return;
  if(s.error){tell(status,s.error,true);return}
  if(/^https?:/.test(s.url)){last=s.url;if(document.activeElement!==field)field.value=s.url}
  buttons(s);area.title=s.title||'';
  if(s.loading!=null)tell(status,s.loading?'読み込み中…':'');
 });
 page.addEventListener('close',()=>{
  live=false;shown=null;sizes.disconnect();covers.disconnect();
  window.removeEventListener('resize',place);document.removeEventListener('visibilitychange',place);
  heard.then(stop=>stop());invoke('browser_close').catch(()=>{});
 },{once:true});
 shown=open;buttons();
 if(last)open(last);else blank();
}

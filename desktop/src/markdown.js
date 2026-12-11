import MarkdownIt from 'markdown-it';
const md = new MarkdownIt({html:false,linkify:false,breaks:true});
// Local records can include arbitrary URLs. The reader displays only saved attachments.
md.renderer.rules.image=(tokens,i)=>{
 const token=tokens[i],src=token.attrGet('src')||'';
 const m=/^images\/(\d+\.(?:png|jpg|gif|webp))$/i.exec(src);
 const alt=md.utils.escapeHtml(token.content||'添付画像');
 return m?'<img class="attachment" data-file="'+m[1]+'" alt="'+alt+'">':alt;
};
md.renderer.rules.link_open=()=>'<span class="link-text">';
md.renderer.rules.link_close=()=>'</span>';
// 引継ぎのメモの書き方（```ai の囲み＝@ai の写しと、すぐ下の「> 読み #n：…」）を、対にして出す。並びは書いてある通り（写しが正）。
function pairAi(el){
 for(const code of el.querySelectorAll('pre > code.language-ai')){
  const pre=code.parentElement,next=pre.nextElementSibling,pair=document.createElement('section'),label=document.createElement('small');
  pair.className='ai-pair';label.className='ai-label';label.textContent='@ai の写し';
  pre.before(pair);pre.classList.add('ai-copy');pair.append(label,pre);
  if(next?.tagName==='BLOCKQUOTE'&&/^\s*読み\s*#\d+/.test(next.textContent)){next.classList.add('ai-reading');pair.append(next)}
 }
}
export function markdown(text,task,turn,invoke){
 const el=document.createElement('article');
 el.className='markdown';
 el.innerHTML=md.render(text);
 pairAi(el);
 if(turn)for(const img of el.querySelectorAll('img.attachment')){
  invoke('attachment',{key:task,run:turn,file:img.dataset.file}).then(bytes=>{
   if(!img.isConnected)return;
   const url=URL.createObjectURL(new Blob([bytes]));
   img.onload=img.onerror=()=>URL.revokeObjectURL(url);img.src=url;
  }).catch(()=>{img.replaceWith(document.createTextNode(img.alt+'（読み込めません）'))});
 }
 return el;
}

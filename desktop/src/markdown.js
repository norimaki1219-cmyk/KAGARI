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
export function markdown(text,task,turn,invoke){
 const el=document.createElement('article');
 el.className='markdown';
 el.innerHTML=md.render(text);
 if(turn)for(const img of el.querySelectorAll('img.attachment')){
  invoke('attachment',{key:task,run:turn,file:img.dataset.file}).then(bytes=>{
   if(!img.isConnected)return;
   const url=URL.createObjectURL(new Blob([bytes]));
   img.onload=img.onerror=()=>URL.revokeObjectURL(url);img.src=url;
  }).catch(()=>{img.replaceWith(document.createTextNode(img.alt+'（読み込めません）'))});
 }
 return el;
}

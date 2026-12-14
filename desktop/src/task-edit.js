// タスクの編集（改善の依頼 L18・Issue #31）。詳細の見出しで、名前・期限・完了条件をその場で直し、ピンを付け外しする。
// Enter で保存・Esc でやめる（変換を確定する Enter では保存しない）。断られた理由はその場に出し、入れた文は残す。
// 直している途中（どのタスクの・どの項目・入れかけの文）は画面の中で覚える：詳細を描き直しても消えない。保存はしない。
export const edit={key:'',field:'',value:'',error:'',focus:false};
const DAY=86400000;
// 期限の短い札（本体の優先度と同じ決まり：過ぎた＝期限超過・当日＝本日期限・3日以内＝期限間近）。完了したタスクと期限なしには出さない。
export function dueTag(t,now=new Date()){
 const m=t.state===3?null:/^(\d{4})-(\d{2})-(\d{2})$/.exec(t.due||'');if(!m)return null;
 const days=Math.round((Date.UTC(+m[1],m[2]-1,+m[3])-Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()))/DAY);
 return days<0?{text:'期限超過',cls:'over'}:days===0?{text:'本日期限',cls:'today'}:days<=3?{text:'期限間近',cls:'soon'}:null;
}
// 一覧の行に添える札（ピンの ★ と期限の札）。どちらもなければ null。
export function rowMarks(t,doc){
 const due=dueTag(t);if(!t.pinned&&!due)return null;
 const marks=doc('small','row-marks');
 if(t.pinned){const pin=doc('span','pin-mark','★');pin.title='ピン留め';marks.append(pin)}
 if(due){const tag=doc('span','due-tag '+due.cls,due.text);tag.title='期限 '+t.due;marks.append(tag)}
 return marks;
}
const labels={title:'タスク名',due:'期限',condition:'完了条件'};
// 見出しに入れる2つの部品を返す：title（名前・✎・ピン）と facts（期限・完了条件・断られた理由）。
// old：番号のない旧版の形のタスク（直せない）。saved(text)：保存できたあと。failed(text)：ピンが断られたとき。redraw()：詳細の描き直し。
export function editHead({t,doc,btn,invoke,taskName,old,oldNote,saved,failed,redraw}){
 const editing=f=>edit.key===t.key&&edit.field===f;
 const typing=e=>e.isComposing||e.keyCode===229;
 let busy=false;
 const begin=f=>{Object.assign(edit,{key:t.key,field:f,value:f==='title'?t.title:t[f]||'',error:'',focus:true});redraw()};
 const cancel=()=>{const f=edit.field;Object.assign(edit,{key:'',field:'',value:'',error:''});redraw();document.querySelector('#detail [data-edit="'+f+'"]')?.focus()};
 async function save(value){
  if(busy)return;
  const f=edit.field;busy=true;
  try{
   await invoke('edit_task',{key:t.key,field:f,value,expected:f==='title'?t.title:t[f]||''});
   Object.assign(edit,{key:'',field:'',value:'',error:''});
   await saved(labels[f]+'を'+(value.trim()?'保存しました':'なしにしました'),f);
  }catch(e){edit.value=value;edit.error=String(e);edit.focus=true;redraw()}finally{busy=false}
 }
 // 入力の欄（Enter で保存・Esc でやめる）と、マウス用の「保存」「やめる」
 function field(f,type,extra=[]){
  const wrap=doc('span','task-edit'),input=doc('input','task-edit-input');
  input.type=type;input.value=edit.value;input.setAttribute('aria-label',labels[f]);
  if(f==='title')input.maxLength=300;if(f==='condition'){input.maxLength=240;input.placeholder='何ができたら完了か（240文字まで・1行）'}
  input.oninput=()=>{edit.value=input.value};
  input.onkeydown=e=>{
   if(typing(e))return;
   if(e.key==='Enter'){e.preventDefault();save(input.value)}
   else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel()}
  };
  wrap.append(input,btn('保存',()=>save(input.value),null,'primary'),...extra,btn('やめる',cancel));
  return wrap;
 }
 const opener=(f,label,text,cls)=>{const b=btn(label,()=>begin(f),null,cls);b.textContent=text;b.dataset.edit=f;if(old){b.disabled=true;b.title=oldNote}return b};
 const title=doc('div','title-line');
 if(editing('title'))title.append(field('title','text'));
 else{
  const rename=btn('タスク名を直す',()=>begin('title'),'plan','rename',true);rename.dataset.edit='title';
  const pin=btn(t.pinned?'ピン留めを外す':'ピン留めする',async()=>{
   if(busy)return;busy=true;
   try{await invoke('pin_task',{key:t.key,pinned:!t.pinned,expected:t.pinned});await saved(t.pinned?'ピン留めを外しました':'ピン留めしました','pin')}
   catch(e){await failed(String(e))}finally{busy=false}
  },null,'pin'+(t.pinned?' on':''));
  pin.textContent=t.pinned?'★':'☆';pin.dataset.edit='pin';pin.setAttribute('aria-pressed',String(!!t.pinned));
  if(old){rename.disabled=pin.disabled=true;rename.title=pin.title=oldNote}
  title.append(doc('h2','',taskName(t)),rename,pin);
 }
 const facts=doc('div','task-facts');
 if(editing('due'))facts.append(field('due','date',[btn('期限なしにする',()=>save(''))]));
 else{
  const tag=dueTag(t),due=opener('due',t.due?'期限 '+t.due+'（押すと直せます）':'期限を決める',t.due?'期限 '+t.due:'期限なし','fact due'+(t.due?'':' none'));
  if(tag)due.append(doc('span','due-tag '+tag.cls,tag.text));
  facts.append(due);
 }
 if(editing('condition'))facts.append(field('condition','text'));
 else{
  const c=opener('condition',t.condition?'完了条件（押すと直せます）':'完了条件を足す',t.condition?'完了条件：'+t.condition:'完了条件を足す','fact condition'+(t.condition?'':' none'));
  if(t.condition&&!old)c.title='完了条件：'+t.condition+'（押すと直せます）';
  facts.append(c);
 }
 if(edit.key===t.key&&edit.error){const error=doc('p','ai-error task-edit-error',edit.error);error.setAttribute('role','alert');facts.append(error)}
 return {title,facts};
}
// 描き直したあと、直している欄にカーソルを戻す（1回だけ）。
export function focusEdit(host){
 if(!edit.focus)return;edit.focus=false;
 const input=host.querySelector('.task-edit-input');if(input){input.focus();if(input.type==='text')input.setSelectionRange(input.value.length,input.value.length)}
}

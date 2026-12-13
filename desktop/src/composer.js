const opened=new Promise((resolve,reject)=>{
 const request=indexedDB.open('kagari-replies',1);
 request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
});
async function storage(key,value){
 const db=await opened;
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('drafts',value===undefined?'readonly':'readwrite'),store=tx.objectStore('drafts');
  const req=value===undefined?store.get(key):value===null?store.delete(key):store.put(value,key);
  tx.oncomplete=()=>resolve(req.result);tx.onabort=tx.onerror=()=>reject(tx.error);
 });
}
function readFile(file){
 return new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>fail(r.error);r.readAsDataURL(file)});
}
const formats={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'};
export function composer(task,invoke,onSent){
 const form=document.createElement('section');form.className='composer';
 form.innerHTML='<h3>この依頼に返信</h3><textarea aria-label="返信本文" placeholder="返信を入力" rows="2"></textarea><div class="thumbnails"></div><div class="bar"><select aria-label="依頼先の AI" title="依頼先の AI"></select><select aria-label="モデル" title="モデル"></select><label>画像<input type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp"></label><button type="button" aria-label="返信を送信" class="primary">送信</button></div><small role="status"></small>';
 const input=form.querySelector('textarea'),files=form.querySelector('input'),send=form.querySelector('button'),status=form.querySelector('small'),thumbs=form.querySelector('.thumbnails'),[who,which]=form.querySelectorAll('select');
 let draft,adding=false,submitting=false,polls=0,choices=[];
 const say=s=>{status.textContent=s};
 const save=()=>storage(task.key,draft);
 function paint(){
  const locked=!draft||!!draft.token||submitting;
  input.disabled=files.disabled=locked;who.disabled=which.disabled=locked||!choices.length;send.disabled=locked||adding||(!input.value.trim()&&!draft?.images.length);
  thumbs.replaceChildren();
  for(const [i,p] of (draft?.images||[]).entries()){
   const b=document.createElement('button'),img=document.createElement('img');img.src=p.url;img.alt=p.name;
   b.title=p.name+' を取り消す';b.setAttribute('aria-label',b.title);b.disabled=locked;b.append(img,'×');
   b.onclick=async()=>{draft.images.splice(i,1);paint();try{await save()}catch(e){say(String(e))}};thumbs.append(b)
  }
 }
 async function receipt(){
  if(!form.isConnected||!draft.token)return;
  try{const result=await invoke('reply_receipt',{token:draft.token});if(!result){say(++polls>15?'受付の確認に時間がかかっています。タスクの会話履歴を確認してください。':'送信受付を確認中…');setTimeout(receipt,1000);return}
   if(result==='ok'){await storage(task.key,null);onSent();return}
   draft.token='';await save();paint();say(result)
  }catch(e){say(String(e));setTimeout(receipt,2500)}
 }
 async function submit(){
  if(send.disabled||!draft)return;
  submitting=true;paint();
  try{draft.token=crypto.randomUUID().replaceAll('-','');await save();
   await invoke('submit_reply',{token:draft.token,key:task.key,expected:task.submitted,body:draft.text,draft:task.submitted?'':(task.note||''),agent:choices.length?draft.agent:null,model:choices.length?draft.model:null,pictures:draft.images.map(p=>({ext:p.ext,data:p.url.split(',')[1]}))});
  }catch(e){draft.token='';await save();say(String(e));return}
  finally{submitting=false;paint()}
  receipt();
 }
 async function attach(items){
  if(!draft||draft.token||adding||submitting)return;
  adding=true;paint();
  try{for(const file of items){if(!formats[file.type])throw Error('PNG・JPEG・GIF・WebPを選択してください');draft.images.push({name:file.name||'貼り付け画像',ext:formats[file.type],url:await readFile(file)})}await save()}
  catch(e){say(String(e))}finally{adding=false;paint()}
 }
 files.onchange=()=>{attach(Array.from(files.files));files.value=''};
 input.onpaste=e=>{const list=Array.from(e.clipboardData.files);if(list.length){e.preventDefault();attach(list)}};
 form.ondragover=e=>e.preventDefault();form.ondrop=e=>{e.preventDefault();attach(Array.from(e.dataTransfer.files))};
 input.oninput=()=>{draft.text=input.value;send.disabled=adding||(!input.value.trim()&&!draft.images.length);save().catch(e=>say(String(e)))};
 input.onkeydown=e=>{if(!e.isComposing&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();submit()}};
 // 依頼先の AI とモデル。初めはタスクに記録された AI とモデル。AI を替えたら、モデルは既定に戻す（モデルの名前は AI ごとに違う）。
 function models(){
  const names=choices[draft.agent]?.[1]||[];
  which.replaceChildren(new Option('既定のモデル',''),...names.map(n=>new Option(n,n)));
  if(draft.model&&!names.includes(draft.model))which.add(new Option(draft.model,draft.model));
  which.value=draft.model;
 }
 who.onchange=()=>{draft.agent=who.selectedIndex;draft.model='';models();save().catch(e=>say(String(e)))};
 which.onchange=()=>{draft.model=which.value;save().catch(e=>say(String(e)))};
 send.onclick=submit;paint();
 // まだ送っていないタスクは、保存してある下書き（依頼本文）を入れておく。直して送れる（送るまでは何も起きない）。
 const unsent=!task.submitted&&!!task.note;
 if(unsent)form.querySelector('h3').textContent='この内容で AI に依頼（まだ送っていません）';
 const ready=storage(task.key).then(v=>{draft=v||{text:unsent?task.note:'',images:[],token:''};input.value=draft.text;paint();if(draft.token)receipt();
  return invoke('agent_choices').then(list=>{
   choices=list;who.replaceChildren(...list.map(c=>new Option(c[0])));
   if(!(draft.agent>=0&&draft.agent<list.length)){draft.agent=Math.max(0,list.findIndex(c=>c[0]===task.agent));draft.model=task.model||''}
   who.selectedIndex=draft.agent;models();paint()})}).catch(e=>say(String(e)));
 form.appendReviewNote=async note=>{await ready;if(!draft||draft.token||!form.isConnected)return;
  const addition='修正依頼：'+note;if(!input.value.endsWith(addition)){input.value=[input.value,addition].filter(Boolean).join('\n\n');input.dispatchEvent(new Event('input'))}
  input.focus();input.scrollIntoView({block:'center'});
 };
 return form;
}

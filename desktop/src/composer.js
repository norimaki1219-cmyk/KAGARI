import {tell} from './alert-text.js';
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
// @ai の依頼に添えて送ったあと、返信の欄の文と、付けて送った画像を消す（依頼先の選択は残す）。
// 添えたあとに欄の文を書き換えていたら文は消さない。付けなかった画像（外した・あとから足した）は残す。
// まだ送っていないタスクは、下書きがないとタスクのメモが入り直すので、空の文を保存しておく。
export async function clearReplyText(key,memo,pics=[]){
 const v=await storage(key);
 if(v?.token)return false;
 const text=memo&&(!v||v.text===memo),sent=new Set(pics.map(p=>p.url)),images=(v?.images||[]).filter(p=>!sent.has(p.url));
 if(!text&&images.length===(v?.images||[]).length)return false;
 await storage(key,{...(v||{token:''}),images,text:text?'':v.text});return true;
}
function readFile(file){
 return new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>fail(r.error);r.readAsDataURL(file)});
}
// 送った依頼の記録（request.md）から、文と、付けた画像のファイル名を取り出す（画像は本体が文の終わりに書き足した行）。
export function sentParts(request){
 const tail=/(?:(?:^|\r?\n\r?\n)!\[添付画像 \d+\]\(images\/\d+\.(?:png|jpg|webp|gif)\))+\s*$/.exec(request);
 return {text:tail?request.slice(0,tail.index):request,files:tail?[...tail[0].matchAll(/\(images\/(\d+\.\w+)\)/g)].map(m=>m[1]):[]};
}
const formats={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'};
// onAsk は、@ai に依頼を出す相手（Dots・Duet・Muse）を選んで押したときに呼ぶ（相手の名前と、この欄の文・画像を渡す）。この欄からは送らず、タスクの「@ai で依頼する」を開く。
// last は「再送」の元：{run,request,reason}（いちばん新しい依頼。reason は今は再送できない理由で、空なら再送できる）を返す。
// この欄は、履歴が届いたとき・一覧を読み直したときに作り直される。「下書きを保存」の結果は、作り直した後の欄にも出す（知らせだけが消えていた。2026-12-26）。
// 同じタスクの欄にだけ引き継ぎ、文を直した・送った・ほかのタスクを開いたら忘れる。
let notice=null,shown=null;
export function composer(task,invoke,onSent,onAsk,last=()=>({reason:'送った依頼がありません'})){
 const form=document.createElement('section');form.className='composer';
 form.innerHTML='<h3>この依頼に返信</h3><textarea aria-label="返信本文" placeholder="返信を入力" rows="2"></textarea><div class="thumbnails"></div><div class="bar"><label>画像<input type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp"></label><div class="send-row"><select aria-label="依頼先の AI" title="依頼先の AI"></select><select aria-label="モデル" title="モデル"></select><select aria-label="エフォート" title="エフォート（推論の強さ）"></select><button type="button" aria-label="直前の依頼を再送" class="resend">再送</button><button type="button" aria-label="返信を送信" class="primary">送信</button></div></div><p class="recommend" hidden><span></span><button type="button">推奨に合わせる</button></p><small role="status"></small><button type="button" class="drop-line" hidden>この部分を外して送る</button>';
 const input=form.querySelector('textarea'),files=form.querySelector('input'),send=form.querySelector('.primary'),status=form.querySelector('small'),thumbs=form.querySelector('.thumbnails'),[who,which,level]=form.querySelectorAll('select'),hint=form.querySelector('.recommend'),again=form.querySelector('.resend'),drop=form.querySelector('.drop-line');
 let draft,adding=false,submitting=false,polls=0,choices=[],advice=null,adviceSeq=0,adviceTimer=0;
 const cloud=()=>!!choices[draft?.agent]?.ai;let aiNote=false;
 const say=(s,error)=>{drop.hidden=true;tell(status,s,error)};
 const save=()=>storage(task.key,draft);
 shown={key:task.key,say};
 if(notice?.key===task.key)say(notice.text,notice.error);else notice=null;
 const report=(text,error)=>{say(text,error);if(shown.key!==task.key)return;notice={key:task.key,text,error};if(shown.say!==say)shown.say(text,error)};
 // 再送：止まった・失敗した直前の依頼を、同じ文・同じ画像で、いま選んでいる AI・モデル・エフォートに送り直す。書きかけの返信は残す。
 function paintResend(){
  const reason=cloud()?'@ai への依頼は、ここからは再送できません':!task.submitted&&task.note?'まだ送っていない下書きがあります':last().reason;
  again.disabled=!draft||!!draft.token||submitting||adding||!!reason;
  again.hidden=!!reason; // 使えないボタンは出さない。「送信」はいつも右端（2026-12-23）
  again.title=reason||'直前の依頼を、同じ文・同じ画像でもう一度送ります（書きかけの返信は残ります）';
 }
 form.paintResend=paintResend;
 function paint(){
  paintResend();
  const locked=!draft||!!draft.token||submitting;
  input.disabled=files.disabled=locked;who.disabled=which.disabled=level.disabled=locked||!choices.length;hint.querySelector('button').disabled=locked;send.disabled=locked||adding||(!cloud()&&!input.value.trim()&&!draft?.images.length);
  thumbs.replaceChildren();
  for(const [i,p] of (draft?.images||[]).entries()){
   const b=document.createElement('button'),img=document.createElement('img');img.src=p.url;img.alt=p.name;
   b.title=p.name+' を取り消す';b.setAttribute('aria-label',b.title);b.disabled=locked;b.append(img,'×');
   b.onclick=async()=>{draft.images.splice(i,1);paint();try{await save()}catch(e){say(String(e),true)}};thumbs.append(b)
  }
 }
 async function receipt(){
  if(!form.isConnected||!draft.token)return;
  try{const result=await invoke('reply_receipt',{token:draft.token});if(!result){say(++polls>15?'受付の確認に時間がかかっています。タスクの会話履歴を確認してください。':'送信受付を確認中…',polls>15);setTimeout(receipt,1000);return}
   if(result==='ok'){
    if(draft.resend&&(draft.text||draft.images.length)){draft.token='';draft.resend=false;await save()}else await storage(task.key,null);
    onSent();return
   }
   draft.token='';draft.resend=false;await save();paint();say(result,true)
  }catch(e){say(String(e),true);setTimeout(receipt,2500)}
 }
 async function submit(){
  if(send.disabled||!draft)return;
  if(cloud()){if(onAsk)onAsk(choices[draft.agent].name,draft.text,draft.images);else say('このタスクからは @ai に依頼できません',true);return}
  await post(async()=>({body:draft.text,pictures:draft.images.map(p=>({ext:p.ext,data:p.url.split(',')[1]}))}),false);
 }
 async function resend(){
  paintResend();if(again.disabled)return;
  const {run,request}=last(),{text,files}=sentParts(request);
  // 画像が1枚でも読めなければ送らない（文だけの別の依頼にしない）
  await post(async()=>({body:text,pictures:await Promise.all(files.map(async file=>{
   const bytes=await invoke('attachment',{key:task.key,run,file}).catch(e=>{throw '直前の依頼の画像を読めないので、再送していません：'+e});
   return {ext:file.split('.').pop(),data:(await readFile(new Blob([bytes]))).split(',')[1]};
  }))}),true);
 }
 async function post(load,again){
  submitting=true;notice=null;paint();
  try{const {body,pictures}=await load();
   draft.token=crypto.randomUUID().replaceAll('-','');draft.resend=again;await save();
   await invoke('submit_reply',{token:draft.token,key:task.key,expected:task.submitted,body,draft:task.submitted?'':(task.note||''),agent:choices.length?draft.agent:null,model:choices.length?draft.model:null,effort:choices.length?draft.effort:null,pictures});
  }catch(e){draft.token='';draft.resend=false;await save();say(String(e),true);if(!again)offerDrop(String(e));return}
  finally{submitting=false;paint()}
  receipt();
 }
 async function attach(items){
  if(!draft||draft.token||adding||submitting)return;
  adding=true;paint();
  try{for(const file of items){if(!formats[file.type])throw Error('PNG・JPEG・GIF・WebPを選択してください');draft.images.push({name:file.name||'貼り付け画像',ext:formats[file.type],url:await readFile(file)})}await save()}
  catch(e){say(String(e),true)}finally{adding=false;paint()}
 }
 // 作業範囲外への書き込みで止めたとき（src/write_scope.rs）、理由の「止まった行：」の行を返信の欄から1つだけ外して、残りを送る（2026-12-21）。
 // 文を手で直さなくてよいように。外す行は理由の文とボタンのツールチップで見える。欄を書き換えたらボタンは消える（その行が残っているとは限らないため）
 const blockedLine=message=>/^止まった行：(.*)$/m.exec(message)?.[1]||'';
 const withoutLine=(text,line)=>{const lines=text.split('\n'),i=lines.findIndex(l=>l.trim()===line);return i<0?null:lines.filter((_,n)=>n!==i).join('\n')};
 function offerDrop(message){
  const line=blockedLine(message);if(!line||withoutLine(input.value,line)===null)return;
  drop.hidden=false;drop.title='「'+line+'」の行を返信の欄から外して、残りを送ります';
 }
 drop.onclick=async()=>{
  const line=blockedLine(status.textContent),rest=line&&withoutLine(input.value,line);
  if(rest===null||!line){drop.hidden=true;return}
  input.value=rest.replace(/^\n+|\n+$/g,'');input.dispatchEvent(new Event('input'));
  if(!input.value.trim()&&!draft.images.length){say('その行を外すと返信が空になるので、送っていません',true);return}
  await submit();
 };
 files.onchange=()=>{attach(Array.from(files.files));files.value=''};
 input.onpaste=e=>{const list=Array.from(e.clipboardData.files);if(list.length){e.preventDefault();attach(list)}};
 form.ondragover=e=>e.preventDefault();form.ondrop=e=>{e.preventDefault();attach(Array.from(e.dataTransfer.files))};
 input.oninput=()=>{notice=null;drop.hidden=true;draft.text=input.value;send.disabled=adding||(!cloud()&&!input.value.trim()&&!draft.images.length);save().catch(e=>say(String(e),true));clearTimeout(adviceTimer);adviceTimer=setTimeout(advise,500)};
 input.onkeydown=e=>{if(!e.isComposing&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();submit()}};
 // 依頼先の AI・モデル・エフォート。初めは、まだ送っていないタスクなら推奨、送ったことのあるタスクならタスクに記録された物。
 // AI を替えたらモデルは既定に戻す（モデルの名前は AI ごとに違う）。モデルを替えて、そのモデルにないエフォートになったら既定に戻す。
 const fresh=!task.submitted;
 const model=()=>choices[draft.agent]?.models.find(m=>m.name===draft.model);
 function models(){
  const list=choices[draft.agent]?.models||[];
  which.replaceChildren(...list.map(m=>new Option(m.label,m.name)));
  if(!list.some(m=>m.name===draft.model))which.add(new Option(draft.model,draft.model));
  which.value=draft.model;levels();mode();
 }
 // @ai に依頼を出す相手を選んだら、モデルとエフォートは隠し、ボタンは「@ai で依頼する」になる（この欄の文は依頼の写しに添え、画像は依頼に付ける）。
 function mode(){
  const ai=cloud(),name=choices[draft.agent]?.name;which.hidden=level.hidden=ai;
  if(send.lastChild)send.lastChild.textContent=ai?'@ai で依頼する':'送信';
  send.title=ai?name+' へ、@ai の新しいスレッドで依頼を出します':'返信を送信';send.setAttribute('aria-label',ai?'@ai で依頼する':'返信を送信');
  if(ai||aiNote)say(ai?name+' へは @ai に依頼を出します（読みを確かめてから送ります）。この欄の文は依頼の写しに添え、画像は依頼に付けます（3枚まで）':'');aiNote=ai;
  send.disabled=!!draft.token||submitting||adding||(!ai&&!input.value.trim()&&!draft.images.length);paintResend();
 }
 function levels(){
  const m=model(),names=m?m.efforts:(choices[draft.agent]?.models[0]?.efforts||[]);
  if(m&&draft.effort&&!names.includes(draft.effort))draft.effort='';
  level.replaceChildren(new Option(m?.usual?'既定のエフォート（'+m.usual+'）':'既定のエフォート',''),...names.map(n=>new Option(n,n)));
  if(draft.effort&&!names.includes(draft.effort))level.add(new Option(draft.effort,draft.effort));
  level.value=draft.effort;
 }
 const same=()=>!!advice&&advice.agent===draft.agent&&advice.model===draft.model&&advice.effort===draft.effort;
 function showAdvice(){
  const a=advice&&choices[advice.agent];hint.hidden=!advice?.notice&&!a;if(hint.hidden)return;
  const label=!a?'':a.ai?a.name+' · @ai に依頼':[a.name,a.models.find(m=>m.name===advice.model)?.label||advice.model,advice.effort||'既定のエフォート'].join(' · ');
  hint.querySelector('span').textContent=(a?'推奨：'+label+'（'+advice.reason+'）':'')+(advice.notice?'　'+advice.notice:'');
  hint.title=a?'題と依頼文にある語：'+advice.words.join('・'):'';
  hint.querySelector('button').hidden=!a||same();hint.classList.toggle('same',!!a&&same()&&!advice.notice); // 推奨のとおりなら何も出さない
 }
 function adopt(){if(!advice||!choices[advice.agent])return;draft.agent=advice.agent;draft.model=advice.model;draft.effort=advice.effort;who.selectedIndex=draft.agent;models();showAdvice()}
 // タスクの題と、いま入れてある依頼文から推奨を出す。まだ送っていないタスクで、人が選び直していなければ、選択も推奨に合わせる。
 async function advise(){
  if(!draft||!choices.length||!form.isConnected)return;
  const seq=++adviceSeq;let next;
  try{next=await invoke('recommend_choice',{title:task.title,body:input.value})}catch{return}
  if(seq!==adviceSeq||!form.isConnected)return;
  advice=next;
  if(fresh&&!draft.picked&&!draft.token&&advice&&choices[advice.agent]){adopt();save().catch(e=>say(String(e),true))}else showAdvice();
 }
 const picked=()=>{draft.picked=true;showAdvice();save().catch(e=>say(String(e),true))};
 who.onchange=()=>{draft.agent=who.selectedIndex;draft.model='';draft.effort='';models();picked()};
 which.onchange=()=>{draft.model=which.value;levels();picked()};
 level.onchange=()=>{draft.effort=level.value;picked()};
 hint.querySelector('button').onclick=()=>{adopt();draft.picked=false;save().catch(e=>say(String(e),true))};
 // まだ送っていないタスクは、依頼本文（下書き）の文を台帳に保存できる（AI には送らない。画像はこの欄に残るだけ）。
 // seen は画面が見ていた下書き：ほかの所で書き換わっていたら処理の側が断る。
 if(!task.submitted&&!task.key.startsWith('old-')){
  const keep=document.createElement('button');keep.type='button';keep.className='keep-draft';keep.textContent='下書きを保存';keep.title='この欄の文を、タスクの依頼本文（下書き）として保存します。AI には送りません';
  keep.onclick=async()=>{
   if(keep.disabled||submitting||draft?.token)return;
   keep.disabled=true;
   // 欄を作り直した直後は、書きかけの文をまだ読んでいる。読み終えてから保存する（押したのに何も起きないことがあった。2026-12-26）
   try{await loaded;if(draft.token||submitting)return;
    const body=input.value;await invoke('save_draft',{key:task.key,body,seen:task.note||''});task.note=body;report('下書きを保存しました（文だけ。AI には送っていません）')}
   catch(e){report(String(e),true)}finally{keep.disabled=false}
  };
  again.before(keep);
 }
 send.onclick=submit;again.onclick=resend;paint();
 // まだ送っていないタスクは、保存してある下書き（依頼本文）を入れておく。直して送れる（送るまでは何も起きない）。
 const unsent=!task.submitted&&!!task.note;
 if(unsent)form.querySelector('h3').textContent='この内容で AI に依頼（まだ送っていません）';
 const loaded=storage(task.key).then(v=>{draft=v||{text:unsent?task.note:'',images:[],token:''};input.value=draft.text;paint();if(draft.token)receipt()});
 const ready=loaded.then(()=>{
  return invoke('agent_choices').then(list=>{
   choices=list;who.replaceChildren(...list.map(c=>new Option(c.name)));
   const own=Math.max(0,list.findIndex(c=>c.name===task.agent));
   if(!(draft.agent>=0&&draft.agent<list.length)){draft.agent=own;draft.model=task.model||'';draft.effort=task.effort||''}
   if(typeof draft.effort!=='string')draft.effort=draft.agent===own?task.effort||'':'';
   who.selectedIndex=draft.agent;models();paint();return advise()})}).catch(e=>say(String(e),true));
 form.appendReviewNote=async note=>{await ready;if(!draft||draft.token||!form.isConnected)return;
  const addition='修正依頼：'+note;if(!input.value.endsWith(addition)){input.value=[input.value,addition].filter(Boolean).join('\n\n');input.dispatchEvent(new Event('input'))}
  input.focus();input.scrollIntoView({block:'center'});
 };
 // 「次にすること」の候補の文を入れる（送らない）。選び直したら、前に入れた候補の文だけを差し替える。人が書いた文は消さない。
 form.useChoice=async text=>{
  await ready;if(!draft||draft.token||submitting||!form.isConnected)return false;
  const now=input.value,last=draft.choice||'';
  const own=last&&now.endsWith(last)?now.slice(0,-last.length).trimEnd():now.trimEnd();
  input.value=[own,text].filter(Boolean).join('\n\n');draft.choice=text;
  input.rows=Math.max(2,Math.min(8,input.value.split('\n').length+1));input.dispatchEvent(new Event('input'));
  input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);form.scrollIntoView({block:'nearest'});
  return true;
 };
 // 「次にすること」の中身の欄の「送る」ボタンから：「送信」を押したのと同じ（いま選んでいる AI・モデル・エフォートで送る。@ai の相手なら依頼の欄を開く）
 form.send=async()=>{await ready;if(!draft||send.disabled||!form.isConnected)return false;await submit();return true};
 return form;
}

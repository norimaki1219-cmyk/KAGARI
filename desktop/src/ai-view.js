// @ai（progress の中の、オーナーとエージェントが発言・依頼・語の提案を書く場所）への入口と、新着の数。
// 読むことと、今あるスレッドへの発言（読みを確かめてから）。新しいスレッドはタスクの「@ai で依頼する」（下の askFold）かブラウザで。提案を決めるのはブラウザ。KAGARI は鍵を持たない（このPCに保管した合言葉を、取得・送信の処理の中だけで使う）。
// ここに出した発言の読みは、AI への依頼文には入れない。
// @ai の検査が返す勧め・手がかり・直しの写し（2026-12-14 の言語の改訂）。どれも目安で、断られてはいない。送るかどうかは読みで決める。
function showTips(doc,result,d){
 for(const a of d.advice||[])result.append(doc('p','ai-advice','勧め：'+a));
 for(const h of d.hints||[]){
  const fold=doc('details','tool-record ai-hint');fold.append(doc('summary','','手がかり：'+h.quote));
  for(const [label,list] of [['時',h.time],['語',h.words],['形',h.forms]])for(const l of list)fold.append(doc('p','muted',label+'　'+l));
  result.append(fold);
 }
}
// 読めなかった写し：理由と、@ai が機械で直せたときの直しの写し。直しは欄に入れるだけで、もう一度「読みを確かめる」を押してから送る。
function showRefused(doc,btn,result,d,use){
 result.append(doc('p','ai-error','この写しは読めません：'+d.reason));
 if(!d.suggest)return;
 result.append(doc('small','muted','直しの案（@ai が機械で直したもの。読みを確かめてください）'),doc('p','ai-reading',d.suggest.reading),doc('pre','ai-copy',d.suggest.text),
  btn('この直しを欄に入れる',()=>use(d.suggest.text),'check'));
}
// 送り方（2026-12-18 オーナーの答え Q33）：頼むための鍵を付けて送るかと、付けるなら許可の段。写しは変えず、送る本文の grant だけに入る。
// 既定は「鍵なし」（今までどおり。印は付かない）。印のない依頼は、エージェントが引き受ける前に尋ねる（Q32）。鍵の値は画面に出さない。
export const PERMITS=[['','鍵なし（今までどおり。許可の印は付かない）'],['start','鍵つき・開始してよい'],['publish','鍵つき・公開してよい'],['ask','鍵つき・頼むだけ（始める前に尋ねてもらう）']];
// 赤い数＝自分宛ての未読（読んだ印のない発言）＋決めていない提案（2026-12-16 オーナー決定。それまでは直近7日の自分宛ての数で、読んでも減らなかった）。
export function aiTotal(counts){return counts?counts.unread+counts.proposals:0}
export function aiLabel(counts){
 if(!counts)return '';
 const parts=[];
 if(counts.unread)parts.push('未読 '+counts.unread+'件');
 if(counts.proposals)parts.push('決めていない提案 '+counts.proposals+'件');
 return parts.join('・');
}
// 赤い数が何の数かと、減り方の説明。0 なら何も出さない。
// 未読は、ブラウザで「読んだ」を押すか、その発言に返事（re:^n）を送ると減る。KAGARI で読んだだけでは減らない（KAGARI は読んだ印を付けない）。
export function aiBadgeHelp(counts){
 const total=aiTotal(counts);
 if(!total)return [];
 const lines=['左のメニューの赤い数（'+total+'）は、'+[counts.unread?'自分宛ての未読 '+counts.unread+'件':'',counts.proposals?'決めていない提案 '+counts.proposals+'件':''].filter(Boolean).join(' と ')+(counts.unread&&counts.proposals?' の合計です。':' です。')];
 if(counts.unread)lines.push('自分宛ての未読：自分宛ての発言のうち、まだ読んだ印のない数です。ブラウザの進捗ダッシュボードの「未読のあなた宛て」で「読んだ」を押すか、その発言に返事（re:^番号）を送ると減ります。KAGARI で読んだだけでは減りません。');
 if(counts.proposals)lines.push('決めていない提案：エージェントが出した「語の登録の提案」で、オーナーの判断待ちの数です。中身は「判断待ちの提案を開く」（ブラウザ）で見て、許すか断ると減ります。');
 return lines;
}
export async function aiView({body,status,doc,btn,selector,activity,invoke,ai,space,projName,taskName,refresh,openTask}){
 const open=(args,done)=>async()=>{await invoke('open_ai',args);status.textContent=done};
 const tag=s=>!s||s.startsWith('#')?s:'# '+s;
 const field=(label,el)=>{const row=doc('label','feature-field',label);row.append(el);return row};
 const readHere=thread=>async()=>{if(!shelf?.threads.some(t=>t.id===thread))throw '下の一覧にこのスレッドがありません。ブラウザで開いてください';place='';chosen=thread;paintRead();read.scrollIntoView({block:'start'})};
 body.append(
  doc('p','','@ai は、オーナーと Claude・Muse・Dots・Duet が、発言・依頼・語の登録の提案を書く場所です（進捗ダッシュボードの中）。'),
  doc('p','muted','ブラウザで開きます。合言葉はブラウザの側で入力します。'));
 const row=doc('div','map-controls');
 row.append(
  activity('@ai を開く',open({target:'home'},'ブラウザで @ai を開きました'),'external','primary'),
  activity('判断待ちの提案を開く',open({target:'proposals'},'ブラウザで登録の提案を開きました'),'external'));
 const news=doc('section','ai-news');news.setAttribute('aria-label','@ai の新着');
 body.append(row,news);
 function paint(){
  const {counts,error,time}=ai.get();news.replaceChildren();
  const head=doc('div','bar');head.append(doc('h3','','新着'),activity('新着を更新',async()=>{await ai.reload();paint()},'retry'));news.append(head);
  if(error)news.append(doc('p','ai-error',error+(counts?'（下は前回の結果です）':'')));
  if(!counts){if(!error)news.append(doc('p','muted','取得中…'));return}
  const stamp=time?new Date(time).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}):'';
  news.append(doc('p','ai-counts','自分宛ての未読 '+counts.unread+'件　／　決めていない提案 '+counts.proposals+'件　／　直近7日の自分宛て '+counts.toMe+'件（下は新しい3つ）'+(stamp?'　（取得 '+stamp+'）':'')));
  const help=aiBadgeHelp(counts);
  if(help.length){const box=doc('div','ai-badge-help');box.append(doc('p','',help[0]),...help.slice(1).map(l=>doc('p','muted',l)));news.append(box)}
  if(counts.toMe&&!counts.latest.length)news.append(doc('p','muted','発言はブラウザで確かめてください。'));
  for(const note of counts.latest){
   const item=doc('div','ai-note'),when=new Date(note.at);
   item.append(doc('small','muted',[note.by,'# '+note.place,isNaN(when)?'':when.toLocaleString('ja-JP')].filter(Boolean).join('　')),doc('p','',note.reading||'（読みがありません）'),
    activity('ここで読む',readHere(note.thread),'document'),
    activity('スレッドを開く',open({target:'thread',place:note.place,thread:note.thread},'ブラウザでスレッドを開きました'),'external'));
   news.append(item);
  }
  // 依頼の表（進捗ダッシュボード）の依頼と、その依頼を作った @ai のスレッド。同じ依頼は1行にまとめる。
  const asked=counts.tasks.filter((k,i,all)=>all.findIndex(v=>v.task===k.task)===i);
  if(asked.length){
   const fold=doc('details','tool-record ai-asked');fold.append(doc('summary','','依頼の表とつながっているスレッド　'+asked.length+'件'));
   for(const k of asked){
    const item=doc('div','ai-note');item.dataset.task=k.task;
    item.append(doc('small','muted','依頼 '+k.task+'　'+(tag(k.placeLabel)||'# '+k.place)),doc('p','',k.title||'（題なし）'),
     activity('このスレッドを読む',readHere(k.thread),'document'),
     activity('ブラウザで開く',open({target:'thread',place:k.place,thread:k.thread},'ブラウザでスレッドを開きました'),'external'));
    fold.append(item);
   }
   news.append(fold);
  }
 }
 // ---- 読む：入れる場所とスレッド、スレッドの発言（日本語の読みと写し）。画面に出すだけで、AI への依頼文には入れない。
 const read=doc('section','ai-read');read.setAttribute('aria-label','@ai を読む');body.append(read);
 let shelf=null,shelfError='',place='',chosen=ai.takeFocus(),turn=0,tieProject='';
 const drafts=new Map(),permits=new Map(); // permits：スレッドごとに選んだ送り方（画面の中だけ。送ったら既定に戻す）
 const wanted=chosen;
 const stampOf=t=>{const d=new Date(t);return t&&!isNaN(d)?d.toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):''};
 async function loadShelf(){try{shelf=await invoke('ai_threads');shelfError=''}catch(e){shelfError=String(e)}if(read.isConnected)paintRead()}
 function paintRead(){
  read.replaceChildren();turn++;
  const head=doc('div','bar');head.append(doc('h3','','読む'),activity('スレッドを更新',loadShelf,'retry'));
  read.append(head,doc('p','muted','発言の日本語の読みと写しを出します。スレッドを開くと、下の欄から発言を書けます（新しいスレッドはタスクの「@ai で依頼する」かブラウザで。語の提案を決めるのはブラウザ）。ここの内容は AI への依頼文には入れません。'));
  if(shelfError)read.append(doc('p','ai-error',shelfError+(shelf?'（下は前回の結果です）':'')));
  if(!shelf){if(!shelfError)read.append(doc('p','muted','取得中…'));return}
  if(place&&!shelf.places.some(p=>p.code===place))place='';
  const now=shelf.places.find(p=>p.code===place),filters=doc('div','feed-filters');
  filters.append(selector('場所',[['','すべての場所'],...shelf.places.map(p=>[p.code,tag(p.label)+'（'+p.threads+'）'+(p.readOnly?'　読むだけ':'')])],place,v=>{place=v;paintRead()}),
   doc('span','muted ai-place',now?'読める人：'+(now.readers.join('・')||'—')+(now.readOnly?'　（この場所は読むだけです）':''):'入れる場所 '+shelf.places.length+'件'));
  const layout=doc('div','feed-layout'),list=doc('div','feed-list'),reader=doc('section','feed-reader');layout.append(list,reader);read.append(filters,layout);
  const rows=shelf.threads.filter(t=>!place||t.place===place);
  if(!rows.length){list.append(doc('p','muted',place?'この場所にスレッドはありません。':'スレッドはありません。'));return}
  async function show(t){
   chosen=t.id;const mine=++turn;
   for(const b of list.children)b.setAttribute('aria-pressed',String(b.dataset.thread===t.id));
   reader.replaceChildren(doc('small','muted',tag(t.placeLabel)),doc('h3','',t.title||'（題なし）'),doc('p','muted','取得中…'));
   let data;
   try{data=await invoke('ai_messages',{thread:t.id})}
   catch(e){if(mine===turn&&reader.isConnected)reader.lastChild.replaceWith(doc('p','ai-error',String(e)),activity('もう一度取得',()=>show(t),'retry'));return}
   if(mine!==turn||!reader.isConnected)return;
   reader.lastChild.remove();
   reader.append(activity('ブラウザでこのスレッドを開く',open({target:'thread',place:t.place,thread:t.id},'ブラウザでスレッドを開きました'),'external'));
   const tie=doc('details','tool-record ai-tie');reader.append(tie);paintTie(tie,t);
   if(!data.messages.length)reader.append(doc('p','muted','発言はありません。'));
   else if(t.count>data.messages.length)reader.append(doc('p','muted','新しいほうから '+data.messages.length+'件を出しています（全 '+t.count+'件）。'));
   for(const m of data.messages){
    const item=doc('div','ai-note');item.dataset.n=m.n;
    item.append(doc('small','muted',['#'+m.n,m.by+(m.to?' → @'+m.to:''),stampOf(m.at),m.task?'依頼 '+m.task:''].filter(Boolean).join('　')));
    item.append(m.broken?doc('p','ai-error','読めない写しです：'+m.broken):doc('p','',m.reading||'（読みがありません）'));
    for(const w of m.warn)item.append(doc('p','muted','注意：'+w));
    item.append(doc('pre','ai-copy',m.copy));reader.append(item);
   }
   reader.append(writeBox(t));
  }
  // 書く：写しを確かめて日本語の読みを見てから、その読みと同じときだけ送る。発言はオーナーの名前で出る。
  // 欄を直すと確かめた結果（と「送る」）は消える。送るのは「この読みで送る」を押したときだけ。
  function writeBox(t){
   const box=doc('section','ai-write'),where=shelf.places.find(p=>p.code===t.place);box.setAttribute('aria-label','このスレッドに書く');
   box.append(doc('h4','','このスレッドに書く'));
   if(where?.readOnly){box.append(doc('p','muted','この場所は読むだけです。ここからは書けません。'));return box}
   const input=doc('textarea'),result=doc('div','ai-draft');
   input.rows=3;input.spellcheck=false;input.setAttribute('aria-label','@ai の写し');input.placeholder='say (ac.halt+fit.did ag:ag.voice th:th"見積もり") !test %100';
   input.value=drafts.get(t.id)||'';input.oninput=()=>{drafts.set(t.id,input.value);result.replaceChildren()};
   box.append(doc('p','muted','@ai の写しを1つ書きます（頭の #1 は省けます）。オーナーの名前で「'+tag(t.placeLabel)+'」に出ます（読める人：'+(where?.readers.join('・')||'—')+'）。鍵・個人の情報・メールやチャットの中身・MEBAE のことは書きません。語の一覧と図はブラウザで確かめられます。'),
    input,activity('読みを確かめる',async()=>{
     const text=input.value;result.replaceChildren();
     const d=await invoke('ai_check',{text});
     if(input.value!==text||!result.isConnected)return;
     if(!d.ok){showRefused(doc,btn,result,d,fix=>{input.value=fix;input.oninput()});return}
     result.append(doc('small','muted','日本語の読み'),doc('p','ai-reading',d.reading),doc('small','muted','並べ直した写し'),doc('pre','ai-copy',d.text));
     for(const w of d.warn)result.append(doc('p','ai-error','注意：'+w));
     for(const n of d.notes)result.append(doc('p','muted','知らせ：'+n));
     showTips(doc,result,d);
     if(d.effect)result.append(doc('p','ai-effect',d.effect));
     const way=selector('送り方（許可の段）',PERMITS,permits.get(t.id)||'',v=>permits.set(t.id,v));
     result.append(field('送り方',way),activity('この読みで送る',async()=>{
      const sent=await invoke('ai_post',{thread:t.id,text,reading:d.reading,grant:way.value});
      drafts.delete(t.id);permits.delete(t.id);await loadShelf();
      status.textContent='送りました（#'+sent.n+'）'+(sent.task?'　依頼 '+sent.task+' ができました':'')+(sent.proposal?'　登録の提案に出ました':'');
     },'send','primary'));
    },'check'),result);
   return box;
  }
  // KAGARI のタスクとの結び。保存するのはスレッドの番号・場所・題だけで、発言の中身はタスクにも依頼文にも入れない。
  function paintTie(tie,t){
   const links=ai.links(),bound=space.tasks.filter(k=>(links[k.key]||[]).some(l=>l.thread===t.id)),wasOpen=tie.open;
   tie.replaceChildren(doc('summary','','KAGARI のタスクと結ぶ　'+bound.length+'件'));tie.open=wasOpen;
   if(ai.linksError())tie.append(doc('p','ai-error',ai.linksError()));
   for(const k of bound){
    const row=doc('div','ai-link');row.dataset.task=k.key;
    row.append(btn(projName(k.project)+'　'+taskName(k),()=>openTask(k),'tasks'),activity('結びを外す',async()=>{await ai.unlink(k.key,t.id);status.textContent='結びを外しました';paintTie(tie,t)},'close'));
    tie.append(row);
   }
   if(!space.projects.length){tie.append(doc('p','muted','プロジェクトがありません。'));return}
   if(!space.projects.includes(tieProject))tieProject=space.projects[0];
   const proj=selector('結ぶ先のプロジェクト',space.projects.map(p=>[p,projName(p)]),tieProject,v=>{tieProject=v;paintTie(tie,t)});
   const free=space.tasks.filter(k=>k.project===tieProject&&!k.key.startsWith('old-')&&!bound.includes(k));
   tie.append(field('プロジェクト',proj));
   if(free.length){
    const pick=selector('結ぶタスク',free.map(k=>[k.key,taskName(k)]),free[0].key,()=>{});
    tie.append(field('タスク',pick),activity('このスレッドと結ぶ',async()=>{await ai.link(pick.value,t);status.textContent='結びました';paintTie(tie,t)},'link'));
   }else tie.append(doc('p','muted','このプロジェクトに、結べるタスクはありません。'));
   const title=doc('input'),note='@ai（'+tag(t.placeLabel)+'）のスレッド '+t.id+' を参照。発言の中身は KAGARI の「@ai」のページで読む（依頼文には入れない）。';
   title.value=t.title;title.setAttribute('aria-label','新しいタスクの名前');
   tie.append(doc('h4','','このスレッドからタスクを作る'),field('タスク名',title),doc('p','muted ai-tie-note','依頼本文に入るもの：'+note),
    activity('タスクを作って結ぶ',async()=>{
     if(!title.value.trim())throw 'タスク名を入れてください';
     const key=await invoke('create_task',{project:tieProject,title:title.value.trim(),note});await ai.link(key,t);
     const data=await invoke('workspace');await refresh();const made=data.tasks.find(v=>v.key===key);if(made)openTask(made);
    },'tasks'));
  }
  for(const t of rows){
   const b=btn(t.title||'（題なし）',()=>show(t),'document');b.dataset.thread=t.id;b.setAttribute('aria-pressed','false');
   b.append(doc('small','muted',[place?'':tag(t.placeLabel),t.count+'件',stampOf(t.updatedAt)].filter(Boolean).join('　')));list.append(b);
  }
  const keep=rows.find(t=>t.id===chosen);
  if(keep)show(keep);else{chosen='';reader.append(doc('p','muted','左の一覧からスレッドを選んでください。'))}
 }
 paint();paintRead();await Promise.all([ai.reload(),loadShelf()]);if(!news.isConnected)return;
 paint();
 // タスクから開いたとき：結んだスレッドを選んだ状態にする。一覧に無ければ（消えた・入れなくなった）そう伝える。
 if(wanted){if(shelf&&chosen!==wanted)status.textContent='結んだスレッドが一覧にありません。ブラウザで確かめてください';else read.scrollIntoView({block:'start'})}
}
// ---- タスクから @ai に、新しいスレッドで依頼する（改善の依頼 L15）。発言はオーナーの名前で出る。
// 写しを確かめて読みを見てから、その読みと同じときだけ送る。できたスレッドはこのタスクに結ぶ（番号・場所・題だけ）。
// 発言の読み・写しはタスクの保存データにも AI への依頼文にも入れない。書きかけはタスクごとに覚えておく（詳細を描き直しても消えない）。
const asks=new Map();let askPlaces=null,askError='',askLoading=null;
const tagOf=s=>!s||s.startsWith('#')?s:'# '+s;
const askState=(key,title)=>{let st=asks.get(key);if(!st){st={open:false,place:'',to:'',want:'',note:'',memo:'',pics:[],rest:0,force:false,title:title.trim().slice(0,100),text:'',auto:'',checked:null};asks.set(key,st)}return st};
// 返信の欄で依頼先に Dots・Duet・Muse を選んで押したとき：その相手を宛先にして「@ai で依頼する」を開く（次に詳細を描いたときに効く）。
// 返信の欄の文（memo）は、写しの「〜について」に添える（写しは作り直す。送るのは、読みを確かめたあと）。画面の中だけで覚え、保存しない。
// 返信の欄の画像（pics）は、依頼の発言に付ける（写しには入れない）。ここで外しても、返信の欄の画像は消えない。
export function askFor(key,title,to,memo='',pics=[]){const st=askState(key,title);st.open=true;st.want=to;st.note='';st.memo=memo.trim()?memo:'';st.pics=pics.map(p=>({name:p.name,url:p.url}));st.rest=0;st.force=true}
// @ai の画像の決まり：1つの発言に3枚・1枚 1MB。大きい画像は、送る前に JPEG に縮める（長い辺と画質を順に下げ、最初に 1MB に収まった物）。
export const ASK_PICS=3,ASK_BYTES=1024*1024;
export const picBytes=url=>{const b=url.slice(url.indexOf(',')+1);return Math.floor(b.length*3/4)-(b.endsWith('==')?2:b.endsWith('=')?1:0)};
const STEPS=[[2000,.85],[1600,.8],[1280,.75],[1024,.7],[800,.6],[640,.5]];
export async function shrink(url){
 if(picBytes(url)<=ASK_BYTES)return url;
 const img=new Image();img.src=url;
 try{await img.decode()}catch{throw '画像を開けないので、縮められません。小さい画像に替えてください'}
 for(const [side,quality] of STEPS){
  const k=Math.min(1,side/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k));
  const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);
  const out=c.toDataURL('image/jpeg',quality);
  if(out.startsWith('data:image/jpeg')&&picBytes(out)<=ASK_BYTES)return out;
 }
 throw '画像を 1MB まで縮められませんでした。小さい画像に替えてください';
}
export function askFold({task,title,doc,btn,selector,invoke,msg,onSent}){
 const st=askState(task.key,title);
 const fold=doc('details','map-fold ai-ask'),body=doc('div','ai-ask-body');
 fold.append(doc('summary','','@ai で依頼する'),body);fold.open=st.open;
 fold.ontoggle=()=>{st.open=fold.open;if(fold.open)paint()};
 const field=(label,el)=>{const row=doc('label','feature-field',label);row.append(el);return row};
 const run=(label,action,glyph,cls='')=>{const b=btn(label,async()=>{b.disabled=true;msg('');try{await action()}catch(e){msg(String(e))}finally{b.disabled=false}},glyph,cls);return b};
 const writable=()=>(askPlaces||[]).filter(p=>!p.readOnly);
 function load(){askLoading??=invoke('ai_threads').then(v=>{askPlaces=v.places;askError=''},e=>{askError=String(e)}).finally(()=>{askLoading=null;if(fold.isConnected&&fold.open)paint()})}
 // 場所と宛先を決める。宛先はその場所を読めるエージェントだけ。写しを直していなければ、最初の型を宛先に合わせて作り直す。
 async function choose(place,to){
  const p=writable().find(x=>x.code===place);
  st.place=p?place:'';st.to=p?.agents.includes(to)?to:(p?.agents[0]||'');
  if(st.to){const made=await invoke('ai_template',{to:st.to,title,note:st.memo});st.rest=st.memo?await invoke('ai_note_rest',{note:st.memo}):0;if(st.force||!st.text||st.text===st.auto){st.text=made;st.checked=null}st.auto=made}
  st.force=false;
  if(fold.isConnected)paint();
 }
 const pick=(place,to)=>choose(place,to).catch(e=>msg(String(e)));
 function paint(){
  body.replaceChildren();
  if(askError)body.append(doc('p','ai-error',askError+(askPlaces?'（下は前回の結果です）':'')),run('場所を取り直す',async()=>{askError='';paint();load()},'retry'));
  if(!askPlaces){if(!askError){body.append(doc('p','muted','場所を取得中…'));load()}return}
  const places=writable();
  if(!places.length){body.append(doc('p','muted','書ける場所がありません（読むだけの場所には書けません）。'));return}
  // 返信の欄から相手を指定して開いたとき：その相手が読める、書ける場所を選ぶ（今の場所で読めるなら場所は変えない）。なければ、そう伝えて今のまま。
  if(st.want){
   const want=st.want,home=[places.find(p=>p.code===st.place),...places].find(p=>p?.agents.includes(want));st.want='';
   if(!home)st.note='@'+want+' が読める、書ける場所がありません。ブラウザの @ai で確かめてください';
   else if(st.force||st.place!==home.code||st.to!==want){body.append(doc('p','muted','準備中…'));pick(home.code,want);return}
  }
  if(st.note)body.append(doc('p','ai-error',st.note));
  if(st.memo)body.append(doc('p','muted ai-memo','返信の欄の文を、写しの「〜について」に添えました（改行は空白にし、160文字ごとに分けています）。'));
  if(st.rest)body.append(doc('p','ai-error ai-memo-rest','返信の欄の文の終わりの '+st.rest+' 文字は入りきりませんでした（160文字を6つまで）。文を短くするか、写しを直してください'));
  // 付ける画像：送る前に人が見る（写しと違い、画像の中の文字は @ai の検査で確かめられない）。× で外せる。
  if(st.pics.length){
   const big=st.pics.filter(p=>picBytes(p.url)>ASK_BYTES).length,row=doc('div','thumbnails ai-pics');
   for(const [i,p] of st.pics.entries()){
    const b=doc('button'),img=doc('img');b.type='button';img.src=p.url;img.alt=p.name;
    b.title=p.name+' を外す';b.setAttribute('aria-label',b.title);b.append(img,'×');
    b.onclick=()=>{st.pics.splice(i,1);paint()};row.append(b);
   }
   body.append(doc('p','muted ai-pics-note','返信の欄の画像 '+st.pics.length+'枚を、依頼に付けます（'+ASK_PICS+'枚まで・1枚 1MB まで）。'+(big?'大きい '+big+'枚は、送るときに縮めます。':'')+'鍵・個人の情報・メールやチャットの中身・MEBAE のことが写っていないか、送る前に見てください。'),row);
   if(st.pics.length>ASK_PICS)body.append(doc('p','ai-error ai-pics-over','付けられる画像は '+ASK_PICS+'枚までです。× で外してください（外しても、返信の欄の画像は消えません）'));
  }
  const now=places.find(p=>p.code===st.place);
  if(!now){body.append(doc('p','muted','準備中…'));pick(places[0].code,st.to);return}
  // 送ったあとは写しを空に戻してある。場所と宛先は覚えたまま、最初の型を作り直す（作れたら auto が入るので、繰り返さない）
  if(!st.auto&&!st.text&&now.agents.length){body.append(doc('p','muted','準備中…'));pick(st.place,st.to);return}
  body.append(doc('p','muted','新しいスレッドを作って依頼を出し、そのスレッドをこのタスクに結びます。オーナーの名前で出ます。鍵・個人の情報・メールやチャットの中身・MEBAE のことは書きません。'),
   field('場所',selector('依頼する場所',places.map(p=>[p.code,tagOf(p.label)]),st.place,v=>pick(v,st.to))),
   doc('p','muted ai-place','読める人：'+(now.readers.join('・')||'—')));
  if(!now.agents.length){body.append(doc('p','muted','この場所を読めるエージェントがいないので、ここからは依頼できません。'));return}
  const name=doc('input'),input=doc('textarea'),result=doc('div','ai-draft');
  name.value=st.title;name.maxLength=100;name.setAttribute('aria-label','スレッドの題');name.oninput=()=>{st.title=name.value};
  input.rows=3;input.spellcheck=false;input.value=st.text;input.setAttribute('aria-label','@ai の写し（依頼）');
  input.oninput=()=>{st.text=input.value;st.checked=null;result.replaceChildren()};
  body.append(field('宛先',selector('宛先',now.agents.map(a=>[a,'@'+a]),st.to,v=>pick(st.place,v))),field('スレッドの題',name),
   doc('p','muted','写し（最初は「宛先への依頼：このタスクを終える」の型。直せます）'),input,
   run('読みを確かめる',async()=>{
    const text=st.text;result.replaceChildren();st.checked=null;
    const d=await invoke('ai_check',{text});
    if(st.text!==text)return;
    if(!d.ok){if(result.isConnected)showRefused(doc,btn,result,d,fix=>{input.value=fix;input.oninput()});return}
    // 確かめている間に詳細が描き直されても、結果は覚えておく（次に開いたときに出る）
    st.checked={text,d};if(result.isConnected)showChecked(result);else if(fold.isConnected&&fold.open)paint();
   },'check'),result);
  if(st.checked?.text===st.text)showChecked(result);
 }
 function showChecked(result){
  const {d}=st.checked;result.replaceChildren(doc('small','muted','日本語の読み'),doc('p','ai-reading',d.reading),doc('small','muted','並べ直した写し'),doc('pre','ai-copy',d.text));
  for(const w of d.warn)result.append(doc('p','ai-error','注意：'+w));
  for(const n of d.notes)result.append(doc('p','muted','知らせ：'+n));
  showTips(doc,result,d);
  const way=selector('送り方（許可の段）',PERMITS,st.permit||'',v=>{st.permit=v});
  result.append(doc('p','ai-effect',['新しいスレッドができ、このタスクに結びます。',st.pics.length?'画像 '+st.pics.length+'枚を付けます。':'',d.effect].filter(Boolean).join('')),
   field('送り方',way),
   run('この読みで送る',async()=>{
    const {text,d}=st.checked,memo=st.memo,pics=st.pics.slice(),grant=way.value;
    if(pics.length>ASK_PICS)throw '付けられる画像は '+ASK_PICS+'枚までです。外してから送ってください';
    const pictures=[];
    for(const p of pics)pictures.push({data:(await shrink(p.url)).split(',')[1]});
    const sent=await invoke('ai_ask',{task:task.key,place:st.place,title:st.title,text,reading:d.reading,pictures,grant});
    Object.assign(st,{open:false,text:'',auto:'',checked:null,note:'',memo:'',pics:[],rest:0,force:false,permit:'',title:title.trim().slice(0,100)});
    await onSent(sent,memo,pics); // 添えた文・付けた画像があれば、返信の欄から消してから描き直す
    msg('送りました（新しいスレッド '+(sent.thread?.thread||'？')+' の #'+sent.n+'）'+(sent.images?'　画像 '+sent.images+'枚を付けました':'')+(sent.task?'　依頼 '+sent.task+' ができました':'')+(sent.linkError?'　'+sent.linkError:''));
   },'send','primary'));
 }
 if(fold.open)paint();
 return fold;
}

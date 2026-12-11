// @ai（progress の中の、オーナーとエージェントが発言・依頼・語の提案を書く場所）への入口と、新着の数。
// 読むだけ。書く・決めるのはブラウザで、KAGARI は鍵を持たない（数・スレッド・発言の取得は、このPCに保管した合言葉を取得の処理の中だけで使う）。
// ここに出した発言の読みは、AI への依頼文には入れない。
export function aiLabel(counts){
 if(!counts)return '';
 const parts=[];
 if(counts.toMe)parts.push('自分宛て '+counts.toMe+'件');
 if(counts.proposals)parts.push('決めていない提案 '+counts.proposals+'件');
 return parts.join('・');
}
export async function aiView({body,status,doc,btn,selector,activity,invoke,ai}){
 const open=(args,done)=>async()=>{await invoke('open_ai',args);status.textContent=done};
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
  news.append(doc('p','ai-counts','自分宛ての発言（直近7日） '+counts.toMe+'件　／　決めていない提案 '+counts.proposals+'件'+(stamp?'　（取得 '+stamp+'）':'')));
  if(counts.toMe&&!counts.latest.length)news.append(doc('p','muted','発言はブラウザで確かめてください。'));
  for(const note of counts.latest){
   const item=doc('div','ai-note'),when=new Date(note.at);
   item.append(doc('small','muted',[note.by,'# '+note.place,isNaN(when)?'':when.toLocaleString('ja-JP')].filter(Boolean).join('　')),doc('p','',note.reading||'（読みがありません）'),
    activity('ここで読む',async()=>{if(!shelf?.threads.some(t=>t.id===note.thread))throw '下の一覧にこのスレッドがありません。ブラウザで開いてください';place='';chosen=note.thread;paintRead();read.scrollIntoView({block:'start'})},'document'),
    activity('スレッドを開く',open({target:'thread',place:note.place,thread:note.thread},'ブラウザでスレッドを開きました'),'external'));
   news.append(item);
  }
 }
 // ---- 読む：入れる場所とスレッド、スレッドの発言（日本語の読みと写し）。画面に出すだけで、AI への依頼文には入れない。
 const read=doc('section','ai-read');read.setAttribute('aria-label','@ai を読む');body.append(read);
 let shelf=null,shelfError='',place='',chosen='',turn=0;
 const stampOf=t=>{const d=new Date(t);return t&&!isNaN(d)?d.toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):''};
 async function loadShelf(){try{shelf=await invoke('ai_threads');shelfError=''}catch(e){shelfError=String(e)}if(read.isConnected)paintRead()}
 function paintRead(){
  read.replaceChildren();turn++;
  const head=doc('div','bar');head.append(doc('h3','','読む'),activity('スレッドを更新',loadShelf,'retry'));
  read.append(head,doc('p','muted','発言の日本語の読みと写しを出します。書く・提案を決めるのはブラウザで行います。ここの内容は AI への依頼文には入れません。'));
  if(shelfError)read.append(doc('p','ai-error',shelfError+(shelf?'（下は前回の結果です）':'')));
  if(!shelf){if(!shelfError)read.append(doc('p','muted','取得中…'));return}
  if(place&&!shelf.places.some(p=>p.code===place))place='';
  const now=shelf.places.find(p=>p.code===place),filters=doc('div','feed-filters');
  filters.append(selector('場所',[['','すべての場所'],...shelf.places.map(p=>[p.code,p.label+'（'+p.threads+'）'+(p.readOnly?'　読むだけ':'')])],place,v=>{place=v;paintRead()}),
   doc('span','muted ai-place',now?'読める人：'+(now.readers.join('・')||'—')+(now.readOnly?'　（この場所は読むだけです）':''):'入れる場所 '+shelf.places.length+'件'));
  const layout=doc('div','feed-layout'),list=doc('div','feed-list'),reader=doc('section','feed-reader');layout.append(list,reader);read.append(filters,layout);
  const rows=shelf.threads.filter(t=>!place||t.place===place);
  if(!rows.length){list.append(doc('p','muted',place?'この場所にスレッドはありません。':'スレッドはありません。'));return}
  async function show(t){
   chosen=t.id;const mine=++turn;
   for(const b of list.children)b.setAttribute('aria-pressed',String(b.dataset.thread===t.id));
   reader.replaceChildren(doc('small','muted',t.placeLabel),doc('h3','',t.title||'（題なし）'),doc('p','muted','取得中…'));
   let data;
   try{data=await invoke('ai_messages',{thread:t.id})}
   catch(e){if(mine===turn&&reader.isConnected)reader.lastChild.replaceWith(doc('p','ai-error',String(e)),activity('もう一度取得',()=>show(t),'retry'));return}
   if(mine!==turn||!reader.isConnected)return;
   reader.lastChild.remove();
   reader.append(activity('ブラウザでこのスレッドを開く',open({target:'thread',place:t.place,thread:t.id},'ブラウザでスレッドを開きました'),'external'));
   if(!data.messages.length)reader.append(doc('p','muted','発言はありません。'));
   else if(t.count>data.messages.length)reader.append(doc('p','muted','新しいほうから '+data.messages.length+'件を出しています（全 '+t.count+'件）。'));
   for(const m of data.messages){
    const item=doc('div','ai-note');item.dataset.n=m.n;
    item.append(doc('small','muted',['#'+m.n,m.by+(m.to?' → @'+m.to:''),stampOf(m.at),m.task?'タスク '+m.task:''].filter(Boolean).join('　')));
    item.append(m.broken?doc('p','ai-error','読めない写しです：'+m.broken):doc('p','',m.reading||'（読みがありません）'));
    for(const w of m.warn)item.append(doc('p','muted','注意：'+w));
    item.append(doc('pre','ai-copy',m.copy));reader.append(item);
   }
  }
  for(const t of rows){
   const b=btn(t.title||'（題なし）',()=>show(t),'document');b.dataset.thread=t.id;b.setAttribute('aria-pressed','false');
   b.append(doc('small','muted',[place?'':t.placeLabel,t.count+'件',stampOf(t.updatedAt)].filter(Boolean).join('　')));list.append(b);
  }
  const keep=rows.find(t=>t.id===chosen);
  if(keep)show(keep);else{chosen='';reader.append(doc('p','muted','左の一覧からスレッドを選んでください。'))}
 }
 paint();paintRead();await Promise.all([ai.reload(),loadShelf()]);if(news.isConnected)paint();
}

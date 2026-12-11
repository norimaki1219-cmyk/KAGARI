// @ai（progress の中の、オーナーとエージェントが発言・依頼・語の提案を書く場所）への入口と、新着の数。
// 読むだけ。開くのはブラウザで、KAGARI は鍵を持たない（数の取得は、このPCに保管した合言葉を取得の処理の中だけで使う）。
// ここに出した発言の読みは、AI への依頼文には入れない。
export function aiLabel(counts){
 if(!counts)return '';
 const parts=[];
 if(counts.toMe)parts.push('自分宛て '+counts.toMe+'件');
 if(counts.proposals)parts.push('決めていない提案 '+counts.proposals+'件');
 return parts.join('・');
}
export async function aiView({body,status,doc,btn,activity,invoke,ai}){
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
    activity('スレッドを開く',open({target:'thread',place:note.place,thread:note.thread},'ブラウザでスレッドを開きました'),'external'));
   news.append(item);
  }
 }
 paint();await ai.reload();if(news.isConnected)paint();
}

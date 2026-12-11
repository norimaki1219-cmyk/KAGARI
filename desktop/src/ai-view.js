// @ai（progress の中の、オーナーとエージェントが発言・依頼・語の提案を書く場所）への入口。
// ブラウザで開くだけで、KAGARI は鍵を持たない。
export async function aiView({body,status,doc,activity,invoke}){
 const open=(target,done)=>async()=>{await invoke('open_ai',{target});status.textContent=done};
 body.append(
  doc('p','','@ai は、オーナーと Claude・Muse・Dots・Duet が、発言・依頼・語の登録の提案を書く場所です（進捗ダッシュボードの中）。'),
  doc('p','muted','ブラウザで開きます。合言葉はブラウザの側で入力します。'));
 const row=doc('div','map-controls');
 row.append(
  activity('@ai を開く',open('home','ブラウザで @ai を開きました'),'external','primary'),
  activity('判断待ちの提案を開く',open('proposals','ブラウザで登録の提案を開きました'),'external'));
 body.append(row);
}

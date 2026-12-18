// AI 使用状況（ホーム）と、使用枠からの改善提案。旧版（ui/Usage.cs・ui/ImprovementProposals.cs）の移し替え。
// この PC にある記録を読む（読むのは usage_limits。判定＝期限切れ・有効・95% 以上 もそちら）。
// Claude Code の控えが古いときは、usage_limits が Claude Code の /usage（AI の応答なし）で新しくしてから読む（ホームだけ。改善提案は読むだけ）。
const two=n=>String(n).padStart(2,'0');
// 画面の行は短く：月日と時刻だけ。年つきの全文は、重ねると出る説明に入れる
export function stampFull(ms){if(!ms)return '未設定';const d=new Date(ms);return d.getFullYear()+'/'+two(d.getMonth()+1)+'/'+two(d.getDate())+' '+two(d.getHours())+':'+two(d.getMinutes())}
export function stampShort(ms){return ms?stampFull(ms).slice(5):'—'}
const rate=(v,digits=1)=>{const k=10**digits;return (Math.round(v*k)/k)+'%'};
const shortName=name=>name.replace('時間枠','h').replace('日枠','d').replace('分枠','m');
export function forecastText(row){
 switch(row.state){
  case 'expired':return '期限切れ（前回 '+rate(row.percent)+'）';
  case 'unset':return '枠の開始待ち';
  case 'reached':return '上限到達・'+stampShort(row.reset)+' 解除予定';
  case 'within':return '枠内の見込み';
  case 'eta':return '上限予測 '+stampShort(row.eta);
  case 'stale':return '予測更新待ち';
  default:return '予測待ち';
 }
}
// 改善提案（条件と文面は旧版と同じ）：有効な枠の使用率が 95% 以上。期限切れの枠は判定から外す。
export function usageProposals(usage){
 const items=[],notes=[],lines=[];
 for(const a of usage.agents){
  const valid=a.rows.filter(r=>r.valid),high=a.rows.filter(r=>r.high);
  lines.push(a.agent+'　'+(a.failed?'読み取り失敗':valid.length?'有効な使用枠 '+valid.length+'件':'有効な記録なし'));
  if(high.length)items.push({title:a.agent+'への依頼前に使用枠と回復予定を表示する',
   evidence:high.map(r=>r.name+' '+rate(r.percent,2)+'（記録 '+stampFull(r.sample)+'）').join('、'),
   change:'AI実行画面に残り枠とリセット予定を表示し、空きのある実行先や後で送信する時刻を選べるようにする。',
   measure:'同じ実行先で使用率95%以上の枠数を、導入前後の同じ時間帯に比較する。'});
  if(a.failed&&a.issue)notes.push(a.agent+'：'+a.issue);
 }
 if(!items.length)notes.unshift('取得済みの稼働記録からの改善提案はありません。');
 return {items,notes,caption:'このPC・全プロジェクト共通\nAI使用枠　'+stampFull(usage.read)+' 確認　'+lines.join('　')};
}
// ホームの「AI 使用状況」。開いている間は1分ごとに読み直す（記録を読むだけ）。
export function usageCard({doc,btn,invoke}){
 const box=doc('section','card home-usage');box.setAttribute('aria-label','AI 使用状況');
 const head=doc('div','bar'),when=doc('span','muted usage-read','読み込み中…'),list=doc('div','usage-agents');
 const again=btn('使用状況を読み直す',()=>load(true),'retry','',true);
 head.append(doc('h3','','AI 使用状況'),when,again);box.append(head,list);
 // 輪の円グラフ（旧版 ui/Usage.cs の UsageTile と同じ形）：使った分だけ上から時計回りに塗り、中に % を出す。期限切れは点線の輪だけ
 function ring(row){
  const NS='http://www.w3.org/2000/svg',around=2*Math.PI*24,svg=document.createElementNS(NS,'svg');
  svg.setAttribute('viewBox','0 0 52 52');svg.setAttribute('aria-hidden','true');
  const circle=name=>{const c=document.createElementNS(NS,'circle');c.setAttribute('cx','26');c.setAttribute('cy','26');c.setAttribute('r','24');c.setAttribute('class',name);svg.append(c);return c};
  circle('track');
  const used=row.expired?0:Math.max(0,Math.min(100,row.percent));
  if(used>0)circle('arc').setAttribute('stroke-dasharray',(around*used/100).toFixed(2)+' '+around.toFixed(2));
  const box=doc('span','usage-ring');box.append(svg,doc('strong','usage-value',row.expired?'—':rate(row.percent)));
  return box;
 }
 function line(row){
  const e=doc('div','usage-row'+(row.expired?' expired':row.percent>=95?' high':row.percent>=80?' warn':''));
  // 取得元・いつの記録かは画面に出さない（重ねると出る説明に入れる。読んだ時刻は見出しの横に1つ）
  const detail=row.name+'\n'+(row.expired?'期限切れ・前回値 ':'実測 ')+rate(row.percent)+'\nリセット予定 '+stampFull(row.reset)+'\n'+forecastText(row)+'\n取得元 '+row.source+'\n記録 '+stampFull(row.sample);
  e.title=detail;e.setAttribute('aria-label',detail.replace(/\n/g,'、'));
  const words=doc('span','usage-words');
  words.append(doc('span','usage-name',shortName(row.name)),doc('span','usage-reset','リセット '+stampShort(row.reset)),doc('span','usage-note',forecastText(row)));
  e.append(ring(row),words);
  return e;
 }
 function show(usage){
  when.textContent=stampShort(usage.read)+' 確認';when.title='この PC の記録を読んだ時刻（Claude Code の控えが 5 分より古いときは、Claude Code の /usage で新しくしてから読みます。AI の応答はありません）';
  list.replaceChildren(...usage.agents.map(a=>{
   const group=doc('div','usage-agent'),rows=doc('div','usage-rows');
   group.append(doc('strong','usage-agent-name',a.agent),rows);
   for(const row of a.rows)rows.append(line(row));
   // 読めなかった理由・まだ記録がない理由（実測 0% や期限切れとは別に出す）
   if(a.failed)rows.append(doc('p','ai-error usage-issue','読み取り失敗：'+a.issue));
   else if(!a.rows.length)rows.append(doc('p','muted usage-issue','取得待ち：'+a.issue));
   else if(a.issue)rows.append(doc('small','ai-error usage-issue',a.issue));
   return group;
  }));
 }
 let busy=false;
 // manual：true＝ボタン（取り直す）／false＝自動（控えが古いときだけ取り直す）／null＝読むだけ（開いた直後にすぐ出す）
 async function load(manual){
  if(busy)return;busy=true;again.disabled=true;
  if(manual)when.textContent='Claude Code の使用枠を照会中…';
  try{show(await invoke('usage_limits',{refresh:manual}))}
  catch(e){if(manual||!list.childElementCount){when.textContent='';list.replaceChildren(doc('p','ai-error usage-issue','使用状況を読み取れませんでした：'+String(e)))}}
  finally{busy=false;again.disabled=false}
 }
 const timer=setInterval(()=>{if(!box.isConnected){clearInterval(timer);return}if(!document.hidden)load(false)},60000);
 load(null).then(()=>load(false));
 return box;
}

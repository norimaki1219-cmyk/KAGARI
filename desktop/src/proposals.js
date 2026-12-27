// 改善提案：取得済みの記録から出す提案 → 下書きのタスク（まだ送らない）→ タスクの画面の「送信」で AI に依頼。
// 提案の条件と文面は旧版（ui/ImprovementProposals.cs）と同じ。ここからは AI に送らない。
import {usageProposals} from './usage-view.js';
import {ideaCard,liveIdeas} from './news-ideas.js';
const order=[0,4,1,2,3],labels=['未着手','作業中','確認待ち','完了','次の作業依頼待ち'];
// counts：未着手・作業中・確認待ち・完了・次の作業依頼待ち。baseline：7日前の 未着手・作業中・確認待ち・完了（なければ null）
export function localProposals(counts,baseline){
 const items=[],notes=[],followup=counts[4],waiting=counts[2];
 if(followup>=2)items.push({title:'次の依頼候補を作業キューにまとめて表示する',
  evidence:'回答を受け取ったあと、次の作業依頼を待つタスクが'+followup+'件あります。',
  change:'最新回答の未決事項を一覧に添え、その場で次の依頼文を編集できるようにする。',
  measure:'導入前後で「次の作業依頼待ち」の件数を比較する。'});
 if(waiting>=3)items.push({title:'確認待ちを続けてレビューできる画面を追加する',
  evidence:'選択プロジェクトで'+waiting+'件が確認待ちです。',
  change:'成果物と完了条件を並べ、判断を保存すると次の確認対象を開く。',
  measure:'同じプロジェクトで、レビュー前後の確認待ち件数を比較する。'});
 if(baseline){
  const pending=counts[0]+followup,oldPending=baseline[0],oldDone=baseline[3];
  if(pending>oldPending&&counts[3]<=oldDone)items.push({title:'作業キューに着手順の比較を追加する',
   evidence:'7日前から未着手（次の作業依頼待ちを含む）が'+oldPending+'件から'+pending+'件、完了が'+oldDone+'件から'+counts[3]+'件に変化しました。',
   change:'未着手タスクの期限と親子関係を並べ、次に着手できる候補を提示する。',
   measure:'導入から7日後に未着手と完了の件数を再比較する。'});
 }
 if(!items.length)notes.push(baseline?'現在のタスク実績で提案条件に該当する項目はありません。':'現在の件数に基づく提案はありません。');
 if(!baseline)notes.push('7日前の状態を特定できる記録がないため、未着手件数の増減は判定できません。');
 return {items,notes};
}
// records：保存済みの共有KPI（新しい順）。新しい2時点を比べる
export function sharedProposals(records){
 const items=[],notes=[],end=records[0],previous=records.find(r=>r.time<end?.time);
 if(!end)return {items,notes,caption:'共有KPIの取得・保存記録がありません。'};
 const stamp=r=>new Date(r.time).toLocaleString('ja-JP');
 const caption='保存記録　'+(previous?stamp(previous)+' → ':'')+stamp(end)+'　全体 '+end.All.Total+'件（課題あり '+end.All.Issue+'件、確認待ち '+end.All.Waiting+'件）';
 if(!previous){notes.push('変化を判定するには、異なる2時点の共有KPIが必要です。');return {items,notes,caption}}
 const before=new Map(previous.Projects.map(v=>[v.Key,v.Value]));
 const increases=end.Projects.filter(v=>v.Value&&before.get(v.Key)&&v.Value.Issue>before.get(v.Key).Issue)
  .sort((a,b)=>(b.Value.Issue-before.get(b.Key).Issue)-(a.Value.Issue-before.get(a.Key).Issue)||(a.Key<b.Key?-1:a.Key>b.Key?1:0))
  .map(v=>v.Key+'　'+before.get(v.Key).Issue+'件 → '+v.Value.Issue+'件');
 if(end.All.Issue>previous.All.Issue||increases.length){
  let evidence='共有KPI全体の「課題あり」　'+previous.All.Issue+'件 → '+end.All.Issue+'件';
  evidence+=increases.length?'\n両時点で比較でき、課題が増えたプロジェクト\n'+increases.join('\n'):'\n両時点の内訳から、課題が増えたプロジェクトは特定できません。';
  items.push({title:'課題が増えたプロジェクトの原因を比較できるようにする',evidence,
   change:'KPIの差分から対象プロジェクトを開き、課題の原因・対応担当・次の確認日を一覧にする。',
   measure:'次回の共有KPIで「課題あり」の件数と対象プロジェクト別の内訳を比較する。'});
 }
 if(previous.All.Waiting>0&&end.All.Waiting>0)items.push({title:'プロジェクトをまたぐ確認依頼をまとめて表示する',
  evidence:'共有KPI全体の確認待ちは前回'+previous.All.Waiting+'件、今回'+end.All.Waiting+'件です。',
  change:'確認依頼を担当者別にまとめ、各プロジェクトの成果物へ移動できるようにする。',
  measure:'担当者別の確認を終えた後、次回の共有KPIで確認待ち件数を比較する。'});
 if(!items.length)notes.push('今回の2時点には、共有KPIの提案条件に該当する変化はありません。');
 return {items,notes,caption};
}
// 下書きの本文（旧版と同じ並び）
export function draftBody(scope,p){return scope+'\n根拠　'+p.evidence+'\n実装する変更　'+p.change+'\n検証・効果測定　'+p.measure}

export async function proposalsView({body,status,doc,btn,selector,activity,field,invoke,space,project,projName,kpi,refresh,openTask}){
 const states=['未着手','作業中','確認待ち','完了'];
 body.classList.add('proposals');
 body.append(doc('p','muted','取得済みの記録から出した改善案です。「改修の依頼内容を確認」で下書きのタスクを作ります（この画面からは AI に送りません。送るのはタスクの画面の「送信」です）。'));
 const scope=selector('提案の対象プロジェクト',space.projects.map(p=>[p,projName(p)]),project||space.projects[0]||'',()=>load());
 const local=doc('section','proposal-group'),shared=doc('section','proposal-group'),os=doc('section','proposal-group'),news=doc('section','proposal-group');
 body.append(field('対象プロジェクト',scope),local,shared,os,news);
 let root='',seq=0;
 function card(p,source,caption){
  const box=doc('article','proposal'),key=source.toLowerCase()+'\n'+p.title,name='KAGARI改修　'+p.title;
  const made=root?space.tasks.find(t=>t.project.toLowerCase()===root.toLowerCase()&&(t.proposal===key||(!t.proposal&&t.title===name))):null;
  box.append(doc('h4','',p.title),doc('p','',p.change));
  const more=doc('details','tool-record');more.append(doc('summary','','判断の根拠と確認方法'),doc('small','muted','判断の根拠'),doc('p','prose',p.evidence),doc('small','muted','効果の確認'),doc('p','prose',p.measure));box.append(more);
  if(made)box.append(doc('p','proposal-made','この提案のタスクがあります（'+states[made.state]+'）。開くと同じ下書きに戻ります。'));
  box.append(activity(made?'登録済みのタスクを開く':'改修の依頼内容を確認',async()=>{
   const result=await invoke('propose_task',{source,title:p.title,body:draftBody(caption,p)});
   const data=await invoke('workspace');await refresh();
   const t=data.tasks.find(v=>v.key===result.key);if(!t)throw Error('作ったタスクが見つかりません。更新してください');
   openTask(t);
   const line=document.querySelector('#status');if(line)line.textContent=result.created?'下書きのタスクを作りました（まだ AI には送っていません）':'登録済みのタスクを開きました（下書きは書き換えていません）';
  },'improve','primary'));
  return box;
 }
 function fill(section,heading,caption,result,source,draftScope){
  section.replaceChildren(doc('h3','',heading));
  if(caption)section.append(doc('p','muted proposal-scope',caption));
  for(const p of result.items)section.append(card(p,source,draftScope));
  for(const n of result.notes)section.append(doc('p','muted',n));
 }
 // AIニュースから出したアイデアのうち、選んでいるプロジェクトの物（出すのは「AIニュース → 改善アイデア」）
 async function fillNews(target,token){
  news.replaceChildren(doc('h3','','AIニュースから'));
  try{
   const rows=liveIdeas(await invoke('news_ideas')).filter(v=>v.project===target);if(token!==seq)return;
   if(!rows.length)news.append(doc('p','muted','このプロジェクトのアイデアはまだありません。「AIニュース」の「改善アイデア」で出せます。'));
   for(const v of rows)news.append(ideaCard(v,{doc,activity,invoke,space,projName,refresh,openTask,changed:()=>fillNews(target,token)}));
  }catch(e){if(token===seq)news.append(doc('p','ai-error','AIニュースからのアイデアを読み取れませんでした：'+String(e)))}
 }
 async function load(){
  const token=++seq,target=scope.value;status.textContent='';fillNews(target,token);
  local.replaceChildren(doc('h3','','このプロジェクトのタスク実績'),doc('p','muted',target?'取得中…':'プロジェクトを選択するとタスク実績を確認できます。'));
  if(target){
   try{
    const facts=await invoke('proposal_facts',{project:target});if(token!==seq)return;root=facts.root;
    const total=facts.counts.reduce((a,b)=>a+b,0),now=new Date().toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
    const caption=projName(target)+'　絞り込み前 '+total+'件　確認 '+now+'\n'+order.map(i=>labels[i]+' '+facts.counts[i]+'件').join('　');
    const result=localProposals(facts.counts,facts.baseline);
    if(!root)result.notes.push('KAGARI のソース一式が見つからないため、下書きのタスクは作れません（ソースと同じ場所の KAGARI.exe から開いてください）。');
    fill(local,'このプロジェクトのタスク実績',caption,result,target,caption);
   }catch(e){if(token!==seq)return;local.replaceChildren(doc('h3','','このプロジェクトのタスク実績'),doc('p','ai-error','タスク実績を読み取れませんでした：'+String(e)))}
  }
  const {records,kpiIssue}=kpi(),sharedResult=sharedProposals(records);
  if(kpiIssue)sharedResult.notes.push(kpiIssue);
  fill(shared,'共有KPI',sharedResult.caption,sharedResult,'shared',sharedResult.caption);
  // この PC の稼働状況：AI 使用枠の記録（読むだけ）から。有効な枠が 95% 以上のときに提案を出す
  os.replaceChildren(doc('h3','','このPCの稼働状況'),doc('p','muted','取得中…'));
  try{
   const usage=await invoke('usage_limits');if(token!==seq)return;
   const result=usageProposals(usage);
   fill(os,'このPCの稼働状況',result.caption,result,'os',result.caption);
  }catch(e){if(token!==seq)return;os.replaceChildren(doc('h3','','このPCの稼働状況'),doc('p','ai-error','AI 使用枠の記録を読み取れませんでした：'+String(e)))}
 }
 await load();
}

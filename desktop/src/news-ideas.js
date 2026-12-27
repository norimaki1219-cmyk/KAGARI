// AIニュースからの改善アイデア（news_ideas.rs）：記事と各プロジェクトの説明を AI に読ませて、取り入れると良くなる案を出す。
// AI を動かすのは「アイデアを出す」を押したときだけ。タスクにするのも人が押したときだけ（登録だけでは AI に送らない）。
import './news-ideas.css';
const states=['未着手','作業中','確認待ち','完了'];
export const liveIdeas=data=>data.ideas.filter(v=>!v.hidden);
// タスクの下書きの本文
export const ideaBody=v=>['AIニュースからの改善アイデアです。','変えること　'+v.change,v.why&&'効く理由　'+v.why,v.check&&'確かめ方　'+v.check,'元のニュース　'+v.news+(v.url?'\n'+v.url:'')].filter(Boolean).join('\n');
// アイデア1件の札。openNews：元のニュースを開く（ニュースの画面だけ）、changed：印を付けたあとの描き直し
export function ideaCard(v,{doc,activity,invoke,space,projName,refresh,openTask,openNews,changed,withProject=false}){
 const box=doc('article','idea'),head=doc('div','idea-head'),task=v.task&&space.tasks.find(t=>t.key===v.task);
 box.dataset.fit=v.fit;head.append(doc('span','idea-fit',v.fit==='高'?'関係が深い':'参考になる'));if(withProject)head.append(doc('small','muted',projName(v.project)));
 box.append(head,doc('h4','',v.title),doc('p','',v.change));
 const more=doc('details','tool-record');more.append(doc('summary','','理由と確かめ方'));
 for(const [label,value] of [['効く理由',v.why],['確かめ方',v.check]])if(value)more.append(doc('small','muted',label),doc('p','prose',value));
 const news=doc('p','idea-news');news.append(doc('small','muted','元のニュース'),doc('span','',v.news));
 const actions=doc('div','idea-actions');
 if(!v.hidden)actions.append(activity(task?'タスクを開く（'+states[task.state]+'）':'タスクにする',async()=>{
  let key=task?.key;
  if(!key){key=await invoke('create_task',{project:v.project,title:v.title,note:ideaBody(v)});await invoke('mark_news_idea',{id:v.id,task:key})}
  const data=await invoke('workspace');await refresh();const t=data.tasks.find(x=>x.key===key);if(!t)throw Error('作ったタスクが見つかりません。更新してください');
  openTask(t);const line=document.querySelector('#status');if(line&&!task)line.textContent='下書きのタスクを作りました（まだ AI には送っていません）';
 },'tasks','primary'));
 if(openNews)actions.append(activity('ニュースを読む',async()=>openNews(v),'news'));
 if(!task)actions.append(activity(v.hidden?'一覧に戻す':'見送る',async()=>{await invoke('mark_news_idea',{id:v.id,hidden:!v.hidden});await changed()},v.hidden?'back':'close'));
 box.append(more,news,actions);return box;
}
export async function ideasView({host,count,doc,btn,activity,invoke,space,projName,refresh,openTask,openNews}){
 host.classList.add('ideas');let data,showHidden=false,only='',timer=0;
 const picks=new Map(space.projects.map(p=>{const c=doc('input');c.type='checkbox';c.onchange=()=>paintPicks();return [p,c]}));
 const pickLine=doc('summary'),pickBox=doc('div','idea-picks');for(const [p,c] of picks){const l=doc('label');l.append(c,projName(p));l.title=p;pickBox.append(l)}
 const picker=doc('details','tool-record');picker.append(pickLine,doc('p','muted','チェックしたプロジェクトの説明（README など）と、終わっていないタスクの名前を Claude Code に渡します。'),pickBox);
 const skipped=()=>[...picks].filter(([,c])=>!c.checked).map(([p])=>p);
 const paintPicks=()=>{const n=picks.size-skipped().length;pickLine.textContent='対象のプロジェクト　'+n+' / '+picks.size};
 const top=doc('div','idea-top'),body=doc('div','idea-list');host.replaceChildren(top,picker,body);
 async function load(){data=await invoke('news_ideas')}
 // 考えている間は、終わるまで3秒ごとに読み直す。画面を離れたら止める（戻ると続きを見る）
 function watch(){clearTimeout(timer);if(data.since)timer=setTimeout(async()=>{if(!host.isConnected)return;try{await load()}catch{}paint()},3000)}
 async function changed(){await load();paint()}
 function paint(){
  const live=liveIdeas(data),hidden=data.ideas.length-live.length;count(live.length);
  const make=activity('アイデアを出す',async()=>{await invoke('make_news_ideas',{skip:skipped()});await changed()},'improve','primary');make.disabled=!!data.since||!data.waiting;
  const state=doc('p','idea-state',data.since?'考えています…（1〜2分。ほかの画面に移っても続きます）':data.error?data.error:data.waiting?'まだ見ていない新しい記事が '+data.waiting+'件あります。':'新しい記事はすべて見ました。次の巡回のあとに、また出せます。');
  state.setAttribute('role','status');state.classList.toggle('alert',!data.since&&!!data.error);
  top.replaceChildren(make,state);if(data.last)top.append(doc('small','muted','前回 '+new Date(data.last).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})));
  const rows=data.ideas.filter(v=>v.hidden===showHidden&&space.projects.includes(v.project)),groups=Map.groupBy(rows,v=>v.project);
  if(only&&!groups.has(only))only='';
  body.replaceChildren();
  const chips=doc('div','idea-chips');
  if(groups.size>1)for(const [p,label,n] of [['','すべて',rows.length],...[...groups].map(([p,v])=>[p,projName(p),v.length])]){const b=btn(label+' '+n,()=>{only=p;paint()},undefined,'idea-chip');b.setAttribute('aria-pressed',String(p===only));chips.append(b)}
  if(hidden||showHidden){const b=btn(showHidden?'見送った物を閉じる':'見送った物 '+hidden,()=>{showHidden=!showHidden;only='';paint()},undefined,'idea-chip idea-hidden');b.setAttribute('aria-pressed',String(showHidden));chips.append(b)}
  body.append(chips);
  if(!rows.length)body.append(doc('p','muted',showHidden?'見送ったアイデアはありません。':data.since?'':'まだアイデアはありません。「アイデアを出す」を押すと、記事と各プロジェクトの説明を AI が読み比べて、取り入れると良くなる案を出します。'));
  for(const [p,items] of groups){if(only&&p!==only)continue;
   const box=doc('section','idea-group');box.setAttribute('aria-label',projName(p));box.append(doc('h3','',projName(p)+'　'+items.length+'件'));
   for(const v of items.toSorted((a,b)=>(b.fit==='高')-(a.fit==='高')))box.append(ideaCard(v,{doc,activity,invoke,space,projName,refresh,openTask,openNews,changed}));
   body.append(box);
  }
  watch();
 }
 await load();for(const [p,c] of picks)c.checked=!data.skip.includes(p);paintPicks();paint();
}
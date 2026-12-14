// タスク一覧の「すぐ足す欄」（改善の依頼 L19・Issue #33）。タスク名を入れて Enter で登録し、欄は開いたまま続けて足せる。
// 登録するのは下書きのタスクだけ（未着手・担当は既定）。AI へは送らない（送るのは返信の欄から）。
// 入れかけ（名前・依頼本文・プロジェクト・親）は画面の中で覚える：欄を閉じても・ほかの画面へ移っても残り、登録できたら消す。保存はしない。
export const quick={open:false,project:'',parent:'',title:'',note:'',due:'',condition:'',pinned:false,more:false,error:'',focus:false};
// 欄を開く用意。project を指定したとき（「子タスクを足す」）は、そのプロジェクトと親にする。
// 指定がなく、入れかけがあれば、プロジェクトと親はそのまま。入れかけがなければ fallback（いま見ているプロジェクト）にして、親はなし。
export function openQuick(space,{project='',parent='',fallback=''}={}){
 const keep=!!(quick.title.trim()||quick.note.trim()||quick.due||quick.condition.trim()||quick.pinned);
 if(project){quick.project=project;quick.parent=parent}
 else if(!keep||!space.projects.includes(quick.project)){quick.project=fallback;quick.parent=''}
 quick.open=true;quick.error='';quick.focus=true;
}
// 親にできるタスク：同じプロジェクトで、番号のあるタスク（「親タスクを変更」と同じ決まり）。
export function parentChoices(space,project,taskName){
 const byKey=new Map(space.tasks.map(t=>[t.key,t]));
 const path=t=>{const names=[],seen=new Set();while(t&&!seen.has(t.key)){seen.add(t.key);names.unshift(taskName(t));t=byKey.get(t.parent)}return names.join(' › ')};
 return space.tasks.filter(t=>t.project.toLowerCase()===project.toLowerCase()&&!t.key.startsWith('old-')).map(t=>[t.key,path(t)]);
}
// added(key, open)：登録できたあとに呼ぶ（open は「登録して開く」）。close()：欄を閉じる。
export function quickBox({space,doc,btn,selector,projName,taskName,invoke,added,close}){
 const box=doc('section','quick-add');box.setAttribute('aria-label','タスクを登録');
 if(!space.projects.includes(quick.project))quick.project=space.projects[0]||'';
 if(quick.note.trim()||quick.due||quick.condition.trim()||quick.pinned)quick.more=true; // 入れてある依頼本文・期限・完了条件・ピンを、見えないまま登録しない
 let busy=false;
 const name=doc('input'),error=doc('p','ai-error quick-error',quick.error);error.setAttribute('role','alert');
 name.value=quick.title;name.placeholder='タスク名を入れて Enter';name.setAttribute('aria-label','新しいタスクの名前');name.maxLength=300;
 const fail=text=>{quick.error=text;error.textContent=text};
 name.oninput=()=>{quick.title=name.value;if(quick.error)fail('')};
 async function add(open){
  if(busy)return;
  const title=name.value.trim();
  if(!title){fail('タスク名を入れてください');name.focus();return}
  if(!quick.project){fail('プロジェクトを選んでください');return}
  busy=true;fail('');
  try{
   const key=await invoke('create_task',{project:quick.project,title,note:quick.note,parent:quick.parent||null,due:quick.due||null,condition:quick.condition.trim()||null,pinned:quick.pinned||null});
   // 続けて足せるように、プロジェクトと親は残す。名前・依頼本文・期限・完了条件・ピンは、足したタスクの物なので消す
   quick.title='';quick.note='';quick.due='';quick.condition='';quick.pinned=false;quick.more=false;if(open)quick.open=false;
   await added(key,open);
  }catch(e){fail(String(e))}finally{busy=false}
 }
 // 日本語の変換を確定する Enter では登録しない
 const typing=e=>e.isComposing||e.keyCode===229;
 name.onkeydown=e=>{if(!typing(e)&&e.key==='Enter'){e.preventDefault();add(e.ctrlKey)}};
 box.onkeydown=e=>{if(!typing(e)&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}};
 function paint(){
  const choices=parentChoices(space,quick.project,taskName);
  if(quick.parent&&!choices.some(([key])=>key===quick.parent))quick.parent='';
  const row=doc('div','quick-row'),more=btn(quick.more?'くわしくを閉じる':'くわしく…',()=>{quick.more=!quick.more;paint();if(quick.more)box.querySelector('textarea')?.focus()},'document');
  more.setAttribute('aria-expanded',String(quick.more));
  row.append(
   selector('プロジェクト',space.projects.map(p=>[p,projName(p)]),quick.project,v=>{quick.project=v;quick.parent='';paint()}),
   selector('親タスク',[['','親なし（最上位）'],...choices],quick.parent,v=>{quick.parent=v}),more);
  const actions=doc('div','quick-actions');
  actions.append(btn('登録',()=>add(false),'tasks','primary'),btn('登録して開く',()=>add(true),'next'),btn('閉じる',close,'close'));
  box.replaceChildren(name,row);
  if(quick.more){
   const note=doc('textarea');note.rows=3;note.value=quick.note;note.setAttribute('aria-label','依頼本文（下書き）');note.placeholder='依頼本文（下書き）。登録しても AI には送りません。返信の欄の初めの文になります';
   note.oninput=()=>{quick.note=note.value};
   note.onkeydown=e=>{if(!typing(e)&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();add(true)}};
   // 期限・完了条件・ピン（改善の依頼 L18）。形の決まりは処理の側が確かめ、断られたら理由が欄の下に出る
   const facts=doc('div','quick-row quick-facts'),due=doc('input'),condition=doc('input'),pinLabel=doc('label','quick-pin'),pin=doc('input');
   due.type='date';due.value=quick.due;due.setAttribute('aria-label','期限');due.title='期限（空のままなら期限なし）';due.oninput=()=>{quick.due=due.value};
   condition.value=quick.condition;condition.maxLength=240;condition.setAttribute('aria-label','完了条件');condition.placeholder='完了条件（何ができたら完了か）';condition.oninput=()=>{quick.condition=condition.value};
   pin.type='checkbox';pin.checked=quick.pinned;pin.setAttribute('aria-label','ピン留めする');pin.onchange=()=>{quick.pinned=pin.checked};pinLabel.append(pin,'ピン留め');
   for(const e of [due,condition])e.onkeydown=ev=>{if(!typing(ev)&&ev.key==='Enter'){ev.preventDefault();add(ev.ctrlKey)}};
   const dueLabel=doc('label','quick-pin');dueLabel.append('期限',due);
   facts.append(dueLabel,condition,pinLabel);
   box.append(note,facts);
  }
  box.append(actions,error,doc('small','muted quick-hint','Enter で登録（欄は開いたまま、続けて足せます）・Ctrl+Enter で登録して開く・Esc で閉じる'));
 }
 paint();
 return box;
}

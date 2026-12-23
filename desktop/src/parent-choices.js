// 親をたどった名前。親が完了していれば「（完了）」を添える（選ぶのは最後の名前のタスク）
export function parentPath(byKey,t,name,leaf=name(t)){
 const names=[leaf],seen=new Set([t.key]);
 for(let p=byKey.get(t.parent);p&&!seen.has(p.key);p=byKey.get(p.parent)){seen.add(p.key);names.unshift(name(p)+(p.state===3?'（完了）':''))}
 return names.join(' › ');
}
// 親にできるタスクの候補（「親タスクを変更」と「すぐ足す欄」の親タスクで同じ物を使う）。
// 決まり：同じプロジェクト・番号のあるタスク・完了していないもの・自分とその子孫以外。
// 左の一覧に出ているタスクを、一覧と同じ並びで先に出す。一覧に出ていないタスク（別のフェーズなど）は、
// 分けて後ろに出し、フェーズを省かない名前にする（一覧に無い名前が混ざり、閉じたタスクに見えたため）。
//   child  移すタスクのキー（新しく足すときは空）
//   keep   完了していても残すキー（完了した行の「子タスクを足す」で選ばれている親）
//   listed 左の一覧に出ているタスク
//   name   一覧での名前、state 状態の名前
export function parentChoices({tasks,project,child='',keep='',listed=[],name,state}){
 const byKey=new Map(tasks.map(t=>[t.key,t])),children=new Map();
 for(const t of tasks){if(!children.has(t.parent))children.set(t.parent,[]);children.get(t.parent).push(t)}
 const own=new Set(child?[child]:[]);
 for(const key of own)for(const t of children.get(key)||[])own.add(t.key);
 const fits=t=>t.project.toLowerCase()===project.toLowerCase()&&!t.key.startsWith('old-')&&!own.has(t.key)&&(t.state!==3||t.key===keep);
 const label=(t,leaf)=>parentPath(byKey,t,name,leaf)+'（'+state(t)+'）';
 // 一覧と同じ並び：一覧の中に親がいない行から順に、子をその下に続ける
 const inList=new Set(listed.map(t=>t.key)),order=[],seen=new Set();
 const visit=t=>{if(seen.has(t.key))return;seen.add(t.key);order.push(t);for(const c of children.get(t.key)||[])if(inList.has(c.key))visit(c)};
 for(const t of listed)if(!inList.has(t.parent))visit(t);
 for(const t of listed)visit(t);
 return {
  shown:order.filter(fits).map(t=>[t.key,label(t,name(t))]),
  others:tasks.filter(t=>!inList.has(t.key)&&fits(t)).map(t=>[t.key,label(t,t.title)])
 };
}
export const parentGroups=['左の一覧に出ているタスク','左の一覧に出ていないタスク'];
// 候補を select に入れる。matches を渡すと、名前が合うものだけにする（合うものがないまとまりは出さない）。
export function fillParents(select,none,choices,matches=()=>true){
 select.replaceChildren(new Option(none,''));
 [choices.shown,choices.others].forEach((list,i)=>{
  const found=list.filter(([,label])=>matches(label));if(!found.length)return;
  const group=document.createElement('optgroup');group.label=parentGroups[i];
  group.append(...found.map(([key,label])=>new Option(label,key)));select.append(group);
 });
}

// タスクのプロジェクトを変える窓（一覧の行のメニュー「プロジェクトを変更…」）。
// 依頼の書き込み先はタスクのプロジェクトで決まるので、変わる物・変わらない物を窓の中で先に見せる。断る決まりは本体（desktop_ops::set_project）が持つ。
import {tell} from './alert-text.js';
export function changeProject(task,{app,doc,btn,invoke,projects,projName,taskName,done}){
 const dialog=doc('dialog','feature-dialog parent-picker project-picker'),title=doc('h2','','プロジェクトを変更'),status=doc('p','muted');
 dialog.setAttribute('aria-label',title.textContent);
 const search=doc('input'),list=doc('select');
 search.type='search';search.placeholder='プロジェクトを検索';search.setAttribute('aria-label',search.placeholder);
 list.size=10;list.setAttribute('aria-label','変更先のプロジェクト');
 const place=p=>p.replace(/^\\\\\?\\/,'');
 const save=btn('変更する',async()=>{
  const project=list.value;save.disabled=true;tell(status,'');
  try{await invoke('set_task_project',{key:task.key,project,expected:task.project});dialog.close();await done(project)}
  catch(e){tell(status,String(e),true);save.disabled=false}
 },null,'primary');
 const ready=()=>{save.disabled=list.selectedIndex<0};
 function filter(){
  const q=search.value.trim().toLowerCase(),prior=list.value;
  list.replaceChildren(...projects.filter(p=>p!==task.project&&(projName(p)+'\n'+place(p)).toLowerCase().includes(q)).map(p=>new Option(projName(p)+'　'+place(p),p)));
  list.value=prior;ready();
 }
 search.oninput=filter;list.onchange=ready;filter();
 const actions=doc('div','actions');actions.append(btn('キャンセル',()=>dialog.close()),save);
 dialog.append(title,doc('strong','',taskName(task)),doc('p','muted','今のプロジェクト　'+projName(task.project)),search,list,
  doc('p','muted','次の依頼から、AI の作業フォルダーと書き込み先が新しいプロジェクトになります。会話の履歴・状態・下書きはそのまま残ります。'+(task.parent?'今の親タスクからは外れます。':'')),status,actions);
 app.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();search.focus();
}

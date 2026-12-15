// プロジェクトの階層（旧版の「エクスプローラーを階層化」の移し替え。改善点の整理 B4）。
// 登録してあるプロジェクトを、実際のフォルダーの親子のとおりに並べる（例：.company → os → kagari）。
// 登録のない途中のフォルダー（os など）は、開く・閉じるだけの見出しになる。開閉・選択・表示の設定は次の起動にも残す。
const plain=p=>p.replace(/^\\\\\?\\UNC\\/i,'\\\\').replace(/^\\\\\?\\/,'').replace(/[\\/]+$/,'');
const parts=p=>plain(p).split(/[\\/]/).filter(Boolean);
// 画面に出す名前。ふつうはフォルダーの名前。別名のあるプロジェクトは別名で出す（旧版の MIGRATED_PROJECTS の別名と同じ：
// .company\dots\game_creator\TurfWars は「chromarch」）。フォルダー・登録の行は変えない。
const ALIASES=[['.company\\dots\\game_creator\\turfwars','chromarch']];
export function projectLabel(p){
 const names=parts(p),tail=names.join('\\').toLowerCase();
 for(const [end,alias] of ALIASES)if(tail===end||tail.endsWith('\\'+end))return alias;
 return names.pop()||p;
}
// 木を作る。根は「登録のある先祖を持たないプロジェクト」。返すのは [{key,name,path,depth,children}]（path は登録のあるものだけ）
export function projectForest(projects){
 const trie={children:new Map()};
 for(const p of projects){
  let node=trie,key='';
  for(const s of parts(p)){
   key+=(key?'\\':'')+s.toLowerCase();
   if(!node.children.has(s.toLowerCase()))node.children.set(s.toLowerCase(),{key,name:s,path:'',children:new Map()});
   node=node.children.get(s.toLowerCase());
  }
  if(node!==trie&&!node.path){node.path=p;node.name=projectLabel(p)}
 }
 const roots=[];
 function visit(node,parent,depth){
  // 登録のある先祖がまだ無い間は、登録のあるプロジェクトに着くまで飛ばす
  const here=parent||node.path?{key:node.key,name:node.name,path:node.path,depth,children:[]}:null;
  if(here)(parent?parent.children:roots).push(here);
  for(const child of [...node.children.values()].sort((a,b)=>a.name.localeCompare(b.name,'ja')))visit(child,here,here?depth+1:0);
 }
 for(const top of [...trie.children.values()].sort((a,b)=>a.name.localeCompare(b.name,'ja')))visit(top,null,0);
 return roots;
}
const KEY='kagari.project-tree';
function load(){try{const v=JSON.parse(localStorage.getItem(KEY)||'{}');return {open:new Set(v.open||[]),closed:new Set(v.closed||[]),scroll:Number(v.scroll)||0}}catch{return {open:new Set(),closed:new Set(),scroll:0}}}
const state=load();
let lastChosen=null;
function save(){try{localStorage.setItem(KEY,JSON.stringify({open:[...state.open],closed:[...state.closed],scroll:state.scroll}))}catch{}}
// 表示の設定（選んでいるプロジェクト・一覧を自分で隠したか・分け方）。次の起動で戻す
const LAYOUT='kagari.layout';
export function savedLayout(){try{const v=JSON.parse(localStorage.getItem(LAYOUT)||'null');return v&&typeof v==='object'?v:null}catch{return null}}
export function saveLayout(v){try{localStorage.setItem(LAYOUT,JSON.stringify(v))}catch{}}
// onAdd：見出しの「プロジェクトを登録」（フォルダーを選ぶ。改善の依頼 L18）
export function projectTree({projects,selected,doc,btn,icon,onSelect,onAdd}){
 const aside=doc('aside','projects'),forest=projectForest(projects);
 const head=doc('div','projects-head');head.append(doc('h3','','プロジェクト'));
 if(onAdd){const add=btn('プロジェクトを登録',onAdd,'plus','project-add',true);add.title='プロジェクトを登録（フォルダーを選ぶ）';head.append(add)}
 aside.append(head);
 const all=btn('すべて',()=>onSelect(''),'folder',selected===''?'active':'');all.title='すべて';all.replaceChildren(icon('folder'),doc('span','project-label','すべて'));aside.append(all);
 // プロジェクトを選び替えたときは、そこまでの親を自動で開く（そのあと自分で閉じることはできる）
 const chosen=selected?parts(selected).map(s=>s.toLowerCase()).join('\\'):'';
 if(chosen!==lastChosen){
  lastChosen=chosen;
  for(let at=chosen.lastIndexOf('\\');at>0;at=chosen.lastIndexOf('\\',at-1)){const k=chosen.slice(0,at);state.closed.delete(k);state.open.add(k)}
  if(chosen)save();
 }
 const isOpen=n=>state.open.has(n.key)||n.depth===0&&!state.closed.has(n.key);
 function draw(nodes,host){
  for(const n of nodes){
   const row=doc('div','project-row');row.style.paddingLeft=(n.depth*12)+'px';
   const open=n.children.length&&isOpen(n);
   if(n.children.length){
    const t=btn(n.name+(open?' を閉じる':' を開く'),()=>{if(open){state.open.delete(n.key);state.closed.add(n.key)}else{state.closed.delete(n.key);state.open.add(n.key)}save();redraw()},null,'project-toggle');
    t.textContent=open?'▾':'▸';t.setAttribute('aria-expanded',String(!!open));row.append(t);
   }else row.append(doc('span','project-toggle'));
   if(n.path){
    const b=btn(n.name,()=>onSelect(n.path),'folder',selected===n.path?'active':'');b.title=plain(n.path);b.replaceChildren(icon('folder'),doc('span','project-label',n.name));row.append(b);
   }else{const g=doc('span','project-group',n.name);g.title='登録のないフォルダー（中のプロジェクトをまとめる見出し）';row.append(g)}
   host.append(row);
   if(open)draw(n.children,host);
  }
 }
 const tree=doc('div','project-tree');tree.setAttribute('role','tree');aside.append(tree);
 function redraw(){tree.replaceChildren();draw(forest,tree)}
 redraw();
 aside.addEventListener('scroll',()=>{state.scroll=aside.scrollTop;save()},{passive:true});
 queueMicrotask(()=>{if(state.scroll)aside.scrollTop=state.scroll});
 return aside;
}

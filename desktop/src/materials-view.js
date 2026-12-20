import {tell} from './alert-text.js';
// タスクの資料（旧版の「タスク資料」の移し替え。改善点の整理 B2）。
// そのタスクに記録されている資料を、プロジェクト › 種類 › 場所 で見分けて出す。読み取り専用のプレビュー、「原本を開く」、「保存場所を開く」。
// 見つからない資料の移動先は、「移動先を探す」を押した資料だけ探す（一覧を出すときは探さない。プロジェクトの中をたどるので時間がかかる）。
// 候補は出すだけで、自動では開かない。参照できる範囲の外は開かない。
let opened='';   // 資料の一覧を開いているタスク（詳細を描き直しても開いたままにする）
const found=new Map();   // 探した移動先の候補（タスク・種類・名前 → 候補）。詳細を描き直しても残し、一覧を閉じたら捨てる
const stateText=(m,c)=>m.state==='ok'?'':m.state==='missing'?(!m.findable?'見つかりません（ファイルの場所の書き方ではないので、移動先は探しません）':!c?'見つかりません':c.length?'見つかりません（移動先の候補 '+c.length+'件。自動では開きません）':'見つかりません（移動先の候補はありません）')
 :m.state==='outside'?'このプロジェクトで参照できる範囲の外にあります（開きません。移動先も探しません）':'読み取れません（保存先と読み取り権限を確かめてください）';
const previewText={missing:'ファイルが見つかりません。',empty:'本文が空です。',failed:'プレビューを表示できません（UTF-8 または 512 KiB 以内か確認）。',unavailable:'読み込めません。保存先と読み取り権限を確認してください。'};
export function materialsFold({task,doc,btn,invoke,markdown,projName,taskName}){
 const fold=doc('details','map-fold materials'),list=doc('div','material-list');
 fold.append(doc('summary','','タスクの資料'),list);
 async function load(){
  list.replaceChildren(doc('p','muted','読み込み中…'));
  let items;
  try{items=await invoke('task_materials',{key:task.key})}catch(e){list.replaceChildren(doc('p','ai-error','資料の一覧を読み取れませんでした：'+String(e)));return}
  if(!fold.isConnected)return;
  fold.querySelector('summary').textContent='タスクの資料　'+items.length+'件';
  list.replaceChildren(doc('p','muted material-context','選択中のタスク　'+projName(task.project)+' › '+taskName(task)));
  if(!items.length)list.append(doc('p','muted','このタスクに記録されている資料はありません。'));
  for(const m of items){
   const row=doc('div','material'),head=doc('div','material-head'),actions=doc('div','material-actions'),view=doc('div','material-view'),note=doc('small','material-note');
   row.dataset.state=m.state;
   head.append(doc('small','muted',projName(task.project)+' › '+m.kind),doc('strong','',m.label));
   const id=task.key+'\n'+m.kind+'\n'+m.label,stateLine=doc('span','material-state',''),box=doc('div','material-candidates');
   if(m.state!=='ok')head.append(stateLine);
   if(m.state!=='outside')head.append(doc('small','source-path',m.path));
   const act=(label,action,glyph)=>{const b=btn(label,async()=>{b.disabled=true;tell(note,'');try{await action()}catch(e){tell(note,String(e),true)}finally{b.disabled=false}},glyph);return b};
   async function preview(candidate){
    const r=await invoke('material_text',{key:task.key,kind:m.kind,label:m.label,candidate});
    view.replaceChildren(doc('small','muted',r.status==='loaded'?'読み取り専用のプレビューです。元の資料は変更しません。　'+r.path:previewText[r.status]||'プレビューを表示できません。'));
    if(r.status==='loaded')view.append(/\.(md|markdown)$/i.test(r.path)?markdown(r.body,'',null,invoke):doc('pre','material-text',r.body));
   }
   const open=(how,candidate)=>invoke('material_open',{key:task.key,kind:m.kind,label:m.label,candidate,how}).then(()=>{tell(note,how==='original'?'既定のアプリで開きました':how==='cad'?'CAD の画面（KATACHI）で開きました':'保存場所を開きました')});
   if(m.state==='ok'){
    if(m.cad)actions.append(act('CAD の画面で開く',()=>open('cad',null),'external'));
    else actions.append(act('プレビュー',()=>preview(null),'document'));
    if(m.openable)actions.append(act('原本を開く',()=>open('original',null),'external'));
    actions.append(act('保存場所を開く',()=>open('folder',null),'folder'));
   }
   // 探した結果（まだ探していなければ「移動先を探す」だけ）
   const finder=m.findable?act('移動先を探す',async()=>{found.set(id,await invoke('material_candidates',{key:task.key,kind:m.kind,label:m.label}));drawFound()},'search'):null;
   function drawFound(){
    const cs=found.get(id);stateLine.textContent=stateText(m,cs);
    if(finder){if(cs)finder.remove();else actions.append(finder)}
    box.replaceChildren();
    if(cs?.length){
     box.append(doc('small','muted','移動先の候補（選んだものだけを開きます）'));
     for(const c of cs){const line=doc('div','material-actions');line.append(doc('span','source-path',c),act('この候補をプレビュー',()=>preview(c),'document'),act('この候補の保存場所を開く',()=>open('folder',c),'folder'));box.append(line)}
     if(!box.isConnected)actions.after(box);
    }else box.remove();
   }
   row.append(head,actions);drawFound();
   row.append(note,view);list.append(row);
  }
 }
 fold.ontoggle=()=>{if(fold.open){opened=task.key;load()}else if(opened===task.key){opened='';for(const id of [...found.keys()])if(id.startsWith(task.key+'\n'))found.delete(id)}};
 if(opened===task.key)fold.open=true;
 return fold;
}

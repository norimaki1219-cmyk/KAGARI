import {moduleGraph} from './file-graph.js';
import {tell} from './alert-text.js';
export function modulePage({space,view,doc,btn,icon,selector,invoke,projName,taskName,markdown,openTask}){
 const page=doc('main','tools module-page'),bar=doc('div','bar'),body=doc('section','module-body');
 page.append(bar,body);let seq=0;
 const projectPicker=selector('モジュールのプロジェクト',space.projects.map(p=>[p,projName(p)]),view.project,p=>{Object.assign(view,{project:p,id:'',task:'',file:'',whole:undefined});load()});

 bar.append(doc('h2','','モジュール関連図'),projectPicker);
 const get=(n,k)=>n.getAttribute(k)||'';
 const docs=n=>[get(n,'document'),...Array.from(n.querySelectorAll(':scope > relatedDoc'),e=>e.textContent)].filter(Boolean);
 function normalized(s){const norm=v=>v.replace(/^\\\\\?\\/,'').replaceAll('\\','/').replace(/^\.\//,'').toLowerCase();const p=norm(view.project)+'/';const v=norm(s);return v.startsWith(p)?v.slice(p.length):v}
 async function load(){
  const token=++seq,project=view.project;body.replaceChildren();
  body.className='module-body';
  if(!project){body.append(doc('p','','プロジェクトが未登録です'));return}
  try{
   const original=await invoke('project_graph',{project});if(seq!==token)return;
   const xml=new DOMParser().parseFromString(original||'<graph version="1" revision="0"/>','application/xml');
   if(xml.documentElement.tagName!=='graph')throw Error('関連図を読み込めません');
   const nodes=[...xml.querySelectorAll('graph > node:not([archived])')],tasks=space.tasks.filter(t=>t.project===project);
   const byId=new Map(nodes.map(n=>[get(n,'id'),n]));
   function related(n,t){return [...n.querySelectorAll('taskLink')].some(x=>get(x,'key')===t.key)||docs(n).some(path=>t.docs?.some(d=>d&&normalized(d)===normalized(path)))}
   const task=tasks.find(t=>t.key===view.task),matches=task?nodes.filter(n=>related(n,task)):[];
   const reader=doc('aside','map-inspect module-reader'),toolbar=doc('div','bar');
   function edit(n,suggested=''){
    const form=doc('form','module-form'),name=doc('input'),summary=doc('textarea');
    name.required=true;name.value=n?get(n,'name'):'';
    const paths=doc('textarea');paths.value=n?docs(n).join('\n'):'';
    const parent=selector('親モジュール',[['','ルート'],...nodes.filter(x=>x!==n).map(x=>[get(x,'id'),get(x,'name')])],n?get(n,'parent'):suggested,()=>{});
    summary.value=n?.querySelector('summary')?.textContent||'';
    const type=doc('input'),props=doc('textarea');type.value=n?get(n,'type'):'機能';props.value=n?.querySelector('properties')?.textContent||'{}';
    for(const [label,input] of [['名称',name],['タイプ',type],['属性（JSON）',props],['親モジュール',parent],['資料パス（1行1件）',paths],['概要',summary]]){const field=doc('label','',label);field.append(input);form.append(field)}
    const manual=new Set(n?[...n.querySelectorAll('taskLink')].map(el=>get(el,'key')):task?[task.key]:[]);
    const taskPick=selector('関連付けるタスク',tasks.map(t=>[t.key,taskName(t)]),task?.key||tasks[0]?.key||'',()=>{});
    const manualList=doc('div');function displayLinks(){manualList.replaceChildren();for(const k of manual){const t=tasks.find(t=>t.key===k);manualList.append(btn((t?taskName(t):k)+' の関連を外す',()=>{manual.delete(k);displayLinks()}))}}
    form.append(taskPick,btn('タスクを関連付け',()=>{if(taskPick.value)manual.add(taskPick.value);displayLinks()}),manualList);displayLinks();
    const save=doc('button','primary','保存');save.type='submit';const status=doc('p','muted');form.append(save,btn('キャンセル',()=>paint(n)),status);
    form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{
     const copy=xml.cloneNode(true),id=n&&byId.has(get(n,'id'))?get(n,'id'):crypto.randomUUID();
     let item=[...copy.querySelectorAll('node')].find(x=>get(x,'id')===id);
     if(!item){item=copy.createElement('node');item.setAttribute('type','モジュール');copy.documentElement.append(item)}
     const seen=new Set([id]);let up=parent.value;while(up){if(seen.has(up))throw Error('親子関係が循環します');seen.add(up);up=get(byId.get(up),'parent')}
     item.setAttribute('id',id);item.setAttribute('parent',parent.value);item.setAttribute('name',name.value.trim());
     if(!name.value.trim())throw Error('名称を入力してください');
     const files=paths.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
     item.setAttribute('document',files.shift()||'');item.querySelectorAll('relatedDoc,summary').forEach(x=>x.remove());
     const add=(tag,text)=>{const el=copy.createElement(tag);el.textContent=text;item.append(el)};
     for(const f of files)add('relatedDoc',f);add('summary',summary.value);
     const obj=JSON.parse(props.value);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('属性はJSONオブジェクトで入力してください');
     item.setAttribute('type',type.value.trim());item.querySelector('properties')?.remove();add('properties',props.value);
     item.querySelectorAll('taskLink').forEach(x=>x.remove());for(const k of manual){const l=copy.createElement('taskLink');l.setAttribute('key',k);item.append(l)}
     copy.documentElement.setAttribute('revision',String(Number(get(copy.documentElement,'revision'))+1));
     await invoke('save_graph',{project,original,xml:new XMLSerializer().serializeToString(copy)});view.id=id;await load();
    }catch(err){tell(status,String(err),true);save.disabled=false}};
    reader.replaceChildren(form);name.focus();
   }
   toolbar.append(doc('strong','',projName(project)),btn('モジュールを追加',()=>edit(null),'tasks'));
   if(!nodes.length){body.append(toolbar,doc('p','muted','このプロジェクトのモジュールは未登録です。'),reader);return}
   const roots=nodes.filter(n=>!byId.has(get(n,'parent')));
   const synthetic=roots.length!==1;
   const root=synthetic?['@project',...nodes.map(n=>'@'+get(n,'id'))].find(id=>!byId.has(id)):get(roots[0],'id');
   const graphNodes=new Map(byId);
   if(synthetic)graphNodes.set(root,null);
   const links=nodes.filter(n=>get(n,'id')!==root).map(n=>[byId.has(get(n,'parent'))?get(n,'parent'):root,get(n,'id'),'構成']);
   const initial=byId.has(view.id)?view.id:matches.length?get(matches[0],'id'):root;
   const focusModule=moduleGraph({body,nodes:graphNodes,links,root,initial,title:k=>byId.has(k)?get(byId.get(k),'name'):projName(project),select:k=>paint(byId.get(k)),doc,btn,selector,reader,toolbar});
   if(task){toolbar.append(doc('small','',taskName(task)));for(const n of matches)toolbar.append(btn(get(n,'name'),()=>focusModule(get(n,'id')),'tasks'));if(!matches.length)toolbar.append(doc('small','','関連モジュール未登録'))}
   function paint(n){
    reader.replaceChildren();if(!n){reader.append(doc('h3','',projName(project)));return}view.id=get(n,'id');

    const heading=doc('div','bar');heading.append(doc('h3','',get(n,'name')),btn('編集',()=>edit(n),'plan'));reader.append(heading);
    if(byId.has(view.id)){
     heading.append(btn('子を追加',()=>edit(null,get(n,'id')),'tasks'));
     const archive=doc('details','module-file');archive.append(doc('summary','','アーカイブ'));
     const result=doc('p','muted');archive.append(btn('この項目をアーカイブ',async()=>{
      if(nodes.some(x=>get(x,'parent')===get(n,'id'))){tell(result,'先に子を移動またはアーカイブしてください',true);return}
      try{const copy=xml.cloneNode(true);[...copy.querySelectorAll('node')].find(x=>get(x,'id')===get(n,'id')).setAttribute('archived',new Date().toISOString());copy.documentElement.setAttribute('revision',String(Number(get(copy.documentElement,'revision'))+1));await invoke('save_graph',{project,original,xml:new XMLSerializer().serializeToString(copy)});view.id='';await load()}catch(e){tell(result,String(e),true)}
     }),result);reader.append(archive)
    }
    if(n.querySelector('summary'))reader.append(doc('p','',n.querySelector('summary').textContent));
    if(docs(n).length)reader.append(doc('h4','','関連ドキュメント'));
    for(const f of docs(n)){const d=doc('details','module-file');d.append(doc('summary','',f));
     d.ontoggle=async()=>{if(!d.open||d.children.length>1)return;const slot=doc('div');d.append(slot);try{const text=await invoke('project_document',{project,document:f});slot.append(markdown(text,'',null,invoke))}catch(e){slot.textContent=String(e)}};reader.append(d)}
    for(const t of tasks.filter(t=>related(n,t)))reader.append(btn(taskName(t),()=>openTask(t),'tasks','related-task'));
   }

  }catch(error){if(seq===token)body.replaceChildren(doc('p','',String(error)))}
 }
 load();return page;
}

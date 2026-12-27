import {jobsView} from './jobs-view.js';
import {tell} from './alert-text.js';
import {aiView} from './ai-view.js';
import {proposalsView} from './proposals.js';
import {ideasView} from './news-ideas.js';
import {groupAlerts,feedSpan,ruleName,perRunFolder} from './guard-focus.js';
// 検知の番号から決まる、調査タスクの id
const guardKey=id=>'53484952414e5549'+BigInt(id).toString(16).padStart(16,'0');
export async function toolDialog(route,{host,space,project,current,doc,btn,selector,invoke,projName,taskName,overview,refresh,openTask,phaseId,phases,tools,ai,kpi}){
 document.querySelector('.feature-dialog')?.close();
 const dialog=host||doc('dialog','feature-dialog'),top=doc('div','bar'),body=doc('section','feature-body'),status=doc('p','feature-status');
 const name=tools.find(t=>t[0]===route)?.[2]||'タスクの関連付け';
 top.append(doc('h2','',name));if(!host)top.append(btn('閉じる',()=>dialog.close(),'back'));
 dialog.append(top,body,status);if(!host){document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal()}
 function activity(label,action,glyph,cls=''){
  const b=btn(label,async()=>{b.disabled=true;tell(status,'');try{await action()}catch(e){tell(status,String(e),true)}finally{b.disabled=false}},glyph,cls);
  return b;
 }
 const scope=selector('対象プロジェクト',space.projects.map(p=>[p,projName(p)]),project||current?.project||space.projects[0],()=>{});
 function field(label,el){const row=doc('label','feature-field',label);row.append(el);return row}
 async function create(project,title,note){
  const key=await invoke('create_task',{project,title,note});if(!host)dialog.close();const data=await invoke('workspace');await refresh();const t=data.tasks.find(v=>v.key===key);if(t)openTask(t)
 }
 try{
  if(route==='analytics'){const dash=overview(),kpi=dash.querySelector('.shared-kpi');body.append(dash.querySelector('.status-chart'),kpi);kpi.querySelector('button')?.remove();
   const kScope=kpi.querySelector('select');if(kScope)kScope.onchange=()=>{const source=document.querySelector('.overview .shared-kpi select');if(source){source.value=kScope.value;source.dispatchEvent(new Event('change'));dialog.close()}else dialog.close()};return}
  if(route==='terminal'){body.append(field('作業フォルダー',scope),activity('PowerShellを起動',()=>invoke('start_shell',{project:scope.value}),'terminal'));return}
  if(route==='work'){
   const title=doc('input'),note=doc('textarea');body.append(field('対象プロジェクト',scope),field('タスク名',title),field('依頼本文',note),activity('タスクを登録',()=>create(scope.value,title.value,note.value),'tasks','primary'));return
  }
  if(route.startsWith('task-')){
   const [,key,pid,dir]=route.split('-'),source=space.tasks.find(t=>t.key===key);if(!source)throw Error('タスクが見つかりません');
   const direction=selector('関連先',[['prev','前フェーズ'],['next','次フェーズ']],dir||'next',()=>populate());
   const projectChoice=scope;scope.value=source.project;const candidates=doc('div','candidate-list'),filter=doc('input');filter.placeholder='関連先を検索';
   function populate(){candidates.replaceChildren();const i=phaseId.indexOf(pid),neighbor=(i+(direction.value==='prev'?3:1))%4;
    candidates.append(doc('h3','',phases[neighbor]));const rows=space.tasks.filter(t=>t.key!==key&&t.project===scope.value&&taskName(t).toLowerCase().includes(filter.value.toLowerCase()));
    for(const t of rows){const b=activity(taskName(t),async()=>{await invoke('attach_task',{source:key,target:t.key,phase:pid||'Do',direction:direction.value});dialog.close();await refresh()},'link');candidates.append(b)}
    if(!rows.length)candidates.append(doc('p','muted','該当するタスクがありません'));
   }
   scope.onchange=populate;filter.oninput=populate;body.append(doc('strong','',taskName(source)),direction,projectChoice,filter,candidates);populate();return
  }
  if(route==='plan'){
   const today=new Date(),localDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
   const date=doc('input');date.type='date';date.value=localDate(today);
   const select=selector('計画の対象',[['','全プロジェクト'],...space.projects.map(p=>[p,projName(p)])],project,()=>load());
   const edit=doc('div','plan-editor');body.append(field('対象',select),field('週を選択',date),edit);date.onchange=load;let generation=0;
   async function load(){
    const n=++generation;edit.replaceChildren();if(!date.value)return;const start=new Date(date.value+'T12:00:00');start.setDate(start.getDate()-(start.getDay()+6)%7);const monday=localDate(start),end=new Date(start);end.setDate(end.getDate()+6);
    const scope=select.value;try{const original=await invoke('week_plan',{project:scope,monday});if(n!==generation)return;
    const xml=new DOMParser().parseFromString(original||'<plan/>','application/xml'),plan=xml.documentElement;if(plan.tagName!=='plan')throw Error('計画の形式を確認してください');
    const goal=doc('input'),criterion=doc('textarea'),review=doc('input');review.type='date';review.value=plan.getAttribute('review')||localDate(end);
    goal.value=plan.querySelector('goal')?.textContent||'';criterion.value=plan.querySelector('criterion')?.textContent||'';
    const steps=[...plan.querySelectorAll('step')].map(v=>[v.getAttribute('key'),v.textContent]),queue=doc('ol','plan-steps');
    function draw(){queue.replaceChildren();steps.forEach(([key,title],i)=>{const li=doc('li');li.append(doc('span','',title),btn('外す',()=>{steps.splice(i,1);draw()}));queue.append(li)})}
    const eligible=space.tasks.filter(t=>!scope||t.project===scope),pick=selector('計画に加えるタスク',eligible.map(t=>[t.key,taskName(t)]),eligible[0]?.key||'',()=>{});
    const save=activity('週の計画を保存',async()=>{
     for(const [k,v] of Object.entries({unit:'1',start:monday,end:localDate(end),review:review.value}))plan.setAttribute(k,v);
     for(const [k,v] of [['goal',goal.value],['criterion',criterion.value]]){let el=plan.querySelector(k);if(!el){el=xml.createElement(k);plan.append(el)}el.textContent=v}
     plan.querySelectorAll('step').forEach(v=>v.remove());for(const [key,title] of steps){const el=xml.createElement('step');el.setAttribute('key',key);el.textContent=title;plan.append(el)}
     await invoke('save_period',{project:scope,monday,original,xml:new XMLSerializer().serializeToString(xml)});await load();tell(status,'保存しました');
    },'plan','primary');
    edit.append(doc('h3','',monday+' ～ '+localDate(end)),field('目標',goal),field('達成条件',criterion),field('確認日',review),queue,pick,btn('工程に追加',()=>{if(pick.value&&!steps.some(v=>v[0]===pick.value)){steps.push([pick.value,pick.selectedOptions[0].textContent]);draw()}},'tasks'),save);draw();
    }catch(e){if(n===generation)tell(status,String(e),true)}
   }await load();return
  }
  if(route==='ai'){await aiView({body,status,doc,btn,selector,activity,invoke,ai,space,projName,taskName,refresh,openTask});return}
  if(route==='proposals'){await proposalsView({body,status,doc,btn,selector,activity,field,invoke,space,project:project||current?.project,projName,kpi,refresh,openTask});return}
  if(route==='jobs'){await jobsView({dialog,body,status,doc,btn,selector,activity,field,scope,create,invoke});return}
  if(route==='culture'){
   const records=await invoke('tool_records',{kind:'culture'});
   dialog.classList.add('culture-dialog');const tabs=doc('div','map-controls'),info=doc('p','muted'),area=doc('div','model-surface');body.append(tabs,info,area);
   let generation=0,connected=false,chosen=0,queue=Promise.resolve();
   function bounds(){if(!connected||!dialog.isConnected)return;const r=area.getBoundingClientRect(),d=devicePixelRatio;invoke('model_bounds',{rect:[r.x,r.y,r.width,r.height].map(n=>Math.round(n*d))}).catch(e=>tell(status,String(e),true))}
   const observer=new ResizeObserver(bounds);observer.observe(area);window.addEventListener('resize',bounds);dialog.addEventListener('scroll',bounds);
   async function select(i){chosen=i;const gen=++generation;connected=false;
    const rec=records[i],v=rec.record||{};info.textContent=i===0?(rec.summary||'—'):['復元検証 '+(v.restored_experiments_visible??'—')+' 実験','バックアップ '+(v.backup_integrity||'未記録')].join('　');
    [...tabs.children].forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));area.textContent='管理画面を開いています…';
    queue=queue.catch(()=>{}).then(async()=>{await invoke('model_bounds',{rect:null});if(gen!==generation||!dialog.isConnected)return;
     try{const result=await invoke('feed_action',{request:{action:'model',key:String(i)}});if(gen!==generation||!dialog.isConnected){await invoke('model_bounds',{rect:null});return}
      connected=!!result.opened;area.textContent=connected?'':'観測室を開きました';bounds()
     }catch(e){if(gen===generation)area.textContent=String(e)}});
   }
   records.forEach((v,i)=>tabs.append(btn(v.name,()=>select(i),'culture')));tabs.append(btn('再接続',()=>select(chosen),'retry'));
   dialog.addEventListener('close',()=>{generation++;connected=false;observer.disconnect();window.removeEventListener('resize',bounds);invoke('model_bounds',{rect:null}).catch(()=>{})},{once:true});
   select(0);
   return;
  }
  const records=await invoke('tool_records',{kind:route});if(!dialog.isConnected)return;
  if(route==='news'||route==='guard'){
   dialog.classList.add('feed-dialog');
   const news=route==='news',rows=news?(records||[]):records.alerts;
   const api=(action,extra={})=>invoke('feed_action',{request:{action,...extra}});
   const newsState=news?await api('news-state'):null,seen=new Set(newsState?.readNewsUrls||[]),readKey=v=>v.sharedSource?v.url+'\n'+v.title:v.url;
   const unread=doc('input');unread.type='checkbox';unread.onchange=()=>paint();
   const pins=new Set(newsState?.pinned||[]),pinnedOnly=doc('input'),unreadText=doc('span'),pinnedText=doc('span');pinnedOnly.type='checkbox';pinnedOnly.onchange=()=>paint();
   const isNew=v=>!seen.has(readKey(v)),isPinned=v=>pins.has(readKey(v));
   let shown=null,buttons=[],marks=[],view='all',shapes=[];
   const search=doc('input');search.type='search';search.placeholder=news?'記事を検索':'アラートを検索';search.setAttribute('aria-label',search.placeholder);
   const severity={critical:'緊急',high:'高',medium:'注意',low:'低'};
   const kind=v=>news?(v.category||'未分類'):(severity[v.severity]||'未分類');
   const name=v=>news?v.title:(v.image?.split(/[\\/]/).pop()||v.rule||'検知項目');
   const stamp=t=>{const d=new Date(t);return t&&!isNaN(d)?d.toLocaleString('ja-JP'):''};
   const count=doc('span','muted'),layout=doc('div','feed-layout'),list=doc('div','feed-list'),reader=doc('section','feed-reader');
   const filter=selector(news?'記事の分類':'重要度',[['','すべて'],...[...new Set(rows.map(kind))].map(k=>[k,k])],'',()=>paint());
   const filters=doc('div','feed-filters');filters.append(filter,search,count);
    // 記事の一覧と、記事から出した改善アイデアを切り替える。どちらも作ったままにして、戻ったときに同じ所から続けられるようにする
    const page=news?doc('div','news-page'):body,ideas=doc('div'),tabs=doc('div','news-tabs');let ideasReady=false;
    if(news){
     tabs.setAttribute('role','group');tabs.setAttribute('aria-label','ニュースの見せ方');
     const [newsTab,ideaTab]=['記事','改善アイデア'].map((label,i)=>btn(label,()=>pick(i===1),undefined,'news-tab'));
     const pick=on=>{page.hidden=on;ideas.hidden=!on;newsTab.setAttribute('aria-pressed',String(!on));ideaTab.setAttribute('aria-pressed',String(on));
      if(on&&!ideasReady){ideasReady=true;ideasView({host:ideas,count:named,doc,btn,activity,invoke,space,projName,refresh,openTask:t=>{if(!host)dialog.close();openTask(t)},openNews}).catch(e=>{ideasReady=false;tell(status,String(e),true)})}};
     const named=n=>{ideaTab.textContent='改善アイデア'+(n?'　'+n:'')};
     const openNews=v=>{const hit=rows.find(r=>r.url===v.url&&r.title.split(/\s+/).join(' ').trim().slice(0,200)===v.news)||rows.find(r=>r.url===v.url);if(!hit)throw Error('元のニュースは、いまの一覧にありません');
      pick(false);search.value='';filter.value='';unread.checked=pinnedOnly.checked=false;paint(hit);reader.scrollIntoView({block:'nearest'});buttons.find(b=>b.getAttribute('aria-pressed')==='true')?.scrollIntoView({block:'nearest'})};
     tabs.append(newsTab,ideaTab);body.append(tabs,page,ideas);pick(false);
     invoke('news_ideas').then(d=>{if(!ideasReady)named(d.ideas.filter(v=>!v.hidden).length)},()=>{});
    }
    page.append(filters);
   if(news){
    const controls=doc('div','map-controls'),check=doc('label'),pinCheck=doc('label');check.append(unread,unreadText);pinCheck.append(pinnedOnly,pinnedText);
    controls.append(check,pinCheck,activity('この分類を既読にする',async()=>{const keys=rows.filter(v=>!filter.value||kind(v)===filter.value).map(readKey);await api('news-read',{sources:keys});keys.forEach(k=>seen.add(k));paint()},'check'));
    const settings=doc('details','tool-record'),sources=doc('textarea'),paste=doc('textarea'),agent=selector('収集担当',[['dots','Dots'],['muse','Muse']],'dots',()=>{});sources.value=newsState.sources.join('\n');
    const config=doc('div','plan-editor');config.append(field('収集担当',agent),field('登録ソース（1行1件）',sources),activity('ソースを保存',async()=>{await api('news-sources',{sources:sources.value.split(/\r?\n/)});tell(status,'保存しました')},'plan'),activity('収集依頼をコピー',async()=>{await navigator.clipboard.writeText(await api('news-request',{key:agent.value}));tell(status,'コピーしました')},'document'),field('収集結果JSON',paste),activity('取り込む',async()=>{tell(status,await api('news-import',{key:agent.value,text:paste.value}));rows.splice(0,rows.length,...await invoke('tool_records',{kind:'news'}));paint()},'news'));settings.append(doc('summary','','収集設定・手動取り込み'),config);
    const history=doc('details','tool-record');history.append(doc('summary','','巡回履歴'));for(const h of newsState.history)history.append(doc('p','',[h.Key,h.status,h.count+'件',h.error].filter(Boolean).join('　')));
    page.append(controls,settings,history)
   }else{
    const services=await api('guard-services'),span=feedSpan(rows),clock=ms=>new Date(ms).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    body.append(doc('small','muted',[...services,records.source,stamp(records.time)].filter(Boolean).join('　')));
    // 開いたときは「確認する」だけを、同じ動きを1行にまとめて出す。「すべて」は、まとめない元の一覧
    const groups=groupAlerts(rows),tabs=doc('div','guard-tabs');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','検知の見せ方');
    for(const [id,label,part] of [['look','確認する',groups.filter(g=>g.look)],['quiet','記録のみ',groups.filter(g=>!g.look)],['all','すべて',null]]){
     const b=btn(label,()=>{view=id;paint()},undefined,'guard-tab');b.dataset.view=id;b.append(doc('strong','',String(part?part.length:rows.length)),doc('small','',part?'種類（'+part.reduce((n,g)=>n+g.items.length,0)+'件）':'件'));tabs.append(b);
    }
    shapes=groups;view='look';body.append(tabs);
    if(span?.full)body.append(doc('small','guard-span','ここに出るのは新しい'+rows.length+'件だけです（'+clock(span.from)+' から）。それより前の検知は、重要な物もこの一覧にはありません。'));
   }
   layout.append(list,reader);page.append(layout);
   // 新着（まだ開いていない記事）とピンの数・印を、一覧を作り直さずに直す
   function refreshMarks(){
    const fresh=rows.filter(isNew),label=(text,n)=>n?text+'（新着 '+n+'）':text;
    unreadText.textContent=label('未読のみ',fresh.length);pinnedText.textContent='ピン留めのみ（'+rows.filter(isPinned).length+'）';
    for(const k of new Set(rows.map(kind)))if(![...filter.options].some(o=>o.value===k))filter.add(new Option(k,k));
    for(const o of filter.options)o.textContent=label(o.value||'すべて',fresh.filter(v=>!o.value||kind(v)===o.value).length);
    for(const {v,row,open,badge,star} of marks){
     const unseen=isNew(v),pinned=isPinned(v),hint=pinned?'ピンを外す':'ピン留め';row.classList.toggle('new',unseen);badge.hidden=!unseen;
     open.setAttribute('aria-label',(unseen?'新着　':'')+name(v));star.textContent=pinned?'★':'☆';star.setAttribute('aria-pressed',String(pinned));star.title=hint;star.setAttribute('aria-label',hint+'　'+name(v));
    }
   }
   async function togglePin(v){
    const key=readKey(v),value=!pins.has(key);await api('news-pin',{key,value});if(value)pins.add(key);else pins.delete(key);
    const top=list.scrollTop;paint(shown);list.scrollTop=top;
   }
   function newsRow(v){
    const row=doc('div','news-row'),open=btn(name(v),()=>show(v,open,true),'news','news-open'),badge=doc('span','news-badge','新着'),star=activity('ピン留め',()=>togglePin(v),undefined,'news-pin');
    open.append(badge);row.append(star,open);marks.push({v,row,open,badge,star});buttons.push(open);return row;
   }
   // g：まとめた検知（「すべて」の一覧と記事では null）
   function show(v,button,manual=false,g=null){
    shown=v;for(const b of buttons)b.setAttribute('aria-pressed',String(b===button));reader.replaceChildren();
    reader.append(doc('small','muted',kind(v)),doc('h3','',name(v)));
    if(news){
     if(manual&&!seen.has(readKey(v)))api('news-read',{sources:[readKey(v)]}).then(()=>{seen.add(readKey(v));refreshMarks()}).catch(e=>tell(status,String(e),true));
     reader.append(doc('small','muted',[v.Byline||v.source,v.collected].filter(Boolean).join(' · ')));
     for(const [title,value] of [['要点',v.summary],['注目する理由',v.significance]])if(value)reader.append(doc('h4','',title),doc('p','prose',value));
     if(v.url){const u=doc('input');u.readOnly=true;u.value=v.url;u.setAttribute('aria-label','出典URL');u.onclick=()=>u.select();reader.append(field('出典URL',u))}
     const add=doc('details','tool-record');add.append(doc('summary','','タスクにする'),field('登録先プロジェクト',scope),activity('登録',()=>create(scope.value,v.title,[v.summary,v.url].filter(Boolean).join('\n')),'tasks'));reader.append(add);
    }else{
     if(v.path?.nodes?.length){
      const graph=doc('details','tool-record');graph.append(doc('summary','','プロセス起動経路　'+v.path.nodes.length+'件'));const chain=doc('div','guard-chain');
      for(const [i,n] of v.path.nodes.entries()){const d=doc('details','guard-step');d.append(doc('summary','',(i+1)+'　'+(n.image?.split(/[\\/]/).pop()||'未取得')),doc('p','prose',[n.image,stamp(n.start||n.observed)].filter(Boolean).join('\n')));chain.append(d)}
      for(const e of v.path.events||[])chain.append(doc('small','prose',[e.kind,e.target,stamp(e.ts)].filter(Boolean).join('　')));graph.append(chain);reader.append(graph)
     }
     const verdict={benign:'問題なし',suspicious:'要確認'};
     reader.append(doc('p','', '検知スコア '+(v.score??'—')+'　発生 '+(v.occurrences??'—')+' 回　'+(verdict[v.verdict]||'未判断')),doc('h4','','検知理由'),doc('p','prose',v.reason||'未記録'));
     for(const [label,value] of [['最終検知',stamp(v.last_utc)],['ルール',v.rule],['ファイル',v.image],['対象',v.target]])if(value)reader.append(doc('small','muted',label),doc('p','prose',value));
     if(g){
      const more=doc('details','tool-record guard-members');more.append(doc('summary','','まとめた検知　'+g.items.length+'件（中身を見る）'));
      for(const x of g.items){const row=doc('div','guard-member');row.append(doc('small','muted',stamp(x.last_utc)+'　'+(x.occurrences??1)+' 回'),doc('span','prose',[x.image,x.target].filter(Boolean).join('\n')));more.append(row)}
      reader.append(more);
      if(g.look)reader.append(doc('p','guard-advice',v.verdict==='benign'?'「問題なし」と判断した形ですが、注意のまま残っています。もともと高・緊急の検知か、まだ判断していない起動元からの同じ動きが混ざった検知です（SHIRANUI は、10分以内の同じプログラムの検知を、起動元が違っても1件にまとめます）。':perRunFolder(v.image)?'一時フォルダーの、起動のたびに名前が変わる場所から動くプログラムです。「問題なし」と判断しても、次の起動はまた新しい検知になります。心当たりのあるプログラムかを、中身の場所で確かめてください。':'いつもの動きだと確かめたら、通知領域の SHIRANUI を右クリック →「アラートを判断する」で「問題なし」にすると、同じ形の点数が下がり、次からは「記録のみ」に入ります（もともと高・緊急の検知は、注意として残ります）。'));
     }
     // 検知の調査タスク（旧版の「作業キューで調査」）。タスクの id は検知の番号から決まるので、同じ検知は作り直さない。
     // まとめた検知では、どれかに調査タスクがあれば、それを開く
     const taskOf=x=>/^[1-9]\d{0,18}$/.test(String(x.id??''))&&space.tasks.some(t=>t.key===guardKey(x.id));
     const from=g?.items.find(taskOf)||v,alert=/^[1-9]\d{0,18}$/.test(String(from.id??''))?String(from.id):'';
     if(alert){
      const made=space.tasks.find(t=>t.key===guardKey(alert)),box=doc('div','guard-task');
      box.append(doc('small','muted',made?'この検知の調査タスクがあります（'+['未着手','作業中','確認待ち','完了'][made.state]+'）。':'検知記録を下書きにした調査タスクを、SHIRANUI のプロジェクトに作ります（登録だけでは AI に送りません。SHIRANUI の記録・設定は変えません）。'),
       activity(made?'調査タスクを開く':'作業キューで調査',async()=>{
        const result=await invoke('guard_task',{alert});const data=await invoke('workspace');await refresh();
        const t=data.tasks.find(x=>x.key===result.key);if(!t)throw Error('調査タスクが見つかりません。更新してください');
        if(!host)dialog.close();openTask(t);
        const line=document.querySelector('#status');if(line)line.textContent=result.created?'調査タスクを作りました（まだ AI には送っていません）':'登録済みの調査タスクを開きました';
       },'tasks'));
      reader.append(box);
     }
    }
   }
   // まとめた検知の1行：重要度の札・何が起きたか・だれが起こしたか・回数・最後の時刻
   function groupRow(g){
    const v=g.latest,b=btn(name(v),()=>show(v,b,true,g),undefined,'guard-row');b.replaceChildren();b.dataset.level=g.top.severity||'';
    const from=g.parent&&g.parent!=='-'?g.parent+' から　':'';
    b.append(doc('span','guard-level',kind(g.top)),doc('strong','',ruleName(v.rule)),doc('span','guard-name',name(v)),doc('small','',from+g.count+' 回　最後 '+stamp(v.last_utc)));
    b.setAttribute('aria-label',[kind(g.top),ruleName(v.rule),name(v),g.count+' 回'].join('　'));buttons.push(b);return b;
   }
   function paintGroups(){
    list.replaceChildren();reader.replaceChildren();shown=null;buttons=[];
    const q=search.value.trim().toLowerCase(),hit=v=>[name(v),v.reason,v.rule,ruleName(v.rule),v.image,v.target].some(s=>s&&s.toLowerCase().includes(q));
    const items=shapes.filter(g=>g.look===(view==='look')&&(!filter.value||kind(g.top)===filter.value)&&g.items.some(hit));
    count.textContent=items.length+'種類';for(const g of items)list.append(groupRow(g));
    if(items.length)show(items[0].latest,buttons[0],false,items[0]);
    else reader.append(doc('p','',view==='look'&&!q&&!filter.value?'確認が必要な検知はありません。':'該当する記録はありません'));
   }
   // keep：ピンを付け外ししたときに、読んでいた記事を開いたままにする
   function paint(keep=null){
    if(!news)for(const b of body.querySelectorAll('.guard-tab'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
    if(!news&&view!=='all'){paintGroups();return}
    list.replaceChildren();reader.replaceChildren();shown=null;buttons=[];marks=[];
    const q=search.value.trim().toLowerCase(),items=rows.filter(v=>(!news||((!unread.checked||isNew(v)||v===keep)&&(!pinnedOnly.checked||isPinned(v))))&&(!filter.value||kind(v)===filter.value)&&[name(v),v.summary,v.significance,v.reason,v.rule,v.image,v.Byline].some(s=>s&&s.toLowerCase().includes(q)));
    if(news)items.sort((a,b)=>Number(isPinned(b))-Number(isPinned(a)));
    count.textContent=items.length+'件';for(const v of items){if(news){list.append(newsRow(v));continue}const b=btn(name(v),()=>show(v,b,true),'guard');buttons.push(b);list.append(b)}
    if(news)refreshMarks();
    const at=Math.max(0,items.indexOf(keep));if(items.length)show(items[at],buttons[at]);else reader.append(doc('p','','該当する記録はありません'));
   }
   search.oninput=()=>paint();paint();return;
  }
  const input=doc('input');input.type='search';input.placeholder='記録を検索';const list=doc('div','record-list');
  if(['news','jobs'].includes(route))body.append(field('タスクの登録先',scope));body.append(input,list);
  function paint(){
   list.replaceChildren();const rows=(records||[]).filter(v=>JSON.stringify(v).toLowerCase().includes(input.value.toLowerCase()));
   if(!rows.length)list.append(doc('p','muted','該当する記録はありません'));
   let i=0;function next(){for(const v of rows.slice(i,i+40)){
    const item=doc('details','tool-record'),summary=doc('summary','',v.title||v.name||v.rule||v.id||'記録');item.append(summary);list.append(item);
    item.ontoggle=()=>{if(!item.open||item.children.length>1)return;
     if(route==='news'||route==='jobs'){item.append(doc('small','muted',[v.collected,v.source].filter(Boolean).join(' · ')),doc('p','prose',v.summary||v.jobBody||''),doc('p','prose',v.significance||''),activity('タスクにする',()=>create(scope.value,v.title,[v.summary||v.jobBody,v.url].filter(Boolean).join('\n')),'tasks'))}
     else{const table=doc('table','record-table');for(const [k,val] of Object.entries(v.record||v)){if(k==='name'||val==null)continue;const tr=doc('tr');tr.append(doc('th','',k),doc('td','',typeof val==='object'?JSON.stringify(val,null,2):String(val)));table.append(tr)}item.append(table)}
    };
   }i+=40;if(i<rows.length){const b=btn('続きを表示',()=>{b.remove();next()});list.append(b)}}next();
  }input.oninput=paint;paint();
 }catch(error){tell(status,String(error),true)}
}

import {tell} from './alert-text.js';
export async function jobsView({dialog,body,status,doc,btn,selector,activity,field,scope,create,invoke}){
 dialog.classList.add('feed-dialog');
 const api=(action,extra={})=>invoke('feed_action',{request:{action,...extra}});
 let state=await api('list'),mode=0,selected='',busy=false,editing=false,pending=0;
 const patrol=doc('div','jobs-patrol'),settings=doc('details'),tabs=doc('div','map-controls'),filters=doc('div','feed-filters jobs-filters'),table=doc('table','jobs-table'),reader=doc('section','job-reader');
 const scroll=doc('div','jobs-scroll');scroll.append(table);
 settings.append(doc('summary','','巡回設定・サイト別結果'));
 const input=doc('input');input.type='search';input.placeholder='案件を検索';const site=doc('select'),pay=doc('select'),work=doc('select');
 const order=selector('並べ替え',[['time','収集日順'],['title','案件名順'],['site','掲載サイト順']],'time',paint);
 function options(el,label,vals){const old=el.value;el.setAttribute('aria-label',label);el.replaceChildren();for(const [val,text] of [['',label],...[...new Set(vals.filter(Boolean))].sort().map(v=>[v,v])])el.add(new Option(text,val));el.value=[...el.options].some(o=>o.value===old)?old:'';el.onchange=paint}
 filters.append(input,site,pay,work,order,btn('条件を解除',()=>{input.value=site.value=pay.value=work.value='';order.value='time';mode=0;paint()}));
 body.append(patrol,settings,tabs,filters,scroll,reader);
 function update(){options(site,'掲載サイト',state.rows.map(j=>j.site));options(pay,'報酬形態',state.rows.map(j=>j.payType));options(work,'稼働条件',state.rows.flatMap(j=>[j.work,j.days]));paint()}
 async function mutate(action,extra){busy=true;++pending;try{state=await api(action,extra);update()}catch(e){tell(status,String(e),true)}finally{busy=false}}
 async function detail(j){
  selected=j.key;if(!j.reviewed)await mutate('review',{key:j.key});else paint();
  if(selected!==j.key)return;
  reader.replaceChildren(doc('small','muted',j.site),doc('h3','',j.title),doc('strong','',j.pay),doc('p','',[j.days,j.work,'期限 '+j.due].join('　')),doc('h4','','仕事内容'),doc('p','prose',j.body),doc('h4','','募集条件'),doc('p','prose',j.significance||'未取得'),doc('small','muted',j.skills||''));
  const link=doc('input');link.readOnly=true;link.value=j.url;link.onclick=()=>link.select();reader.append(field('募集元URL',link));const add=doc('details');add.append(doc('summary','','タスクにする'),field('登録先',scope),activity('登録',()=>create(scope.value,j.title,[j.body,j.url].join('\n')),'tasks'));reader.append(add);reader.scrollIntoView({block:'nearest'})
 }
 function paint(){
  const p=state.patrol||{},run=activity('今すぐ巡回',async()=>{await api('run');tell(status,'巡回を開始しました');await refresh()},'retry','primary');run.disabled=state.running||!state.sources?.length;
  patrol.replaceChildren(doc('strong','','巡回状況'),doc('span','',[p.publicPhase||'未実行','登録 '+(p.targets??state.sources?.length??0)+' URL','確認 '+(p.checkedCount??'—'),'取得 '+(p.items??'—')+'件','Dots '+(p.dotsPhase||'未記録'),p.updated].filter(Boolean).join('　')),run);
  tabs.replaceChildren();const tests=[()=>true,j=>j.fresh,j=>j.pinned,j=>!j.reviewed];
  ['全案件','新着','ピン留め','未確認'].forEach((name,i)=>{const b=btn(name+' '+state.rows.filter(tests[i]).length,()=>{mode=i;selected='';reader.replaceChildren();paint()});b.setAttribute('aria-pressed',String(mode===i));tabs.append(b)});
  const words=input.value.trim().toLowerCase().split(/\s+/);const rows=state.rows.filter(j=>tests[mode](j)&&(!site.value||site.value===j.site)&&(!pay.value||pay.value===j.payType)&&(!work.value||[j.work,j.days].includes(work.value))&&words.every(w=>[j.title,j.body,j.significance,j.site,j.time].join(' ').toLowerCase().includes(w))).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||(order.value==='time'?String(b.time||'').localeCompare(String(a.time||'')):String(a[order.value]).localeCompare(String(b[order.value]),'ja')));
  table.replaceChildren();const head=table.createTHead().insertRow();for(const label of ['ピン','案件名 ／ 掲載サイト','報酬','期限'])head.append(doc('th','',label));const tbody=table.createTBody();
  for(const j of rows){const tr=tbody.insertRow();const pin=btn(j.pinned?'ピンを外す':'ピン留め',()=>mutate('pin',{key:j.key,value:!j.pinned}));pin.textContent=j.pinned?'★':'☆';pin.setAttribute('aria-pressed',String(j.pinned));tr.insertCell().append(pin);const name=tr.insertCell();name.append(btn(j.title,()=>detail(j)),doc('small','muted',[j.fresh?'新着':'',j.reviewed?'確認済み':'未確認',j.site,j.days].filter(Boolean).join(' · ')));tr.insertCell().textContent=j.pay;tr.insertCell().textContent=j.due}
  if(!rows.length)tbody.insertRow().insertCell().textContent='該当する案件はありません';
 }
 async function refresh(){const id=++pending;const result=await api('list');if(id===pending&&dialog.isConnected){state=result;update()}}
 settings.ontoggle=async()=>{if(!settings.open||editing)return;editing=true;
  const area=doc('div','plan-editor');settings.append(area);
  try{const cfg=await api('schedule');const sources=doc('textarea');sources.value=(state.sources||[]).join('\n');const daily=doc('input');daily.type='checkbox';daily.checked=cfg.enabled;const time=doc('input');time.type='time';time.value=cfg.time||'09:00';
   area.append(doc('p','prose',(state.patrol?.details||[]).join('\n')),field('巡回先URL（1行1件）',sources),field('毎日巡回',daily),field('巡回時刻（日本時間）',time),activity('巡回設定を保存',async()=>{await api('settings',{sources:sources.value.split(/\r?\n/),time:time.value,value:daily.checked});await refresh();tell(status,'保存しました')},'plan'));
  }catch(e){area.textContent=String(e);editing=false;settings.addEventListener('toggle',()=>area.remove(),{once:true})}};
 input.oninput=paint;update();const timer=setInterval(()=>{if(!busy)refresh().catch(e=>tell(status,String(e),true))},5000);dialog.addEventListener('close',()=>clearInterval(timer),{once:true});
}

import {modulePage} from './modules.js';
import {toolDialog} from './tool-dialog.js';
import {browserView,browse,GAME} from './browser-view.js';
import {aiLabel,aiTotal,askFold,askFor} from './ai-view.js';
import {materialsFold} from './materials-view.js';
import {projectTree,projectLabel,savedLayout,saveLayout} from './project-tree.js';
import {paneSizer,savedWidth} from './pane-size.js';
import wasmUrl from './generated/view.wasm?url';
import './style.css';
import {runPanel} from './run-panel.js';
import {tell} from './alert-text.js';
import {KINDS,COUNTED,FAST,SLOW,LIVE,badgeText,badgeTitle,signature,viewKind,withQuestion} from './run-glance.js';
import {replyTurn,headline} from './next-step.js';
import {composer,clearReplyText} from './composer.js';
import { markdown } from './markdown.js';
import {turnTitle} from './turn-title.js';
import {quick,openQuick,quickBox} from './quick-add.js';
import {parentChoices,parentPath,fillParents} from './parent-choices.js';
import {changeProject} from './project-change.js';
import {editHead,focusEdit,rowMarks} from './task-edit.js';
import {usageCard} from './usage-view.js';
import {buildLine} from './build-info.js';
import {diskCard,diskWatch} from './disk-view.js';
import glyphs from './icons.json';
const invoke = (name, args = {}) => window.__TAURI__.core.invoke(name, args);
const phases = ['計画', '実行', 'チェック', '改善'];
const phaseId = ['Plan', 'Do', 'Check', 'Act'];
const states = ['未着手', '作業中', '確認待ち', '完了'];
// 依頼待ちは表示専用。編集・保存時には従来の4状態を使う。
const progressStates = [...states, '次の作業依頼待ち'];
const progressState = t => t.state === 0 && t.followup ? 4 : t.state;
const tools = [
  ['home','home','ホーム','PDCA・使用状況'],['work','tasks','作業管理','タスクの登録'],
  ['plan','plan','期間計画','目標・工程・提案'],['check','check','チェック','評価・フェーズ間の関連'],
  ['act','improve','改善','変更案・採用・起票'],['review','review','確認待ち','回答と成果物を確認'],
  ['analytics','chart','実績とKPI','推移・共有目標'],['terminal','terminal','ターミナル','PowerShell'],
  ['news','news','AIニュース','記事・収集・タスク化'],['jobs','jobs','生成AI案件','募集・巡回'],
  ['guard','guard','SHIRANUI','監視・判断・調査'],['culture','culture','モデル培養','モデル・観測室'],
  ['skills','skills','スキル','定義・取り込み・設定'],['ai','ai','@ai','発言・依頼・提案'],
  ['proposals','improve','改善提案','記録からの提案・下書き'],['browser','browser','ブラウザ','ページを KAGARI の中で開く']
];
const app = document.querySelector('#app');
let space, matchesPhase, current, turns = [], pickedGroup = '', pickedTurn = '', loadId = 0, historyError = '';
let expandedTurns=null;
let runTab='request', conversation=false, inspectorOpen=false;
// 状態の絞り込み。0〜4 は progressStates の番号。初めは未完了だけを出し、完了は「すべての状態」「完了」で見る
const ALL=-1,OPEN=-2;
let stateFilter=OPEN,sessionFilter='*',detailFocus=false;
const stateLabel=()=>stateFilter===OPEN&&!runFilter?'未完了':progressStates[stateFilter];
// 名指しで開くタスクが完了なら、一覧にも出るように「すべての状態」にする
const filterFor=t=>t.state===3?ALL:OPEN;
// いちばん新しい依頼の様子（run-glance.js）。runFilter は見出しの「実行中 n件」などで絞っている様子
let runFilter='',glanceSig='',glanceDue=false,glanceRead=false;const glances=new Map();
let mode = 'work', phase = 0, query = '', project = '', orientation = 'stack', projectPane = true, listPane = true;
// 左の欄の幅（px。null は初めの幅）。境界の区切りで変え、次の起動にも残す（pane-size.js）
let projectWidth = null, listWidth = null;
const keepLayout=()=>saveLayout({project,projectPane,listPane,orientation,projectWidth,listWidth});
const doc = (tag, cls, value) => {const e=document.createElement(tag);if(cls)e.className=cls;if(value!=null)e.textContent=value;return e;};
function icon(key){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',glyphs[key].path);svg.append(p);return svg;
}
function btn(label, action, glyph, cls='', short=false){
  const b=doc('button',cls);b.type='button';if(glyph)b.append(icon(glyph));
  if(!short)b.append(document.createTextNode(label));b.title=label;b.setAttribute('aria-label',label);
  b.onclick=action;return b;
}
function msg(text,error){undo=null;tell(document.querySelector('#status'),text,error)}
// 画面の下の知らせに「元に戻す」を添える。次の操作（画面のほかの所を押す・キーを打つ）をするまで出しておく。
let undo=null;
function notice(text,label,action){
 const e=document.querySelector('#status');if(!e)return;
 e.classList.remove('alert');e.replaceChildren(doc('span','status-text',text));
 const run=async()=>{if(undo!==run)return;undo=null;b.remove();await action()};
 const b=btn(label,run,'back','undo');undo=run;e.append(b);
}
function dropUndo(e){if(undo&&!e.target.closest?.('#status')&&!['Tab','Shift','Control','Alt','Meta'].includes(e.key)){undo=null;document.querySelector('#status .undo')?.remove()}}
document.addEventListener('pointerdown',dropUndo,true);document.addEventListener('keydown',dropUndo,true);
let moduleView={project:'',id:'',task:''};
function showModules(t){
 remember();moduleView={project:t?.project||project||moduleView.project||space.projects[0]||'',task:t?.key||'',id:''};
 ++loadId;mode='modules';render();
}
function openTool(route){
 if(route==='home'){navigate('overview');return}
 if(route==='analytics'){navigate('overview');const panel=app.querySelector('.shared-kpi');panel?.scrollIntoView({block:'center'});panel?.focus();return}
 if(route==='check'||route==='act'){setPhase(route==='check'?2:3);return}
 if(route==='review'){remember();mode='work';phase=-1;stateFilter=2;runFilter='';query='';reconcile();return}
 if(!route.startsWith('task-')){navigate('tool/'+route);return}
 mountTool(route);
}
function mountTool(route,host){
 toolDialog(route,{host,space,project,current,doc,btn,selector,invoke,projName,taskName,overview,refresh,openTask:t=>openRecord(t,'','request'),phaseId,phases,tools,kpi:()=>({records,kpiIssue}),ai:{get:()=>aiState,reload:()=>loadAi(true),links:()=>aiLinks,linksError:()=>aiLinksError,
  link:async(task,t)=>{aiLinks=await invoke('ai_link',{task,thread:t.id,place:t.place,placeLabel:t.placeLabel,title:t.title});aiLinksError=''},
  unlink:async(task,thread)=>{aiLinks=await invoke('ai_unlink',{task,thread});aiLinksError=''},
  takeFocus:()=>{const v=aiFocus;aiFocus='';return v}}});
}
// KAGARI のタスクと @ai のスレッドの結び（番号・場所・題だけ。発言の中身は持たない）。aiFocus は、@ai のページを開いたときに選ぶスレッド。
let aiLinks={},aiLinksError='',aiFocus='';
function openAiThread(thread){aiFocus=thread;openTool('ai')}
// @ai の新着の数（読むだけ）。取得に失敗しても前回の数は残す。続けて呼ばれても1分に1回まで（「新着を更新」は必ず取りに行く）。
let aiState={counts:null,error:'',time:0},aiTried=0,aiBusy=null;
function loadAi(force){
 if(aiBusy)return aiBusy;
 if(!force&&Date.now()-aiTried<60000)return Promise.resolve();
 aiTried=Date.now();
 aiBusy=invoke('ai_counts').then(counts=>{aiState={counts,error:'',time:Date.now()}},e=>{aiState={...aiState,error:String(e)}}).finally(()=>{aiBusy=null;paintAi()});
 return aiBusy;
}
function paintAi(){
 const label=aiLabel(aiState.counts),total=aiTotal(aiState.counts);
 for(const b of document.querySelectorAll('button[data-ai]')){
  const name=label?'@ai　'+label:'@ai';b.title=label?name:(b.dataset.ai||name);b.setAttribute('aria-label',name);
  let badge=b.querySelector('.ai-badge');if(!badge){badge=doc('small','ai-badge');b.append(badge)}
  badge.textContent=total?String(total):'';badge.hidden=!total;
 }
 for(const b of document.querySelectorAll('.ai-notice')){
  b.hidden=!label;b.title='@ai：'+label;b.setAttribute('aria-label',b.title);b.querySelector('span').textContent=b.title;
 }
}
function toolButton(label,route,glyph){return btn(label,()=>openTool(route),glyph)}
function toolsWidget(){
 const page=doc('section','card home-tools');page.setAttribute('aria-label','ツール');page.append(doc('h3','','ツール'));const tree=doc('div','tool-tree');page.append(tree);
 for(const [heading,routes] of [['作業管理',['work','plan','check','act','proposals','review','analytics','ai']],['情報収集',['news','jobs']],['環境・設定',['terminal','guard','culture','skills']]]){
  const group=doc('div','legacy-group');const label=doc('h3','tool-root');label.append(icon(heading==='作業管理'?'tasks':heading==='情報収集'?'news':'skills'),doc('span','',heading));group.append(label);const branches=doc('div','tool-branches');group.append(branches);
  for(const [route,glyph,title,hint] of tools.filter(t=>routes.includes(t[0]))){
   const b=toolButton(title,route,glyph);b.title=hint;if(route==='ai')b.dataset.ai=hint;branches.append(b);
  }tree.append(group);
 }
 return page;
}
function taskRoute(t){const i=mode==='work'&&phase>=0&&matchesPhase(phase,t.named,t.linked,t.state,+t.improvement)?phase:t.named;return t.key.startsWith('old-')?'work':'task-'+t.key+(phaseId[i]?'-'+phaseId[i]:'')}
function projName(p){return projectLabel(p)}
function taskName(t){return t.title.replace(/^(計画|実行|チェック|改善)\s*[｜|]\s*/,'')||t.title}
function inView(t){
 // 見出しの札（実行中 n件 など）で絞っている間は、札の数と合うように完了も隠さない
 return (stateFilter===ALL||(stateFilter===OPEN?!!runFilter||t.state!==3:progressState(t)===stateFilter))&&(!runFilter||viewKind(glances.get(t.key))===runFilter)&&(phase<0||matchesPhase(phase,t.named,t.linked,t.state,+t.improvement));
}
// 隠している完了の件数。今のプロジェクト・フェーズ・検索に合う物だけを数え、押すと完了も出す
function doneNote(){
 if(stateFilter!==OPEN||runFilter)return '';
 const q=query.toLowerCase(),n=space.tasks.filter(t=>t.state===3&&(!project||t.project===project)&&(!q||t.title.toLowerCase().includes(q))&&(phase<0||matchesPhase(phase,t.named,t.linked,t.state,+t.improvement))).length;
 return n?btn('完了 '+n+'件も表示',()=>{remember();stateFilter=ALL;reconcile()},'done','done-note'):'';
}
function emptyResults(host){
 const rows=space.tasks.filter(t=>!project||t.project===project);
 const count=rows.filter(inView).length;
 const scope=project?projName(project):'全プロジェクト';
 const category=[phases[phase],stateLabel(),KINDS[runFilter]?.[1]].filter(Boolean).join('・')||'すべてのタスク';
 const title=!rows.length?scope+'の登録タスクは0件です':count?'「'+query+'」に一致するタスクはありません':scope+'の'+category+'は0件です';
 host.append(doc('h2','empty',title));
 if(rows.length){
  const counts=progressStates.map((label,i)=>[label,rows.filter(t=>progressState(t)===i).length]).filter(([,n])=>n);
  host.append(doc('p','muted',scope+'の登録タスク '+rows.length+'件（'+counts.map(([label,n])=>label+' '+n+'件').join('・')+'）'));
 }
 const actions=doc('div','empty-actions');
 if(query&&count)actions.append(btn('検索を解除',()=>{remember();query='';reconcile()},'search'));
 if(rows.length&&(stateFilter!==ALL||phase>=0||runFilter))actions.append(btn(scope+'の全タスクを表示',()=>{remember();setPhase(-1,{save:false,state:ALL})},'tasks','primary'));
 if(project&&stateFilter===2&&space.tasks.some(t=>t.state===2&&t.project!==project))actions.append(btn('全プロジェクトの確認待ちを表示',()=>{remember();project='';phase=-1;query='';reconcile()},'review'));
 host.append(actions,elsewhere());
}
// 選んでいるプロジェクトの外で検索に一致する物（タスクの題・プロジェクトの名前）を、行き先として出す。
// プロジェクトを選んだままの検索は、そのプロジェクトの中しか見ない。「ここには無い」だけでなく「どこにあるか」を見せる。
function elsewhereHits(){
 const q=query.trim().toLowerCase();if(!project||!q)return [];
 const counts=new Map();
 for(const t of space.tasks)if(t.project!==project&&t.title.toLowerCase().includes(q))counts.set(t.project,(counts.get(t.project)||0)+1);
 for(const p of space.projects)if(p!==project&&!counts.has(p)&&projName(p).toLowerCase().includes(q))counts.set(p,0);
 return space.projects.filter(p=>counts.has(p)).map(p=>({project:p,count:counts.get(p)}));
}
function elsewhere(){
 const hits=elsewhereHits();if(!hits.length)return '';
 const total=hits.reduce((n,h)=>n+h.count,0),box=doc('section','elsewhere');box.setAttribute('aria-label','ほかのプロジェクトの検索結果');
 box.append(doc('strong','elsewhere-title',total?'ほかのプロジェクトに '+total+'件あります':'名前が一致するプロジェクトがあります'));
 // 件数は完了も数えているので、件数を押した先では完了も出す
 const go=(target,keep)=>{remember();project=target;stateFilter=keep?ALL:OPEN;runFilter='';phase=-1;if(!keep)query='';closedMatches.clear();reconcile()};
 for(const h of hits){
  const name=projName(h.project),label=h.count?name+' の '+h.count+'件を表示':'プロジェクト '+name+' を開く';
  const b=btn(label,()=>go(h.project,h.count>0),'folder','elsewhere-go');
  b.replaceChildren(icon('folder'),doc('span','elsewhere-name',name),doc('span','elsewhere-count',h.count?h.count+'件':'開く'));b.title=label;
  box.append(b);
 }
 if(total)box.append(btn('全プロジェクトで検索',()=>go('',true),'search','elsewhere-all'));
 return box;
}function visibleTasks(){
  return space.tasks.filter(t=>(!project||t.project===project) && (!query||t.title.toLowerCase().includes(query.toLowerCase())) &&
    (inView(t)));
}
let checkReport=null, checkError='', loading=false;
const trail=[];
const scrollAreas=['.projects','.tasklist','#detail','.map-viewport','.reader','.diagram','.overview','.tools'];
function remember(){
 const scroll=Object.fromEntries(scrollAreas.map(selector=>[selector,document.querySelector(selector)?.scrollTop||0]));
 trail.push({mode,moduleView:{...moduleView},phase,stateFilter,runFilter,query,project,orientation,projectPane,listPane,key:current?.key,sessionFilter,pickedGroup,pickedTurn,runTab,conversation,expandedKeys:expandedTurns?[...expandedTurns]:null,inspectorOpen,scroll});
 if(trail.length>64)trail.shift();
}
async function goBack(){
 const saved=trail.pop();if(!saved)return;moduleView=saved.moduleView||moduleView;
 ({mode,phase,stateFilter,query,project,orientation,projectPane,listPane}=saved);runFilter=saved.runFilter||'';
 if(mode!=='work'){++loadId;render()}else{
  const task=space.tasks.find(t=>t.key===saved.key)||visibleTasks()[0];
  await choose(task,saved);
 }
 for(const [selector,top] of Object.entries(saved.scroll)){const el=document.querySelector(selector);if(el)el.scrollTop=top}
}
async function choose(task,saved){
 expandedTurns=saved?.expandedKeys?new Set(saved.expandedKeys):null;
 const token=++loadId;conversation=saved?.conversation??(!!saved?.pickedTurn||!!saved?.runTab&&saved.runTab!=='request');inspectorOpen=saved?.inspectorOpen??conversation;sessionFilter=saved?.sessionFilter??'*';runTab=saved?.runTab||'request';current=task;turns=[];pickedGroup=saved?.pickedGroup||'';pickedTurn=saved?.pickedTurn||'';historyError='';checkError='';checkReport=null;loading=!!task;
 render();if(!task)return;
 const shown=detailMarks();
 const needCheck=mode==='work' && (phase===2||phase===3);
 const [history,check]=await Promise.allSettled([invoke('history',{key:task.key}),needCheck?invoke('latest_check',{key:task.key}):null]);
 if(token!==loadId)return;
 loading=false;if(history.status==='fulfilled')turns=history.value;else historyError=String(history.reason);
 if(check.status==='fulfilled')checkReport=check.value;else checkError=String(check.reason);
 if(!turns.some(t=>t.group===pickedGroup))pickedGroup='';
 if(!turns.some(t=>t.key===pickedTurn))pickedTurn='';
 // 開いたら、いちばん新しい会話の「作業の途中経過」（結果と次にすること）まで出す。依頼 → AIのアイコン と押さなくてよい
 if(!saved&&turns.length){const v=turns.at(-1);conversation=inspectorOpen=true;runTab='progress';pickedTurn=v.key;pickedGroup=v.group}
 const put=keepDetail(shown);drawDetail();
 if(!saved&&conversation)revealInMap(document.querySelector('#detail .conversation-record.selected'));
 put();
}
// 履歴が届くと詳細を描き直す（L10）。待つあいだに人が変えた所（開け閉めした折りたたみ・打っている欄・スクロールの位置）だけを、描いたあとに戻す。
// 人が触っていない所は戻さない（履歴が届いて開く「作業の途中経過」などは、そのまま開く）
function detailMarks(){
 const host=document.querySelector('#detail'),seen=new Map();if(!host)return null;
 const folds=[...host.querySelectorAll('details')].map(d=>{const n=seen.get(d.className)||0;seen.set(d.className,n+1);return [d.className+'#'+n,d]});
 return {folds,open:new Map(folds.map(([k,d])=>[k,d.open])),top:host.scrollTop};
}
function keepDetail(first){
 const now=detailMarks();if(!first||!now)return ()=>{};
 const changed=now.folds.filter(([k,d])=>first.open.has(k)&&first.open.get(k)!==d.open).map(([k,d])=>[k,d.open]);
 const a=document.activeElement,label=a?.getAttribute?.('aria-label');
 const typing=a&&label&&(a.tagName==='TEXTAREA'||a.tagName==='INPUT')&&a.closest('#detail')?{tag:a.tagName,label,value:a.value,start:a.selectionStart,end:a.selectionEnd}:null;
 const top=now.top!==first.top?now.top:null,token=loadId;
 return ()=>{
  const host=document.querySelector('#detail');if(!host)return;
  const folds=new Map(detailMarks().folds);
  for(const [k,v] of changed){const d=folds.get(k);if(d&&d.open!==v)d.open=v}
  // 戻している途中で人がスクロールしたら、そこでやめる（set は最後に自分で置いた位置）
  let set=-1;const scroll=()=>{if(top===null||token!==loadId||!host.isConnected||set>=0&&host.scrollTop!==set)return false;host.scrollTop=top;set=host.scrollTop;return set===top};
  scroll();
  if(!typing&&top===null)return;
  // 返信欄は、下書きを読み終えるまで打てない。打てるようになってから、文字・打つ位置を戻す。中身があとから出る所の高さも待つ
  let tries=0;const field=()=>[...host.querySelectorAll(typing.tag.toLowerCase())].find(e=>e.getAttribute('aria-label')===typing.label);
  (function again(){
   if(token!==loadId||!host.isConnected)return;
   let done=!typing;
   if(typing){
    const e=field();
    if(e&&!e.disabled){
     done=true;
     if(document.activeElement===document.body||document.activeElement===e){
      if(e.value!==typing.value){e.value=typing.value;e.dispatchEvent(new Event('input',{bubbles:true}))}
      e.focus({preventScroll:true});try{e.setSelectionRange(typing.start,typing.end)}catch{}
     }
    }
   }
   if(top!==null&&set!==top&&host.scrollTop===set)done=scroll()&&done;
   if(!done&&++tries<40)setTimeout(again,50);
  })();
 };
}
function reconcile(){const rows=visibleTasks();return choose(rows.find(t=>t.key===current?.key)||rows[0])}
// 読み直しで選ぶタスク。見ている間にほかの所で完了になっても、読んでいる詳細を閉じない（一覧からは外れる）
function keptTask(){const rows=visibleTasks();return rows.find(t=>t.key===current?.key)||stateFilter===OPEN&&space.tasks.find(t=>t.key===current?.key&&t.state===3)||rows[0]}
function setPhase(i,{save=true,state=OPEN}={}){if(save&&(mode!=='work'||phase!==i||stateFilter!==state||runFilter||query))remember();stateFilter=state;runFilter='';phase=i;mode='work';query='';reconcile()}
function graphButton(name,role,action,active=false){
  const b=btn(name,action,role,'node'+(active?' selected':''));
  b.title=name;return b;
}
function followTask(target){
 remember();stateFilter=filterFor(target);runFilter='';query='';if(project)project=target.project;
 const fits=i=>matchesPhase(i,target.named,target.linked,target.state,+target.improvement);
 if(mode!=='work'||!fits(phase)){
  const eligible=[target.named,1,2,3,0].find(i=>i>=0&&fits(i));mode='work';phase=eligible??Math.max(0,target.named);
 }
 choose(target);
}
function showPhase(reader,t){
 const intro=doc('section','phase-brief'),bar=doc('div','bar');
 const title=['計画の受入条件','実行状況','チェック結果','改善の根拠'][phase];
 bar.append(doc('h3','',title),doc('small','muted',progressStates[progressState(t)]||''));intro.append(bar);
 if(phase===0)intro.append(doc('p','prose',t.condition||'受入条件は未設定です。'));
 if(phase===1)intro.append(doc('p','',t.agent+'　·　'+(loading?'履歴を読み込み中':historyError?'履歴を確認できません':turns.length?outcome(turns.at(-1)):'依頼前')));
 if(phase>=2){
  const report=checkReport;
  if(report){intro.append(doc('small','muted','直近のチェック　'+report.agent));
   if(report.has_error)intro.append(doc('strong','','チェック中にエラーが発生しました'));
   if(report.body)intro.append(markdown(report.body,t.key,null,invoke));else intro.append(doc('p','','結果はまだ届いていません。'));
   const source=turns.find(v=>v.key===report.source);
   if(source)intro.append(btn('チェック対象の依頼を読む',()=>{conversation=true;runTab='request';pickedTurn=source.key;pickedGroup=source.group;drawDetail();document.querySelector('.request-title')?.scrollIntoView({block:'start'})},'document'));
  }else intro.append(doc('p','muted',loading?'読み込み中…':checkError||'このタスクのチェック記録はありません。'));
  if(t.condition)intro.append(doc('h4','','受入条件'),doc('p','prose',t.condition));
 }
 reader.append(intro);
 if(phase===3){
  const next=space.links.flatMap(l=>l.source===t.key&&l.direction==='next'?[l.target]:l.target===t.key&&l.direction==='prev'?[l.source]:[]);
  const unique=[...new Set(next)].map(k=>space.tasks.find(v=>v.key===k)).filter(Boolean);
  const section=doc('section','next-work');section.append(doc('h3','','次フェーズへの引き継ぎ'));
  for(const dest of unique)section.append(btn(taskName(dest),()=>followTask(dest),'next'));
  if(!unique.length)section.append(doc('p','muted','関連付けたタスクはありません。'));
  section.append(toolButton('関連付け・編集','task-'+t.key+'-Act-next','link'));reader.append(section);
 }
}
function returnToRequests(){
 expandedTurns=null;conversation=false;inspectorOpen=false;runTab='request';drawDetail();
 const parent=document.querySelector('#detail .request-group[aria-pressed="true"]');
 if(parent){parent.focus({preventScroll:true});parent.scrollIntoView({block:'nearest',inline:'nearest'})}
}
// 選んだ会話（または工程）を、送らなくても見える所へ出す。会話の並びの枠と詳細のカードの両方を、要る分だけ送る。
// 背の高い記録でも上端（番号）は隠さない。窓が低いと、最新の番号がカードの下に隠れていた（2026-12-16）。
function revealInMap(target){
 for(let box=target?.parentElement;box;box=box.parentElement){
  if(/auto|scroll/.test(getComputedStyle(box).overflowY)&&box.scrollHeight>box.clientHeight){
   const bounds=box.getBoundingClientRect(),rect=target.getBoundingClientRect();
   if(rect.bottom>bounds.bottom)box.scrollTop+=Math.min(rect.bottom-bounds.bottom+8,rect.top-bounds.top-8);
   else if(rect.top<bounds.top)box.scrollTop+=rect.top-bounds.top-8;
  }
  if(box.classList.contains('diagram'))break;
 }
}
function requestMap(task,turn,phaseIndex,groups){
 const map=doc('div','request-map');
 const active=groups.get(turn?.group)||[];
 const groupTitle=items=>turnTitle((items.find(v=>v.key===items[0].group)||items[0]).request);
 function selectTurn(v,tab,inspect=true){
  const offset=inspect&&conversation?map.querySelector(".self").scrollTop:0;inspectorOpen=inspect;
  if(!conversation)expandedTurns=new Set();
  expandedTurns?.add(v.key);
  pickedTurn=v.key;pickedGroup=v.group;runTab=tab;conversation=true;drawDetail();
  const lane=document.querySelector('.request-map .self');if(lane){
   // 新しい会話を上に並べるので、開いたときは先頭（最新）を見せる。
   lane.scrollTop=offset;
   if(!inspect)revealInMap(lane.querySelector('.conversation-record.selected'));
  }
 }
 for(const [direction,i] of [['prev',(phaseIndex+3)%4],['self',phaseIndex],['next',(phaseIndex+1)%4]]){
  const lane=doc('section','phase-lane '+direction);
  lane.append(doc('h3','',phases[i]||'フェーズ未設定'));map.append(lane);
  if(direction==='self'){
   if(!turn){lane.append(doc('p','muted',loading?'履歴を読み込み中…':historyError||'依頼履歴はありません'));continue}
   const list=doc('div','request-level');lane.append(list);
   if(!conversation){
    list.classList.add('branch-tree');
    const rootNode=doc('div','tree-origin');rootNode.append(icon('tasks'),doc('strong','',taskName(task)));list.append(rootNode);
    for(const items of [...groups.values()].sort((a,b)=>b.at(-1).stamp.localeCompare(a.at(-1).stamp))){
     const root=items.find(v=>v.key===items[0].group)||items[0],title=groupTitle(items);
     const b=btn(title,()=>selectTurn(items.at(-1),'request',false),null,'request-group',true);b.append(icon('person'),doc('span','node-name',title));
     const count=doc('small','',items.length+'会話　›');b.append(count);
     b.setAttribute('aria-pressed',String(root.group===turn.group));list.append(b);
    }
   }else{
    list.classList.add('time-tree');
    const origin=btn('依頼一覧に戻る',returnToRequests,'back','tree-origin parent-navigation',true);
    origin.append(doc('span','','依頼一覧'),doc('span','separator','›'),doc('strong','',groupTitle(active)));
    list.append(origin);
    map.addEventListener('keydown',event=>{
     if(event.key==='Escape'&&!event.isComposing){event.preventDefault();returnToRequests()}
    });
    const legend=doc('div','flow-legend');for(const label of ['依頼','AIの処理','成果'])legend.append(doc('span','',label));list.append(legend);
    const sessions=[...new Set(active.map(v=>v.session).filter(Boolean))];
    expandedTurns??=new Set([turn.key]);
    // 新しい会話から並べる（古い順だと最新を見るたびに下まで送る必要があった。2026-12-16 利用者の依頼）。番号は時系列のまま。
    active.map((v,index)=>[v,index]).reverse().forEach(([v,index])=>{
     const record=doc('div','conversation-record'+(v.key===turn.key?' selected':''));
     record.dataset.run=v.key;
     const meta=doc('small','',startTime(v.stamp)+(v.session?'　S'+(1+sessions.indexOf(v.session)):''));
     meta.title=v.session||'セッションID未記録';
     // 何の会話かを題で見せる。閉じている会話には、題が短くても（「go」など）見分けられるように、結果の1行も添える（2026-12-23 利用者の依頼）
     const caption=turnTitle(v.request),output=outputInfo(v),result=output.summary||output.caption;
     const title=btn('会話 '+(index+1)+'　'+caption,()=>selectTurn(v,'request'),null,'turn-title',true);title.textContent=caption;title.title=v.request.trim().slice(0,400)||caption;
     const gist=doc('small','turn-result','→ '+result);gist.title=result;
     const facts=doc('div','turn-facts');facts.append(meta,gist);
     const row=doc('div','phase-flow');row.id='turn-steps-'+index;
     const toggle=btn(String(index+1),()=>{
      if(expandedTurns.has(v.key))expandedTurns.delete(v.key);else expandedTurns.add(v.key);
      updateToggle();
     },null,'turn-number');
     function updateToggle(){
      row.hidden=!expandedTurns.has(v.key);
      toggle.setAttribute('aria-expanded',String(!row.hidden));
      toggle.title='会話 '+(index+1)+' を'+(row.hidden?'展開':'折りたたむ');
      toggle.setAttribute('aria-label',toggle.title);
     }
     toggle.setAttribute('aria-controls',row.id);updateToggle();record.append(toggle,title,facts,row);list.append(record);
     function node(tab,label,glyph){
      const b=btn(label,()=>selectTurn(v,tab),null,'phase-node',true),dot=doc('span','phase-dot');
      dot.append(icon(glyph));b.append(dot,doc('span','phase-caption',label));
      b.setAttribute('aria-pressed',String(v.key===turn.key&&(runTab===tab||(tab==='answer'&&runTab==='quality'))));row.append(b);
     }
     node('request',caption,'person');node('progress',v.work_note?listCaption(v.work_note):'作業記録','agent');
     node('answer',output.caption,output.glyph);row.lastChild.classList.add('output-node');
    });
   }
   continue;
  }
  if(phaseIndex<0){lane.hidden=true;continue}
  const links=space.links.filter(l=>(l.source===task.key&&l.direction===direction)||(l.target===task.key&&l.direction!==direction));
  for(const l of links){
   const target=space.tasks.find(t=>t.key===(l.source===task.key?l.target:l.source));
   if(target)lane.append(btn(taskName(target),()=>followTask(target),'tasks','lane-link'));
   else if(l.label)lane.append(doc('span','lane-link',l.label));
  }
  if(!task.key.startsWith('old-')){
   const label=phases[i]+'タスクを関連付け';
   const b=btn('関連付け',()=>openTool('task-'+task.key+'-'+phaseId[phaseIndex]+'-'+direction),'link','map-link');
   b.title=label;b.setAttribute('aria-label',label);lane.append(b);
  }
 }
 const pan=doc('div','phase-pan');pan.append(map);return pan;
}
const runDate=new Intl.DateTimeFormat('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
function startTime(stamp){
 const m=/^(\d{18,20})-\d+$/.exec(stamp);if(!m)return '開始時刻未記録';
 return runDate.format(new Date(Number(BigInt(m[1])/1000000n)));
}
function reportLines(value){
 // コードの囲み（@ai の写しなど）と引用は、要約に使わない
 return value.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm,'').split(/\r?\n/).map(v=>v.trim()).filter(v=>v&&!/^(?:#|\||```|>|固定ID[： :])/.test(v)).map(v=>v.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*|`/g,'').replace(/^[-*]\s+/,'')).flatMap(v=>v.match(/[^。！？]+[。！？]?/g)||[]).map(v=>v.trim()).filter(Boolean);
}
function outputInfo(turn){
 if(!turn)return {caption:loading?'読み込み中':historyError?'履歴の読み込みエラー':'依頼前',glyph:'pending'};
 if(turn.failed||outcome(turn)==='AIの利用上限で中断')return {caption:turn.failed?'実行エラー':'利用上限で中断',glyph:'error'};
 const files=[...new Set(turn.outputs||[])];
 const summary=reportLines(turn.result_note)[0]||headline(turn.reply)||reportLines(turn.reply)[0];
 const caption=files.length?files[0].split(/[\\/]/).pop()+(files.length>1?' ほか'+(files.length-1)+'件':''):summary||(turn.reply?'回答本文':'AI の回答待ち');
 return {files,summary,caption,glyph:files.length?'document':turn.reply||summary?'reply':'pending'};
}
function rowSummary(turn){
 const lines=reportLines(turn.reply);
 const action=reportLines(turn.work_note)[0]||(!turn.failed&&lines.find(v=>/(照会|集計|検索|照合|更新|整理|修正|実装|確認|作成|検証|調査)(しました|した)[。！]?$/.test(v)));
 const result=turn.failed?'エラー · '+(lines[0]||'原因の記録なし'):outcome(turn)==='AIの利用上限で中断'?'利用上限で中断':lines[0]||reportLines(turn.result_note)[0]||(turn.reply?'回答本文を表示':'AI の回答待ち');
 return [action||'具体的な作業の記録なし',result];
}
const paneRatios={stack:50,side:50};
// 境界を人が動かした向き。動かしたあとは、次にすることの候補に合わせて自動で広げない（人の決めた高さを残す）
const paneSized={stack:false,side:false};
function paneDivider(body,reader,layout){
 const vertical=layout==='side',bar=doc('div','pane-divider');
 bar.tabIndex=0;bar.setAttribute('role','separator');
 bar.setAttribute('aria-label','関連図と詳細の境界');
 bar.setAttribute('aria-orientation',vertical?'vertical':'horizontal');
 bar.setAttribute('aria-controls','task-diagram task-inspector');
 bar.setAttribute('aria-valuemin','10');bar.setAttribute('aria-valuemax','90');
 bar.title='ドラッグで幅・高さを調整（ダブルクリックで等分）';
 // auto：候補に合わせて広げたとき。覚えている割合（次のタスクの初めの高さ）は変えない
 function resize(value,auto=false){
  const percent=Math.max(10,Math.min(90,value));
  shown=percent;if(!auto)paneRatios[layout]=percent;
  body.style.setProperty('--diagram-size',percent+'fr');
  body.style.setProperty('--reader-size',(100-percent)+'fr');
  bar.setAttribute('aria-valuenow',String(Math.round(percent)));
 }
 let shown=paneRatios[layout]; // 今の割合（自動で合わせたときは覚えている割合と違う）
 resize(shown);
 let pointer=null,offset=0;
 bar.addEventListener('pointerdown',e=>{
  if(e.button!==0||pointer!==null)return;
  reader.open=true;inspectorOpen=true;paneSized[layout]=true;
  const rect=bar.getBoundingClientRect();
  offset=vertical?rect.width/2:rect.height/2;
  pointer=e.pointerId;
  const events=new AbortController(), options={capture:true,signal:events.signal};
  function finish(){events.abort();pointer=null}
  window.addEventListener('pointermove',move=>{
   if(move.pointerId!==pointer)return;
   const bounds=body.getBoundingClientRect(),span=(vertical?bounds.width:bounds.height)-offset*2;
   if(span>0)resize(((vertical?move.clientX-bounds.left:move.clientY-bounds.top)-offset)*100/span);
  },options);
  for(const name of ['pointerup','pointercancel'])window.addEventListener(name,end=>{if(end.pointerId===pointer)finish()},options);
  window.addEventListener('blur',finish,{signal:events.signal});
  bar.focus({preventScroll:true});e.preventDefault();
  if(bar.hasPointerCapture(e.pointerId)===false){try{bar.setPointerCapture(e.pointerId)}catch{}}
 });
 bar.ondblclick=()=>{reader.open=true;paneSized[layout]=true;resize(50)};
 bar.onkeydown=e=>{
  const delta=e.key===(vertical?'ArrowLeft':'ArrowUp')?-5:e.key===(vertical?'ArrowRight':'ArrowDown')?5:0;
  if(!delta&&e.key!=='Home')return;
  e.preventDefault();reader.open=true;paneSized[layout]=true;resize(delta?shown+delta:50);
 };
 // 次にすることの候補が詳細の欄からはみ出すとき、候補を全部見せる（2026-12-16）。
 // 1. 上下に分けた表示：詳細の側を広げる。関連図は 25% までしか縮めない。境界を人が動かしたあとは広げない
 // 2. それでも下が切れるとき：詳細の欄を、候補の最後の行が見えるところまでスクロールする（候補の先頭は欄の上に残す）
 bar.fit=list=>{
  if(!list?.isConnected||!reader.open)return;
  const top=()=>reader.getBoundingClientRect().top+reader.clientTop;
  if(layout==='stack'&&!paneSized.stack){
   const pad=parseFloat(getComputedStyle(reader).paddingBottom)||0;
   const needed=list.getBoundingClientRect().bottom-top()+reader.scrollTop+pad+6;
   const span=body.getBoundingClientRect().height-bar.getBoundingClientRect().height;
   if(needed>reader.clientHeight+1&&span>0)resize(Math.max(25,Math.min(paneRatios.stack,(span-needed)*100/span)),true);
  }
  const r=list.getBoundingClientRect(),over=r.bottom+8-(top()+reader.clientHeight);
  if(over<=0)return;
  let move=Math.max(0,Math.min(over,r.top-top()-8));
  // 3. 開いている中身のボタンが見えるなら、見出しの行（だれの番かの札）は隠さない（2026-12-23）
  const head=list.previousElementSibling,card=list.querySelector('.choice-card');
  if(head&&card){const keep=Math.max(0,head.getBoundingClientRect().top-top()-8);if(card.getBoundingClientRect().bottom+4-keep<=top()+reader.clientHeight)move=Math.min(move,keep)}
  reader.scrollTop+=move;
 };
 return bar;
}
function drawDetail(){

 const host=document.querySelector('#detail');if(!host)return;const crumbs=host.querySelector('.crumbs');host.replaceChildren();if(crumbs)host.append(crumbs);
 if(!current){emptyResults(host);return}
 // 名前・期限・完了条件・ピンは、見出しでその場で直す（task-edit.js）
 const t=current,head=doc('div','heading');
 const facts=editHead({t,doc,btn,invoke,taskName,old:t.key.startsWith('old-'),oldNote:oldTaskNote,redraw:drawDetail,
  saved:async(text,what)=>{await refresh();msg(text);document.querySelector('#detail [data-edit="'+what+'"]')?.focus({preventScroll:true})},
  failed:async text=>{await refresh();msg(text)}});
 head.append(facts.title);
 const actions=doc('div','actions');
 // 状態はその場で選ぶ（確かめの画面は出さない）。削除は […] の中
 const pick=selector('タスクの状態',states.map((v,i)=>[String(i),v]),String(t.state),v=>changeState(t,Number(v)));pick.classList.add('state-pick');
 const more=btn('その他の操作',()=>taskMenu(t,more,undefined,undefined,false),'more','',true);more.setAttribute('aria-haspopup','menu');
 if(t.key.startsWith('old-')){pick.disabled=more.disabled=true;pick.title=oldTaskNote}
 actions.append(pick,more);
 const expand=btn(detailFocus?'一覧に戻る':'詳細を広げる',()=>{detailFocus=!detailFocus;render()},detailFocus?'back':'paneLeft');
 expand.setAttribute('aria-pressed',String(detailFocus));actions.append(expand);
 const files=btn('関連モジュール',()=>showModules(t),'document');expand.replaceChildren(icon(detailFocus?'back':'paneLeft'));actions.append(files);head.append(actions,facts.facts);host.append(head);focusEdit(head);
 const body=doc('div','details '+orientation),diagram=doc('section','card diagram'),reader=doc('details','card reader inspector');
 reader.open=inspectorOpen;reader.ontoggle=()=>{if(reader.isConnected)inspectorOpen=reader.open};
 const disclosure=doc('summary','inspector-title');disclosure.append(icon('document'),doc('strong','',({request:'依頼本文',progress:'作業の途中経過',quality:'成果の確認',answer:'この依頼の結果'})[runTab]));reader.append(disclosure);
 diagram.id='task-diagram';reader.id='task-inspector';
 const divider=paneDivider(body,reader,orientation);
 body.append(diagram,divider,reader);host.append(body);
 const groups=new Map();
 for(const v of turns){if(!groups.has(v.group))groups.set(v.group,[]);groups.get(v.group).push(v)}
 const selected=turns.find(v=>v.key===pickedTurn)||groups.get(pickedGroup)?.[0]||turns.at(-1);
 const members=groups.get(selected?.group)||[];
 const turn=conversation?selected:members.find(v=>v.key===selected.group)||members[0];
 const phaseIndex=phase>=0?phase:t.named>=0?t.named:phases.findIndex((_,i)=>matchesPhase(i,t.named,t.linked,t.state,+t.improvement));
 const mapHead=doc('div','bar map-title');mapHead.append(doc('h3','',conversation?'会話履歴　'+members.length+'件':'依頼の関連図　'+groups.size+'件'));
 if(conversation&&turn){
  const tabs=['request','progress','answer'];
  const labels=['依頼','AIの処理','成果'];
  const index=members.indexOf(turn)*tabs.length+tabs.indexOf(runTab==='quality'?'answer':runTab);
  const nav=doc('nav','step-nav');nav.setAttribute('aria-label','会話の前後移動');
  function arrow(delta,label){
   const destination=index+delta,tab=destination%tabs.length;
   const target=members[Math.floor(destination/tabs.length)];
   const b=btn(label,()=>{
    expandedTurns?.add(target.key);pickedTurn=target.key;pickedGroup=target.group;runTab=tabs[tab];inspectorOpen=true;drawDetail();
    revealInMap(host.querySelector('.request-map .self .phase-node[aria-pressed=true]'));
    const controls=host.querySelector('.step-nav');
    (controls.querySelector('[aria-label="'+label+'"]:enabled')||controls.querySelector('button:enabled'))?.focus({preventScroll:true});
   },delta<0?'back':'next');
   b.disabled=!target;if(target)b.title='会話 '+(Math.floor(destination/tabs.length)+1)+' · '+labels[tab];
   return b;
  }
  nav.append(arrow(-1,'前へ'),doc('small','','会話 '+(members.indexOf(turn)+1)+' / '+members.length+' · '+labels[index%tabs.length]),arrow(1,'次へ'));mapHead.append(nav);
 }
 if(conversation)mapHead.append(btn('依頼一覧へ',returnToRequests,'back'));
 diagram.append(mapHead,requestMap(t,turn,phaseIndex,groups));
 if(conversation&&turn){
  const edit=doc('details','map-fold grouping');edit.append(doc('summary','','この会話の所属を変更'));
  const options=[...groups].filter(([id])=>id!==turn.group).map(([id,items])=>[id,turnTitle((items.find(v=>v.key===id)||items[0]).request)+' · '+startTime(items[0].stamp)]);
  if(members.length>1)options.unshift(['new','独立した依頼にする']);
  if(options.length){
   const dest=selector('移動先の依頼',options,options[0][0],()=>{});
   const move=btn('移動',async()=>{
    move.disabled=true;
    try{
     const group=await invoke('move_conversation',{key:t.key,run:turn.key,target:dest.value});
     if(current?.key===t.key)await choose(t,{pickedTurn:turn.key,pickedGroup:group,conversation:true,runTab:'request'});
    }catch(error){msg(String(error));move.disabled=false}
   },'next');edit.append(dest,move);diagram.append(edit);
  }
 }
 const children=space.tasks.filter(v=>v.parent===t.key),parent=space.tasks.find(v=>v.key===t.parent);
 if(parent||children.length){
  const tree=doc('details','map-fold');tree.append(doc('summary','',children.length?'子タスク　'+children.length+'件':'親タスク'));
  if(parent)tree.append(btn('親 · '+taskName(parent),()=>followTask(parent),'tasks'));
  for(const child of children)tree.append(btn(taskName(child),()=>followTask(child),'tasks'));
  diagram.append(tree);
 }
 const bound=aiLinks[t.key]||[];
 if(bound.length||aiLinksError){
  const fold=doc('details','map-fold ai-links');fold.append(doc('summary','','@ai のスレッド　'+bound.length+'件'));
  if(aiLinksError)fold.append(doc('p','ai-error',aiLinksError));
  for(const l of bound){
   const row=doc('div','ai-link');
   row.append(btn((!l.placeLabel?'# '+l.place:l.placeLabel.startsWith('#')?l.placeLabel:'# '+l.placeLabel)+'　'+(l.title||'（題なし）'),()=>openAiThread(l.thread),'ai'),
    btn('ブラウザで開く',()=>invoke('open_ai',{target:'thread',place:l.place,thread:l.thread}).then(()=>msg('ブラウザでスレッドを開きました'),e=>msg(String(e),true)),'external'),
    btn('結びを外す',async()=>{try{aiLinks=await invoke('ai_unlink',{task:t.key,thread:l.thread});aiLinksError='';drawDetail()}catch(e){msg(String(e),true)}},'close'));
   fold.append(row);
  }
  diagram.append(fold);
 }
 // @ai に新しいスレッドで依頼して、そのスレッドをこのタスクに結ぶ（結べるのは番号のあるタスクだけ）。
 if(/^[0-9a-f]{32}$/.test(t.key))diagram.append(askFold({task:t,title:taskName(t),doc,btn,selector,invoke,msg,onSent:async(sent,memo,pics=[])=>{if(sent.links){aiLinks=sent.links;aiLinksError=''}if(memo||pics.length)await clearReplyText(t.key,memo,pics).catch(()=>{});drawDetail()}}));
 if(!t.key.startsWith('old-'))diagram.append(materialsFold({task:t,doc,btn,invoke,markdown,projName,taskName}));
 const old=t.key.startsWith('old-'),newest=turns.at(-1);
 const panel=runPanel({task:t,turn,summary:turn?rowSummary(turn):[],when:turn?startTime(turn.stamp):'',tab:runTab,invoke,doc,btn,onTab:tab=>{runTab=tab;drawDetail()},
  latest:!turn||turn.key===newest?.key,done:t.state===3,glance:()=>glances.get(t.key),
  onLatest:()=>{expandedTurns?.add(newest.key);pickedTurn=newest.key;pickedGroup=newest.group;conversation=true;inspectorOpen=true;runTab='progress';drawDetail()},
  onWrite:old?null:()=>{const box=host.querySelector('.composer textarea');if(box){box.scrollIntoView({block:'center'});box.focus({preventScroll:true})}},
  onChoose:old?null:async text=>await host.querySelector('.composer')?.useChoice(text)||(msg('返信を送っているところなので、候補を入れられません'),false),
  onSend:old?null:async()=>await host.querySelector('.composer')?.send()||(msg('今は送れません（送信中か、返信の欄が空です）'),false),
  onDone:old?null:()=>changeState(t,3),onShown:list=>requestAnimationFrame(()=>{
   divider.fit(list);
   // 候補に合わせて関連図の側を縮めたあとも、選んだ会話の番号を見える所に残す（見えていれば動かさない）
   revealInMap(host.querySelector('.request-map .conversation-record.selected'));
  }),
  onReply:note=>{
   runTab='request';drawDetail();const box=host.querySelector('.composer');if(box)box.appendReviewNote(note);
 }});
 if(runTab==='quality'||runTab==='progress')reader.append(panel);
 else if(runTab==='answer'){
  const output=outputInfo(turn);
  reader.append(doc('h3','','この依頼の結果'));
  if(turn)reader.append(doc('small','muted','実行開始　'+startTime(turn.stamp)),doc('p','result-request','依頼　'+turnTitle(turn.request)));
  if(output.files?.length){
   const list=doc('ul','output-files');
   for(const file of output.files){const item=doc('li');item.append(icon('document'),doc('span','',file));list.append(item)}
   reader.append(doc('h4','','AIが報告した成果物'),list);
  }
  if(output.summary)reader.append(doc('p','output-summary',turn.result_note.trim()||output.summary));
  else if(!turn?.reply||output.glyph==='error')reader.append(doc('p','',output.caption));
  if(turn?.reply){
   const full=doc('details','full-answer');full.open=true;
   full.append(doc('summary','','回答全文'),markdown(turn.reply,t.key,turn.key,invoke));reader.append(full);
  }
  if(turn&&output.glyph!=='pending'&&output.glyph!=='error')reader.append(btn('成果をチェックする',()=>{runTab='quality';drawDetail()},'check'));

 }else{
  reader.append(doc('h3','request-title','依頼本文'),markdown(turn?.request||t.note||taskName(t),t.key,turn?.key,invoke));
  if(mode==='work'&&phase>=0){
   const more=doc('details','phase-extra');more.append(doc('summary','',phases[phase]+'のタスク情報'));showPhase(more,t);reader.append(more);
  }
  reader.append(panel);
 }
 if(!t.key.startsWith('old-')){
  // 「再送」は、いちばん新しい依頼が止まった・失敗した・利用上限で中断したときだけ（回答が届いた依頼は二重に動かさない）
  const last=()=>{
   if(!newest)return {reason:loading?'履歴を読み込んでいます':historyError?'履歴を確認できません':'送った依頼がありません'};
   const g=glances.get(t.key),kind=g?.run===newest.key?g.kind:newest.failed?'error':newest.reply?'answered':'';
   const reason=['error','limit','stopped'].includes(kind)?'':kind==='answered'?'直前の依頼には回答が届いています':kind==='running'?'AI が依頼を実行中です':kind==='approval'?'AI がコマンドの承認を待っています':'直前の依頼の様子を確かめています';
   return {run:newest.key,request:newest.request,reason};
  };
  const box=composer(t,invoke,async()=>{await refresh();msg('返信を受け付けました')},/^[0-9a-f]{32}$/.test(t.key)?(name,text,images)=>{askFor(t.key,taskName(t),name,text,images);drawDetail();document.querySelector('#detail .ai-ask')?.scrollIntoView({block:'center'})}:null,last);
  if(turn&&turn.key!==turns.at(-1)?.key)box.querySelector('h3').textContent='進行中の依頼に返信';
  box.querySelector('label').prepend(icon('document'));box.querySelector('.primary').prepend(icon('reply'));box.querySelector('.resend').prepend(icon('retry'));host.append(box);
 }

}
let records=[], kpiIssue='';
function phaseBar(tasks){
 const nav=doc('nav','cycle');nav.setAttribute('aria-label','PDCAサイクル');
 if(mode==='work')nav.append(btn('全タスク',()=>setPhase(-1,{state:ALL}),'tasks',phase<0&&stateFilter===ALL&&!query?'active':''));
 phases.forEach((label,i)=>{
  const count=tasks.filter(t=>t.state!==3&&matchesPhase(i,t.named,t.linked,t.state,+t.improvement)).length;
  const b=btn(label,()=>setPhase(i),null,mode==='work'&&phase===i?'active':'');
  b.prepend(doc('b','letter','PDCA'[i]));b.append(doc('small','',count+'件'));
  if(mode==='overview'){b.classList.add('phase-card');b.prepend(icon(['plan','execute','check','improve'][i]))}nav.append(b);
  nav.append(doc('span','cycleArrow',i===3?'↺':'→'));
 });return nav;
}
function metrics(values){
 const row=doc('dl','metrics');
 for(const [label,value] of values){const item=doc('div');item.append(doc('dt','',label),doc('dd','',value));row.append(item)}
 return row;
}
const rate=(done,total)=>total?(100*done/total).toFixed(1)+'%':'—';
function selector(label,entries,selected,change){
 const select=doc('select');select.setAttribute('aria-label',label);
 for(const [id,name] of entries){const option=doc('option','',name);option.value=id;select.append(option)}
 select.value=selected;select.onchange=()=>change(select.value);return select;
}
let sharedScope='';
// ホームに出した仕事を開く前に保存データを読み直す。表示のあとで状態が変わっていたら、古い対象を開かずにホームを新しくする。
async function homeTask(task,tab){
 try{space=await invoke('workspace')}catch(e){msg(String(e),true);return}
 const now=space.tasks.find(t=>t.key===task.key);
 if(!now||now.state!==task.state){reasons.delete(task.key);render();msg('タスクが更新されていたので、ホームを新しくしました');return}
 remember();mode='work';stateFilter=now.state===2?2:filterFor(now);runFilter='';phase=-1;query='';choose(now,{runTab:tab});
}
function statusChart(tasks){
 const chart=doc('section','card status-chart');const counts=progressStates.map((_,i)=>tasks.filter(t=>progressState(t)===i).length);
 const bar=doc('div','bar');bar.append(doc('h3','','タスクの進捗'),doc('small','muted',tasks.length+'件'));chart.append(bar);
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 100 8');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
 let x=0;
 counts.forEach((count,i)=>{if(!count)return;const width=100*count/tasks.length;const segment=document.createElementNS(svg.namespaceURI,'rect');segment.setAttribute('x',x);segment.setAttribute('y',0);segment.setAttribute('width',width);segment.setAttribute('height',8);segment.setAttribute('class','state-'+i);svg.append(segment);x+=width});
 chart.append(svg);const legend=doc('ul','state-key');progressStates.forEach((name,i)=>{const item=doc('li');item.append(doc('i','state-'+i),doc('span','',name),doc('b','',String(counts[i])));legend.append(item)});chart.append(legend,doc('small','muted','完了率　'+rate(counts[3],tasks.length)));return chart;
}
function sharedChart(row){
 const chart=doc('section','shared-chart'),bar=doc('div','bar');
 bar.append(doc('strong','','完了率　'+rate(row.Done,row.Total)),doc('small','muted',row.Total+'件'));chart.append(bar);
 const table=doc('table');table.setAttribute('aria-label','共有進捗の内訳');
 for(const [name,value,tone] of [['課題あり',row.Issue,'issue'],['確認待ち',row.Waiting,'2'],['作業中',row.Active,'1'],['完了',row.Done,'3']]){
  const tr=doc('tr'),th=doc('th','',name),track=doc('td'),meter=doc('progress','state-'+tone);meter.max=Math.max(1,row.Total);meter.value=value;meter.setAttribute('aria-label',name);
  track.append(meter);tr.append(th,track,doc('td','number',value+'件'));table.append(tr);
 }
 chart.append(table);return chart;
}
function kpiTrend(scope){
 const points=[];
 for(const record of [...records].reverse()){
  const row=scope?record.Projects.find(v=>v.Key===scope)?.Value:record.All;
  if(row?.Total>0&&Number.isFinite(row.Done))points.push([record.time,row.Done/row.Total]);
 }
 if(points.length<2||points.at(-1)[0]===points[0][0])return null;
 const date=t=>new Date(t).toLocaleDateString('ja-JP');
 const chart=doc('figure','kpi-trend'),svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 320 50');svg.setAttribute('preserveAspectRatio','none');
 const label='完了率の推移　'+date(points[0][0])+' ～ '+date(points.at(-1)[0]);
 svg.setAttribute('role','img');svg.setAttribute('aria-label',label+'　'+points.map(p=>Math.round(p[1]*100)+'%').join('、'));
 const line=document.createElementNS(svg.namespaceURI,'polyline');
 line.setAttribute('points',points.map(([t,v])=>[2+316*(t-points[0][0])/(points.at(-1)[0]-points[0][0]),47-44*v].join(',')).join(' '));
 svg.append(line);chart.append(doc('figcaption','',label),svg);return chart;
}
function nextWork(tasks){
 const box=doc('section','next-action');box.append(doc('h3','','次にすること'));
 function show(task,reason,label,action){
  const title=doc('h2','',task?taskName(task):reason);
  box.replaceChildren(doc('h3','','次にすること'),title);
  if(task)box.append(doc('p','muted',projName(task.project)+'　·　'+reason));
  box.append(btn(label,action,'next','primary'));
 }
 const rank=(a,b)=>Number(b.pinned)-Number(a.pinned)||(a.due||'9999').localeCompare(b.due||'9999');
 // コマンドの承認待ちは、答えるまで AI の作業が進まないので、確認待ちより先に出す（Issue #29）
 const asking=tasks.filter(t=>glances.get(t.key)?.kind==='approval').sort(rank);
 if(asking.length){show(asking[0],'コマンドの承認待ち','承認の内容を確認',()=>homeTask(asking[0],'progress'));return box}
 const pending=tasks.filter(t=>t.state===2).sort(rank);
 const review=pending.find(t=>reasons.get(t.key)==='回答を確認')||pending[0];
 if(review){
  const reason=reasons.get(review.key)||'依頼を確認';
  const ready=reason==='回答を確認';
  show(review,reason,ready?'成果と受入条件を確認':reason.includes('中断')||reason.includes('エラー')?'中断の内容を確認':'依頼を読む',()=>homeTask(review,ready?'quality':'request'));
  return box;
 }
 const monday=new Date();monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
 const date=[monday.getFullYear(),String(monday.getMonth()+1).padStart(2,'0'),String(monday.getDate()).padStart(2,'0')].join('-');
 const active=tasks.filter(t=>t.state===1).sort(rank);
 const candidates=tasks.filter(t=>t.state===0).sort(rank);
 const fallback=()=>{
  if(active.length)show(active[0],'作業中','途中経過を確認',()=>homeTask(active[0],'progress'));
  else if(candidates.length)show(candidates[0],'未着手','依頼内容を確認',()=>homeTask(candidates[0],'request'));
  else if(tasks.length)show(null,'完了したタスクの成果を振り返る','タスク一覧を開く',()=>setPhase(-1,{state:3}));
  else show(null,'最初のタスクを登録する','タスクを登録',()=>openTool('work'));
 };
 fallback();
 invoke('week_plan',{project,monday:date}).then(raw=>{
  if(!raw||!box.isConnected)return;
  const plan=new DOMParser().parseFromString(raw,'application/xml');
  const planned=Array.from(plan.querySelectorAll('plan > step'),el=>tasks.find(t=>t.key===el.getAttribute('key')&&t.state!==3)).find(Boolean);
  if(planned)show(planned,'今週の計画で次の未完了タスク','進行を開く',()=>homeTask(planned,'request'));
 }).catch(()=>{});
 return box;
}
function overview(){
 const view=doc('main','overview');const top=doc('div','bar');top.append(doc('h2','','作業ホーム'),selector('作業プロジェクト',[['','全プロジェクト'],...space.projects.map(p=>[p,projName(p)])],project,p=>{project=p;render()}));view.append(top,buildLine({doc,invoke}));
 const notice=btn('@ai',()=>openTool('ai'),'ai','ai-notice');notice.replaceChildren(icon('ai'),doc('span',''));notice.hidden=true;view.append(notice);
 const tasks=space.tasks.filter(t=>!project||t.project===project);
 const dashboard=doc('div','cycle-dashboard');view.append(dashboard);
 const cycle=doc('section','home-cycle');const cycleHead=doc('div','bar');cycleHead.append(doc('h3','','PDCAサイクル'),toolButton('週の計画','plan','plan'));cycle.append(cycleHead,phaseBar(tasks));dashboard.append(nextWork(tasks),cycle);
 // 確認待ちには、コマンドの承認待ち（状態は作業中のことが多い）も含めて先に出す。押すと、そのタスクの途中経過（承認に答える所）が開く
 const asking=tasks.filter(t=>glances.get(t.key)?.kind==='approval'),pending=tasks.filter(t=>t.state===2&&!asking.includes(t));
 const queue=doc('section','card home-queue'),queueHead=doc('div','bar');
 const review=btn('確認待ち '+pending.length+'件を開く',()=>{remember();mode='work';stateFilter=2;runFilter='';phase=-1;query='';reconcile()},'review');
 const approve=btn('承認待ち '+asking.length+'件を開く',()=>{remember();mode='work';stateFilter=OPEN;runFilter='approval';phase=-1;query='';reconcile()},'review');
 // 回答の中で、あなたの返事を待っているもの（状態は作業中のままのことが多い）。数だけ出し、押すとその一覧を開く
 const unanswered=tasks.filter(t=>viewKind(glances.get(t.key))==='waiting');
 const answer=btn('あなたの回答待ち '+unanswered.length+'件を開く',()=>{remember();mode='work';stateFilter=OPEN;runFilter='waiting';phase=-1;query='';reconcile()},'reply');
 const waiting=asking.length+pending.length;
 queueHead.append(doc('h3','','確認待ち'+(waiting?' '+waiting+'件':'')));if(asking.length)queueHead.append(approve);if(unanswered.length)queueHead.append(answer);if(pending.length)queueHead.append(review);queue.append(queueHead);
 for(const task of asking){
  const row=btn(taskName(task),()=>homeTask(task,'progress'),null,'queue-task queue-approval');
  row.replaceChildren(doc('small','muted',projName(task.project)),doc('strong','',taskName(task)),doc('span','reason','コマンドの承認待ち'),doc('span','go','→'));row.dataset.key=task.key;
  queue.append(row);
 }
 for(const task of pending){
  const row=btn(taskName(task),()=>homeTask(task,reasons.get(task.key)==='回答を確認'?'quality':'request'),null,'queue-task');
  row.replaceChildren(doc('small','muted',projName(task.project)),doc('strong','',taskName(task)),doc('span','reason',reasons.get(task.key)||'内容を確認'),doc('span','go','→'));row.dataset.key=task.key;
  queue.append(row);
 }
 if(!waiting&&!unanswered.length)queue.append(doc('p','muted','確認が必要なタスクはありません'));
 const local=statusChart(tasks);
 const board=doc('div','home-board'),numbers=doc('div','home-numbers');board.append(queue,numbers);numbers.append(local);view.append(board,usageCard({doc,btn,invoke}),diskCard({doc,btn,selector,invoke}),toolsWidget());
 const panel=doc('section','card shared-kpi');panel.tabIndex=-1;const head=doc('div','bar');head.append(doc('h3','','共有進捗のKPI'),doc('span','muted',''));panel.append(head);
 const record=records[0];
 if(record){
  const choices=[['','全体'],...record.Projects.map(v=>[v.Key,v.Key])];
  if(!choices.some(([key])=>key===sharedScope))sharedScope='';
  const caption=doc('div','bar');caption.append(doc('small','muted','保存時点　'+new Date(record.time).toLocaleString('ja-JP')),selector('共有進捗の集計対象',choices,sharedScope,v=>{sharedScope=v;render()}));panel.append(caption);
  const r=sharedScope?record.Projects.find(v=>v.Key===sharedScope).Value:record.All;
  panel.append(sharedChart(r));const trend=kpiTrend(sharedScope);if(trend)panel.append(trend);
 }else if(!kpiIssue){panel.append(doc('p','muted','保存済みのKPIはありません。'))}
 if(kpiIssue)panel.append(doc('p','muted',kpiIssue));
 numbers.append(panel);return view;
}
const reasons=new Map(), positions=new Map();
function outcome(turn){
 if(!turn)return '内容を確認';
 if(/^(?:you.ve hit your .*limit|usage limit reached|rate limit exceeded)/i.test(turn.reply.trim()))return 'AIの利用上限で中断';
 return turn.failed?'AIの実行エラー':turn.reply?'回答を確認':'依頼を確認';
}
function navigate(id){
 detailFocus=false;
 if(id===mode){if(id==='work')setPhase(-1);return}remember();
 if(mode==='work')positions.set(mode,{project,query,key:current?.key,phase,stateFilter});
 mode=id;
 if(id!=='work'){++loadId;render();return}
 const saved=positions.get(id);
 query='';
 if(id==='work'){phase=-1;stateFilter=OPEN;runFilter=''}
 const rows=visibleTasks();choose(rows.find(t=>t.key===saved?.key)||rows[0]);
}
const closedTasks=new Set(), closedMatches=new Set();
function taskRows(rows){
 const forest=doc('div','task-forest'), eligible=new Set(rows.map(t=>t.key));
 const children=new Map();
 for(const t of space.tasks){
  if(!children.has(t.parent))children.set(t.parent,[]);
  children.get(t.parent).push(t);
 }
 const seen=new Set(),closed=query?closedMatches:closedTasks;
 const byKey=new Map(rows.map(t=>[t.key,t])), ancestors=new Set();
 let ancestor=byKey.get(current?.key)?.parent;
 while(byKey.has(ancestor)&&!ancestors.has(ancestor)){ancestors.add(ancestor);closed.delete(ancestor);ancestor=byKey.get(ancestor).parent}
 function add(t,group){
  if(seen.has(t.key))return;seen.add(t.key);
  const all=children.get(t.key)||[],branch=all.filter(child=>eligible.has(child.key)&&!seen.has(child.key));
  const row=doc('div','task-row'),b=btn(taskName(t),()=>{if(current?.key!==t.key){remember();choose(t)}},null,current?.key===t.key?'task active':'task');
  row.oncontextmenu=e=>{e.preventDefault();taskMenu(t,b,e.clientX,e.clientY)};
  b.onkeydown=e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){e.preventDefault();taskMenu(t,b)}};
  b.setAttribute('aria-haspopup','menu');
  b.setAttribute('aria-pressed',current?.key===t.key);b.dataset.key=t.key;
  const state=stateFilter===2?(reasons.get(t.key)||'内容を確認'):progressStates[progressState(t)]||'状態不明';
  const statusIcon=icon(['pending','working','review','done','reply'][progressState(t)]||'tasks');const stateMark=doc('span','task-state-icon state-'+progressState(t));stateMark.title=state;stateMark.append(statusIcon);b.setAttribute('aria-label',taskName(t));b.replaceChildren(stateMark,doc('span','list-name',listCaption(taskName(t))));b.title=taskName(t)+' · '+state+'（右クリックで状態・親・削除）';
  const marks=rowMarks(t,doc);if(marks)b.append(marks);
  if(all.length)b.append(doc('small','muted','子タスク完了 '+all.filter(child=>child.state===3).length+' / '+all.length));
  const item=doc('div','task-item');row.append(b);item.append(row);group.append(item);
  if(!branch.length)return;
  const subtree=doc('div','task-children');
  function update(toggle){
   subtree.hidden=closed.has(t.key);const label=taskName(t)+'の子タスクを'+(subtree.hidden?'展開':'折りたたむ');
   toggle.title=label;toggle.setAttribute('aria-label',label);toggle.setAttribute('aria-expanded',String(!subtree.hidden));
   toggle.textContent=subtree.hidden?'▸':'▾';
  }
  const toggle=btn('',()=>{if(closed.has(t.key))closed.delete(t.key);else closed.add(t.key);update(toggle);
   if(subtree.hidden&&subtree.querySelector('.task.active'))choose(t);
  },null,'branch-toggle');
  update(toggle);row.prepend(toggle);item.append(subtree);for(const child of branch)add(child,subtree);
 }
 for(const t of rows)if(!eligible.has(t.parent))add(t,forest);
 for(const t of rows)if(!seen.has(t.key))add(t,forest);
 return forest;
}
// ── タスクの状態の変更・削除（一覧の行のメニューと、詳細の見出し） ──
const oldTaskNote='番号のない旧版の形のタスクは、ここでは変えられません。一覧を更新してください';
const stateGlyphs=['pending','working','review','done'];
// 一覧から外れる行の次に選ぶ行（同じ並びの次の行。最後の行なら1つ前）。
function nextRow(order,key){const i=order.indexOf(key);const k=order[i+1]??order[i-1];return space.tasks.find(v=>v.key===k)}
function shownCategory(){return [phases[phase],stateLabel(),KINDS[runFilter]?.[1]].filter(Boolean).join('・')}
async function changeState(t,next){
 if(t.key.startsWith('old-')){msg(oldTaskNote);return}
 const before=t.state;if(next===before)return;
 const order=visibleTasks().map(v=>v.key),category=shownCategory(),name='「'+taskName(t)+'」';
 try{await invoke('set_task_state',{key:t.key,state:next,expected:before})}catch(e){await refresh();msg(String(e),true);return}
 // 絞った一覧（例：確認待ちだけ）で外れる行を選んでいたら、次の行を選ぶ
 const gone=!inView({...t,state:next});
 if(gone&&current?.key===t.key)current=nextRow(order,t.key);
 await refresh();
 if(document.activeElement===document.body)document.querySelector('.tasklist .task.active')?.focus({preventScroll:true});
 notice(name+'を'+states[next]+'にしました'+(gone?'。'+(category||'表示中')+'の一覧から外れました':''),'元に戻す',async()=>{
  try{await invoke('set_task_state',{key:t.key,state:before,expected:next})}catch(e){await refresh();msg(String(e),true);return}
  current=t;await refresh();msg(name+'を'+states[before]+'に戻しました');
 });
}
function confirmDelete(t){
 if(t.key.startsWith('old-')){msg(oldTaskNote);return}
 const dialog=doc('dialog','feature-dialog delete-task'),title=doc('h2','','タスクを削除');dialog.setAttribute('aria-label',title.textContent);
 const children=space.tasks.filter(v=>v.parent===t.key),bound=aiLinks[t.key]||[];
 const notes=doc('ul','delete-notes');notes.append(doc('li','','台帳からこのタスクを消します。会話の履歴のフォルダーは残します。'));
 if(bound.length)notes.append(doc('li','','@ai のスレッドとの結び（'+bound.length+'件）が外れます。'));
 const status=doc('p','muted');status.setAttribute('role','status');
 const remove=btn('削除する',async()=>{
  remove.disabled=true;tell(status,'削除しています…');
  const order=visibleTasks().map(v=>v.key);
  try{await invoke('delete_task',{key:t.key,expected:t.title})}
  catch(e){if(!String(e).startsWith('タスクは削除しました')){tell(status,String(e),true);remove.disabled=false;return}dialog.close();await refresh();msg(String(e),true);return}
  dialog.close();if(current?.key===t.key)current=nextRow(order,t.key);await refresh();
  msg('「'+taskName(t)+'」を削除しました（会話の履歴のフォルダーは残しています）');
 },'close','danger');
 if(children.length){tell(status,'子タスクが'+children.length+'件あるので削除できません。先に子タスクを移すか消してください',true);remove.disabled=true}
 const cancel=btn('キャンセル',()=>dialog.close()),actions=doc('div','actions');actions.append(cancel,remove);
 dialog.append(title,doc('strong','',taskName(t)),notes,status,actions);
 app.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();cancel.focus();
}
// 行の右クリック（メニューのキー・Shift+F10 でも）で開くメニュー：状態を変える・親タスクを変更…・プロジェクトを変更…・タスクを削除…
// 削除はいちばん下（押しまちがえない所）。矢印キーで動き、Esc で閉じる。full が false なら削除だけ（詳細の見出しの […]）。
function taskMenu(t,anchor,x,y,full=true){
 document.querySelector('.task-menu')?.dispatchEvent(new Event('close'));
 const menu=doc('div','task-menu'),old=t.key.startsWith('old-');menu.setAttribute('role','menu');menu.setAttribute('aria-label',taskName(t)+'の操作');
 function close(back){menu.remove();document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',dismiss);window.removeEventListener('blur',dismiss);if(back&&anchor.isConnected)anchor.focus()}
 const outside=e=>{if(!menu.contains(e.target))close(false)},dismiss=()=>close(false);
 function item(label,action,glyph,role='menuitem',cls=''){const b=btn(label,()=>{close(false);action()},glyph,cls);b.setAttribute('role',role);b.tabIndex=-1;return b}
 const group=doc('div','menu-group');group.setAttribute('role','group');group.setAttribute('aria-label','状態を変える');group.append(doc('small','menu-label','状態を変える'));
 states.forEach((label,i)=>{const b=item(label,()=>changeState(t,i),stateGlyphs[i],'menuitemradio');b.setAttribute('aria-checked',String(i===t.state));b.disabled=old||i===t.state;group.append(b)});
 const del=item('タスクを削除…',()=>confirmDelete(t),'close','menuitem','danger');del.disabled=old;
 const child=item('子タスクを足す…',()=>startQuick({project:t.project,parent:t.key}),'tasks');child.disabled=old;
 const place=item('プロジェクトを変更…',()=>changeProject(t,{app,doc,btn,invoke,projects:space.projects,projName,taskName,done:async to=>{await refresh();msg('「'+taskName(t)+'」のプロジェクトを '+projName(to)+' に変えました')}}),'tasks');place.disabled=old;
 if(full)menu.append(group,item('親タスクを変更…',()=>chooseParent(t),'parent'),place,child,doc('hr'));menu.append(del);
 if(old)menu.append(doc('small','menu-note',oldTaskNote));
 menu.addEventListener('close',()=>close(false));
 menu.onkeydown=e=>{
  const items=[...menu.querySelectorAll('button:enabled')],i=items.indexOf(document.activeElement);
  if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();close(true);return}
  const to=e.key==='ArrowDown'?i+1:e.key==='ArrowUp'?i-1:e.key==='Home'?0:e.key==='End'?items.length-1:null;
  if(to==null||!items.length)return;e.preventDefault();items[(to+items.length)%items.length].focus();
 };
 app.append(menu);
 const box=anchor.getBoundingClientRect(),w=menu.offsetWidth,h=menu.offsetHeight;
 const left=x??box.left+12,top=y??box.bottom;
 menu.style.left=Math.max(4,Math.min(left,innerWidth-w-4))+'px';menu.style.top=Math.max(4,Math.min(top,innerHeight-h-4))+'px';
 document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',dismiss);window.addEventListener('blur',dismiss);
 menu.querySelector('button:enabled')?.focus();
}
// 親の候補（親タスクを変更・すぐ足す欄）。並びは左の一覧に合わせる（parent-choices.js）
const parentsFor=more=>parentChoices({tasks:space.tasks,listed:visibleTasks(),name:taskName,state:t=>progressStates[progressState(t)]||'状態不明',...more});
function chooseParent(task){
 const dialog=doc('dialog','feature-dialog parent-picker'),title=doc('h2','','親タスクを変更');
 dialog.setAttribute('aria-label',title.textContent);
 const byKey=new Map(space.tasks.map(t=>[t.key,t])),parent=byKey.get(task.parent),choices=parentsFor({project:task.project,child:task.key});
 const search=doc('input'),list=doc('select');search.type='search';search.placeholder='親タスクを検索';search.setAttribute('aria-label',search.placeholder);list.size=10;list.setAttribute('aria-label','移動先');
 const save=btn('変更する',async()=>{
  const target=list.value;save.disabled=true;
  try{await invoke('move_task',{child:task.key,parent:target||null,expected:task.parent});closedTasks.delete(target);closedMatches.delete(target);dialog.close();await refresh()}
  catch(e){tell(status,String(e),true);save.disabled=false}
 },null,'primary');
 const status=doc('p','muted'),more=doc('p','muted parent-more');
 function filter(){
  const q=search.value.trim().toLowerCase(),prior=list.selectedIndex<0?null:list.value;
  // 初めは左の一覧に出ているタスクだけ。出ていないタスクは、名前で検索したときに出す（選んだもの・今の親は残す）
  const others=q||!choices.shown.length?choices.others:choices.others.filter(([key])=>key===prior||key===task.parent),rest=choices.others.length-others.length;
  fillParents(list,'最上位（親なし）',{shown:choices.shown,others},label=>label.toLowerCase().includes(q));
  more.hidden=!rest;more.textContent='左の一覧に出ていないタスク（別のフェーズなど）'+rest+'件は、名前で検索すると出ます';
  if(prior===null)list.selectedIndex=-1;else list.value=prior;
  save.disabled=list.selectedIndex<0||list.value===task.parent;
 }
 search.oninput=filter;list.onchange=()=>{save.disabled=list.selectedIndex<0||list.value===task.parent};
 filter();list.value=task.parent;save.disabled=true;
 const actions=doc('div','actions');actions.append(btn('キャンセル',()=>dialog.close()),save);
 dialog.append(title,doc('strong','',taskName(task)),doc('p','muted','現在の親　'+(parent?parentPath(byKey,parent,taskName)+(parent.state===3?'（完了）':''):'最上位')),search,list,more,status,actions);
 app.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();search.focus();
}
function openRecord(task,run,tab){
 remember();mode='work';project=task.project;query='';stateFilter=filterFor(task);runFilter='';
 if(phase<0||!matchesPhase(phase,task.named,task.linked,task.state,+task.improvement)){
  phase=[task.named,1,0,2,3].find(i=>i>=0&&matchesPhase(i,task.named,task.linked,task.state,+task.improvement))??-1;
 }
 choose(task,{pickedTurn:run,runTab:tab});
}
document.addEventListener('keydown',e=>{
 if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='f'&&!document.querySelector('dialog[open]')){
  const field=app.querySelector('.global-toolbar input');if(field){e.preventDefault();field.focus();field.select()}
 }
 // Ctrl+N：タスクを登録（すぐ足す欄を開く）。ダイアログが開いているとき・変換の途中は効かない。
 if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='n'&&!e.isComposing&&e.keyCode!==229&&!document.querySelector('dialog[open]')&&space){
  e.preventDefault();startQuick();
 }
});
function globalSearch(){
 const box=doc('div','global-find'),input=doc('input');input.type='search';input.placeholder='KAGARI全体を検索';input.setAttribute('aria-label','全プロジェクトを検索');
 box.setAttribute('role','search');
 const hint=icon('search');hint.classList.add('search-hint');
 const result=doc('section','search-results');result.hidden=true;
 let seq=0,composing=false;
 box.append(input,hint,result);
 async function search(){
  const n=++seq,q=input.value.trim();result.replaceChildren();result.hidden=!q;if(!q)return;
  const pending=doc('p','','資料・履歴を検索中…');
  const term=q.toLowerCase();
  const initial=space.tasks.filter(t=>t.title.toLowerCase().includes(term)).map(t=>({task:t.key,kind:'タスク',snippet:taskName(t)}));
  function display(hits){
   result.replaceChildren(doc('strong','',hits.length+'件'),btn('閉じる',()=>{result.hidden=true;input.focus()},'back'));
   const list=doc('div','hit-list');
   const kinds=new Map();for(const hit of hits)kinds.set(hit.kind,(kinds.get(hit.kind)||0)+1);
   function show(kind){
    list.replaceChildren();const branches=new Map();
    function branch(key,title,glyph){
     if(branches.has(key))return branches.get(key);
     const node=doc('details','search-branch');node.open=branches.size===0;
     const name=doc('summary');name.append(icon(glyph),doc('strong','',title));node.append(name);
     const leaves=doc('div','search-leaves');node.append(leaves);list.append(node);branches.set(key,leaves);return leaves;
    }
    const rows=kind?hits.filter(hit=>hit.kind===kind):hits;let offset=0;
    function more(){for(const hit of rows.slice(offset,offset+40)){
     const task=space.tasks.find(t=>t.key===hit.task);
     if(hit.source){
      const record=doc('details','file-hit'),label=doc('summary');
      label.append(doc('small','muted',hit.kind),doc('strong','',hit.source.split(/[\\/]/).pop()),doc('span','',hit.snippet));
      record.append(label,doc('small','source-path',hit.source),btn('保存場所を開く',async()=>{try{await invoke('locate_source',{source:hit.source})}catch(e){msg(String(e),true)}},'folder'));branch('file/'+hit.source.slice(0,-hit.source.split(/[\\/]/).pop().length),hit.source.slice(0,-hit.source.split(/[\\/]/).pop().length)||'資料','folder').append(record);
     }else if(task){
      const row=btn(hit.snippet,()=>openRecord(task,hit.run,hit.kind==='結果'?'quality':hit.kind==='セッション'?'progress':'request'),null,'hit');
      row.prepend(icon(hit.kind==='結果'?'document':hit.kind==='セッション'?'agent':'person'),doc('small','muted',hit.kind));branch(task.key,projName(task.project)+' › '+taskName(task),'tasks').append(row);
     }
    }offset+=40;if(offset<rows.length){const b=btn('続きを表示',()=>{b.remove();more()});list.append(b)}}more();
   }
   if(kinds.size)result.append(selector('検索結果の種類',[['','すべての種類'],...Array.from(kinds,([k,n])=>[k,k+' '+n+'件'])],'',show));result.append(list);show('');
  }
  display(initial);result.append(pending);
  try{
   const hits=await invoke('search_records',{query:q});
   if(n!==seq||!box.isConnected)return;
   const focused=result.contains(document.activeElement)?document.activeElement:null;
   const index=focused?[...result.querySelectorAll('.hit')].indexOf(focused):-1;
   display(hits);
   if(index>=0){const row=[...result.querySelectorAll('.hit')].find(el=>el.textContent===focused.textContent);if(row){row.closest('details').open=true;row.focus()}else input.focus()}
  }catch(error){if(n===seq)tell(pending,'資料・履歴の検索に失敗しました。'+String(error),true)}

 };
 function dismiss(){seq++;result.hidden=true}
 input.oninput=dismiss;
 input.oncompositionstart=()=>{composing=true;dismiss()};
 input.oncompositionend=()=>{composing=false};
 box.onfocusout=e=>{if(!box.contains(e.relatedTarget))dismiss()};
 box.onkeydown=e=>{
  if(composing||e.isComposing||e.keyCode===229)return;
  if(e.key==='Enter'&&e.target===input){e.preventDefault();search();return}
  if(e.key==='Escape'){dismiss();input.focus();return}
  if(result.hidden)return;
  const choices=[...result.querySelectorAll('.hit, .file-hit > summary')];
  if(!choices.length)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();const pos=choices.indexOf(document.activeElement),i=Math.max(0,Math.min(choices.length-1,pos+(e.key==='ArrowDown'?1:-1)));
   const item=choices[i];item.closest('.search-branch').open=true;item.focus();item.scrollIntoView({block:'nearest'})
  }
 };
return box;
}
function listCaption(value){
 const inner=value.match(/今回の依頼[：:]\s*([\s\S]+)/);
 return (inner?.[1]||value).trim().split(/\r?\n/).find(Boolean)?.replace(/^[-*]\s+/,'')||'依頼';
}
// 一覧を隠して詳細を広げた間も、直前の絞り込みと位置を保持する。
let listScope='',listTop=0;
function render(){
 const previous=app.querySelector('.tasklist');
 if(previous)listTop=previous.scrollTop;
 const scope=JSON.stringify([mode,project,phase,stateFilter,query]);
 if(scope!==listScope){listScope=scope;listTop=0}
 keepLayout();
 drawnSig=viewSig();

 app.querySelector('.feature-page')?.dispatchEvent(new Event('close'));
 app.replaceChildren();const header=doc('header');header.append(doc('b','brand','KAGARI'));
 for(const [id,title,k] of [['work','タスク','tasks'],['modules','モジュール','document']]){
   const b=btn(title,()=>id==='modules'?showModules():navigate(id),k,mode===id?'active':'',true);b.setAttribute('aria-current',mode===id?'page':'false');header.append(b);
 }
 
 for(const [route,glyph,label] of tools.filter(item=>['terminal','culture','guard','news','jobs','plan','ai','browser'].includes(item[0]))){
  // 同梱の 3D CAD「KATACHI」のショートカット（@ai の上）。画面を切り替えず、KATACHI を別の窓で起動する。
  if(route==='ai')header.append(btn('KATACHI（3D CAD）を開く',()=>invoke('open_cad').then(()=>msg('KATACHI（3D CAD）を開きました'),e=>msg(String(e),true)),'cad','',true));
  const active=mode==='tool/'+route;const b=btn(label,()=>openTool(route),glyph,active?'active':'',true);b.setAttribute('aria-current',active?'page':'false');if(route==='ai')b.dataset.ai='';header.append(b)}
 // ゲーム「ふわふわキャッチ」のショートカット。KAGARI の中のブラウザで開く。
 header.append(btn('ふわふわキャッチを開く',()=>{browse(GAME);openTool('browser')},'game','',true));
 // ゲーム「CHROMARCH」のショートカット。最新の本編を別の窓で起動する（chromarch.rs）。
 header.append(btn('CHROMARCH を起動',()=>invoke('open_chromarch').then(text=>msg(text),e=>msg(String(e),true)),'execute','',true));
 const reload=btn('更新',()=>refresh(),'retry','',true);reload.classList.add('reload');header.append(reload);app.append(header);
 if(mode==='tool/browser'){const page=doc('main','tools feature-page');app.append(page);browserView({page,doc,btn,invoke})}
 else if(mode.startsWith('tool/')){const host=doc('main','tools feature-page');app.append(host);mountTool(mode.slice(5),host)}
 else if(mode==='modules'){app.append(modulePage({space,view:moduleView,doc,btn,icon,selector,invoke,projName,taskName,markdown,openTask:t=>openRecord(t,'','request')}))}
 else if(mode==='overview'){app.append(overview())}else{
  const strip=phaseBar(space.tasks.filter(t=>!project||t.project===project));
  const layout=doc('div','pairs');
  for(const [k,label,action,pressed] of [
   ['paneLeft','プロジェクト一覧',()=>{detailFocus=false;projectPane=!projectPane;render()},projectPane],['paneList','タスク一覧',()=>{detailFocus=false;listPane=!listPane;render()},listPane],
   ['splitH','上下分割',()=>{orientation='stack';render()},orientation==='stack'],['splitV','左右分割',()=>{orientation='side';render()},orientation==='side']]){
   const b=btn(label,action,k,'',true);b.setAttribute('aria-pressed',pressed);layout.append(b);
  }header.insertBefore(layout,reload);
  const main=doc('main','workspace');app.append(main);
  if(projectPane&&!detailFocus){const tree=projectTree({projects:space.projects,selected:project,doc,btn,icon,onAdd:addProject,onSelect:p=>{remember();project=p;stateFilter=OPEN;runFilter='';query='';reconcile()}});main.append(tree,paneSizer({doc,pane:tree,label:'プロジェクト一覧の幅',min:100,width:projectWidth,onChange:v=>{projectWidth=v;keepLayout()}}))}
  if(listPane&&!detailFocus){
   const list=doc('section','tasklist');const filter=doc('input');filter.type='search';filter.placeholder='タスクを検索';filter.setAttribute('aria-label',filter.placeholder);filter.value=query;
   let composing=false;
   const applySearch=()=>{if(composing||filter.value===query)return;query=filter.value;const pos=filter.selectionStart;closedMatches.clear();reconcile();const next=document.querySelector('.tasklist input');next?.focus();if(pos!=null)next?.setSelectionRange(pos,pos)};
   filter.addEventListener('compositionstart',()=>{composing=true});filter.addEventListener('compositionend',()=>{composing=false;applySearch()});filter.oninput=e=>{if(!e.isComposing)applySearch()};
   const rows=visibleTasks(),bar=doc('div','bar');
   // 「タスクを登録」はいつも見える所に置く（絞り込みの外）。押すと、一覧の上に「すぐ足す欄」が開く（Ctrl+N でも）。
   const adder=btn('タスクを登録',()=>{if(quick.open)closeQuick();else startQuick()},'tasks','quick-open');adder.setAttribute('aria-expanded',String(quick.open));adder.title='タスクを登録（Ctrl+N）';
   bar.append(doc('h2','','タスク一覧'),doc('small','count',rows.length+'件'),adder);const runCounts=doc('div','run-counts');
   const adderBox=quick.open&&space.projects.length?quickBox({space,doc,btn,selector,projName,parentsFor,invoke,added:quickAdded,close:closeQuick}):'';
   const filters=doc('details','task-filters');filters.open=!!query||stateFilter!==OPEN;filters.append(doc('summary','','絞り込み'),btn('全タスク',()=>setPhase(-1,{state:ALL}),'tasks'),selector('状態',[[String(OPEN),'未完了'],[String(ALL),'すべての状態'],...progressStates.map((v,i)=>[String(i),v])],String(stateFilter),v=>{remember();stateFilter=Number(v);runFilter='';reconcile()}),filter);strip.firstElementChild.remove();list.append(bar,runCounts,adderBox,strip,filters,elsewhere(),taskRows(rows),doneNote());
   main.append(list,paneSizer({doc,pane:list,label:'タスク一覧の幅',min:180,width:listWidth,onChange:v=>{listWidth=v;keepLayout()}}))
  }
  const detail=doc('section','detail');detail.id='detail';main.append(detail);drawDetail();
 }
 const top=doc('div','global-toolbar');const home=btn('ホーム',()=>navigate('overview'),'home','app-home',true);top.append(home,globalSearch());app.prepend(top);
 const crumbs=doc('nav','crumbs');crumbs.setAttribute('aria-label','現在地');
 if(trail.length)crumbs.append(btn('前の表示に戻る',goBack,'back','',true));
 function crumb(label,action){
  if(crumbs.querySelector('.crumb'))crumbs.append(doc('span','separator','›'));
  const item=action?btn(label,action,null,'crumb'):doc('strong','crumb',label);
  item.title=label;if(!action)item.setAttribute('aria-current','page');crumbs.append(item);
 }
 if(mode!=='work')crumb('ホーム',mode==='overview'?null:()=>navigate('overview'));
 if(mode.startsWith('tool/'))crumb(tools.find(t=>t[0]===mode.slice(5))?.[2]||'ツール');
 if(mode==='modules')crumb('モジュール');
 if(mode==='work'){
  const scope=project||current?.project||'';
  const openList=i=>{remember();project=scope;phase=i;stateFilter=OPEN;runFilter='';query='';listPane=true;reconcile()};
  crumb(scope?projName(scope):'全プロジェクト',()=>openList(-1));
  crumb(phases[phase]||'全フェーズ',current?()=>openList(phase):null);
  
 }
 app.append(crumbs);
 const status=doc('footer');status.id='status';status.setAttribute('role','status');app.append(status);
 paintAi();paintGlance();
 const list=app.querySelector('.tasklist');
 if(list&&listTop)list.scrollTop=listTop;
 if(quick.focus){const field=app.querySelector('.quick-add input');if(field){quick.focus=false;field.focus();field.setSelectionRange(field.value.length,field.value.length)}}
}
// ── タスクを登録する導線（すぐ足す欄。quick-add.js） ──
// 初めのプロジェクトは、一覧で選んでいるプロジェクト → 選んでいるタスクのプロジェクト → 一覧の先頭のプロジェクト。
// プロジェクトの登録（改善の依頼 L18）：フォルダーを選ぶ窓 → 登録 → そのプロジェクトを選ぶ。窓でやめたら何もしない。
// 場所の決まり（実際のフォルダー・入れ子の親）は処理の側が本体と同じ決まりで決める。すでに登録してあれば、選ぶだけ。
let addingProject=false;
async function addProject(){
 if(addingProject)return;addingProject=true;
 try{
  const folder=await invoke('pick_project_folder');if(!folder)return;
  const [path,added]=await invoke('register_project',{folder});
  remember();await refresh();
  if(space.projects.includes(path)){project=path;stateFilter=OPEN;runFilter='';query='';if(mode==='work')await reconcile();else render()}
  msg('「'+projName(path)+'」'+(added?'を登録しました。タスクは「タスクを登録」から足せます':'はすでに登録してあります'));
  app.querySelector('.projects button.active')?.focus();
 }catch(e){msg(String(e),true)}finally{addingProject=false}
}
function startQuick(opts={}){
 if(!space.projects.length){msg('プロジェクトがないので、タスクを登録できません');return}
 openQuick(space,{...opts,fallback:project||current?.project||space.projects[0]});
 listPane=true;detailFocus=false;
 if(mode!=='work')navigate('work');else render();
}
function closeQuick(){quick.open=false;quick.focus=false;render();app.querySelector('.quick-open')?.focus()}
// 登録できたあと：続けて足すときは、足したタスクを一覧で選ぶだけで、入力の欄から動かさない。「登録して開く」は詳細を開く。
async function quickAdded(key,open){
 quick.focus=!open;
 await refresh();
 const made=space.tasks.find(t=>t.key===key);if(!made)return;
 if(open){openRecord(made,'','request');return}
 const shown=visibleTasks().some(t=>t.key===key);
 if(shown&&current?.key!==key){quick.focus=true;await choose(made)}
 msg('「'+taskName(made)+'」を登録しました'+(shown?'':'（今の絞り込みでは一覧に出ていません。「全タスク」で見られます）'));
 if(quick.open)app.querySelector('.quick-add input')?.focus();
}
// ── いちばん新しい依頼の様子と、自動の読み直し（改善の依頼 L20） ──
// 様子（実行中・止まった・回答あり・エラー・上限で中断）は本体から読むだけ。台帳は書き換えない。
// 回答のある回のあと、次に動くのは誰か（replyTurn）。回ごとに1回だけ本文を読んで覚える（回答は届いたあと変わらない）
const replyTurns=new Map();
async function loadGlance(){
 const got=await invoke('run_glances');got.runs=got.runs.map(withQuestion);
 const fresh=got.runs.filter(g=>g.kind==='answered'&&!replyTurns.has(g.run)).map(g=>g.run);
 // 読めなかったときは覚えず、次の読み直しでもう一度読む（それまでの札は「回答あり」）
 if(fresh.length)try{for(const {run,text} of await invoke('run_replies',{runs:fresh}))replyTurns.set(run,replyTurn(text))}catch{}
 glances.clear();for(const g of got.runs)glances.set(g.key,g.kind==='answered'?{...g,turn:replyTurns.get(g.run)||''}:g);
 glanceRead=true;
 glanceSig=signature(got.stamp,glances);
}
// 一覧の行の札・ホームの確認待ちの行の札・見出しの数を、今ある画面の上で差し替える（描き直さない）
function paintGlance(){
 document.querySelector('#detail .composer')?.paintResend?.();
 const now=Date.now(),states=new Map(space.tasks.map(t=>[t.key,t.state]));
 for(const row of document.querySelectorAll('.task[data-key],.queue-task[data-key]')){
  // 作業中・確認待ちの行には、必ずどれかの札を出す（空だと、誰の番なのか・読めていないのかが分からない）。依頼をまだ送っていなければ「AI 未依頼」
  const g=glances.get(row.dataset.key)||(glanceRead&&[1,2].includes(states.get(row.dataset.key))?{kind:'unsent'}:null);
  let badge=row.querySelector(':scope>.run-badge');
  if(!g){badge?.remove();continue}
  if(!badge){badge=doc('span','run-badge');(row.querySelector(':scope>.list-name,:scope>strong')||row.lastChild).after(badge)}
  const cls='run-badge run-'+viewKind(g),text=badgeText(g,now),title=badgeTitle(g,now);
  if(badge.className!==cls)badge.className=cls;if(badge.textContent!==text)badge.textContent=text;if(badge.title!==title)badge.title=title;
 }
 const host=document.querySelector('.tasklist .run-counts');if(!host)return;
 const scope=space.tasks.filter(t=>!project||t.project===project);
 const counts=COUNTED.map(kind=>[kind,scope.filter(t=>viewKind(glances.get(t.key))===kind).length]).filter(([kind,n])=>n||runFilter===kind);
 const sig=counts.map(([kind,n])=>kind+n).join()+'|'+runFilter;
 if(host.dataset.sig===sig)return;
 host.dataset.sig=sig;host.hidden=!counts.length;host.replaceChildren();
 for(const [kind,n] of counts){
  const b=btn(KINDS[kind][1]+' '+n+'件',()=>{remember();runFilter=runFilter===kind?'':kind;reconcile()},null,'run-count run-'+kind);
  b.prepend(doc('span','run-mark',KINDS[kind][0]+' '));b.setAttribute('aria-pressed',String(runFilter===kind));
  b.title=runFilter===kind?'絞り込みを外す':KINDS[kind][1]+'のタスクだけを表示';host.append(b);
 }
}
// 入れている途中の物があるあいだは、画面を描き直さない（札と数だけは差し替える）
function busy(){
 if(undo||quick.open||document.querySelector('dialog[open],.task-menu'))return true;
 const a=document.activeElement;
 return !!a&&(a.isContentEditable||a.tagName==='TEXTAREA'||a.tagName==='SELECT'||a.tagName==='INPUT'&&!['checkbox','radio','button','submit'].includes(a.type));
}
const foldKey=d=>d.className+'|'+(d.querySelector(':scope>summary')?.textContent||'').replace(/\d+/g,'');
const folds=()=>[...document.querySelectorAll('#detail details,.tasklist details')];
// 台帳か様子が変わったとき：選んでいるタスクと会話・開いている折りたたみ・スクロールの位置を保ったまま読み直す
// 画面に出ている中身の印（台帳のうち一覧と見出しに出る項目と、様子）。同じなら描き直さない
let drawnSig='';
function viewSig(){
 return JSON.stringify([space.projects,space.tasks.map(t=>[t.key,t.title,progressState(t),t.parent,t.pinned,t.due,t.project,t.condition,t.agent]),space.links.length,[...glances].map(([key,g])=>[key,g.run,viewKind(g)])]);
}
async function softRefresh(){
 await loadSpace();
 if(viewSig()===drawnSig){paintGlance();document.querySelector('#detail .run-panel')?.tick?.();return}
 if(busy()){glanceDue=true;paintGlance();return}
 if(mode!=='work'&&mode!=='overview')return;
 const open=new Map(folds().map(d=>[foldKey(d),d.open]));
 const scroll=Object.fromEntries(scrollAreas.map(selector=>[selector,document.querySelector(selector)?.scrollTop||0]));
 const restore=()=>{for(const d of folds()){const v=open.get(foldKey(d));if(v!==undefined&&d.open!==v)d.open=v}};
 if(mode==='overview')render();
 else{
  const view={sessionFilter,pickedGroup,pickedTurn,runTab,conversation,expandedKeys:expandedTurns?[...expandedTurns]:null,inspectorOpen};
  const task=keptTask();
  await choose(task,task&&task.key===current?.key&&turns.length?view:undefined);
 }
 restore();for(const ms of [300,800,1600])setTimeout(restore,ms); // 途中経過の中の折りたたみは、読み込みのあとに出る
 for(const [selector,top] of Object.entries(scroll)){const el=document.querySelector(selector);if(el)el.scrollTop=top}
}
// 決まった間隔の読み直し：画面が見えているあいだだけ。実行中のタスクがあれば FAST、なければ SLOW
let glanceTimer=0,ticking=false,lastTick=0;
async function tick(){
 clearTimeout(glanceTimer);if(ticking)return;ticking=true;
 try{
  if(document.visibilityState==='visible'&&space){
   lastTick=Date.now();
   const before=glanceSig;await loadGlance();
   if(glanceSig!==before)glanceDue=true;
   if(glanceDue&&!busy()){glanceDue=false;await softRefresh()}
   else{paintGlance();document.querySelector('#detail .run-panel')?.tick?.()}
  }
 }catch{}finally{ticking=false;glanceTimer=setTimeout(tick,[...glances.values()].some(g=>LIVE.includes(g.kind))?FAST:SLOW)}
}
// 窓を前に出したとき（ほかのアプリから戻ったとき）は、すぐ1回読み直す
function wake(){if(Date.now()-lastTick>1000)tick()}
async function loadSpace(){
 space=await invoke('workspace');if(project&&!space.projects.includes(project))project='';try{aiLinks=await invoke('ai_links');aiLinksError=''}catch(e){aiLinksError=String(e)}reasons.clear();await Promise.all(space.tasks.filter(t=>t.state===2).map(async t=>{try{const h=await invoke('history',{key:t.key});reasons.set(t.key,outcome(h.at(-1)))}catch{reasons.set(t.key,'履歴を確認できません')}}));records=[];kpiIssue='';
 try{for(const raw of await invoke('kpi_records')){
  try{const r=JSON.parse(raw.replace(/^\uFEFF/,''));const date=/^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(r.Received);
   if(!date||!r.All||!Array.isArray(r.Projects))throw Error();r.time=Number(date[1]);records.push(r)
  }catch{kpiIssue='読み込めないKPI記録があります'}
 }records.sort((a,b)=>b.time-a.time)}catch{kpiIssue='KPI保存記録を読み込めませんでした'}
}
async function refresh(){try{
 loadAi();
 await loadSpace();
 try{await loadGlance();glanceDue=false}catch{}
 // ブラウザの画面は、描き直すとページが読み直しになるので、数だけ差し替える
 if(mode==='tool/browser'&&app.querySelector('.browser-page')){paintAi();paintGlance()}
 else if(mode!=='work')render();else await choose(keptTask())}catch(e){app.replaceChildren(doc('p','',String(e)),btn('再試行',refresh,'retry'))}}
async function start(){invoke('browser_close').catch(()=>{});const result=await fetch(wasmUrl);if(!result.ok)throw Error('表示エンジンを読み込めません');const {instance}=await WebAssembly.instantiate(await result.arrayBuffer());matchesPhase=instance.exports.visible_in_phase;
 {const v=savedLayout();if(v){if(typeof v.project==='string')project=v.project;if(typeof v.projectPane==='boolean')projectPane=v.projectPane;if(typeof v.listPane==='boolean')listPane=v.listPane;if(v.orientation==='stack'||v.orientation==='side')orientation=v.orientation;projectWidth=savedWidth(v.projectWidth);listWidth=savedWidth(v.listWidth)}}
 await refresh();
 async function activate(){const key=await invoke('take_activation');if(!key)return;
  if(key==='guard'){openTool('guard');return}
  // 承認待ちの通知は「履歴のフォルダー~承認の番号」で来る。そのタスクの途中経過（承認に答える所）を開く
  const [folder,approval]=key.split('~');
  const task=space.tasks.find(t=>t.key===folder||t.folders?.includes(folder));if(task)openRecord(task,'',approval?'progress':'request');
 }
 await window.__TAURI__.event.listen('activate-task',activate);await activate();
 setInterval(()=>loadAi(),5*60*1000);
 diskWatch({invoke,say:text=>msg(text,true)});
 window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);
 glanceTimer=setTimeout(tick,FAST);
}
start().catch(e=>{app.textContent=String(e)});

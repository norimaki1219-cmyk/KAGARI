import {markdown} from './markdown.js';
import {tell} from './alert-text.js';
import {nextStep,sentences,headline,WHO,FIXED_TITLES} from './next-step.js';
import {KINDS,DETAIL,elapsed,clock,latestLine,quietFor} from './run-glance.js';

// 「次にすること」の候補に添える、だれがするか
const CHOICE=WHO;
const SEND={ai:'AI に頼む',you:'済んだと送る',answer:'この答えを送る'};
// 回答全文を人が閉じたか（閉じたら、ほかのタスク・会話でも閉じたまま出す。KAGARI を開き直すと開いた状態に戻る）
let replyFolded=false;
// この画面で答えた承認（描き直しても、もう一度押せるようにしない。本体も同じ承認への2回目は断る）
const answered=new Map();

// コマンドの承認（Issue #29）：実行先・ツール・コマンドを見せ、「今回だけ許可」か「拒否」で答える。「常に許可」は出さない（旧版と同じ）。
// 答えたら、実行の側が承認の印を消し、自動の読み直しで「実行中」などに戻る。
function approvalBox({task,invoke,doc,btn}){
 const box=doc('section','approval-request');box.setAttribute('aria-label','コマンドの承認');
 box.append(doc('h4','','コマンドの承認'),doc('p','','AI がこのコマンドを実行してよいですか？'));
 const list=doc('div','approval-list');list.textContent='読み込み中…';box.append(list);
 invoke('approvals',{key:task.key}).then(items=>{
  list.replaceChildren();
  if(!items.length){list.append(doc('p','muted','待っている承認はもうありません。経過を読み直してください。'));return}
  for(const p of items){
   const row=doc('div','approval-item'),summary=doc('pre','approval-summary',p.summary),status=doc('p','approval-status');status.setAttribute('role','status');
   const actions=doc('div','actions');
   const answer=async allow=>{
    for(const b of actions.querySelectorAll('button'))b.disabled=true;
    tell(status,allow?'許可を送っています…':'拒否を送っています…');
    try{
     await invoke('answer_approval',{key:task.key,approval:p.key,summary:p.summary,allow});
     const done=allow?'許可しました。AI が続きを進めます。':'拒否しました。AI はこのコマンドを実行しません。';
     answered.set(p.key,done);tell(status,done);
    }catch(e){
     const text=String(e);tell(status,text,true);
     // もう答えた・承認が終わった・内容が変わったときは押し直せない。それ以外（つながらなかった等）は押し直せる
     if(!/もう答え|終了|変わりました/.test(text))for(const b of actions.querySelectorAll('button'))b.disabled=false;
    }
   };
   actions.append(btn('今回だけ許可',()=>answer(true),'done','primary'),btn('拒否',()=>answer(false),'close'));
   if(answered.has(p.key)){for(const b of actions.querySelectorAll('button'))b.disabled=true;tell(status,answered.get(p.key))}
   row.append(summary,actions,status);list.append(row);
  }
 },e=>{list.textContent=String(e)});
 return box;
}

// latest：見ている会話がいちばん新しいか。onLatest・onWrite・onDone は「次にすること」のボタン（無ければ出さない）。
// onChoose：選んだ候補の文を返信の欄に入れる（入れられたら true。無ければ返信の候補は出さない）
// onSend：返信の欄の文を送る（送り始めたら true。無ければ中身の欄に「送る」ボタンを出さない）
// onShown：候補の一覧を出したあとに呼ぶ（一覧と中身の欄を囲む要素を渡す。詳細の欄の高さとスクロールを合わせる。自動の読み直しでは呼ばない）
export function runPanel({task,turn,summary,when,tab,invoke,doc,btn,onTab,onReply,latest=true,done=false,onLatest,onWrite,onChoose,onSend,onDone,onShown,glance}){
 const panel=doc('section','run-panel');
 panel.dataset.view=tab;
 const content=doc('div','run-content');
 if(tab==='request'){
  if(turn){
   const plan=doc('details','run-plan');plan.append(doc('summary','','実行時の計画'),content);
   plan.ontoggle=()=>{if(plan.open&&!content.childElementCount)load()};panel.append(plan);
  }
 }else{
  // 見出しは、この欄の見出し（作業の途中経過・成果の確認）と同じなので繰り返さない
  panel.append(content);
 }
 if(!turn){if(tab!=='request')content.append(doc('p','muted','このタスクには依頼履歴がありません。'));return panel}
 const run=turn.key;
 let generation=0,shown=null; // shown：途中経過に出している様子（自動の読み直しが、変わったかを見る）
 const limitText=/^(?:you.ve hit your .*limit|usage limit reached|rate limit exceeded)/i;
 // いちばん新しい依頼の様子のうち、この会話の回のもの
 const mine=()=>{const g=glance?.();return g&&g.run===run?g:null};
 const liveLine=g=>{const now=Date.now(),quiet=quietFor(g,now);return '開始 '+clock(g.started)+'（'+elapsed(g.started,now)+'）　最後の記録 '+clock(g.last)+(quiet?'（'+quiet+'前）':'')};
 // 実行中のまま長く新しい記録がないとき：時間の数字だけでは「順調に動いている」と読めてしまうので、案内を添える
 function paintQuiet(hint,g){
  const quiet=quietFor(g,Date.now());hint.hidden=!quiet;
  const text=quiet?'最後の記録から '+quiet+'、新しい記録がありません。長い処理の途中のことがあります（下の技術ログ）。':'';
  if(hint.textContent!==text)hint.textContent=text;
 }
 // 「最新の状況」の1行を、今の記録に合わせる。書き込みの途中で読めなかったとき（時刻の付いた記録が空）は、前の行を残す
 function paintLatest(row,data){
  const v=latestLine(data.latest,data.operations);if(row.dataset.timed&&!v.timed)return;
  if(v.timed)row.dataset.timed='1';
  const full=[v.time,v.move,v.report].filter(Boolean).join('　');if(row.title===full)return;
  row.title=full;row.replaceChildren(...[['latest-time',v.time],['latest-move',v.move],['latest-report',v.report]].filter(([,value])=>value).map(([kind,value])=>doc('span',kind,value)));
 }
 const text=(label,value)=>content.append(doc('h3','',label),doc('p','prose',value));
 // quiet：自動の読み直しから。「読み込み中…」を挟まず、開いていた折りたたみを開いたままにする
 async function load(quiet=false){
  const id=++generation;if(quiet!==true)content.textContent='読み込み中…';
  const opened=quiet===true?new Set([...content.querySelectorAll('details[open]>summary')].map(s=>s.textContent.replace(/\d+/g,''))):null;
  let data;try{data=await invoke('inspect_run',{key:task.key,run})}catch(e){if(id===generation)content.replaceChildren(doc('p','',String(e)),btn('経過を読み直す',load,'retry'));return}
  if(id!==generation||!panel.isConnected)return;
  content.replaceChildren();
  if(tab==='request'){
   if(data.plan)content.append(markdown(data.plan,task.key,null,invoke));
   else content.append(doc('p','muted','この依頼に保存された計画はありません。'));
   text('受入条件',task.condition||'未設定');return;
  }
  if(tab==='progress'){
   // 自動の読み直しでは turn（一覧を読んだときの写し）が古いことがあるので、今読んだ回答と様子でも見分ける
   const g=mine(),reply=turn.reply||data.output||'',stale=!turn.reply&&!!data.output;
   const limited=limitText.test(data.output.trim())||g?.kind==='limit';
   const interrupted=turn.failed||limited||g?.kind==='error',received=!!data.revision&&!interrupted;
   const live=!received&&!interrupted&&g?.kind==='running',stopped=!received&&!interrupted&&g?.kind==='stopped';
   const asking=!received&&!interrupted&&g?.kind==='approval';
   shown=received||interrupted?null:{kind:g?.kind||'',question:data.question||''};
   const report=doc('section','execution-brief');
   // この回を実行した AI（回の記録から）。タスクの今の担当は、あとから替えられるので使わない
   const heading=interrupted?'中断の理由':received?'AIが報告した結果':live?KINDS.running.join(' '):asking?KINDS.approval.join(' '):stopped?KINDS.stopped.join(' '):'AI の回答待ち';
   const briefHead=doc('div','brief-head');briefHead.append(doc('h3','',heading),doc('small','muted',when+' · '+(turn.agent||task.agent)),btn('経過を更新',load,'retry','',true));report.append(briefHead);
   // 回答の題が「〜しました」のように結果を言い切っていれば、それを出す（前は本文の初めの1文だけで、途中の説明が出ることがあった。2026-12-23）
   const arrived=received&&headline(reply)?headline(reply):stale?sentences(data.output)[0]||'回答が届きました。':turn.reply||turn.failed?summary[1]:g?DETAIL[g.kind]+'。':summary[1];
   const conclusion=received||interrupted?arrived:live?liveLine(g):asking?DETAIL.approval+'。開始 '+clock(g.started)+'（'+elapsed(g.started,Date.now())+'）':stopped?DETAIL.stopped+'。最後の記録 '+clock(g.last):'この実行の回答はまだ届いていません。';
   const line=doc('p','brief-conclusion',conclusion);report.append(line);
   if(live){shown.quiet=doc('p','brief-hint run-quiet');paintQuiet(shown.quiet,g);shown.now=doc('p','run-latest');paintLatest(shown.now,data);report.append(shown.quiet,shown.now)}
   if(shown)shown.line=line;
   // モデルが使えないと断られたとき：次にできることを添える（CLI が古いと、新しいモデルが使えないことがある）
   const badModel=interrupted&&/model\b.{0,120}(is not supported|does not exist|not found|not available)/i.test(reply);
   if(badModel)
    report.append(doc('p','brief-hint','このモデルは使えませんでした。返信の欄で別のモデルを選んで送ってください（既定のモデルなら、KAGARI 用の CLI の更新が必要です）。'));
   content.append(report);
   if(asking)content.append(approvalBox({task,invoke,doc,btn}));
   // 次にすること：案内の1行・優先度の高い順の候補（5つまで）・候補にない操作のボタン
   const step=nextStep({reply,question:data.question||'',request:turn.request||'',waiting:!received&&!interrupted,running:live,approval:asking,stopped,interrupted,limited,badModel,verdict:data.review?.verdict||'',note:data.review?.note||'',done,latest});
   const next=doc('section','next-step');
   // だれの番かは、見出しの横の色の付いた札で見せる（2026-12-23）
   const head=doc('div','next-head');head.append(doc('h3','','次にすること'));
   if(step.badge){const badge=doc('span','next-badge',step.badge);badge.dataset.tone=step.tone;head.append(badge)}
   head.append(doc('p','next-lead',step.lead));next.append(head);
   // 画面の作り（2026-12-23 オーナー指摘「文字が多すぎる・ボタン配置がバラバラ・次に何をすればよいか分からない」）：
   // 実行中は返信を送れないので、質問への答えは返信の欄に入れるところまでにする
   const sendNow=live?null:onSend;
   // 1. いちばん上の候補だけを開き、題とボタンを出す。ほかの候補は題だけの1行  2. 決まり文句の候補は「ほかに頼む」に畳む
   // 3. KAGARI の操作は、いつも同じ順で下の1行に置く。操作がいちばんの候補なら、そのボタンを青にする
   const replies=onChoose?step.choices.filter(c=>c.kind==='reply'&&c.text!==step.help?.text):[];
   const own=replies.filter(c=>!FIXED_TITLES.includes(c.title)),fixed=replies.filter(c=>FIXED_TITLES.includes(c.title));
   let body=null;
   if(replies.length){
    const card=doc('section','choice-card'),rows=new Map();
    card.id='next-card';card.setAttribute('aria-live','polite');card.setAttribute('aria-label','候補の中身');
    const mark=c=>{for(const [v,row] of rows){const b=row.firstChild;if(v===c)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current')}};
    // 中身の欄は、見せている候補の行のすぐ下に開く（ほかの行の下には出さない。2026-12-17 オーナー決定）。重ねただけでは替えない
    // ボタンは左から、送る・直す の順。送る文の全文は、ボタンのツールチップと返信の欄で読める
    const paintCard=(c,picked)=>{
     const row=rows.get(c);if(card.parentElement!==row)row.append(card);
     for(const li of rows.values())li.classList.toggle('open',li===row);
     card.dataset.state=picked?'picked':'first';card.replaceChildren();
     if(c.detail)card.append(doc('p','card-detail',c.detail));
     const actions=doc('div','card-actions');card.append(actions);
     const add=(label,text,glyph,then,tip,cls='')=>{
      const b=btn(label,async()=>{b.disabled=true;try{if(await onChoose(text)){mark(c);paintCard(c,true);await then?.()}}finally{if(b.isConnected)b.disabled=false}},glyph,cls);
      b.title=tip+'：\n'+text;actions.append(b);
     };
     const sends='AI に送る文',fills='返信の欄に入る文（書いてから「送信」）';
     if(c.notYet){
      // あなたがする作業：どれかを初めから選んだ形にしない（2026-12-19 オーナー決定）
      if(sendNow){add(SEND.you,c.text,'done',sendNow,sends);add('やり方を聞く',c.notYet,'reply',sendNow,sends)}
      add('結果を書く',c.result,'improve',onWrite,fills);
     }else if(c.write||!sendNow)add(c.who==='answer'?'答えを書く':'直す所を書く',c.text,'improve',onWrite,fills,'primary');
     else{add(SEND[c.who]||SEND.ai,c.text,'reply',sendNow,sends,'primary');add('文を直す',c.text,'improve',onWrite,fills)}
     if(picked&&card.isConnected)card.scrollIntoView({block:'nearest'});
    };
    const listOf=items=>{
     const list=doc('ol','next-choices');
     for(const c of items){
      // あなたがする作業は、行を押しただけでは文を入れない（前に入れた候補の文も外す）。書き足す文も、「書く」を押すまで入れない
      const pick=btn(c.title,async()=>{if(!await onChoose(c.notYet||c.write?'':c.text))return;mark(c);paintCard(c,true)},null,'next-choice',true);
      const extra=c.group==='追加の案',rank=doc('span','choice-rank',extra?'任意':c.rank);rank.dataset.rank=rank.textContent;
      pick.setAttribute('aria-controls','next-card');
      pick.title=c.title+(c.detail?'\n'+c.detail:'');pick.setAttribute('aria-description','優先度 '+rank.textContent+'。'+CHOICE[c.who]+'。'+(c.detail||''));
      const face=doc('span','choice-body');face.append(doc('strong','',c.title),doc('small','',CHOICE[c.who]));
      pick.append(rank,face);const row=doc('li');row.append(pick);list.append(row);rows.set(c,row);
     }
     return list;
    };
    body=doc('div','next-body');
    if(own.length)body.append(listOf(own));
    if(step.more)body.append(doc('small','muted','ほか '+step.more+'件は、下の回答にあります。'));
    if(fixed.length){const more=doc('details','next-more');more.append(doc('summary','','ほかに頼む'),listOf(fixed));body.append(more)}
    next.append(body);
    if(own.length)paintCard(own[0],false);
   }
   const steps=doc('div','actions'),lead=step.choices[0]?.kind;
   const add=(id,label,action,glyph)=>{if(action)steps.append(btn(label,action,glyph,step.go===id||lead===id?'primary':''))};
   if(!latest)add('latest','最新の会話を開く',onLatest,'next');
   else if(received){
    add('check','成果をチェックする',()=>onTab('quality'),'check');if(!done)add('done','完了にする',onDone,'done');
    // 次に何をするかが分からないとき：説明を頼む文を返信の欄に入れて、欄へ移る（送るのは「送信」を押したとき）
    if(step.help&&onChoose){const help=step.help;add('help','今の状態を聞く',async()=>{if(await onChoose(help.text))onWrite?.()},'improve');steps.lastChild.title='返信の欄に入る文：\n'+help.text}
   }else if(!live&&!asking)add('refresh','経過を読み直す',load,'retry');
   if(steps.childElementCount){if(own.length||!body)next.append(steps);else body.before(steps)}
   content.append(next);
   if(body&&quiet!==true)onShown?.(body);
   // 作業の途中で書かれた質問の全文（回答が届いたら、回答全文で読める）
   if(!received&&data.question){
    const asked=doc('details','full-reply');asked.open=true;asked.append(doc('summary','','AI からの質問'),markdown(data.question,task.key,run,invoke));content.append(asked);
   }
   // 回答全文は初めから開いておく（2026-12-17。折りたたみを開かないと中身が読めないのが手間だった）。閉じれば閉じたまま描き直す
   if(reply.trim()&&!interrupted){
    const full=doc('details','full-reply');full.open=!replyFolded;full.ontoggle=()=>{if(full.isConnected)replyFolded=!full.open};
    full.append(doc('summary','','回答全文'),markdown(reply,task.key,run,invoke));content.append(full);
   }
   // 記録は1つに畳む（ふだんは読まない。実行中の技術ログだけは外に出す）
   const records=doc('details','run-records');records.append(doc('summary','','記録'));
   // 実行中は「最新の状況」の1行が代わりになる（この行は自動では進まない）
   if(!live){
    const lastReport=data.operations.filter(([label,body])=>label==='AIの報告'&&body.trim()).at(-1)?.[1];
    const work=turn.work_note.trim()||(summary[0]==='具体的な作業の記録なし'?lastReport:null)||summary[0];
    const facts=doc('dl','run-facts');
    facts.append(doc('dt','','作業'),doc('dd','',work));
    records.append(facts);
   }
   const evidence=doc('details','operation-details');evidence.append(doc('summary','','依頼・成果の内訳'));
   evidence.append(doc('h4','','依頼'),markdown(turn.request||'依頼本文なし',task.key,run,invoke));
   if(turn.result_note.trim())evidence.append(doc('h4','','記録された成果'),doc('p','prose',turn.result_note.trim()));
   records.append(evidence);content.append(records);
   if(data.operations.length){
    const details=doc('details','operation-details'),list=doc('ol','operation-list');
    details.append(doc('summary','','処理履歴 '+data.operations.length+'件'),list);
    for(const [label,detail] of data.operations){
     const row=doc('li');if(detail){const step=doc('details');step.append(doc('summary','',label),doc('p','',detail));row.append(step)}else row.append(doc('strong','',label));
     list.append(row);
    }
    records.append(details);
   }
   if(data.log.trim()||data.stage.trim()){
    const details=doc('details','technical-log'),pre=doc('pre','live-log',data.log.trim()||data.stage.trim());details.append(doc('summary','','技術ログ'),pre);(live?content:records).append(details);
    // 実行中は、ログの末尾を開いて見せる（自動で進む）
    if(live){details.open=true;details.classList.add('live');pre.scrollTop=pre.scrollHeight;shown.pre=pre}
   }
   if(opened)for(const d of content.querySelectorAll('details'))if(opened.has((d.querySelector(':scope>summary')?.textContent||'').replace(/\d+/g,'')))d.open=true;
   return;
  }
  const review=data.review;
  const compare=doc('section','review-compare');
  const expected=doc('div','expected'),actual=doc('div','actual');
  expected.append(doc('h3','','依頼したこと'),markdown(turn.request||'依頼本文なし',task.key,run,invoke));
  expected.append(doc('h4','','タスクの受入条件'),doc('p','prose',task.condition||'未設定'));
  compare.append(expected,actual);content.append(compare);
  const hasOutput=!!data.revision && !/^(?:you.ve hit your .*limit|usage limit reached|rate limit exceeded)/i.test(data.output.trim());
  actual.append(doc('h3','','この依頼の結果'));
  if(data.output)actual.append(markdown(data.output,task.key,run,invoke));
  else actual.append(doc('p','muted',turn.failed?'実行エラーのため成果はありません。':'成果はまだ届いていません。'));
  text('この成果に対するAIチェック',data.check?.body||(data.check?'結果待ち':'記録なし'));
  if(!hasOutput)return;
  const field=doc('textarea');field.placeholder='修正点・判定メモ';field.setAttribute('aria-label',field.placeholder);field.value=review?.note||'';
  const status=doc('p','review-status',review?'保存済み：'+review.verdict:'未判定');
  const actions=doc('div','actions');
  let savedNote=review?.note||'';
  const draft=btn('修正点を返信の下書きに追加',()=>onReply(savedNote),'reply','primary');
  draft.hidden=review?.verdict!=='要修正';
  async function save(verdict){
   if(verdict==='要修正'&&!field.value.trim()){tell(status,'修正点を入力してください',true);field.focus();return}
   for(const b of actions.children)b.disabled=true;
   try{await invoke('save_review',{key:task.key,run,expected:data.revision,verdict,note:field.value});tell(status,'保存済み：'+verdict);savedNote=field.value;draft.hidden=verdict!=='要修正'}
   catch(e){tell(status,String(e),true)}finally{for(const b of actions.children)b.disabled=false}
  }
  actions.append(btn('合格を記録',()=>save('合格'),'done'),btn('要修正を記録',()=>save('要修正'),'improve'));
  content.append(doc('h3','','利用者の品質判定'),status,field,actions,draft);
 }
 // 自動の読み直し（main.js の tick）から呼ぶ。回答待ちの途中経過だけを進める：
 // 様子が変わった・回答が届いた → 途中経過の所だけを読み直す。実行中のまま → 時間・最後の記録・ログの末尾だけを差し替える
 panel.tick=async()=>{
  if(tab!=='progress'||!shown||!panel.isConnected)return;
  const g=mine();
  if((g?.kind||'')!==shown.kind||!!g?.question!==!!shown.question){await load(true);return}
  if(shown.kind!=='running')return;
  let data;try{data=await invoke('inspect_run',{key:task.key,run})}catch{return}
  if(!panel.isConnected||!shown)return;
  if(data.revision||(data.question||'')!==shown.question){await load(true);return}
  if(shown.line){const text=liveLine(g);if(shown.line.textContent!==text)shown.line.textContent=text}
  if(shown.quiet)paintQuiet(shown.quiet,g);
  if(shown.now)paintLatest(shown.now,data);
  const log=data.log.trim()||data.stage.trim();
  if(shown.pre&&log&&shown.pre.textContent!==log){const pre=shown.pre,stick=pre.scrollTop+pre.clientHeight>=pre.scrollHeight-4;pre.textContent=log;if(stick)pre.scrollTop=pre.scrollHeight}
 };
 if(tab!=='request')load();return panel;
}

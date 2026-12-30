// 「次にすること」の候補を決める。AI の回答から、決めること（表）・次にすること・次の候補・問いを読み、優先度の高い順に5つまで並べる。
// 機械的な見分け（見出し・表・文の終わり）だけで、AI は使わない。回答から読めないときも、状態に合わせた候補で5つにする。
const ASK=/(?:[？?]|(?:ください|下さい|お願いします|お願いいたします|でしょうか|ますか|ですか)[。]?)$/;
const QUESTION=/(?:[？?]|(?:でしょうか|ますか|ですか)[。]?)$/;
const OPEN_QUESTION=/(?:どれ|どちら|どの|どう|どこ|何|なに|いつ|誰|だれ|いくつ|いくら|なぜ|それとも)/;
// 問い・お願いの形でも、返事を求めていない文（一覧の「あなたの回答待ち」に数えない）：記号だけの「??」（git status の印など）、起きたときだけの案内（〜の場合は〜してください）、止める注意（〜しないでください）。
// 「その場合は番号で返信してください」のように答え方を頼む文は、問いのまま残す
const MARK=/(?:^|\s)[？?]+$/,ADVICE=/(?:場合(?:は|には)|(?:たら|だら|なら|ときは|時は)、).*(?:ください|下さい)。?$|(?:ないで|無いで)(?:ください|下さい)。?$/,REPLY=/(?:返信|返事|回答|答え|教えて|知らせ|選ん|選択|決め|指定|指示|ご判断|共有|許可|承認|送っ|貼っ|添付|見せ)/;
const asksReply=v=>!MARK.test(v)&&(QUESTION.test(v)||!ADVICE.test(v)||REPLY.test(v));
// 「していません」だけでは拾わない：「流用していません」「追加していません」は、わざとしなかった説明のことが多い
const PENDING=/(?:(?:反映|実装|実行|実施|確認|検証|テスト|マージ|コミット|push|公開|修正|対応|完了)(?:は|を|も)?(?:まだ)?(?:していません|していない|しておりません|できていません|できていない)|未実施|未確認|未検証|未マージ|未対応|未着手|未完了|確かめていません|確かめていない|まだです|残っています|残っている|これからです)/;
const STEPS=/^(?:次にすること|次のアクション|次のステップ|残作業|Next steps)$/i,IDEAS=/^次の候補$/;
const MAX=5,RANK=['最優先','高','中','低'];

const plainText=s=>s.replace(/!?\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*|`/g,'').trim();
const bullet=/^(?:[-*+・]|\d+[.)）])\s*/;
const cut=(s,n)=>[...s].length>n?[...s].slice(0,n).join('')+'…':s;
const firstSentence=s=>(splitLine(s)[0]||s).trim().replace(/。$/,''); // かっこの中の「？」では切らない

// コードの囲みを除いた行
function bodyLines(text){
 const out=[];let fence=false;
 for(const raw of String(text||'').split(/\r?\n/)){
  if(/^\s*(?:```|~~~)/.test(raw)){fence=!fence;continue}
  if(!fence)out.push(raw);
 }
 return out;
}
const headingOf=line=>{
 const m=line.trim().match(/^#{1,6}\s*(.+?)\s*#*$/)||line.trim().match(/^\*\*([^*]+)\*\*$/);
 return m?plainText(m[1]).replace(/[：:]$/,'').trim():null;
};

// 1行を文に分ける。かっこ（「」『』（））の中の「？」「。」では切らない：「？ 承認待ち」のような札の名前や引用を、問いと読み違えないため
const TERM='。！？?!',OPEN='「『（(',CLOSE='」』）)';
function splitLine(line){
 const out=[];let cur='',depth=0,ended=false;
 for(const ch of line){
  if(ended&&!TERM.includes(ch)){out.push(cur);cur=''}
  cur+=ch;
  if(OPEN.includes(ch))depth++;else if(CLOSE.includes(ch)&&depth>0)depth--;
  ended=depth===0&&TERM.includes(ch);
 }
 if(cur)out.push(cur);
 // かっこが閉じていない行は、前と同じ切り方に戻す
 return depth?line.match(/[^。！？?!]+[。！？?!]*/g)||[]:out;
}
// 回答を文に分ける。見出し・表・コードの囲みは読まない
export function sentences(text){
 const out=[];
 for(const raw of bodyLines(text)){
  const line=raw.trim();
  if(!line||/^(?:#|\||>|固定ID[： :])/.test(line))continue;
  for(const part of splitLine(plainText(line).replace(bullet,''))){const v=part.trim();if(v)out.push(v)}
 }
 return out;
}

// 「次にすること」などの節の箇条書きを、担当・題・中身に分ける
const PERSON='(?:AI|利用者|オーナー|あなた|本人|管理者|ユーザー|秘書|各?参加者)';
const OWNER=new RegExp('^('+PERSON+'(?:[・＋+／/、と]'+PERSON+')*)(?:担当)?\\s*(?:[（(]([^）)]*)[）)])?\\s*(?:[｜|]\\s*([^—：:　]+?))?\\s*(?:—|–|：|:|　|\\s-\\s)\\s*(.+)$');
function stepOf(line){
 let text=plainText(line.trim().replace(bullet,'').replace(/^\[[ xX]\]\s*/,'')),rank='';
 const p=text.match(/^【(最優先|高|中|低)】\s*/);if(p){rank=p[1];text=text.slice(p[0].length)}
 const m=text.match(OWNER);
 // 「AI｜<文>」のように、題の後ろに区切り（—・：）がない形：担当だけを外す（前は「AI｜…」が題に残り、担当も AI 扱いだった）
 if(!m){const b=text.match(new RegExp('^('+PERSON+'(?:[・＋+／/、と]'+PERSON+')*)\\s*[｜|]\\s*(.+)$'));return b?{who:/^AI(?:・AI)*$/.test(b[1])?'ai':'you',rank,topic:'',text:b[2].trim()}:{who:'ai',rank,topic:'',text}}
 return {who:/^AI(?:・AI)*$/.test(m[1])?'ai':'you',rank,topic:(m[3]||'').trim(),text:(m[2]?'（'+m[2]+'）':'')+m[4].trim()};
}
function listUnder(text,name){
 const out=[];let on=false;
 for(const raw of bodyLines(text)){
  const heading=headingOf(raw);
  if(heading!==null){on=name.test(heading);continue}
  // 字下げした行は、上の項目の内訳なので数えない
  if(on&&/^ ?(?:[-*+・]|\d+[.)）])\s*/.test(raw)&&!/^\s*[-*+]\s*\[[xX]\]/.test(raw)&&!/^\s*(?:[-*_]\s*){3,}$/.test(raw))out.push(stepOf(raw));
 }
 return out.filter(v=>v.text);
}

// 名前の合う節を除いた本文
function without(text,name){
 let off=false;
 return bodyLines(text).filter(raw=>{const h=headingOf(raw);if(h!==null)off=name.test(h);return !off}).join('\n');
}

// 「決めること」と「選択肢」の列がある表を読む
const cells=line=>line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(v=>v.replace(/\\\|/g,'|').trim());
export function decisions(text){
 const out=[],lines=bodyLines(text);
 for(let i=0;i+1<lines.length;i++){
  if(!lines[i].trim().startsWith('|')||!/^\s*\|[\s:|-]+\|?\s*$/.test(lines[i+1]))continue;
  const head=cells(lines[i]).map(plainText),what=head.findIndex(v=>/^(?:決めること|決めていただ|決めてほしい|判断すること)/.test(v)),pick=head.findIndex(v=>/^(?:選択肢|候補)$/.test(v));
  const id=head.findIndex(v=>/^(?:ID|番号|No\.?|#)$/i.test(v));
  for(i+=2;i<lines.length&&lines[i].trim().startsWith('|');i++){
   if(what<0||pick<0)continue;
   const row=cells(lines[i]),title=plainText(row[what]||'');if(!title)continue;
   const options=(row[pick]||'').split(/<br\s*\/?>/i).map(plainText).filter(v=>v&&!/^[（(]?(?:自由入力|自由に記入|なし|-|—)[）)]?$/.test(v))
    .map(v=>({best:/^おすすめ[：:]/.test(v),name:v.replace(/^おすすめ[：:]\s*/,'')}));
   out.push({id:id<0?'':plainText(row[id]||''),title,options:[...options.filter(v=>v.best),...options.filter(v=>!v.best)]});
  }
 }
 return out;
}

// 選ぶと返信の欄に入る文（kind:'reply'）か、画面の操作（'check'・'done'・'refresh'）。who：'ai'（AI に頼む）・'you'（あなたがする）・'answer'（答える）・'app'（KAGARI の操作）
const say=(title,detail,text,who='ai',rank='')=>({kind:'reply',title,detail,text,who,rank});
// 利用者が書き足さないと送れない文（答えの欄が空・案が1つに絞られていない）。画面は「送る」の代わりに「書く」を出す（2026-12-23）
const write=v=>({...v,write:true});
// 「D8」「Q1」のような番号だけの題は、初めて見る人には意味が分からない。画面の題には出さず、AI に送る文にだけ残す（2026-12-23）
const CODE=/^[A-Za-z]{1,4}[-_]?\d+(?:[-_.]\d+)*$/;
const CHECK={kind:'check',title:'成果をチェックする',detail:'依頼したことと結果を並べて見て、合格か要修正かを記録します。',who:'app'};
const DONE={kind:'done',title:'完了にする',detail:'ここまででよければ、このタスクを閉じます（元に戻せます）。',who:'app'};
const REFRESH={kind:'refresh',title:'経過を読み直す',detail:'AI の記録をもう一度読み、回答が届いていないか確かめます。',who:'app'};
const FIX=write(say('直してほしい所を伝える','直す所を書き足して送ります。','次の所を直してください。\n・'));
const VERIFY=say('確かめていない所を検証してもらう','AI が、未確認の点を洗い出して確かめます。','この作業でまだ確かめていない点を洗い出し、確かめられるものは実際に検証して、結果を報告してください。');
const IDEA=say('次に進める案を出してもらう','AI が、次の案を優先度を付けて5つ出します。','この結果を踏まえて、次に進める案を5つ、優先度の高い順に、理由を添えて出してください。まだ着手はしないでください。');
// 次に何をするか・どんな案があるかが分からないときの逃げ道（2026-12-23。候補に入らなかったときも、下のボタンで使える）
const EXPLAIN=say('今の状態と次の案を説明してもらう','何が済み、何が残り、次に何をするか（ほかに選べる案も）を、専門用語なしで短くまとめてもらいます。','今の状態を、専門用語を使わずに短く説明してください。済んだこと・残っていること・私が決めることを分けて書き、最後に、私が次にすることを1つと、ほかに選べる案を優先度の高い順に書いてください。まだ作業は進めないでください。');
// 回答から読んだ物ではない、決まった候補の題（手元の集計 audit-next-step.mjs が使う）
export const FIXED_TITLES=[CHECK,DONE,REFRESH,FIX,VERIFY,IDEA,EXPLAIN].map(v=>v.title);
// 候補の出どころの札（2026-12-23）：回答の「次にすること」は残りの作業、「次の候補」は急がない追加の案。どちらも同じ見た目だと、済んだのか・まだ要るのかが分からなかった
const STEP='残りの作業',EXTRA='追加の案';
const as=group=>v=>({...v,group});
// 「利用者：なし」のような、項目がないことを書いた行
const NONE=/^(?:特に)?(?:なし|無し|ありません)(?:$|[。.、（(])/;

function fromDecisions(rows){
 const name=r=>(r.id?r.id+'（'+r.title+'）':r.title);
 if(!rows.length)return [];
 const blank=r=>write(say('答えを書く：'+cut(r.title,48),'',name(r)+'：','answer'));
 if(rows.length===1){
  const r=rows[0];if(!r.options.length)return [blank(r)];
  return r.options.slice(0,3).map(o=>say((o.best?'おすすめ：':'')+cut(o.name,60),r.title,name(r)+'は「'+o.name+'」でお願いします。','answer'));
 }
 const out=[];
 const best=rows.filter(r=>r.options[0]?.best).length;
 if(best||rows.length>2){
  const all=say(best?'おすすめの案で、'+rows.length+'件まとめて答える':rows.length+'件の決めることに、まとめて答える',
   rows.map(r=>cut(r.title,48)+(r.options[0]?.best?' → '+cut(r.options[0].name,48):best?' → 答えを書く':'')).join('\n'),
   rows.map(r=>name(r)+'：'+(r.options[0]?.best?r.options[0].name:r.options.length?'（候補：'+r.options.map(o=>o.name).join(' ／ ')+'）':'')).join('\n'),'answer');
  out.push(best===rows.length?all:write(all));
 }
 for(const r of rows.slice(0,2))out.push(r.options.length?write(say('自分で選ぶ：'+cut(r.title,48),'候補：'+r.options.map(o=>cut(o.name,36)).join(' ／ '),name(r)+'は、次の案でお願いします（1つだけ残してください）。\n'+r.options.map(o=>'・'+o.name).join('\n'),'answer')):blank(r));
 return out;
}
function fromAsks(asks){
 const out=[];
 for(const ask of asks){
  if(QUESTION.test(ask)&&!OPEN_QUESTION.test(ask)){
   out.push(say('「はい」と答える',ask,'「'+ask+'」への返事：はい、お願いします。','answer'));
   if(asks.length===1)out.push(write(say('「いいえ」と答えて、理由を伝える',ask,'「'+ask+'」への返事：いいえ。理由は次のとおりです。\n・','answer')));
  }else out.push(write(say('AI の'+(QUESTION.test(ask)?'問い':'お願い')+'に答える',ask,'「'+ask+'」への返事：','answer')));
 }
 return out;
}
// 継続か完了かを AI に確かめてもらう、決まった1行（本体 src/editor.rs の CONTINUE_OR_COMPLETE の写し。check-next-step.cjs が同じ文かを確かめる）。
// 本体は、返信の本文にこの1行が前後に何も付かない行としてあるときだけ、AI からの完了の知らせを受け付ける（src/ask.rs の allow_completion）。
export const CONTINUE_OR_COMPLETE='このタスクの依頼内容とこれまでの結果を確認してください。残っている作業があれば継続し、すべて完了していればタスクのステータスを「完了」にしてください。';
// 手順の文が決まった1行とまったく同じか。「利用者｜<1行>」は区切りがないので担当が外れずに残る。その形も同じと見る
const closes=s=>[s.text,s.text.replace(new RegExp('^'+PERSON+'\\s*[｜|]\\s*'),'')].includes(CONTINUE_OR_COMPLETE);
const CLOSE_DETAIL='決まった1行だけが返信の欄に入ります。送ると、AI が残りの作業を確かめ、すべて済んでいれば完了にします。';
function fromStep(s){
 // 前に文を付けると本体が合図と見なさないので、決まった1行だけを入れる（Issue #63）
 if(closes(s))return say('継続か完了かを AI に確かめてもらう',CLOSE_DETAIL,CONTINUE_OR_COMPLETE,'ai',s.rank);
 // 題は「対象：操作」。対象だけ（「実通行」など）では、何をするのか分からなかった（2026-12-23）。終わりの（…）は完了の証拠なので、題から外して中身に出す
 const proof=s.text.match(/^(.*[^（(\s])\s*[（(]([^（）()]+)[）)]。?$/),action=proof?proof[1]:s.text,topic=CODE.test(s.topic)?'':s.topic;
 const first=(topic?topic+'：':'')+firstSentence(action),title=cut(first,60);
 // 中身には、題に出ていない残りだけを出す（同じ文を2回読ませない）。題を切ったときは全文
 const rest=splitLine(action).slice(1).join('').trim();
 const detail=title!==first?s.text:[rest,proof?'済んだ目安：'+proof[2]:''].filter(Boolean).join('\n'),line='・'+(s.topic?s.topic+'：':'')+s.text;
 // あなたがする作業は、済んだか・まだかを選んでから送る（2026-12-19 オーナー決定）。選んだだけで「済ませました」と送ると、済んでいない作業が済んだと AI に伝わっていた
 if(s.who==='you')return {...say(title,detail,'次のことを済ませました。続きを進めてください。\n'+line,'you',s.rank),
  notYet:'次のことは、まだ済んでいません。やり方を教えてください。\n'+line+'\nどの画面を開き、何を押す（入力する）かを、順番に、専門用語を使わずに書いてください。あなたが代わりにできる所があれば、始める前に教えてください。',
  result:'次のことについて、結果・答えを知らせます。\n'+line+'\n結果・答え：'};
 return say(title,detail,'次の作業を進めてください。\n'+line,'ai',s.rank);
}
// 優先度の札を付けて、高い順に5つまで。残りの作業と問いへの答えは、追加の案・決まった候補より必ず上に置く（2026-12-23）。いちばん上だけが「最優先」。optional：完了したタスク（急ぐものはない）
function ranked(list,optional){
 const seen=new Set(),order=v=>(v.who==='answer'||v.group===STEP&&!v.bundle?0:RANK.length)+RANK.indexOf(v.rank);
 const kept=list.filter(v=>!seen.has(v.title+'\n'+v.detail)&&seen.add(v.title+'\n'+v.detail));
 const top=kept.map((v,i)=>({...v,rank:v.rank||(i<3?'高':'中')})).sort((a,b)=>order(a)-order(b)).slice(0,MAX);
 return top.map((v,i)=>({...v,rank:optional?'任意':i===0?'最優先':v.rank==='最優先'?'高':v.rank}));
}
const low=(list,rank='低')=>list.map(v=>({...v,rank}));

// 案内（2026-12-23 オーナー指摘「次になにをするのか…分からない」→「何がかいぜんされたか分かりません」）：
// 長い1文では、前との違いも、だれの番かも目に入らなかった。だれの番かは札（badge）にして、案内は件数などの短い文だけにする。次の一手は、すぐ下のいちばん上の候補で見せる。
// 担当の札（画面の run-panel.js も使う）
export const WHO={ai:'AI に頼む',you:'あなたがする',answer:'AI に答える',app:'KAGARI の操作'};
// tone：札の色。'you'（あなたが動く）・'ai'（AI に頼む）・'rest'（急ぐ物はない）
function leadOf({choices,rows,answers,steps,pending,ideas,open,fix,settled,done}){
 const say=(badge,tone,lead)=>({badge,tone,lead}),ask='AI に頼む番';
 if(answers.length)return say('あなたの答え待ち','you',(rows.length?rows.length+'件の':'')+'質問に答えてください。');
 if(done)return say('完了','rest','することはありません。');
 if(fix.length)return say(ask,'ai','直してほしい所を送ってください。');
 if(steps.length){
  const yours=steps.filter(s=>s.who==='you').length,rest=steps.length-yours;
  return say(...(choices[0].who==='you'?['あなたの番','you']:[ask,'ai']),'残りの作業 '+steps.length+'件（'+[yours&&'あなた '+yours+'件',rest&&'AI '+rest+'件'].filter(Boolean).join('・')+'）');
 }
 if(pending.length)return say(ask,'ai','まだ済んでいない所が '+pending.length+'件あります。');
 // 「次にすること」の節がないことしか分からないので、「終わっている」とは言い切らない。本文に「マージしていません」などの文があれば、閉じる前に読むように添える（拾いすぎもあるので「かもしれない」）
 if(ideas.length)return say('あなたが選ぶ番','rest','残りの作業は挙がっていません。よければ「完了にする」を押してください。'
  +(open?'済んでいないかもしれない所が '+open+'件あります（回答全文）。':''));
 return settled?say('閉じられます','rest','「完了にする」を押してください。')
  :say('あなたが確かめる番','you','結果を確かめて、よければ「完了にする」を押してください。');
}
// 回答の題（1行目の見出し）が、何をしたかを言い切る文なら返す。「結論」「結果のまとめ」のような名前だけの見出しは使わない
export function headline(reply){
 const m=String(reply||'').replace(/^\uFEFF/,'').trimStart().split(/\r?\n/)[0].match(/^#{1,2}\s+(.+?)\s*#*$/),v=m?plainText(m[1]):'';
 return /(?:ました|ません|です|ます|でした)(?:[（(][^）)]*[）)])?[。！]?$/.test(v)?v:'';
}
// 回答のあと、次に動くのは誰か。一覧の札に使う。詳細の案内と食い違わないよう、同じ見分けを通す
// 'waiting'：決めることの表・問いがあり、あなたの返事を待っている。'yours'：「次にすること」に、あなたが担当の項目がある。''：報告だけ（続きを頼むか、完了にするか）
export const replyTurn=reply=>nextStep({reply}).turn;

// 状態と回答から、案内の1行（lead）と候補（choices）を返す。go：候補がないときに、いちばんに押すボタン（'latest'・'refresh'・''）
// more：5つに入りきらなかった「次にすること」の数
// question：回答が届く前に、作業の途中で書かれた質問
export function nextStep({reply='',question='',request='',waiting=false,running=false,approval=false,stopped=false,interrupted=false,limited=false,badModel=false,verdict='',note='',done=false,latest=true}={}){
 const none={choices:[],more:0,go:''};
 if(!latest)return {...none,lead:'これは前の会話です。',go:'latest'};
 const asked=(waiting||interrupted)&&!approval?fromDecisions(decisions(question)):[];
 if(interrupted||waiting&&stopped){
  const resume='前の作業は途中で止まりました。ここまでに済んだことを確かめて、残りを続けてください。';
  const again=!interrupted&&request.trim()?say('同じ依頼をもう一度送る','止まった依頼の文を、そのまま入れます。',request.trim()):say(limited?'時間をおいて、続きを頼む':'続きを頼む',limited?'利用上限が戻ってから送ります。':'済んだ所を確かめてから、残りを進めてもらいます。',resume);
  const other=say('別の AI・モデルで続きを頼む','返信の欄で AI かモデルを選び直してから送ります。',resume);
  const rest=[say('作業を小さく分けて頼む','はじめの1つだけを進めてもらい、途中で止まりにくくします。','前の作業は途中で止まりました。残りを小さな作業に分けて一覧にし、はじめの1つだけを進めて報告してください。'),
   say('止まった理由と直し方を説明してもらう','原因と、あなたがすることを短くまとめてもらいます。','前の作業が止まった理由と、次に私がすることを、専門用語を使わずに短く説明してください。まだ作業は進めないでください。'),REFRESH];
  if(asked.length)return {...none,badge:'あなたの答え待ち',tone:'you',lead:'AI は質問を残して止まりました。答えを送ると、続きを進めます。',choices:ranked([...asked,...low([again,other],'中')])};
  return {...none,badge:'あなたの番',tone:'you',lead:'AI が途中で止まりました。続け方を選んでください。',
   choices:ranked([...(badModel||limited?[other,again]:[again,other]),...low(rest.slice(0,1),'中'),...low(rest.slice(1))])};
 }
 if(waiting&&approval)return {...none,badge:'あなたの番',tone:'you',lead:'上のコマンドを、許可するか拒否するか選んでください。'};
 if(waiting&&running&&asked.length)return {...none,badge:'あなたの答え待ち',tone:'you',lead:'AI から質問があります。答えは先に書いておけます。送れるのは、今の作業が終わってからです。',choices:ranked(asked)};
 if(waiting&&running)return {...none,badge:'AI が作業中',tone:'ai',lead:'終わるまで待ってください。結果は自動で出ます。'};
 if(waiting)return {...none,lead:'AI の回答を待っています。',go:'refresh'};

 const rows=decisions(reply),ids=rows.map(r=>r.id).filter(Boolean);
 // 「Q1 を決める」という項目は、決めることの表から作る候補と重なるので外す
 // 「利用者：なし」のような行は、作業ではないので候補にも件数にも入れない
 const steps=listUnder(reply,STEPS).filter(s=>!NONE.test(s.text)&&!NONE.test(s.topic)&&!(s.who==='you'&&rows.length&&/決め(?:る|て|ます)/.test(s.topic+s.text)&&(!ids.length||ids.some(id=>(s.topic+s.text).includes(id)))));
 const ideas=listUnder(reply,IDEAS).filter(s=>!NONE.test(s.text)),all=sentences(reply),listed=steps.length+ideas.length;
 const asks=rows.length?[]:all.filter(v=>(listed?QUESTION:ASK).test(v)&&asksReply(v)).slice(-2);
 const pending=listed||rows.length?[]:all.filter(v=>!ASK.test(v)&&PENDING.test(v)).slice(0,2);
 // 案だけの回答で、本文（「次の候補」の節の外）に、まだ済んでいないと読める文がいくつあるか
 const open=ideas.length&&!steps.length?sentences(without(reply,IDEAS)).filter(v=>!ASK.test(v)&&PENDING.test(v)).length:0;
 const answers=[...fromDecisions(rows),...fromAsks(asks)],own=steps.map(fromStep).map(as(STEP));
 const fix=verdict==='要修正'?[say('修正点を伝えて、直してもらう',note.trim()?cut(note.trim(),80):'直す所を書き足して送ります。','次の所を直してください。\n・'+note.trim())].map(as(STEP)):[];
 // 決まった1行は、ほかの作業とまとめると前に文が付いて合図にならないので、まとめに入れない
 const helpers=steps.filter(s=>s.who==='ai'&&!closes(s));
 const bundle=helpers.length>1?[say('AI の作業'+helpers.length+'件をまとめて頼む','上から順に、できる所まで進めてもらいます。','次の作業を、上から順にできる所まで進めてください。\n'+helpers.map(s=>'・'+(s.topic?s.topic+'：':'')+s.text).join('\n'),'ai','中')].map(v=>({...v,group:STEP,bundle:true})):[];
 const more=pending.map(v=>say('残りの作業を進めてもらう',v,'次の点がまだ済んでいません。続きを進めてください。\n・'+v)).map(as(STEP));
 const found=[...fix,...answers,...own,...ideas.map(fromStep).map(v=>({...v,rank:v.rank||'中',group:EXTRA})),...more];
 const settled=verdict==='合格',closing=done?[]:[DONE];
 // 回答から読めた候補の後ろを、状態に合わせた候補で埋める。
 // 回答に残りの作業も案もないとき（依頼文は「残件がなければ次にすることの節は不要」と頼んでいる）は、確かめて閉じるのが次の一手なので「完了にする」を上げる
 const fill=found.length?[...bundle,...(settled?low(closing,'中'):low([CHECK],'中')),...low([VERIFY,EXPLAIN,IDEA,...(settled?[]:closing)])]
  :settled||done?[...closing,...low([IDEA,VERIFY],'中'),...low([FIX,EXPLAIN])]
  :[CHECK,...low(closing,'高'),...low([IDEA,FIX],'中'),...low([VERIFY])];
 const choices=ranked([...found,...fill],done),shown=new Set(choices.map(v=>v.text));
 const {badge,tone,lead}=leadOf({choices,rows,answers,steps,pending,ideas,open,fix,settled,done});
 const turn=answers.length?'waiting':steps.some(s=>s.who==='you')?'yours':'';
 // help：いつも同じ場所のボタンで出す「説明してもらう」（候補に入っていても、画面では候補から外してボタンだけにする）
 return {lead,badge,tone,turn,choices,more:own.filter(v=>!shown.has(v.text)).length,go:'',help:done?null:EXPLAIN};
}

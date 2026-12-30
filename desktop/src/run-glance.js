// いちばん新しい依頼の様子（一覧の札・見出しの数・詳細の途中経過）。
// 色だけで区別しない：印と文字の両方を出す。札は短い語だけで、くわしい理由は重ねたときに出す。
export const KINDS={approval:['？','承認待ち'],running:['▶','実行中'],stopped:['■','止まった'],answered:['●','回答あり'],waiting:['◆','あなたの回答待ち'],yours:['◇','あなたの作業待ち'],unsent:['－','AI 未依頼'],error:['！','エラー'],limit:['！','上限で中断']};
export const DETAIL={
 approval:'AI がコマンドを実行してよいか、あなたの承認を待っています（答えるまで作業は進みません）',
 running:'AI が依頼を実行中です',
 stopped:'回答もエラーもないまま、実行のプロセスが終わっています（または確かめられません）',
 answered:'回答が届いています',
 waiting:'AI があなたの返事を待っています（決めること・質問があります）。タスクを開くと「次にすること」から答えられます',
 yours:'回答が届いています。「次にすること」に、あなたが担当の項目があります',
 unsent:'このタスクから AI へ依頼をまだ送っていません',
 error:'実行エラーで止まりました',
 limit:'AI の利用上限で中断しました',
};
// 見出しに数を出す様子（押すと、その様子のタスクだけの一覧になる）
export const COUNTED=['approval','waiting','yours','running','stopped'];
// 画面に出す様子：回答が届いた回は、次に動く人（g.turn。main.js の loadGlance が付ける）で waiting・yours に分ける。どちらでもなければ answered（回答あり）。
// 本体の様子（g.kind）は answered のまま。返信を送ると新しい回になるので、この様子は自然に消える
export const viewKind=g=>!g?'':g.question?'waiting':g.kind==='answered'&&g.turn||g.kind;
// 作業の途中で書かれた質問がある回：本体の asking・asked を、実行中・止まったのまま「質問あり」の印を付けた形にそろえる（回答が届くまで質問が見えなかった。2026-12-30）
const ASKED={asking:'running',asked:'stopped'};
export const withQuestion=g=>ASKED[g.kind]?{...g,kind:ASKED[g.kind],question:true}:g;
// 読み直しの間隔（ミリ秒）：実行中・承認待ちのタスクがあるとき・ないとき
export const FAST=5000,SLOW=20000;
// AI のプロセスが動いている様子（読み直しを速くする）
export const LIVE=['running','approval'];
// 実行中でも、最後の記録からこれより長く新しい記録がなければ「動きがない」と添える。
// プロセスは生きているので「止まった」にはしない（AI が長いコマンドや時刻待ちの中にいることがある。2026-12-16 に、
// Codex が「00:00 まで待機」と報告したあと約10時間、記録が増えずに「実行中」とだけ出ていた）
export const QUIET=30*60000;
export function quietFor(g,now){
 return g?.kind==='running'&&g.last&&now-g.last>=QUIET?elapsed(g.last,now):'';
}

export function elapsed(from,now){
 if(!from)return '';
 const m=Math.max(0,Math.floor((now-from)/60000));
 return m<1?'1分未満':m<60?m+'分':Math.floor(m/60)+'時間'+(m%60?m%60+'分':'');
}
export function clock(ms){
 if(!ms)return '記録なし';
 const d=new Date(ms),two=v=>String(v).padStart(2,'0');
 return two(d.getHours())+':'+two(d.getMinutes());
}
export function badgeText(g,now){
 const [mark,label]=KINDS[viewKind(g)]||['',''];
 return mark+' '+label+(g.kind==='running'&&g.started?' '+elapsed(g.started,now):'');
}
export function badgeTitle(g,now){
 const parts=[DETAIL[viewKind(g)]||''];
 if(g.started)parts.push('開始 '+clock(g.started)+(g.kind==='running'?'（'+elapsed(g.started,now)+'）':''));
 const quiet=quietFor(g,now);
 if(g.last)parts.push('最後の記録 '+clock(g.last)+(quiet?'（'+quiet+'、新しい記録なし）':''));
 return parts.filter(Boolean).join('　·　');
}
// 実行中の「最新の状況」の1行：時刻・直近の動き・AI の最後の報告。
// latest は記録の latest-event.txt（「時:分:秒　種類　内容」。動きのたびに書き換わる）、operations は処理履歴。
// ツールの出力の中身は出さない（下の技術ログで読める）。最後の項目は、時刻の付いた記録があったか
const EVENTS={AI:'AIの報告',file_change:'ファイル変更',web_search:'ウェブ検索',mcp_tool_call:'ツール呼び出し',collab_tool_call:'他のAIへ依頼'};
export function latestLine(latest,operations){
 const plain=v=>String(v||'').replace(/\*\*|`/g,'').replace(/\s+/g,' ').trim();
 const [,time='',kind='',body='']=/^(\d\d:\d\d:\d\d)　([^　]+)　?([\s\S]*)$/.exec(String(latest||'').trim())||[];
 const report=operations.filter(([label,text])=>label==='AIの報告'&&text.trim()).at(-1)?.[1];
 const move=kind?EVENTS[kind]||kind:operations.at(-1)?.[0]||'';
 return {time,move:move||'AI の最初の記録を待っています',report:plain(kind==='AI'?body:report),timed:!!time};
}
// 変わったかどうかを見分ける印（台帳の更新時刻と、タスクごとの回と様子。時間の進みは入れない）
export function signature(stamp,map){
 return stamp+'|'+[...map].map(([key,g])=>key+':'+g.run+':'+viewKind(g)).sort().join(',');
}

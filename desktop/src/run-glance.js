// いちばん新しい依頼の様子（一覧の札・見出しの数・詳細の途中経過）。
// 色だけで区別しない：印と文字の両方を出す。札は短い語だけで、くわしい理由は重ねたときに出す。
export const KINDS={running:['▶','実行中'],stopped:['■','止まった'],answered:['●','回答あり'],error:['！','エラー'],limit:['！','上限で中断']};
export const DETAIL={
 running:'AI が依頼を実行中です',
 stopped:'回答もエラーもないまま、実行のプロセスが終わっています（または確かめられません）',
 answered:'回答が届いています',
 error:'実行エラーで止まりました',
 limit:'AI の利用上限で中断しました',
};
// 見出しに数を出す様子（押すと、その様子のタスクだけの一覧になる）
export const COUNTED=['running','stopped'];
// 読み直しの間隔（ミリ秒）：実行中のタスクがあるとき・ないとき
export const FAST=5000,SLOW=20000;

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
 const [mark,label]=KINDS[g.kind]||['',''];
 return mark+' '+label+(g.kind==='running'&&g.started?' '+elapsed(g.started,now):'');
}
export function badgeTitle(g,now){
 const parts=[DETAIL[g.kind]||''];
 if(g.started)parts.push('開始 '+clock(g.started)+(g.kind==='running'?'（'+elapsed(g.started,now)+'）':''));
 if(g.last)parts.push('最後の記録 '+clock(g.last));
 return parts.filter(Boolean).join('　·　');
}
// 変わったかどうかを見分ける印（台帳の更新時刻と、タスクごとの回と様子。時間の進みは入れない）
export function signature(stamp,map){
 return stamp+'|'+[...map].map(([key,g])=>key+':'+g.run+':'+g.kind).sort().join(',');
}

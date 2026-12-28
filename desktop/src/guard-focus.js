// SHIRANUI の検知を「確認する」と「記録のみ」に分け、同じ動きを1行にまとめる（画面の見せ方だけ。検知の記録・点数・判断は変えない）。
// 分け方は SHIRANUI の点数の段のまま：注意（50点）以上と、「要確認」と判断した形を「確認する」に入れる。
// 「問題なし」と判断しても、SHIRANUI が注意以上に残した物（もともと高・緊急）は「確認する」から外さない。
// AI の作業から出た物も、それだけでは外さない（外す判断は人が SHIRANUI でする）。
export const RULES={office_script_network:'Office起点の外部通信',office_script:'Officeからスクリプト起動',encoded_shell:'PowerShellのエンコード指定',script_network:'スクリプトの外部通信',script_start:'スクリプト実行ツールの起動',login_failure:'ログオン失敗',
 novel_launch:'初めての起動の組み合わせ',novel_program:'初めてのプログラム',novel_network:'初めての外部通信',novel_drop:'初めての場所に実行ファイル',novel_task:'初めてのスケジュールタスク',novel_lsass:'初めて LSASS を開いたプログラム',novel_autorun:'初めての自動起動の登録',novel_driver:'初めてのドライバ',
 lsass_access:'LSASS のメモリへの接触',autorun_set:'自動起動の登録',defender_detection:'Defender の検出',defender_action_failed:'Defender の対処の失敗',defender_disabled:'Defender の無効化',defender_tamper:'Defender の改ざん防止',defender_exclusion:'Defender の除外の変更'};
export const ruleName=rule=>RULES[rule]||rule||'検知';
const LEVELS=['low','medium','high','critical'];
export const level=v=>LEVELS.indexOf(v.severity);
// 分からない重要度は、見落とさないように「確認する」に入れる
export const needsLook=v=>level(v)!==0||v.verdict==='suspicious';
const file=p=>String(p||'').split(/[\\/]/).pop();
// 起動のたびに変わる所だけをまとめる：Temp の直下のフォルダー名・識別子・版の数字。ファイル名と、その下の道すじは残す
export const shape=p=>String(p||'').toLowerCase()
 .replace(/(\\appdata\\local\\temp\\)[^\\]+\\/,'$1*\\')
 .replace(/\{?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?/g,'*').replace(/[0-9a-f]{8,}/g,'*').replace(/\d+/g,'#');
// 起動のたびに名前が変わりうる、Temp の下のフォルダーから動いたか
export const perRunFolder=p=>/\\appdata\\local\\temp\\[^\\]+\\/i.test(String(p||''));
const parent=v=>file(v.path?.nodes?.at(-2)?.image).toLowerCase().replace(/\d+/g,'#');
// 確認する物は場所まで見て分ける。記録のみの物は、プログラムの名前までで広くまとめる
const keyOf=v=>[v.rule,needsLook(v)?shape(v.image):file(v.image).toLowerCase(),parent(v),needsLook(v)].join('|');
// 同じ動きの検知を1つにまとめる。並びは、点数の高い順 → 新しい順。items は新しい順（まとめた検知は全部残す）
export function groupAlerts(rows){
 const map=new Map(),time=v=>Date.parse(v.last_utc)||0;
 for(const v of rows){const key=keyOf(v);if(!map.has(key))map.set(key,[]);map.get(key).push(v)}
 return [...map.values()].map(items=>{
  items.sort((a,b)=>time(b)-time(a));
  const top=items.reduce((a,b)=>(b.score||0)>(a.score||0)?b:a);
  return {items,latest:items[0],top,look:needsLook(items[0]),count:items.reduce((n,v)=>n+(v.occurrences||1),0),parent:parent(items[0])};
 }).sort((a,b)=>level(b.top)-level(a.top)||(b.top.score||0)-(a.top.score||0)||time(b.latest)-time(a.latest));
}
// SHIRANUI が保存している検知のうち、段ごとに何件がここに来ているか（書き出しの scope。文は SHIRANUI の履歴の足元と同じ）。
// 件数のない古い書き出し・形の合わない物は null
const TIERS=[['important','緊急・高・要確認'],['medium','注意'],['low','低']];
export function feedScope(scope){
 const tiers=TIERS.map(([key,label])=>({label,shown:scope?.[key]?.shown,total:scope?.[key]?.total}));
 if(!tiers.every(t=>Number.isInteger(t.shown)&&Number.isInteger(t.total)&&t.shown>=0&&t.total>=t.shown))return null;
 const n=v=>v.toLocaleString('ja-JP');
 return {text:'保存している記録のうち、新しい順に '+tiers.map(t=>t.label+' '+n(t.shown)+' / '+n(t.total)+'件').join('、')+' を表示。',cut:tiers.some(t=>t.shown<t.total)};
}
// 渡された検知がいつからの物か。full は、件数のない古い書き出し（新しい200件だけ）の上限に当たっているか
export const FEED_LIMIT=200;
export function feedSpan(rows,scope){
 const times=rows.flatMap(v=>[Date.parse(v.first_utc),Date.parse(v.last_utc)]).filter(Number.isFinite);
 return times.length?{from:Math.min(...times),to:Math.max(...times),full:rows.length>=FEED_LIMIT,sent:feedScope(scope)}:null;
}

// 会話の題。依頼の文から、何の会話かが分かる1行を作る（会話履歴・依頼一覧・詳細で同じ題を使う）。
// 「次にすること」から送った依頼は1行目が決まり文句で、どれも同じに見える。決まり文句は外し、次の行の中身を題にする（2026-12-23）。
// 決まり文句は next-step.js が作る文。文を変えて合わなくなっても、1行目がそのまま題になるだけで壊れない。
const LEADS=[
 [/^次の作業を(?:、上から順にできる所まで)?進めてください。?$/,''],
 [/^次のことを済ませました。続きを進めてください。?$/,'済ませた：'],
 [/^次の点がまだ済んでいません。続きを進めてください。?$/,'残り：'],
 [/^次のことは、まだ済んでいません。やり方を教えてください。?$/,'やり方：'],
 [/^次の所を直してください。?$/,'直す：']
];
// 中身の行がない決まり文句は、短く言いかえる
const SHORT=[
 [/^このタスクの依頼内容とこれまでの結果を確認してください。残っている作業があれば継続し/,'残っている作業の確認と続き'],
 [/^前の作業は途中で止まりました。ここまでに済んだことを確かめて/,'途中で止まった作業の続き']
];
const ITEM=/^(?:[-*+]\s+|・\s*|\d+[.)）]\s*)/;
const OWNER=/^(?:AI|利用者|オーナー|あなた)(?:・(?:AI|利用者|オーナー|あなた))*\s*[｜|]\s*/;
const clean=s=>s.replace(/!?\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*|`/g,'').trim().replace(/^#{1,6}\s+/,'').replace(ITEM,'').replace(/^【(?:最優先|高|中|低)】\s*/,'').replace(OWNER,'').trim();

export function turnTitle(request){
 const all=String(request||'').replace(/^\uFEFF/,'').replace(/^\s*今回の依頼[：:]/,'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
 const lines=all.filter(v=>!/^!\[[^\]]*\]\([^)]*\)$/.test(v)&&clean(v));
 if(!lines.length)return all.length?'画像付きの依頼':'依頼';
 const lead=LEADS.find(([form])=>form.test(lines[0]));
 if(lead&&lines[1]){
  const more=lines.slice(2).filter(v=>v.startsWith('・')).length;
  return lead[1]+clean(lines[1])+(more?'　ほか'+more+'件':'');
 }
 return SHORT.find(([form])=>form.test(lines[0]))?.[1]||clean(lines[0]);
}

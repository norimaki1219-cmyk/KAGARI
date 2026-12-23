// 「次にすること」の候補づくりの検証（画面は使わない。回答は架空の物）。
const assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
(async()=>{
const {nextStep,decisions,replyTurn,headline}=await import(pathToFileURL(path.join(__dirname,'../src/next-step.js')).href);
const titles=s=>s.choices.map(c=>c.title),ranks=s=>s.choices.map(c=>c.rank);

// 1. 「次にすること」の節があれば、その項目を候補にする。わざとしなかった説明（流用していません・追加していません）は拾わない
const report=`| 工程 | 結果 |
|---|---|
| 配置 | 完了 |

**架空の町は作業中です。** 本編には反映していません。他の町の配置は流用していません。偏りを考慮し、交差部には拠点を追加していません。

## 次にすること

- **利用者** — 架空ツールの利用権を有効にし、認識を確認する。
- **AI｜実通行** — 検証用の場面を開き、12方向の通行結果を保存する。
- **AI** — 4つの班の往復を測る。結果を表にする。

補足の文です。
`;
let s=nextStep({reply:report});
// 案内（2026-12-23）：だれの番かは札で見せ、案内は残りの件数だけを短く書く（次の一手は、すぐ下のいちばん上の候補）
assert.deepEqual([s.badge,s.tone,s.lead],['あなたの番','you','残りの作業 3件（あなた 1件・AI 2件）']);
// 出どころの札：「次にすること」とまとめは残りの作業。決まった候補には付けない
assert.deepEqual(s.choices.map(c=>c.group||''),['残りの作業','残りの作業','残りの作業','残りの作業','']);
assert.deepEqual(titles(s),['架空ツールの利用権を有効にし、認識を確認する','実通行：検証用の場面を開き、12方向の通行結果を保存する','4つの班の往復を測る','AI の作業2件をまとめて頼む','成果をチェックする']);
assert.deepEqual(ranks(s),['最優先','高','高','中','中']);
assert.deepEqual(s.choices.map(c=>c.who),['you','ai','ai','ai','app']);
assert.equal(s.choices[0].text,'次のことを済ませました。続きを進めてください。\n・架空ツールの利用権を有効にし、認識を確認する。');
// あなたがする作業には「まだ」「結果・答え」の文も付ける。「まだ」の文に「済ませました」は入れない。AI に頼む物には付けない
assert.equal(s.choices[0].notYet.split('\n').slice(0,2).join('\n'),'次のことは、まだ済んでいません。やり方を教えてください。\n・架空ツールの利用権を有効にし、認識を確認する。');
assert(!s.choices[0].notYet.includes('済ませました')&&!s.choices[0].result.includes('済ませました')&&s.choices[0].result.endsWith('\n結果・答え：'));
assert(s.choices.slice(1).every(c=>!c.notYet&&!c.result));
// 先頭の行は、本体の「作業範囲外への書き込み」の確認（src/write_scope.rs）が知っている文と同じ（違うと、やり方を聞くだけで送信が止まる）
const scope=require('node:fs').readFileSync(path.join(__dirname,'../../src/write_scope.rs'),'utf8').split('#[cfg(test)]')[0];
for(const text of [s.choices[0].text,s.choices[0].notYet,s.choices[0].result])assert(scope.includes('"'+text.split('\n')[0]+'"'),text);
assert.equal(s.choices[1].text,'次の作業を進めてください。\n・実通行：検証用の場面を開き、12方向の通行結果を保存する。');
assert.equal(s.choices[2].detail,'結果を表にする。'); // 題と同じ文は繰り返さない
assert(!JSON.stringify(s).includes('流用')&&!JSON.stringify(s).includes('追加していません'));

// 一覧の札：決めることの表・問いがあれば waiting、「次にすること」にあなたの項目があれば yours、報告だけ・AI の残りだけ・空なら ''
assert.equal(replyTurn('| ID | 決めること | 選択肢 |\n|---|---|---|\n| Q1 | 色 | 青<br>赤 |\n\n## 次にすること\n- 利用者：色を決める。'),'waiting');
assert.equal(replyTurn('終えました。このまま進めてよいですか？'),'waiting');
assert.equal(replyTurn(report),'yours');
assert.equal(replyTurn('直しました。\n\n## 次にすること\n- AI｜検証 — 残りを回す。\n- 利用者：なし\n\n## 次の候補\n1. 【高】利用者｜見直し — 一覧を見る。'),'');
assert.equal(replyTurn('直しました。「？ 承認待ち」の札も確かめました。'),'');
assert.equal(replyTurn(''),'');
// 返事を求めていない文は数えない：記号だけの「??」・起きたときだけの案内・止める注意
for(const v of ['`git status` で `docs/` が `??` でなくなれば完了です。','残っていることはありません。直す場合は別の作業として依頼してください。','失敗したら、手順4からやり直してください。','鍵はメモに貼らないでください。'])assert.equal(replyTurn(v),'',v);
// 同じ形でも、返信・共有・許可を頼む文と、ふつうの問いは残す
for(const v of ['進める場合は番号で返信してください。','別名で管理されている場合は、その名前を共有してください。','本番も確かめる場合は、コマンドの実行を許可してください。','架空の資料を送ってください。','失敗した場合は、やり直しますか？','本当に進めますか??'])assert.equal(replyTurn(v),'waiting',v);

// 2. 担当の書き方の違いを読む
const owner=line=>{const c=nextStep({reply:'## 次にすること\n'+line}).choices[0];return [c.who,c.title]};
assert.deepEqual(owner('1. **利用者**：画面を閉じる。'),['you','画面を閉じる']);
assert.deepEqual(owner('- 利用者＋AI：画面を閉じて検証する。'),['you','画面を閉じて検証する']);
assert.deepEqual(owner('- **本人・AI｜実機検証**　許可済みの枠で開く。'),['you','実機検証：許可済みの枠で開く']);
assert.deepEqual(owner('- **AI**（マージのあと）：片付ける。'),['ai','（マージのあと）片付ける']);
assert.deepEqual(owner('- [記録](./a.md) を読み直す。'),['ai','記録 を読み直す']);
// 題の後ろに区切りがない「担当｜文」の形：担当を外して読む（前は「AI｜…」が題に残り、利用者の物も AI 扱いだった。2026-12-23 に手元の回答で見つけた）
assert.deepEqual(owner('- AI｜次の枠で架空の検証を回し、結果を表にする。'),['ai','次の枠で架空の検証を回し、結果を表にする']);
assert.deepEqual(owner('- 【高】利用者｜架空の画面で色を確かめる。'),['you','架空の画面で色を確かめる']);

// 3. AI が書いた「次の候補」は、付いている優先度の順に並べる
s=nextStep({reply:'終わりました。\n\n## 次の候補\n1. 【中】AI｜横展開 — ほかの画面にも広げる。\n2. 【最優先】利用者｜成果を見る — 画面を開いて確かめる。\n3. 【高】AI｜試験を足す — 架空の条件を足す。\n4. 【低】AI｜記録 — 経緯を書く。\n'});
assert.deepEqual(titles(s),['成果を見る：画面を開いて確かめる','試験を足す：架空の条件を足す','横展開：ほかの画面にも広げる','成果をチェックする','記録：経緯を書く']);
assert.deepEqual(ranks(s),['最優先','高','中','中','低']);
// 「次の候補」だけの回答（残りの作業はない）：案は急がない物だと分かる案内と札にする（2026-12-23。スクリーンショットの形）
assert.deepEqual([s.badge,s.tone,s.lead],['あなたが選ぶ番','rest','残りの作業は挙がっていません。よければ「完了にする」を押してください。']);
assert.deepEqual(s.choices.map(c=>c.group||''),['追加の案','追加の案','追加の案','','追加の案']);
assert.equal(s.turn,'');
// 本文に、まだ済んでいないと読める文があれば件数を添える（「次の候補」の節の中の文・コードの囲みは数えない）
assert.match(nextStep({reply:'直しました。どちらもマージしていません。\n\n## 次の候補\n1. 【高】AI｜横展開 — まだ確認していない画面が残っています。\n'}).lead,/済んでいないかもしれない所が 1件あります（回答全文）。$/);
// 決めることの表は件数を添える。問いだけのときは今までの文
assert.equal(nextStep({reply:'| ID | 決めること | 選択肢 |\n|---|---|---|\n| Q1 | 色 | 青<br>赤 |\n| Q2 | 形 | 丸 |'}).lead,'2件の質問に答えてください。');
assert.equal(nextStep({reply:'このまま進めてよいですか？'}).lead,'質問に答えてください。');
// 「利用者：なし」は作業ではない：候補にも件数にも入れない
s=nextStep({reply:'## 次にすること\n- AI｜検証 — 残りを回す。\n- 利用者：なし\n- 利用者｜なし — AI が続けます。\n'});
assert(!titles(s).some(t=>/^なし/.test(t)),titles(s).join(' / '));
assert.deepEqual([s.badge,s.tone,s.lead],['AI に頼む番','ai','残りの作業 1件（AI 1件）']);
// 残りの作業は、優先度が低くても追加の案より上（2026-12-23）。まとめて頼む・決まった候補は上げない
s=nextStep({reply:'## 次にすること\n- 【低】AI｜片付け — 一時の物を消す。\n- 【中】AI｜検証 — 残りを回す。\n\n## 次の候補\n1. 【最優先】AI｜横展開 — 広げる。\n2. 【高】利用者｜見直し — 一覧を見る。\n'});
assert.deepEqual(titles(s),['検証：残りを回す','片付け：一時の物を消す','横展開：広げる','見直し：一覧を見る','AI の作業2件をまとめて頼む']);
assert.deepEqual(ranks(s),['最優先','低','高','高','中']);
assert.equal(s.lead,'残りの作業 2件（AI 2件）');
// 回答の題：結果を言い切る1行目の見出しだけを使う
assert.equal(headline('# 架空の直しを入れました\n\n本文'),'架空の直しを入れました');
assert.equal(headline('## **架空の依頼** はまだ済んでいません（確認中）\n本文'),'架空の依頼 はまだ済んでいません（確認中）');
for(const v of ['# 結論\n本文です。','## 架空の作業：結果\n','### 直しました\n','直しました。\n# 直しました','',null])assert.equal(headline(v),'',String(v));

// 4. 決めることの表：1件なら選択肢がそのまま候補になり、おすすめが先頭。複数ならまとめて答えられる
const table=rows=>'| ID | 決めること | 課題 | 選択肢 |\n|---|---|---|---|\n'+rows.join('\n');
s=nextStep({reply:table(['| Q1 | 公開するか | 外に出るため | 見送る<br>おすすめ：検証のあとに公開する |'])+'\n\n## 次にすること\n- 利用者：Q1 を決める。\n- **利用者｜Q1 を決める** — 返信で答える。'});
assert.equal(s.lead,'1件の質問に答えてください。');
assert.deepEqual(titles(s).slice(0,2),['おすすめ：検証のあとに公開する','見送る']);
assert.equal(s.choices[0].text,'Q1（公開するか）は「検証のあとに公開する」でお願いします。');
assert.equal(s.choices.length,5);assert(!titles(s).some(t=>t.includes('Q1 を決める')));
s=nextStep({reply:table(['| Q1 | 公開するか | 外に出るため | おすすめ：公開する<br>見送る |','| Q2 | 期限 | 過ぎたため | （自由入力） |'])});
assert.deepEqual(titles(s).slice(0,3),['おすすめの案で、2件まとめて答える','自分で選ぶ：公開するか','答えを書く：期限']);
assert.equal(s.choices[0].text,'Q1（公開するか）：公開する\nQ2（期限）：');
// 番号は画面に出さず、AI に送る文にだけ残す。答えが欠けている文は「書く」から始める（そのまま送れない）
assert.equal(s.choices[0].detail,'公開するか → 公開する\n期限 → 答えを書く');
assert(!s.choices.some(c=>/Q\d/.test(c.title+c.detail)));
assert.deepEqual(s.choices.slice(0,3).map(c=>!!c.write),[true,true,true]);
assert(!nextStep({reply:table(['| Q1 | 公開するか | - | おすすめ：公開する<br>見送る |','| Q2 | 期限 | - | おすすめ：25日<br>月末 |'])}).choices[0].write);
assert.equal(decisions('| 選択肢 | 差 |\n|---|---|\n| A | 速い |').length,0); // 比較の表は、決めることではない
assert.equal(decisions('```\n'+table(['| Q1 | 例 | 例 | A |'])+'\n```').length,0);

// 5. 問い：はい・いいえで答えられる物は、答えを候補にする
s=nextStep({reply:'書き出しました。\n\n印刷用の余白は確かめていません。\n\nこのまま進めてよいですか？'});
assert.deepEqual(titles(s).slice(0,3),['「はい」と答える','「いいえ」と答えて、理由を伝える','残りの作業を進めてもらう']);
assert.equal(titles(nextStep({reply:'どの色にしますか？'}))[0],'AI の問いに答える');
// かっこの中の「？」（札の名前・画面の文言の引用）は問いではない
s=nextStep({reply:'ふだんの画面に「？ 承認待ち」の札が出るかを確かめる手順です。画面に「保存しますか？」と出たら閉じます。\n\n## 次にすること\n- 利用者｜札を見る — タスク一覧を開き、「？ 承認待ち」の札を見る。'});
assert.equal(s.choices[0].title,'札を見る：タスク一覧を開き、「？ 承認待ち」の札を見る');assert(!titles(s).some(t=>t.includes('「はい」')),titles(s).join(' / '));
s=nextStep({reply:'札は「？ 承認待ち」です。このまま進めてよいですか？'});
assert.equal(titles(s)[0],'「はい」と答える');assert.equal(s.choices[0].text,'「このまま進めてよいですか？」への返事：はい、お願いします。');

// 6. 回答から読めないとき・判定のあと・完了のあとも、5つの候補が出る
for(const [name,input,first] of [['報告だけ',{reply:'終わりました。'},'成果をチェックする'],['合格',{reply:'終わりました。',verdict:'合格'},'完了にする'],['要修正',{reply:'終わりました。',verdict:'要修正',note:'余白を直す'},'修正点を伝えて、直してもらう'],['完了',{reply:'終わりました。',done:true},'次に進める案を出してもらう'],
 ['中断',{interrupted:true},'続きを頼む'],['利用上限',{interrupted:true,limited:true},'別の AI・モデルで続きを頼む'],['止まった',{waiting:true,stopped:true,request:'架空の依頼'},'同じ依頼をもう一度送る']]){
 const v=nextStep(input);
 assert.equal(v.choices.length,name==='完了'?4:5,name+' '+titles(v));assert.equal(v.choices[0].title,first,name);
 assert.equal(v.choices[0].rank,name==='完了'?'任意':'最優先',name);assert.equal(new Set(titles(v)).size,v.choices.length,name);
}
assert.equal(nextStep({waiting:true,stopped:true,request:'架空の依頼'}).choices[0].text,'架空の依頼');
// 残りの作業も案もない報告：確かめて閉じるのが次の一手なので、「完了にする」を2番目に上げ、案内にもそう書く（2026-12-23）
s=nextStep({reply:'終わりました。'});
assert.deepEqual(titles(s).slice(0,2),['成果をチェックする','完了にする']);assert.equal(s.choices[1].rank,'高');
assert.deepEqual([s.badge,s.lead],['あなたが確かめる番','結果を確かめて、よければ「完了にする」を押してください。']);
// 分からないときの逃げ道：「説明してもらう」はいつも help で返す（画面は、いつも同じ場所のボタンに出す）。完了したタスク・止まった回には出さない
assert.equal(s.help?.title,'今の状態と次の案を説明してもらう');
assert(s.help.text.includes('私が次にすることを1つと、ほかに選べる案を優先度の高い順に'));
assert.equal(nextStep({reply:'終わりました。',done:true}).help,null);
assert.equal(nextStep({interrupted:true}).help,undefined);
assert(nextStep({reply:'終わりました。',verdict:'要修正',note:'余白を直す'}).choices[0].text.includes('余白を直す'));
for(const v of [nextStep({latest:false}),nextStep({waiting:true}),nextStep({waiting:true,running:true}),nextStep({waiting:true,approval:true})])assert.equal(v.choices.length,0);
// コマンドの承認待ち（Issue #29）：候補は出さず、承認の欄で答えるように案内する
assert.equal(nextStep({waiting:true,approval:true}).lead,'上のコマンドを、許可するか拒否するか選んでください。');

// 6b. 意味の分からない題を出さない（2026-12-23 オーナー指摘「意味不明な文字で依頼される」）：番号だけの対象は題から外し、完了の証拠は中身に出す
s=nextStep({reply:'## 次にすること\n- 利用者｜在庫一覧 — 画面を開き、「数量」を押す（並び順が変わる）\n- AI｜D8 — 空き行の扱いを直す（検証の記録）\n'});
assert.deepEqual(s.choices.slice(0,2).map(c=>[c.title,c.detail]),[['在庫一覧：画面を開き、「数量」を押す','済んだ目安：並び順が変わる'],['空き行の扱いを直す','済んだ目安：検証の記録']]);
assert(s.choices[1].text.includes('D8：空き行の扱いを直す（検証の記録）'),'AI に送る文には番号を残す');
// 案内はどれも短い（40文字まで。件数の入る文も同じ）
for(const v of [{reply:report},{reply:'終わりました。'},{reply:'終わりました。',verdict:'合格'},{reply:'どの色にしますか？'},{reply:'',done:true},{interrupted:true},{waiting:true},{waiting:true,running:true},{waiting:true,approval:true},{waiting:true,stopped:true}])assert([...nextStep(v).lead].length<=40,nextStep(v).lead);

// 7. 6つ以上あれば5つに絞り、入らなかった数を返す
s=nextStep({reply:'## 次にすること\n'+Array.from({length:7},(_,i)=>'- AI：作業'+(i+1)+'をする。').join('\n')});
assert.deepEqual([s.choices.length,s.more],[5,2]);

// 8. 継続か完了かの決まった1行（Issue #63）：手順の文がその1行とまったく同じなら、前に何も付けずに1行だけを入れる
const {CONTINUE_OR_COMPLETE:LINE}=await import(pathToFileURL(path.join(__dirname,'../src/next-step.js')).href);
// 写しが本体（src/editor.rs）とずれていない
const rust=require('node:fs').readFileSync(path.join(__dirname,'../../src/editor.rs'),'utf8').match(/const CONTINUE_OR_COMPLETE:\s*&str\s*=\s*"([^"]*)"/);
assert(rust,'src/editor.rs に CONTINUE_OR_COMPLETE が見つからない');
assert.equal(LINE,rust[1]);
// 本体の受け付けと同じ見方（src/ask.rs の allow_completion：本文のどれかの行を trim すると、決まった1行と同じ）
const accepted=text=>text.split(/\r?\n/).some(l=>l.trim()===LINE);
const closeOf=v=>v.choices.find(c=>c.text===LINE);
for(const form of ['- 利用者｜'+LINE,'- 利用者：'+LINE,'- 利用者 — '+LINE,'- AI｜'+LINE,'- AI：'+LINE,'- **利用者**｜'+LINE,'- 【高】利用者｜'+LINE,'- 利用者｜`'+LINE+'`','- 利用者｜継続か完了か — '+LINE]){
 const v=nextStep({reply:'## 次にすること\n'+form+'\n- AI：架空の作業をする。\n- AI：別の架空の作業をする。\n'}),c=closeOf(v);
 assert(c,form+' '+titles(v));
 assert.equal(c.text,LINE,form);assert(accepted(c.text),form);
 assert.deepEqual([c.title,c.who,c.kind],['継続か完了かを AI に確かめてもらう','ai','reply'],form);
 // ほかの手順のまとめには入れない（入れると前に文が付き、合図にならない）
 const bundle=v.choices.find(x=>x.title.startsWith('AI の作業'));
 assert(bundle&&!bundle.text.includes(LINE),form);
 // ほかの手順の文は今のまま
 assert.equal(v.choices.find(x=>x.title==='架空の作業をする').text,'次の作業を進めてください。\n・架空の作業をする。',form);
}
// 「次の候補」に書いてあっても同じ
assert.equal(closeOf(nextStep({reply:'## 次の候補\n1. 【高】AI｜'+LINE+'\n'})).text,LINE);
// 少しでもちがう文は合図として扱わず、今のままにする
for(const other of [LINE.replace(/。$/,''),'まず、'+LINE,LINE+'急ぎです。','この作業票の返信の欄に、'+LINE]){
 const v=nextStep({reply:'## 次にすること\n- 利用者｜'+other+'\n'});
 assert(!closeOf(v),other);assert(!v.choices.some(c=>c.title==='継続か完了かを AI に確かめてもらう'),other);
}
// コードの囲みの中は今までどおり読まない
assert(!closeOf(nextStep({reply:'## 次にすること\n```\n- 利用者｜'+LINE+'\n```\n'})));
console.log('PASS 次にすることの候補（節・担当・優先度・決めることの表・問い・状態・絞り込み・継続か完了かの1行）');
})().catch(e=>{console.error(e);process.exitCode=1});

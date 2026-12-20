// 画面の知らせの欄（送信欄の下・画面の下・各画面の状態の行）に文を出す。
// error を付けると、赤字・太字・薄い赤の帯で出す（.alert）。付けずに呼ぶと普通の案内に戻る。
// エラー・止めた理由が薄い灰色の小さな字で見えなかった（2026-12-21 オーナーの依頼）。同じ欄はいつもこれを通して書く（前のエラーの赤が残らないように）
export function tell(el,text,error=false){
 if(!el)return;
 el.textContent=text;
 el.classList.toggle('alert',!!(error&&text));
}

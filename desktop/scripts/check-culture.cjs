// モデル培養の一覧の検証。0 番のモデルは、手元の設定（保存データのフォルダーの culture.json）で差し替えられる。
// 隔離した保存フォルダーと検証用の記録を使う。実際のモデルのフォルダー・アプリには触れない（収集サービスを置かないので、何も起動しない）。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const setting=path.join(store,'culture.json'),model=path.join(rootDir,'models/fixture');
writeSpace(rootDir,project,[taskRow({project,title:'ふだんの仕事',state:1,id:'a'.repeat(32)})]);
const k=await launch(rootDir,19090);
try{
const {ev,text,texts,until,click}=k;
const info='.culture-dialog .map-controls + p.muted';
async function openPage(expected){
 await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('モデル培養');
 await until("document.querySelector("+JSON.stringify(info)+")?.textContent==="+JSON.stringify(expected),'モデル培養：'+expected);
 // 収集サービスがないので、個体管理は開かない（理由を出すだけ）
 await until("document.querySelector('.model-surface')?.textContent.includes('収集サービスが見つかりません')",'起動しない理由');
}

// 1. 設定がなければ既定のまま。記録がなければ、その旨を出す
await openPage('検証記録を読み込めません。');
assert.deepEqual(await texts('.culture-dialog .map-controls button'),['MEBAE-L','MEBAE-C','再接続']);

// 2. 手元の設定で、表示名・フォルダー・記録・出し方を差し替える（値・大文字・配列の件数・ない項目）
fs.mkdirSync(model,{recursive:true});
fs.writeFileSync(path.join(model,'record.json'),JSON.stringify({count:12,kind:'x3',code:'abc',items:[1,2,3]}));
fs.writeFileSync(setting,JSON.stringify({name:'手元のモデル',folder:'models\\fixture',record:'record.json',summary:'回数 {count} 回　{kind:upper}　番号 {code}　{items} 件　{none}'}));
await openPage('回数 12 回　X3　番号 abc　3 件　—');
assert.deepEqual(await texts('.culture-dialog .map-controls button'),['手元のモデル','MEBAE-C','再接続']);

// 3. 記録がないときの文も設定から出す
fs.writeFileSync(setting,JSON.stringify({name:'手元のモデル',folder:'models\\fixture',record:'none.json',missing:'記録はまだありません'}));
await openPage('記録はまだありません');

// 4. 壊れた設定は読まずに、既定へ戻る
fs.writeFileSync(setting,'{ 壊れた設定');
await openPage('検証記録を読み込めません。');
assert.deepEqual(await texts('.culture-dialog .map-controls button'),['MEBAE-L','MEBAE-C','再接続']);
// 記録は読むだけ
assert.deepEqual(fs.readdirSync(model),['record.json']);
console.log('PASS culture: preset without setting, local setting replaces name/folder/record/summary, missing text from setting, broken setting falls back, nothing launched');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

// 左の欄の「KATACHI（3D CAD）を開く」の検証。隔離した保存フォルダーで確かめる（KATACHI は起動せず、開く先を書き出すだけ）。
// @ai の上にあること、押すと開く先（cad）が書き出され、画面は切り替わらないこと。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const openedFile=path.join(store,'opened-file.txt'),label='KATACHI（3D CAD）を開く';
fs.writeFileSync(path.join(store,'workspace.tsv'),['V\t0','P\t'+project,taskRow({project,title:'CAD の仕事',state:0,id:'c'.repeat(32)})].join('\n')+'\n');
const k=await launch(rootDir,19094);
try{
const {ev,until,click,wait}=k;
await until("!!document.querySelector('header [aria-label="+JSON.stringify(label)+"]')",'KATACHI のボタン');
// @ai のすぐ上に並ぶ
assert.equal(await ev("document.querySelector('header [aria-label="+JSON.stringify(label)+"]').nextElementSibling?.hasAttribute('data-ai')"),true);
const before=await ev("document.querySelector('header [aria-current=page]')?.getAttribute('aria-label')");
await click(label);
for(let i=0;i<50&&!fs.existsSync(openedFile);i++)await wait(100);
assert.equal(fs.readFileSync(openedFile,'utf8'),'cad\t');
// 画面は切り替えない
assert.equal(await ev("document.querySelector('header [aria-current=page]')?.getAttribute('aria-label')"),before);
console.log('KATACHI のショートカットの検証：PASS');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});

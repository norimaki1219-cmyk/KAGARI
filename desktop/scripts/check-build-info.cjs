// ホームの「版の行」の検証（改善の依頼 L13）。隔離した保存フォルダーで確かめる。
// 形が「版 · 組み立て日時 · コミット」であること、EXE に埋めた値がそのまま出ること、値が取れないときは「不明」と出ること。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
fs.writeFileSync(path.join(store,'workspace.tsv'),['V\t0','P\t'+project,taskRow({project,title:'版の行の仕事',state:0,id:'b'.repeat(32)})].join('\n')+'\n');
const k=await launch(rootDir,19135);
try{
const {ev,until,click}=k;
await click('ホーム');
await until("!!document.querySelector('.overview>.build-line code')",'版の行');
// 1. 行はホームの上（見出しのすぐ下）に1つだけ
assert.equal(await ev("document.querySelectorAll('.build-line').length"),1);
assert.equal(await ev("document.querySelector('.build-line').previousElementSibling?.classList.contains('bar')"),true);
// 2. 形は「版 · 日時 · 番号」。EXE に埋めた値と同じ
const info=await ev("window.__TAURI__.core.invoke('build_info')"),text=await ev("document.querySelector('.build-line').title");
assert.match(info.version,/^\d+\.\d+\.\d+/);
const m=text.match(/^版 (\S+) · (\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d) 組み立て · コミット (\S+?)(（未コミットの変更あり）)?$/);
assert.ok(m,'版の行の形：'+text);
// 画面に見える文も同じ形（区切りの点が入る）
assert.ok((await ev("document.querySelector('.build-line').textContent")).startsWith('版 '+info.version+' · '+m[2]+'/'+m[3]+'/'+m[4]+' '+m[5]+':'+m[6]+' 組み立て · コミット '+m[7]),'見える文');
assert.equal(m[1],info.version);
assert.equal(new Date(+m[2],m[3]-1,+m[4],+m[5],+m[6]).getTime(),Math.floor(info.time/60)*60000,'組み立て日時');
assert.ok(Math.abs(Date.now()/1000-info.time)<400*86400,'組み立て日時が今から離れすぎ');
if(info.commit){assert.match(info.commit,/^[0-9a-f]{7,}$/);assert.equal(m[7],info.commit)}else assert.equal(m[7],'不明');
// 3. 未コミットの変更を含む組み立てには札が付き、含まなければ付かない
assert.equal(!!m[8],info.dirty==='1');
assert.equal(await ev("!!document.querySelector('.build-line .build-note')"),info.dirty==='1'||(!!info.commit&&info.dirty===''));
// 4. 値が取れない組み立て（git が無い場所）でも行は出て「不明」と書く
const {buildText}=await import('../src/build-info.js');
assert.equal(buildText({version:'1.2.3',time:0,commit:'',dirty:''}),'版 1.2.3 · 組み立て日時 不明 · コミット 不明');
assert.equal(buildText(null),'版 不明 · 組み立て日時 不明 · コミット 不明');
assert.match(buildText({version:'1.2.3',time:1700000000,commit:'abc1234',dirty:'1'}),/^版 1\.2\.3 · \d{4}\/\d\d\/\d\d \d\d:\d\d 組み立て · コミット abc1234（未コミットの変更あり）$/);
assert.doesNotMatch(buildText({version:'1.2.3',time:1700000000,commit:'abc1234',dirty:'0'}),/未コミット/);
console.log('版の行の検証：PASS '+text);
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});
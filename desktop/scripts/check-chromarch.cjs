// 左の欄の「CHROMARCH を起動」の検証。隔離したフォルダーに置いた見せかけのビルドで確かめる（ゲームは起動せず、選んだ exe を書き出すだけ）。
// 新しい方の本編を選ぶこと、退避・検証用は新しくても選ばないこと、組み直すと選び直すこと、画面は切り替わらないこと。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const openedFile=path.join(store,'opened-file.txt'),label='CHROMARCH を起動',builds=path.join(rootDir,'dots/game_creator/Builds');
const put=(name,day)=>{const dir=path.join(builds,name),dll=path.join(dir,'CHROMARCH_Data/Managed/Assembly-CSharp.dll');fs.mkdirSync(path.dirname(dll),{recursive:true});for(const f of [path.join(dir,'CHROMARCH.exe'),dll]){fs.writeFileSync(f,'');const at=new Date(2026,0,day);fs.utimesSync(f,at,at)}};
put('PlayerMcp',10);put('Frontline',5);put('PlayerMcpBeforeCities',20);put('PlayerMcpCandidate',20);
fs.writeFileSync(path.join(store,'workspace.tsv'),['V\t0','P\t'+project,taskRow({project,title:'ゲームの仕事',state:0,id:'d'.repeat(32)})].join('\n')+'\n');
const k=await launch(rootDir,19177);
try{
const {ev,until,click,wait}=k;
await until("!!document.querySelector('header [aria-label="+JSON.stringify(label)+"]')",'CHROMARCH のボタン');
const page="document.querySelector('header [aria-current=page]')?.getAttribute('aria-label')",before=await ev(page);
const press=async()=>{fs.rmSync(openedFile,{force:true});await click(label);for(let i=0;i<50&&!fs.existsSync(openedFile);i++)await wait(100);await wait(200);return path.basename(path.dirname(fs.readFileSync(openedFile,'utf8').split('\t')[1]))};
assert.equal(await press(),'PlayerMcp');
put('Frontline',15);
assert.equal(await press(),'Frontline');
assert.equal(await ev(page),before);
console.log('CHROMARCH のショートカットの検証：PASS');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});

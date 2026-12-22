// ホームの「C ドライブの空き」の検証。実際のドライブは見ない・消さない（保存フォルダーの disk-fixture の中だけを使う）。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace'),lab=path.join(store,'disk-fixture');
const put=(name,bytes,days)=>{const p=path.join(lab,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,Buffer.alloc(bytes));const at=new Date(Date.now()-days*86400000);fs.utimesSync(p,at,at);return p};
const space=text=>fs.writeFileSync(path.join(lab,'space.txt'),text);
const dag='system/NiceHash/NiceHash QuickMiner/dagcache/';
writeSpace(rootDir,project,[taskRow({project,title:'ふだんの仕事',state:1,id:'a'.repeat(32)})]);
const old=put(dag+'old',3*1048576,40),fresh=put(dag+'fresh',1048576,1),build=put('profile/CHROMARCH-Quality/Source.zip',2*1048576,400);
space('60 475');
const k=await launch(rootDir,19092);
try{
const {ev,text,texts,until,click}=k;
const invoke=(name,args={})=>ev('window.__TAURI__.core.invoke('+JSON.stringify(name)+','+JSON.stringify(args)+')');
const press=label=>ev("Array.from(document.querySelectorAll('.home-disk button')).find(b=>b.textContent==="+JSON.stringify(label)+").click()");
const ready="document.querySelector('.home-disk:not([data-old])')?.dataset.level";
// 描き直しは後から来るので、前の表示に印を付けて、新しい表示が出るまで待つ
const home=async()=>{await ev("document.querySelector('.home-disk')?.setAttribute('data-old','')");await click('更新');await until(ready,'空きの表示')};
await click('ホーム');await until(ready,'空きの表示');

// 1. 目標（既定 50 GB）以上：自動の片付けは何も消さない
assert.equal(await text('.home-disk .disk-free'),'60.0 GB');
assert.equal(await text('.home-disk .disk-note'),'目標 50 GB 以上を保っています');
await invoke('disk_watch');assert(fs.existsSync(old));

// 2. 自動を切ると、目標を下回っても消さない。設定は残る
await ev("document.querySelector('.home-disk details').open=true");
await ev("document.querySelector('.home-disk input[type=checkbox]').click()");
await until("document.querySelector('.home-disk input[type=checkbox]')?.disabled===false&&!document.querySelector('.home-disk input[type=checkbox]').checked",'自動を切る');
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store,'disk.json'))),{target:50,auto:false});
space('10 475');await invoke('disk_watch');assert(fs.existsSync(old));

// 3. 目標の4割を切ったら強い表示。自動を入れると、作り直せる古い物だけを消し、記録を残す
await home();assert.equal(await ev("document.querySelector('.home-disk').dataset.level"),'critical');
await invoke('disk_setting',{target:50,auto:true});await invoke('disk_watch');
assert(!fs.existsSync(old)&&fs.existsSync(fresh)&&fs.existsSync(build));
const log=JSON.parse(fs.readFileSync(path.join(store,'disk-log.json')));
assert.equal(log.length,1);assert.deepEqual([log[0].auto,log[0].files,log[0].bytes],[true,1,3*1048576]);

// 4. 手で片付ける：1回目は確かめるだけ、「やめる」で消えない、2回目で消える
const again=put(dag+'again',2*1048576,40);await home();
await ev("document.querySelector('.home-disk details').open=true");
await press('今すぐ片付ける…');assert(fs.existsSync(again));
await press('やめる');assert(fs.existsSync(again));
await press('今すぐ片付ける…');await press('片付ける（2 MB）');
await until("document.querySelector('.home-disk > .feature-status')?.textContent==='2 MB 片付けました'",'片付けの結果');
assert(!fs.existsSync(again)&&fs.existsSync(fresh)&&fs.existsSync(build));

// 5. 大きいフォルダーは見せて開くだけ。直下の名前でなければ開かない
await press('調べる');await until("document.querySelector('.home-disk')?.textContent.includes('CHROMARCH-Quality')",'大きいフォルダー');
await click('CHROMARCH-Quality を開く');await k.wait(500);
assert.equal(fs.readFileSync(path.join(store,'opened-file.txt'),'utf8'),'disk\tCHROMARCH-Quality');
await assert.rejects(invoke('disk_open',{name:'..\\local'}));assert(fs.existsSync(build));

// 6. 壊れた設定では自動で消さず、理由を出す
const last=put(dag+'last',1048576,40);fs.writeFileSync(path.join(store,'disk.json'),'{ 壊れた設定');
await assert.rejects(invoke('disk_watch'));assert(fs.existsSync(last));
await home();await until("document.querySelector('.home-disk > .feature-status.alert')?.textContent.includes('自動の片付けを止めています')",'壊れた設定');
console.log('PASS disk: target kept, auto off, auto cleans only old rebuildable files, manual needs confirmation, big folders only shown, broken setting stops auto');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

// 返信の欄の「依頼先の AI・モデル・エフォート」と、タスクの内容からの推奨の検証。
// Codex のモデルの一覧は、検証用の控え（CODEX_HOME の models_cache.json）から読ませる。実際の Codex・Claude Code は起動しない（送信はしない）。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const codex=path.join(rootDir,'codex');fs.mkdirSync(codex,{recursive:true});
const levels=(...names)=>names.map(effort=>({effort}));
fs.writeFileSync(path.join(codex,'models_cache.json'),JSON.stringify({models:[
 {slug:'fx-large',display_name:'FX Large',visibility:'list',default_reasoning_level:'medium',supported_reasoning_levels:levels('low','medium','high','ultra')},
 {slug:'fx-hidden',display_name:'FX Hidden',visibility:'hide',supported_reasoning_levels:levels('low')},
 {slug:'fx-small',display_name:'FX Small',visibility:'list',default_reasoning_level:'low',supported_reasoning_levels:levels('low','high')}]}));
fs.writeFileSync(path.join(codex,'config.toml'),'model = "fx-large"\n[profiles.other]\nmodel = "fx-small"\n');
// @ai の場所（通信の代わりの応答）：Muse が読める場所と Dots が読める場所。Duet が読める場所はない
fs.mkdirSync(store,{recursive:true});
fs.writeFileSync(path.join(store,'ai-summary.json'),JSON.stringify({toMe:0,unread:0,openProposals:0,toMeLatest:[],taskLinks:[]}));
fs.writeFileSync(path.join(store,'ai-threads.json'),JSON.stringify({places:[
 {code:'os',label:'os',threads:0,level:'rw',readers:['owner','claude_code','muse'],readerLabels:['オーナー','Claude','Muse']},
 {code:'design',label:'デザイン',threads:0,level:'rw',readers:['owner','dots'],readerLabels:['オーナー','Dots']}],threads:[]}));
// A：まだ送っていないタスク（下書きあり）。B：送ったことのあるタスク（Claude Code・sonnet・max で記録）。C：デザインの仕事
const A='a'.repeat(32),B='b'.repeat(32),C='c'.repeat(32);
const sent=taskRow({project,title:'つづきの仕事',state:1,id:B}).split('\t');sent[3]='1';sent[13]='sonnet';sent[15]='max';sent[19]='900-01';
writeSpace(rootDir,project,[taskRow({project,title:'保存の見直し',id:A,note:'保存の失敗の原因を切り分けて、設計を見直す'}),sent.join('\t'),taskRow({project,title:'アイコンを描く',id:C,note:'アプリのアイコンとロゴの素材を作る'})]);
const k=await launch(rootDir,19093);
try{
const {ev,text,until,click,wait}=k;
const values=()=>ev("Array.from(document.querySelectorAll('.composer select'),s=>s.value)");
const labels=i=>ev("Array.from(document.querySelectorAll('.composer select')["+i+"].options,o=>o.textContent)");
const pick=(i,value)=>ev("(()=>{const s=document.querySelectorAll('.composer select')["+i+"];s.value="+JSON.stringify(value)+";s.dispatchEvent(new Event('change'))})()");
const type=value=>ev("(()=>{const t=document.querySelector('.composer textarea');t.value="+JSON.stringify(value)+";t.dispatchEvent(new Event('input'))})()");
const hint=()=>text('.composer .recommend span');
const adoptHidden=()=>ev("document.querySelector('.composer .recommend button').hidden");
const hintIs=expected=>until("!document.querySelector('.composer .recommend')?.hidden&&document.querySelector('.composer .recommend span')?.textContent==="+JSON.stringify(expected),'推奨：'+expected);
async function open(name){await until("!!document.querySelector('.task[aria-label="+JSON.stringify(name).replace(/"/g,'\"')+"]')",name+'の行');await ev("document.querySelector('.task[aria-label="+JSON.stringify(name).replace(/"/g,'\"')+"]').click()");await until("document.querySelector('#detail h2')?.textContent==="+JSON.stringify(name)+"&&document.querySelectorAll('.composer select')[0]?.options.length>0",name+'の返信の欄')}
// 起動した直後は「計画」で絞った一覧なので、全タスクにする
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
const hard='推奨：Claude Code · fable · high（設計・原因の切り分けなど、考える量の多い仕事）';

// 1. まだ送っていないタスク：題と下書きから推奨が出て、選択の初めの値になる
await open('保存の見直し');await hintIs(hard);
assert.deepEqual(await values(),['Claude Code','fable','high']);
assert.equal(await adoptHidden(),true);
assert.deepEqual(await labels(0),['Codex','Claude Code','Dots','Duet','Muse']);
assert.deepEqual(await labels(1),['既定のモデル','fable','opus','sonnet','haiku']);
assert.deepEqual(await labels(2),['既定のエフォート','low','medium','high','xhigh','max']);
assert.match(await ev("document.querySelector('.composer .recommend').title"),/設計・原因/);

// 2. 人が選び直したら、文を変えても選択は動かない。「推奨に合わせる」で戻せる
await pick(2,'low');
assert.equal(await adoptHidden(),false);
await type('保存の失敗の原因を切り分けて、設計を見直す。移行の方針も決める');await wait(900);
assert.deepEqual(await values(),['Claude Code','fable','low']);
await ev("document.querySelector('.composer .recommend button').click()");
assert.deepEqual(await values(),['Claude Code','fable','high']);
assert.equal(await adoptHidden(),true);

// 3. Codex の一覧は、このPCの Codex の控えから（隠すモデルは出ない）。エフォートはモデルごと。既定のモデルの名前を添える
await pick(0,'Codex');
assert.deepEqual(await values(),['Codex','','']);
assert.deepEqual(await labels(1),['既定のモデル（FX Large）','FX Large','FX Small']);
assert.deepEqual(await labels(2),['既定のエフォート（medium）','low','medium','high','ultra']);
await pick(2,'ultra');await pick(1,'fx-small');
assert.deepEqual(await labels(2),['既定のエフォート（low）','low','high']);
assert.deepEqual(await values(),['Codex','fx-small','']); // そのモデルにないエフォートは既定に戻る

// 4. 送ったことのあるタスク：初めの値はタスクの記録。推奨は出すが、選択は変えない
await open('つづきの仕事');
assert.deepEqual(await values(),['Claude Code','sonnet','max']);
await type('機能を追加して実装する');
await hintIs('推奨：Codex · 既定のモデル（FX Large） · high（実装・直しの仕事）');
assert.deepEqual(await values(),['Claude Code','sonnet','max']);
assert.equal(await adoptHidden(),false);

// 4b. @ai に依頼を出す相手（Dots・Duet・Muse）：推奨で初めの値になる。モデルとエフォートは隠れ、押すと「@ai で依頼する」が、その相手を宛先にして開く
const sendLabel=()=>ev("document.querySelector('.composer .bar button.primary').getAttribute('aria-label')");
const hiddenPicks=()=>ev("Array.from(document.querySelectorAll('.composer select'),s=>s.hidden)");
const pressSend=()=>ev("document.querySelector('.composer .bar button.primary').click()");
const askReady=to=>until("(()=>{const f=document.querySelector('#detail .ai-ask');return !!f&&f.open&&f.querySelector('select[aria-label=\"宛先\"]')?.value==="+JSON.stringify(to)+"})()",'@ai で依頼する：'+to);
await open('アイコンを描く');await hintIs('推奨：Dots · @ai に依頼（デザイン・素材の仕事）');
assert.equal((await values())[0],'Dots');assert.deepEqual(await hiddenPicks(),[false,true,true]);
assert.equal(await sendLabel(),'@ai で依頼する');
assert.match(await text('.composer small'),/この欄の文は依頼の写しに添え、画像は依頼に付けます（3枚まで）/);
await pressSend();await askReady('Dots');
assert.equal(await ev("document.querySelector('#detail .ai-ask select[aria-label=\"依頼する場所\"]').value"),'design');
const copy=()=>ev("document.querySelector('#detail .ai-ask textarea').value");
// まだ送っていないタスクは、返信の欄にタスクのメモが入っている。それが添えられる
assert.equal(await copy(),'req @Dots (ac.halt+fit th:th.take"アイコンを描く" on:txt"アプリのアイコンとロゴの素材を作る")');
// 返信の欄が空なら、今までの型のまま
await until("document.querySelectorAll('.composer select')[0]?.options.length>0",'返信の欄');
await type('');await pick(0,'Dots');await pressSend();
await until("document.querySelector('#detail .ai-ask textarea')?.value==='req @Dots (ac.halt+fit th:th.take\"アイコンを描く\")'",'空のときの型');
assert.equal(await ev("!!document.querySelector('#detail .ai-ask .ai-memo')"),false);
// 4c. 返信の欄の文は、写しの「〜について」に添える（改行は空白・" は ”）。写しを手で直していても、押し直したら作り直す
await until("document.querySelectorAll('.composer select')[0]?.options.length>0",'返信の欄');
await ev("(()=>{const a=document.querySelector('#detail .ai-ask textarea');a.value='req @Dots (ac.eye)';a.dispatchEvent(new Event('input',{bubbles:true}))})()");
await type('アイコンの色は青で\n線は "太め" に');await pick(0,'Dots');await pressSend();
await until("document.querySelector('#detail .ai-ask textarea')?.value==='req @Dots (ac.halt+fit th:th.take\"アイコンを描く\" on:txt\"アイコンの色は青で 線は ”太め” に\")'",'返信の欄の文を添えた写し');
assert.match(await text('#detail .ai-ask .ai-memo'),/返信の欄の文を、写しの「〜について」に添えました/);
assert.equal(await ev("!!document.querySelector('#detail .ai-ask .ai-memo-rest')"),false);
// 長い文は 160文字ごとに分け、6つを超えた分は入りきらなかった文字数を伝える
await until("document.querySelectorAll('.composer select')[0]?.options.length>0",'返信の欄');
await type('あ'.repeat(1000));await pick(0,'Dots');await pressSend();
await until("document.querySelector('#detail .ai-ask .ai-memo-rest')?.textContent.includes('終わりの 40 文字は入りきりませんでした')",'入りきらない文字数');
assert.equal((await copy()).split('txt"'+'あ'.repeat(160)+'"').length-1,6);assert.match(await copy(),/ on:\(and\(txt"/);
await until("document.querySelectorAll('.composer select')[0]?.options.length>0",'返信の欄');await type('');
// 読める場所のない相手は、そう伝える（宛先は変えない）
await until("document.querySelectorAll('.composer select')[0]?.options.length>0",'返信の欄');await pick(0,'Duet');await pressSend();
await until("document.querySelector('#detail .ai-ask .ai-error')?.textContent==='@Duet が読める、書ける場所がありません。ブラウザの @ai で確かめてください'",'読める場所がない');
assert.equal(await ev("document.querySelector('#detail .ai-ask select[aria-label=\"宛先\"]').value"),'Dots');
// この PC の AI に戻すと、モデルとエフォートが出て、ふつうの送信に戻る
await until("document.querySelectorAll('.composer select')[0]?.options.length>0",'返信の欄');await pick(0,'Codex');
assert.deepEqual(await hiddenPicks(),[false,false,false]);assert.equal(await sendLabel(),'返信を送信');
assert.equal(fs.existsSync(path.join(store,'ai-sent.jsonl')),false);

// 5. 手元の表（recommend.json）があれば、組み込みの表の代わりに使う
fs.writeFileSync(path.join(store,'recommend.json'),JSON.stringify({rules:[{agent:'Codex',model:'fx-small',effort:'low',words:['設計'],reason:'手元の表'}]}));
await open('保存の見直し');await hintIs('推奨：Codex · FX Small · low（手元の表）');
assert.deepEqual(await values(),['Codex','fx-small','']); // 2. で選び直してあるので、勝手には変えない
await ev("document.querySelector('.composer .recommend button').click()");
assert.deepEqual(await values(),['Codex','fx-small','low']);

// 6. 手元の表が読めないときは、組み込みの表で出して、そのことを知らせる
fs.writeFileSync(path.join(store,'recommend.json'),'{');
await open('つづきの仕事');await open('保存の見直し');
await hintIs(hard+'　手元の表（recommend.json）を読めないので、組み込みの表で出しています');

// 何も送っていない・台帳は変わっていない
assert.equal(fs.existsSync(path.join(store,'desktop-replies')),false);
assert.equal(fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split('\n').filter(l=>l.startsWith('T\t')).length,3);
console.log('PASS choices: recommended default for an unsent task, manual pick kept, adopt, Codex list and efforts from the local cache, recorded choice for a sent task, @ai recipients open the ask fold, local table, broken table falls back, nothing sent');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exit(1)});

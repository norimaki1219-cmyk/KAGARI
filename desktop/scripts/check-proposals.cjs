// 改善提案 → 下書き → AI に依頼 の検証（改善点の整理 B3。旧版 ui/ImprovementProposals.cs の移し替え）。
// 隔離した保存フォルダーで、AI の代わりに検証用の codex.cmd が動く。提案の条件と文面、登録だけでは送らないこと、
// 再訪で同じ下書きに戻ること、下書きを直して送れること、画面が知らない下書きは書き換えないこと。
const {launch,taskRow,writeRun,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const own='\\\\?\\'+fs.realpathSync.native(rootDir); // KAGARI 自身のプロジェクト（検証では rootDir に目印のファイルを置いてある）
const id=c=>c.repeat(32),tsv=path.join(store,'workspace.tsv');
const legacy='KAGARI改修　プロジェクトをまたぐ確認依頼をまとめて表示する',kept='保存してある下書き';
fs.writeFileSync(tsv,['V\t0','P\t'+project,'P\t'+own,
 taskRow({project,title:'確認待ち1',state:2,id:id('a')}),taskRow({project,title:'確認待ち2',state:2,id:id('b')}),taskRow({project,title:'確認待ち3',state:2,id:id('c')}),
 taskRow({project,title:'回答が届いた未着手1',state:0,id:id('d'),history:'601'}),taskRow({project,title:'回答が届いた未着手2',state:0,id:id('e'),history:'602'}),
 taskRow({project,title:'まだの仕事',state:0,id:id('f'),note:kept}),
 taskRow({project:own,title:legacy,state:1,id:id('9')}),
 'H\t'+project.toLowerCase()+'\t'+(Date.now()-8*86400000)+'\t1\t0\t0\t5'].join('\n')+'\n');
writeRun(rootDir,'601','001',{request:'見積もり',reply:'できました'});writeRun(rootDir,'602','001',{request:'在庫',reply:'できました'});
const kpiDir=path.join(store,'kpi-history');fs.mkdirSync(kpiDir,{recursive:true});
const row=(Total,Issue,Waiting)=>({Total,Issue,Waiting,Active:1,Done:1});
const kpi=(time,all,alpha,beta)=>JSON.stringify({Received:'/Date('+time+')/',All:all,Projects:[{Key:'alpha',Value:alpha},{Key:'beta',Value:beta}]});
fs.writeFileSync(path.join(kpiDir,'1.json'),kpi(1765000000000,row(10,1,2),row(5,0,1),row(5,1,1)));
fs.writeFileSync(path.join(kpiDir,'2.json'),kpi(1765400000000,row(10,3,1),row(5,2,0),row(5,1,1)));
const k=await launch(rootDir,19086);
try{
const {ev,text,texts,until,click,wait}=k;
const rows=()=>fs.readFileSync(tsv,'utf8').split(/\r?\n/);
const tasks=()=>rows().filter(l=>l.startsWith('T\t')).map(l=>l.split('\t'));
const sent=()=>fs.existsSync(path.join(rootDir,'local/calls'))||fs.existsSync(path.join(store,'desktop-replies'));
const group=n=>'.proposals .proposal-group:nth-of-type('+n+')';
// ページは今選んでいるプロジェクトで開く（タスクを開いたあとは KAGARI 自身）。検証では対象を選び直す
async function openPage(){await click('ホーム');await until("!!document.querySelector('.home-tools')",'ホーム');await click('改善提案');await until("!!document.querySelector('[aria-label=提案の対象プロジェクト]')",'改善提案のページ');
 await ev("(()=>{const s=document.querySelector('[aria-label=提案の対象プロジェクト]');s.value="+JSON.stringify(project)+";s.dispatchEvent(new Event('change'))})()");
 await until("document.querySelectorAll('.proposals .proposal').length>=5",'改善提案')}
// 返信欄の下書きを読む。詳細は履歴を読んだあとで描き直すので、入っている値を同じ1回の読み取りで返す
async function draftText(){for(let i=0;i<80;i++){const v=await ev("document.querySelector('.composer textarea')?.value||''");if(v)return v;await wait(100)}assert.fail('下書きが入りません')}
const press=(n,i)=>ev("document.querySelectorAll("+JSON.stringify(group(n)+' .proposal')+")["+i+"].querySelector('button').click()");

// 1. 記録からの提案：件数・7日前との比較・共有KPIの2時点（条件と文面は旧版と同じ）
await openPage();
assert((await text(group(1)+' .proposal-scope')).endsWith('未着手 1件　次の作業依頼待ち 2件　作業中 0件　確認待ち 3件　完了 0件'));
assert((await text(group(1)+' .proposal-scope')).startsWith('project　絞り込み前 6件　確認 '));
assert.deepEqual(await texts(group(1)+' .proposal h4'),['次の依頼候補を作業キューにまとめて表示する','確認待ちを続けてレビューできる画面を追加する','作業キューに着手順の比較を追加する']);
assert.deepEqual(await texts(group(1)+' .proposal:nth-of-type(3) .prose'),['7日前から未着手（次の作業依頼待ちを含む）が1件から3件、完了が5件から0件に変化しました。','導入から7日後に未着手と完了の件数を再比較する。']);
assert.deepEqual(await texts(group(2)+' .proposal h4'),['課題が増えたプロジェクトの原因を比較できるようにする','プロジェクトをまたぐ確認依頼をまとめて表示する']);
assert.equal((await texts(group(2)+' .proposal:nth-of-type(1) .prose'))[0],'共有KPI全体の「課題あり」　1件 → 3件\n両時点で比較でき、課題が増えたプロジェクト\nalpha　0件 → 2件');
assert((await text(group(2)+' .proposal-scope')).endsWith('全体 10件（課題あり 3件、確認待ち 1件）'));
// この PC の稼働状況：使用枠の記録がない（検証では Codex・Claude Code の記録の場所を空にしてある）。くわしくは check-usage
await until("document.querySelector("+JSON.stringify(group(3)+' .proposal-scope')+")?.textContent.includes('確認')",'この PC の稼働状況');
assert((await text(group(3)+' .proposal-scope')).endsWith('確認　Codex　有効な記録なし　Claude Code　有効な記録なし'));
assert((await text(group(3))).includes('取得済みの稼働記録からの改善提案はありません。'));
assert.equal(await ev("document.querySelectorAll("+JSON.stringify(group(3)+' .proposal')+").length"),0);
// まだ作っていない提案は「改修の依頼内容を確認」、前からあるタスク（目印なし・同じ題）は「登録済み」と出る
assert.deepEqual(await texts(group(1)+' .proposal button'),['改修の依頼内容を確認','改修の依頼内容を確認','改修の依頼内容を確認']);
assert.equal(await text(group(2)+' .proposal:nth-of-type(2) .proposal-made'),'この提案のタスクがあります（作業中）。開くと同じ下書きに戻ります。');
assert.equal(await text(group(2)+' .proposal:nth-of-type(2) button'),'登録済みのタスクを開く');

// 2. 提案 → 下書きのタスク。登録だけでは送らない
const title='確認待ちを続けてレビューできる画面を追加する',name='KAGARI改修　'+title;
await press(1,1);
await until("document.querySelector('.heading h2')?.textContent.includes("+JSON.stringify(title)+")",'下書きのタスク');
const body=await draftText();
assert(body.startsWith('project　絞り込み前 6件　確認 '));
assert(body.endsWith('\n根拠　選択プロジェクトで3件が確認待ちです。\n実装する変更　成果物と完了条件を並べ、判断を保存すると次の確認対象を開く。\n検証・効果測定　同じプロジェクトで、レビュー前後の確認待ち件数を比較する。'));
assert.equal(await text('.composer h3'),'この内容で AI に依頼（まだ送っていません）');
assert.equal(await text('#status'),'下書きのタスクを作りました（まだ AI には送っていません）');
let made=tasks().filter(t=>t[2]===name);
assert.equal(made.length,1);assert.equal(made[0][1],own);assert.equal(made[0][4],'0');assert.equal(made[0][19],'');
assert(rows().includes('PK\t'+project.toLowerCase()+'%0A'+title),rows().filter(l=>l.startsWith('PK')).join('|'));
assert(!sent(),'登録しただけで送っている');
const key=made[0][20];

// 3. 再訪：同じ提案は作り直さず、同じ下書きに戻る。前からあるタスクには目印だけ付く
await openPage();
assert.equal(await text(group(1)+' .proposal:nth-of-type(2) .proposal-made'),'この提案のタスクがあります（未着手）。開くと同じ下書きに戻ります。');
await press(1,1);
await until("document.querySelector('.heading h2')?.textContent.includes("+JSON.stringify(title)+")",'同じタスク');
assert.equal(await text('#status'),'登録済みのタスクを開きました（下書きは書き換えていません）');
made=tasks().filter(t=>t[2]===name);assert.equal(made.length,1);assert.equal(made[0][20],key);
assert.equal(await draftText(),body);
await openPage();await press(2,1);
await until("document.querySelector('.heading h2')?.textContent.includes('プロジェクトをまたぐ確認依頼')",'前からあるタスク');
assert.equal(tasks().filter(t=>t[2]===legacy).length,1);assert.equal(tasks().length,8);
assert(rows().includes('PK\tshared%0Aプロジェクトをまたぐ確認依頼をまとめて表示する'));
assert(!sent());

// 4. 画面が知らない下書きは書き換えない（これまでどおり）。画面が見せていた下書きと同じなら、直して送れる
const refuse=draft=>ev("window.__TAURI__.core.invoke('submit_reply',"+JSON.stringify({token:id('0'),key:id('f'),expected:'',body:'上書き',pictures:[],...draft})+").then(()=>'sent',e=>String(e))");
assert.equal(await refuse({}),'保存済みの下書きがあります');
assert.equal(await refuse({draft:'ちがう下書き'}),'保存済みの下書きがあります');
assert.equal(tasks().find(t=>t[20]===id('f'))[16],kept);assert(!fs.existsSync(path.join(rootDir,'local/calls')));
await openPage();await press(1,1);
await until("document.querySelector('.heading h2')?.textContent.includes("+JSON.stringify(title)+")",'下書きのタスク');
assert.equal(await draftText(),body);await wait(300);
await ev("(()=>{const t=document.querySelector('.composer textarea');t.value+='\\n追記：検証';t.dispatchEvent(new Event('input'))})()");await wait(200);
// まだ送っていないタスクは、依頼文からの推奨が初めの依頼先になる（check-choices）。ここは検証用の Codex に送るので、Codex を選んでから送る
for(let i=0;i<50&&!await ev("document.querySelectorAll('.composer select')[0]?.options.length>0");i++)await wait(100);
await ev("(()=>{const s=document.querySelectorAll('.composer select')[0];s.value='Codex';s.dispatchEvent(new Event('change'))})()");await wait(200);
await ev("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,key:'Enter',bubbles:true,cancelable:true}))");
const replies=path.join(store,'desktop-replies');let result;
for(let i=0;i<100&&!result;i++){await wait(200);if(fs.existsSync(replies))for(const d of fs.readdirSync(replies)){const f=path.join(replies,d,'result');if(fs.existsSync(f))result=fs.readFileSync(f,'utf8')}}
assert.equal(result,'ok',String(await text('.composer small')));
for(let i=0;i<50&&!fs.existsSync(path.join(rootDir,'local/calls'));i++)await wait(100);
assert.equal(fs.readFileSync(path.join(rootDir,'local/calls'),'utf8').trim(),'fixture');
const after=tasks().find(t=>t[20]===key);assert(after[19],'送った記録がない');
const request=fs.readFileSync(path.join(store,'history',after[19],'request.md'),'utf8');
assert(request.includes('根拠　選択プロジェクトで3件が確認待ちです。')&&request.includes('追記：検証'));
console.log('PASS proposals: local counts/followup/7-day baseline, shared KPI, existing task shown, draft task without sending, revisit keeps the draft, legacy task tagged, unknown draft protected, edited draft sent');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

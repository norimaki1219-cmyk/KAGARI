// AI 使用状況（ホーム）と、使用枠からの改善提案の検証（改善の依頼 L02。旧版 ui/Usage.cs・ui/ImprovementProposals.cs の移し替え）。
// 記録なし（取得待ち）／実測 0%／期限切れ／94%（提案なし）／95%・複数の枠（提案あり）／読めない記録の理由、
// 輪の円グラフ（中に %）、取得元と記録の時刻は説明の中、提案から下書きのタスク（送らない・作り直さない）、古い Claude Code の控えの取り直し。
// 架空の記録だけを読む（KAGARI_AI_FIXTURE で、本物の Claude Code の /usage は動かさない）。
const {launch,taskRow,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const own='\\\\?\\'+fs.realpathSync.native(rootDir),tsv=path.join(store,'workspace.tsv');
fs.writeFileSync(tsv,['V\t0','P\t'+project,'P\t'+own,taskRow({project,title:'ふだんの仕事',state:1,id:'a'.repeat(32)})].join('\n')+'\n');
const H=3600000,now=Date.now(),two=n=>String(n).padStart(2,'0');
const full=ms=>{const d=new Date(ms);return d.getFullYear()+'/'+two(d.getMonth()+1)+'/'+two(d.getDate())+' '+two(d.getHours())+':'+two(d.getMinutes())},short=ms=>full(ms).slice(5);
// Codex のセッション記録の1行（token_count の rate_limits）
const slot=(pct,minutes,reset)=>({used_percent:pct,window_minutes:minutes,resets_at:Math.floor(reset/1000)});
const token=(at,limits)=>JSON.stringify({timestamp:new Date(at).toISOString(),type:'event_msg',payload:{type:'token_count',rate_limits:limits}});
const sessions=path.join(rootDir,'codex/sessions/2026/12/14'),rollout=path.join(sessions,'rollout-check.jsonl');
const claudeFile=path.join(rootDir,'claude/.claude.json');
const k=await launch(rootDir,19097);
try{
const {ev,text,texts,until,click}=k;
const agent=n=>'.home-usage .usage-agent:nth-of-type('+n+')';
const rowClass=(n,i)=>ev("document.querySelectorAll("+JSON.stringify(agent(n)+' .usage-row')+")["+i+"].className");
const rowTitle=(n,i)=>ev("document.querySelectorAll("+JSON.stringify(agent(n)+' .usage-row')+")["+i+"].title");
const count=sel=>ev("document.querySelectorAll("+JSON.stringify(sel)+").length");
async function home(){await click('ホーム');await until("!!document.querySelector('.home-usage .usage-agent')",'AI 使用状況')}
// 読み直して、待っている表示になるまで待つ
async function reread(expression,what){await click('使用状況を読み直す');await until(expression,what)}
const group=n=>'.proposals .proposal-group:nth-of-type('+n+')';
async function proposals(){await home();await click('改善提案');await until("!!document.querySelector('[aria-label=提案の対象プロジェクト]')",'改善提案のページ');
 await until("document.querySelector("+JSON.stringify(group(3)+' .proposal-scope')+")?.textContent.includes('確認')",'この PC の稼働状況')}

// 1. 記録がまだない：Codex も Claude Code も「取得待ち」と理由。使用率の行は出さない
await home();
assert.deepEqual(await texts('.home-usage .usage-agent-name'),['Codex','Claude Code']);
assert.equal(await text(agent(1)+' .usage-issue'),'取得待ち：Codex のセッション記録がまだありません');
assert.equal(await text(agent(2)+' .usage-issue'),'取得待ち：Claude Code の控え（.claude.json）がありません');
assert.equal(await count('.home-usage .usage-row'),0);
assert((await text('.home-usage .usage-read')).endsWith(' 確認'));

// 2. 94%（色は注意・提案なし）／実測 0%（まだ始まっていない枠）／期限切れ（前回の値を出し、判定から外す）
fs.mkdirSync(sessions,{recursive:true});fs.mkdirSync(path.dirname(claudeFile),{recursive:true});
const first=now-60000;
fs.writeFileSync(rollout,token(first,{limit_id:'codex',limit_name:null,primary:slot(94,300,now+2*H),secondary:slot(40,10080,now+100*H)})+'\n');
const fetched=now-2*H;
fs.writeFileSync(claudeFile,JSON.stringify({projects:{},cachedUsageUtilization:{fetchedAtMs:fetched,utilization:{
 five_hour:{utilization:0,resets_at:null},seven_day:{utilization:97,resets_at:new Date(now-H).toISOString()},seven_day_opus:null,extra_usage:{utilization:null}}}}));
await reread("document.querySelectorAll('.home-usage .usage-row').length===4",'4つの枠');
assert.deepEqual(await texts(agent(1)+' .usage-name'),['5h','7d']);
assert.deepEqual(await texts(agent(1)+' .usage-value'),['94%','40%']);
assert.deepEqual(await texts(agent(1)+' .usage-reset'),['リセット '+short(Math.floor((now+2*H)/1000)*1000),'リセット '+short(Math.floor((now+100*H)/1000)*1000)]);
assert.equal(await rowClass(1,0),'usage-row warn');assert.equal(await rowClass(1,1),'usage-row');
// 枠ごとに輪の円グラフ：使った分だけ塗る（94% は輪の 94%）。% は輪の中。0% と期限切れは塗らない
const arcs=n=>ev("[...document.querySelectorAll("+JSON.stringify(agent(n)+' .usage-row')+")].map(r=>{const a=r.querySelector('.usage-ring .arc');return a?Math.round(parseFloat(a.getAttribute('stroke-dasharray'))/(2*Math.PI*24)*1000)/10:null})");
assert.equal(await count('.home-usage .usage-row .usage-ring svg .track'),4);
assert.deepEqual(await arcs(1),[94,40]);assert.deepEqual(await arcs(2),[null,null]);
assert.equal(await ev("[...document.querySelectorAll('.home-usage .usage-value')].every(v=>v.parentElement.className==='usage-ring')"),true);
// 取得元・いつの記録かは画面に出さず、行の説明（重ねると出る）に入れる
assert.equal(await count('.home-usage .usage-source,.home-usage .usage-from,.home-usage .usage-meter'),0);
assert(!(await text('.home-usage')).includes('取得元'));
const tip=await rowTitle(1,0);
assert(tip.startsWith('5時間枠\n実測 94%\nリセット予定 '),tip);assert(tip.endsWith('\n取得元 Codex のセッション記録\n記録 '+full(first)),tip);
assert.deepEqual(await texts(agent(2)+' .usage-name'),['5h','7d']);
assert.deepEqual(await texts(agent(2)+' .usage-value'),['0%','—']);
assert.deepEqual(await texts(agent(2)+' .usage-note'),['枠の開始待ち','期限切れ（前回 97%）']);
assert.equal(await rowClass(2,1),'usage-row expired');
assert((await rowTitle(2,1)).includes('期限切れ・前回値 97%'));
assert((await rowTitle(2,0)).endsWith('\n取得元 Claude Code の控え（.claude.json）\n記録 '+full(fetched)));
await proposals();
assert((await text(group(3)+' .proposal-scope')).endsWith('確認　Codex　有効な使用枠 2件　Claude Code　有効な使用枠 1件'));
assert.equal(await count(group(3)+' .proposal'),0);
assert((await text(group(3))).includes('取得済みの稼働記録からの改善提案はありません。'));

// 3. 95%・複数の枠・上限到達：色は警告、提案が Codex と Claude Code に1つずつ（期限切れの 97% は数えない）
const second=now-30000;
fs.appendFileSync(rollout,token(second,{limit_id:'codex',limit_name:null,primary:slot(95,300,now+2*H),secondary:slot(40.5,10080,now+100*H)})+'\n'
 +token(second,{limit_id:'spark',limit_name:'Spark',primary:slot(99.5,300,now+H),secondary:null})+'\n');
const run=path.join(store,'history','900','001');fs.mkdirSync(run,{recursive:true});
const sampled=Math.floor((now-20000)/1000),until5=Math.floor((now+3*H)/1000);
fs.writeFileSync(path.join(run,'usage-five_hour.json'),JSON.stringify({sample:sampled,percent:100,reset:until5}));
await home();
await reread("document.querySelectorAll('.home-usage .usage-row').length===5&&document.querySelector('.home-usage .usage-value')?.textContent==='95%'",'95% の枠');
assert.deepEqual(await texts(agent(1)+' .usage-name'),['5h','7d','Spark 5h']);
assert.deepEqual(await texts(agent(1)+' .usage-value'),['95%','40.5%','99.5%']);
assert.equal(await rowClass(1,0),'usage-row high');assert.equal(await rowClass(1,2),'usage-row high');
assert.deepEqual(await texts(agent(2)+' .usage-value'),['—','100%']);
assert.equal((await texts(agent(2)+' .usage-note'))[1],'上限到達・'+short(until5*1000)+' 解除予定');
assert.deepEqual(await arcs(1),[95,40.5,99.5]);assert.deepEqual(await arcs(2),[null,100]);
assert((await rowTitle(2,1)).includes('\n取得元 KAGARI の実行の記録\n'));
await proposals();
assert((await text(group(3)+' .proposal-scope')).endsWith('確認　Codex　有効な使用枠 3件　Claude Code　有効な使用枠 1件'));
const title='Codexへの依頼前に使用枠と回復予定を表示する';
assert.deepEqual(await texts(group(3)+' .proposal h4'),[title,'Claude Codeへの依頼前に使用枠と回復予定を表示する']);
assert.deepEqual(await texts(group(3)+' .proposal:nth-of-type(1) .prose'),['5時間枠 95%（記録 '+full(second)+'）、Spark 5時間枠 99.5%（記録 '+full(second)+'）','同じ実行先で使用率95%以上の枠数を、導入前後の同じ時間帯に比較する。']);
assert.equal((await texts(group(3)+' .proposal:nth-of-type(2) .prose'))[0],'5時間枠 100%（記録 '+full(sampled*1000)+'）');

// 4. 提案 → 下書きのタスク（KAGARI 自身のプロジェクトに作る。送らない）。もう一度開いても作り直さない
const rows=()=>fs.readFileSync(tsv,'utf8').split(/\r?\n/),made=()=>rows().filter(l=>l.startsWith('T\t')).map(l=>l.split('\t')).filter(t=>t[2]==='KAGARI改修　'+title);
const press=()=>ev("document.querySelector("+JSON.stringify(group(3)+' .proposal button')+").click()");
await press();
await until("document.querySelector('.heading h2')?.textContent.includes("+JSON.stringify(title)+")",'下書きのタスク');
assert.equal(await text('#status'),'下書きのタスクを作りました（まだ AI には送っていません）');
assert.equal(made().length,1);assert.equal(made()[0][1],own);assert.equal(made()[0][19],'');
assert(rows().includes('PK\tos%0A'+title),rows().filter(l=>l.startsWith('PK')).join('|'));
const plain=s=>s.replace(/%09/g,'\t').replace(/%0A/g,'\n').replace(/%0D/g,'\r').replace(/%25/g,'%'); // 台帳の欄の書き方を戻す
assert(plain(made()[0][16]).includes('\n根拠　5時間枠 95%（記録 '),made()[0][16]);
assert(!fs.existsSync(path.join(store,'desktop-replies')),'登録しただけで送っている');
await proposals();
assert.equal(await text(group(3)+' .proposal:nth-of-type(1) button'),'登録済みのタスクを開く');
await press();
await until("document.querySelector('.heading h2')?.textContent.includes("+JSON.stringify(title)+")",'同じタスク');
assert.equal(await text('#status'),'登録済みのタスクを開きました（下書きは書き換えていません）');
assert.equal(made().length,1);

// 5. 読めない記録：控えがこわれていても実行の記録の枠は出し、理由を添える。枠が1つもなければ「読み取り失敗」と理由
fs.writeFileSync(claudeFile,'{"cachedUsageUtilization":{"fetchedAtMs":');
await home();
await reread("document.querySelectorAll("+JSON.stringify(agent(2)+' .usage-row')+").length===1",'実行の記録だけ');
assert.deepEqual(await texts(agent(2)+' .usage-value'),['100%']);
assert.equal(await text(agent(2)+' .usage-issue'),'Claude Code の控え（.claude.json）を読み取れません（途中で切れているか、形がちがいます）');
fs.rmSync(run,{recursive:true});
await reread("document.querySelectorAll("+JSON.stringify(agent(2)+' .usage-row')+").length===0",'読み取り失敗');
assert.equal(await text(agent(2)+' .usage-issue'),'読み取り失敗：Claude Code の控え（.claude.json）を読み取れません（途中で切れているか、形がちがいます）');
assert.equal(await count(agent(1)+' .usage-row'),3);
await proposals();
assert((await text(group(3)+' .proposal-scope')).endsWith('確認　Codex　有効な使用枠 3件　Claude Code　読み取り失敗'));
assert.deepEqual(await texts(group(3)+' .proposal h4'),[title]);
assert((await text(group(3))).includes('Claude Code：Claude Code の控え（.claude.json）を読み取れません'));

// 6. Claude Code の控えが古い：読み直すと /usage で控えを新しくしてから読む（検証では CLI の代わりに usage-refresh-claude.json を写す）。
//    取り直しに失敗したら理由を添える。開いた直後の自動の読み直しも、控えがなければ取り直しを試す（usage-refresh.log）
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const refreshed=Date.now(),reset5=refreshed+4*H;
fs.writeFileSync(claudeFile,JSON.stringify({cachedUsageUtilization:{fetchedAtMs:refreshed-2*H,utilization:{five_hour:{utilization:0,resets_at:null}}}}));
fs.writeFileSync(path.join(store,'usage-refresh-claude.json'),JSON.stringify({cachedUsageUtilization:{fetchedAtMs:refreshed,utilization:{
 five_hour:{utilization:56,resets_at:new Date(reset5).toISOString()},seven_day:{utilization:36,resets_at:new Date(refreshed+100*H).toISOString()}}}}));
await home();
await wait(15500); // 読み直しの連打よけ（15 秒）を越える
await reread("document.querySelector("+JSON.stringify(agent(2)+' .usage-value')+")?.textContent==='56%'",'新しくした控えの 5時間枠');
assert.deepEqual(await texts(agent(2)+' .usage-name'),['5h','7d']);
assert.deepEqual(await texts(agent(2)+' .usage-value'),['56%','36%']);
assert.equal((await texts(agent(2)+' .usage-reset'))[0],'リセット '+short(reset5));
assert((await rowTitle(2,0)).endsWith('\n取得元 Claude Code の控え（.claude.json）\n記録 '+full(refreshed))); // 取得元と記録の時刻は説明の中だけ
assert.equal(await count(agent(2)+' .usage-issue'),0);
fs.writeFileSync(path.join(store,'usage-refresh-code.txt'),'1');
await wait(15500);
await reread("!!document.querySelector("+JSON.stringify(agent(2)+' .usage-issue')+")?.textContent.includes('CLI が見つかりません')",'取り直せなかった理由');
assert.equal(await text(agent(2)+' .usage-issue'),'Claude Code の控えを新しくできません（Claude Code の CLI が見つかりません）');
assert.deepEqual(await texts(agent(2)+' .usage-value'),['56%','36%']);
const log=fs.readFileSync(path.join(store,'usage-refresh.log'),'utf8').trim().split(/\r?\n/);
assert.equal(log[0],'auto',log.join(','));assert(log.includes('manual'),log.join(','));
console.log('PASS usage: waiting, measured 0%, expired, 94% no proposal, 95% and several windows, ring chart with the value inside, source and sample time in the tooltip only, draft task without sending, unreadable record reason, stale Claude cache refreshed via /usage, refresh failure reason');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

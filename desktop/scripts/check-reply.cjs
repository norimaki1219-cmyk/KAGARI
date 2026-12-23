const {spawn}=require("node:child_process"),path=require("node:path"),assert=require("node:assert/strict");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const rootDir=path.resolve(process.argv[2]),exe=path.join(rootDir,'bin','KAGARI.exe'),port=19081;
const child=spawn(exe,[],{cwd:path.dirname(exe),env:{...process.env,KAGARI_REPLY_FIXTURE:"1",CODEX_HOME:path.join(rootDir,"codex"),LOCALAPPDATA:path.join(rootDir,"local"),PATH:path.join(rootDir,"bin")+";"+process.env.SystemRoot+"\\System32"+";"+process.env.SystemRoot+"\\System32\\WindowsPowerShell\\v1.0",WEBVIEW2_USER_DATA_FOLDER:path.join(rootDir,"webview"),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port="+port},stdio:"ignore"});
let ws;try{
let tabs;
for(let n=0;n<160;n++){try{tabs=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();if(tabs.some(t=>t.url.includes("tauri.localhost")))break}catch{} await wait(150)}
ws=new WebSocket(tabs.find(t=>t.url.includes("tauri.localhost")).webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}};
const ev=expression=>new Promise((r,j)=>{pending.set(++id,m=>m.result.exceptionDetails?j(Error(JSON.stringify(m.result.exceptionDetails))):r(m.result.result.value));ws.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression,returnByValue:true,awaitPromise:true}}))});
for(let n=0;n<100&&!await ev("!!document.querySelector('header')");n++)await wait(100);
assert(await ev("!!document.querySelector('header')"),await ev("document.body.innerText"));
const click=label=>ev('document.querySelector('+JSON.stringify('[aria-label="'+label+'"]')+').click()');
assert.equal(await ev("document.querySelectorAll('.cycle button').length"),4);
// 全体検索は Enter で実行する（フォームではない。2026-12-08 の移行要件）
const find=q=>ev("(()=>{const i=document.querySelector('.global-find input');i.value="+JSON.stringify(q)+";i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))})()");
await find('資料横断テスト');
for(let i=0;i<100&&!await ev("!!document.querySelector('.file-hit')");i++)await wait(80);
const sources=await ev("Array.from(document.querySelectorAll('.file-hit summary small'),x=>x.textContent)");
assert(sources.includes('仕様書')&&sources.includes('期間計画'));
await ev("(()=>{const f=document.querySelector('[aria-label=検索結果の種類]');f.value='仕様書';f.dispatchEvent(new Event('change'))})()");
assert.equal(await ev("document.querySelectorAll('.file-hit').length"),1);
await find('session-fixture');
for(let i=0;i<80&&!await ev("!!document.querySelector('.hit')");i++)await wait(80);
await ev("document.querySelector('.hit').click()");await wait(300);
// 検索から開くと、その会話の「作業の途中経過」が出る（2026-12-08 に作り直した詳細の画面。依頼 → 会話 → 依頼・AIの処理・成果）
assert.equal(await ev("document.querySelector('.map-title h3').textContent"),'会話履歴　1件');
assert.equal(await ev("document.querySelector('.conversation-record.selected small').title"),'session-fixture');
assert.equal(await ev("document.querySelectorAll('.operation-list li').length"),2);
assert(await ev("!document.querySelector('.record-path')"));
assert(await ev("!!document.querySelector('.task-forest')&&!document.querySelector('.list-switch,.request-tree')"));
// 依頼一覧には別のセッションの依頼も並び、選ぶとその会話に移る
await click("依頼一覧へ");await wait(250);
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.request-group .node-name'),e=>e.textContent)"),['画像の余白を確認','設計案を点検']);
await ev("document.querySelectorAll('.request-group')[1].click()");await wait(300);
assert.equal(await ev("document.querySelector('.conversation-record.selected small').title"),'previous-session');
assert.equal(await ev("document.querySelector('.tree-origin strong').textContent"),'設計案を点検');
await click("依頼一覧に戻る");await wait(250);
await ev("document.querySelectorAll('.request-group')[0].click()");await wait(300);
assert.equal(await ev("document.querySelector('.conversation-record.selected small').title"),'session-fixture');
await click("ホーム");
await click("ツール");
assert.equal(await ev("document.querySelectorAll('.legacy-group button').length"),14); // 作業管理 8（@ai・改善提案を含む）・情報収集 2・環境・設定 4
await click("ホーム");
assert(await ev("!!document.querySelector('.home-cycle [aria-label=\"週の計画\"]')"));
assert.equal(await ev("document.querySelector('.shared-kpi p')?.textContent"),'保存済みのKPIはありません。'); // 検証データには KPI の記録を置いていない
await click("計画");
assert.equal(await ev("document.querySelectorAll('.task-children .task').length"),1);
assert(await ev("document.querySelector('.task-row').innerText.includes('子タスク完了 1 / 2')"));
// 「週の計画」はホームの PDCA の見出しに移った（タスク一覧には無い）
await ev("(()=>{const s=document.querySelector('[aria-label=状態]');s.value='2';s.dispatchEvent(new Event('change'))})()");
assert.equal(await ev("document.querySelectorAll('.task').length"),1);
await click("前の表示に戻る");
await click("検証の子タスクを折りたたむ");
assert(await ev("document.querySelector('.task-children').hidden"));
await click("検証の子タスクを展開");
assert.equal(await ev("document.querySelector('.task-children').hidden"),false);
assert(await ev("(()=>{const el=document.querySelector('.tasklist input');el.dispatchEvent(new CompositionEvent('compositionstart'));el.value='がぞ';el.dispatchEvent(new InputEvent('input',{isComposing:true}));return el.isConnected&&document.querySelectorAll('.task').length===2})()"));
await ev("(()=>{const el=document.querySelector('.tasklist input');el.value='画像';el.dispatchEvent(new CompositionEvent('compositionend'))})()");
assert.equal(await ev("document.querySelectorAll('.task').length"),1);
assert(await ev("document.querySelector('.heading h2').textContent.includes('画像確認')"));
async function hasReviewText(value){
 for(let i=0;i<50;i++){if(await ev("document.querySelector('.run-content')?.innerText.includes("+JSON.stringify(value)+")"))return;await wait(100)}
 assert.fail('表示待ち '+value);
}
// 依頼を選ぶ → 会話の「依頼」「AIの処理」「成果」の丸から読む
const node=i=>ev("document.querySelectorAll('.conversation-record.selected .phase-node')["+i+"].click()");
// タスクを選ぶだけで、いちばん新しい会話の「作業の途中経過」が開く（依頼 → AIのアイコン と押さなくてよい）
for(let i=0;i<50&&!await ev("!!document.querySelector('.next-step')");i++)await wait(100);
assert.equal(await ev("document.querySelector('.map-title h3').textContent"),'会話履歴　1件');
assert.equal(await ev("document.querySelector('.conversation-record.selected small').title"),'session-fixture');
assert(await ev("document.querySelector('#task-inspector').open&&document.querySelector('.run-panel').dataset.view==='progress'"));
// 「次にすること」：回答から、優先度の付いた候補を5つ出す（候補づくりの中身は check-next-step）
assert.equal(await ev("document.querySelector('.next-step h3').textContent"),'次にすること');
assert.equal(await ev("document.querySelector('.next-lead').textContent"),'AI が返事を待っています。答えを選んでください（上ほど優先）。');
const choiceRows=()=>ev("Array.from(document.querySelectorAll('.next-choice'),b=>[b.querySelector('.choice-rank').textContent,b.getAttribute('aria-label')])");
assert.deepEqual(await choiceRows(),[['最優先','「はい」と答える'],['高','「いいえ」と答えて、理由を伝える'],['高','残りの作業を進めてもらう'],['中','成果をチェックする'],['低','確かめていない所を検証してもらう']]);
// 「今の状態と次の案を聞く」（2026-12-23）：候補に「説明してもらう」が入らなかったときの逃げ道
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.next-step .actions button'),b=>b.getAttribute('aria-label'))"),['自分で返信を書く','完了にする','今の状態と次の案を聞く']);
// 候補を選ぶと、返信の欄に文が入る（送らない）。選び直すと差し替わり、自分で書いた文は残る
const replyText=()=>ev("document.querySelector('.composer textarea').value");
const untilReply=async(value,label)=>{for(let i=0;i<50&&await replyText()!==value;i++)await wait(100);assert.equal(await replyText(),value,label)};
const yes='「このまま書き出してよいですか？」への返事：はい、お願いします。',rest='次の点がまだ済んでいません。続きを進めてください。\n・印刷用の余白は確かめていません。';
// 候補の中身の欄（2026-12-17）：左右に分けず、いちばん上の候補の行のすぐ下に開く（押す前から、説明・押すと何が起きるか・送る文が見える）。ほかの行の下には出さない
// card()：[中身を開いている行の題, 状態, 送る文, 中身の欄のボタン, 中身の欄の数]
const card=()=>ev("(()=>{const c=document.querySelector('.choice-card');return c&&[c.closest('li')?.querySelector('.next-choice')?.getAttribute('aria-label')||'',c.dataset.state,c.querySelector('.card-text')?.textContent||'',Array.from(c.querySelectorAll('.card-actions button'),b=>b.getAttribute('aria-label')),document.querySelectorAll('.choice-card').length]})()");
assert.deepEqual(await card(),['「はい」と答える','first',yes,['この答えを送る','文を直す'],1]);
assert.equal(await ev("document.querySelector('.choice-card .card-who').textContent"),'AI があなたの答えを待っています。送ると、この答えで AI が続けます。');
assert(await ev("document.querySelector('.next-choices > li:first-child').classList.contains('open')&&document.querySelectorAll('.next-choices > li.open').length===1"),'開いている行は1つ');
// 重ねただけでは替えない（行の間に開くので、重ねるたびに並びが動かないように）
await ev("document.querySelectorAll('.next-choice')[2].dispatchEvent(new MouseEvent('mouseenter'))");
assert.equal((await card())[0],'「はい」と答える','重ねただけでは中身を替えない');
await click('「はい」と答える');await untilReply(yes,'候補の文が入る');
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.next-choices [aria-current=true]'),b=>b.getAttribute('aria-label'))"),['「はい」と答える']);
assert.equal((await card())[1],'picked');
// ほかの案を選ぶと、その行の下に移り、前の行の下からは消える
await click('「いいえ」と答えて、理由を伝える');
for(let i=0;i<30&&(await card())[0]!=='「いいえ」と答えて、理由を伝える';i++)await wait(100);
assert.deepEqual((await card()).filter((_,i)=>i!==2),['「いいえ」と答えて、理由を伝える','picked',['この答えを送る','文を直す'],1],'ほかの案を選ぶと、前の案の中身は消える');
assert(await ev("document.querySelectorAll('.next-choices > li')[1].classList.contains('open')&&!document.querySelector('.next-choices > li:first-child').classList.contains('open')"));
await click('「はい」と答える');await untilReply(yes,'選び直す');
assert(await ev("document.activeElement===document.querySelector('.composer textarea')&&!document.querySelector('[aria-label=返信を送信]').disabled"));
await click('残りの作業を進めてもらう');await untilReply(rest,'選び直すと差し替わる');
await ev("(()=>{const t=document.querySelector('.composer textarea');t.value='自分の文';t.dispatchEvent(new Event('input'))})()");
await click('「はい」と答える');await untilReply('自分の文\n\n'+yes,'自分で書いた文は残る');
assert(!require('node:fs').existsSync(path.join(rootDir,'local/RustAIWorkspace/desktop-replies')),'選んだだけでは送らない');
// 中身の欄の「送る」：文を返信の欄に入れて（選び直しと同じく、自分の文は残す）、「送信」と同じ送り方で送る。ここでは送る所だけ差し替えて、送る文を確かめる（実際の送信は最後の Ctrl+Enter で確かめる）
await ev("(()=>{const f=document.querySelector('.composer');window.__sent=null;f.send=async()=>{window.__sent=f.querySelector('textarea').value;return true}})()");
await ev("document.querySelectorAll('.next-choice')[2].click()");await untilReply('自分の文\n\n'+rest,'中身の欄の前に選び直す');
await click('この文で AI に頼む');
for(let i=0;i<30&&!await ev("window.__sent");i++)await wait(100);
assert.equal(await ev("window.__sent"),'自分の文\n\n'+rest,'中身の欄の「送る」で、返信の欄の文を送る');
// 「文を直す」：文を入れて（同じ文は二重にしない）、返信の欄へ移る。送らない
await ev("document.activeElement?.blur()");await click('文を直す');await untilReply('自分の文\n\n'+rest,'文を直す');
for(let i=0;i<30&&!await ev("document.activeElement===document.querySelector('.composer textarea')");i++)await wait(100);
assert(await ev("document.activeElement===document.querySelector('.composer textarea')"),'文を直す → 返信の欄');
await ev("(()=>{const t=document.querySelector('.composer textarea');t.value='';t.dispatchEvent(new Event('input'))})()");
// 「今の状態と次の案を聞く」：説明を頼む文を返信の欄に入れて、欄へ移る（送らない）
const help='今の状態を、専門用語を使わずに短く説明してください。済んだこと・残っていること・私が決めることを分けて書き、最後に、私が次にすることを1つと、ほかに選べる案を優先度の高い順に書いてください。まだ作業は進めないでください。';
await ev("document.activeElement?.blur()");await click('今の状態と次の案を聞く');await untilReply(help,'説明を頼む文が入る');
for(let i=0;i<30&&!await ev("document.activeElement===document.querySelector('.composer textarea')");i++)await wait(100);
assert(await ev("document.activeElement===document.querySelector('.composer textarea')"),'今の状態と次の案を聞く → 返信の欄');
assert.equal(await ev("window.__sent"),'自分の文\n\n'+rest,'聞くボタンだけでは送らない');
await ev("(()=>{const t=document.querySelector('.composer textarea');t.value='';t.dispatchEvent(new Event('input'))})()");
// 回答全文は初めから開いている（折りたたみを開かなくても読める）
assert(await ev("document.querySelector('.full-reply').open&&document.querySelector('.full-reply').textContent.includes('出力結果')"),'回答全文は初めから開く');
let focused=false;for(let i=0;i<30&&!focused;i++){await click('自分で返信を書く');await wait(100);focused=await ev("document.activeElement===document.querySelector('.composer textarea')")}
assert(focused,'自分で返信を書く → 返信の欄');
// 前の会話では、次にすることの代わりに「最新の会話を開く」を出す
await click("依頼一覧へ");await wait(250);
await ev("document.querySelectorAll('.request-group')[1].click()");await wait(300);
await ev("document.querySelectorAll('.conversation-record.selected .phase-node')[1].click()");
for(let i=0;i<50&&!await ev("!!document.querySelector('.next-step')");i++)await wait(100);
assert.deepEqual(await ev("Array.from(document.querySelectorAll('.next-step .actions button'),b=>b.getAttribute('aria-label'))"),['最新の会話を開く']);
await click('最新の会話を開く');
for(let i=0;i<50&&await ev("document.querySelectorAll('.next-choice').length")!==5;i++)await wait(100);
assert.equal(await ev("document.querySelector('.conversation-record.selected small').title"),'session-fixture');
await node(0);await wait(300);
await ev("document.querySelector('.run-plan').open=true");await hasReviewText('寸法を照合');
await node(1);await hasReviewText('出力結果');assert(await ev("!!document.querySelector('.operation-details:not([open])')"));await ev("document.querySelector('.operation-details').open=true");await hasReviewText('画像を出力しました');
await click('成果をチェックする');await hasReviewText('余白に差があります');
await ev("document.querySelector('.run-content textarea').value='余白を修正'");
await click('要修正を記録');await hasReviewText('保存済み：要修正');
assert(await ev("!document.querySelector('[aria-label=修正点を返信の下書きに追加]').hidden"));
await click('修正点を返信の下書きに追加');await wait(250);
assert(await ev("document.querySelector('.composer textarea').value.includes('余白を修正')"));
await click("ホーム");
await click("確認待ち 1件を開く");await wait(500);
assert.equal(await ev("document.querySelectorAll('.task').length"),1);
const type=()=>ev("(()=>{const t=document.querySelector('.composer textarea');t.value='fixture reply';t.dispatchEvent(new Event('input'))})()");
await type();await wait(200);await click("ホーム");await click("確認待ち 1件を開く");await wait(400);
assert.equal(await ev("document.querySelector('.composer textarea').value"),"fixture reply");
const imageData='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFz8AAAAASUVORK5CYII=';
await ev("(()=>{const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob('"+imageData+"'),c=>c.charCodeAt(0))],'example.png',{type:'image/png'}));document.querySelector('.composer').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))})()");await wait(250);
assert.equal(await ev("document.querySelectorAll('.thumbnails img').length"),1);
// 依頼先の AI・モデル・エフォートを選べる（初めはタスクに記録された AI・既定。AI を替えるとモデルとエフォートの一覧が替わり、既定に戻る）。
// Codex の控えがないので、一覧は本体の決まった一覧（控えから読む場合は check-choices）
const picks=()=>ev("Array.from(document.querySelectorAll('.composer select'),s=>[s.value,Array.from(s.options,o=>o.textContent)])");
for(let i=0;i<50&&!(await picks())[0][1].length;i++)await wait(100);
assert.deepEqual(await picks(),[['Codex',['Codex','Claude Code','Dots','Duet','Muse']],['',['既定のモデル','gpt-6.2-sol','gpt-6.2-astra','gpt-6.1-terra']],['',['既定のエフォート','low','medium','high','xhigh','max','ultra']]]);
const pick=(i,value)=>ev("(()=>{const s=document.querySelectorAll('.composer select')["+i+"];s.value="+JSON.stringify(value)+";s.dispatchEvent(new Event('change'))})()");
await pick(1,'gpt-6.2-sol');await pick(0,'Claude Code');
assert.deepEqual(await picks(),[['Claude Code',['Codex','Claude Code','Dots','Duet','Muse']],['',['既定のモデル','fable','opus','sonnet','haiku']],['',['既定のエフォート','low','medium','high','xhigh','max']]]);
await pick(0,'Codex');await pick(1,'gpt-6.2-sol');await pick(2,'ultra');await wait(200);
const sendKey=()=>ev("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,key:'Enter',bubbles:true,cancelable:true}))");
const write=v=>ev("(()=>{const t=document.querySelector('.composer textarea');t.value="+JSON.stringify(v)+";t.dispatchEvent(new Event('input'))})()");
// 送信を止めた理由・エラーは、薄い字でなく赤字で出す（2026-12-21 オーナーの依頼）
const said=()=>ev("(()=>{const s=document.querySelector('.composer small');return [s.textContent,s.classList.contains('alert'),getComputedStyle(s).color,getComputedStyle(s).fontWeight]})()");
// AI の問いの写し（「D8（…）：」の括弧の中）は、書き込みの依頼に数えない。止まるのは1行目だけ
const asked='D:\\outside\\new.md に保存してください\nD8（D:\\outside\\new.md に保存してよいか）：許可する\nfixture reply';
const dropShown=()=>ev("(()=>{const b=document.querySelector('.composer .drop-line');return !!b&&!b.hidden&&b.offsetHeight>0&&b.textContent})()");
const dropState=()=>ev("(()=>{const b=document.querySelector('.composer .drop-line');return b?JSON.stringify({hidden:b.hidden,h:b.offsetHeight,display:getComputedStyle(b).display,parent:b.parentElement?.className}):'no button'})()");
const blockedNow=async()=>{await sendKey();for(let i=0;i<50&&!(await said())[1];i++)await wait(100);return said()};
await write(asked);
const blocked=await blockedNow();
assert(blocked[0].startsWith('作業範囲外への書き込みを検知したため、送信を止めました。'),blocked[0]);
assert.deepEqual(blocked.slice(1),[true,'rgb(180, 35, 24)','700'],'止めた理由は赤字・太字');
// 止まった行を理由に出し、その下に「この部分を外して送る」を出す（2026-12-21）。欄を書き換えたら消える
assert(blocked[0].includes('止まった行：D:\\outside\\new.md に保存してください\n'),blocked[0]);
assert.equal(await dropShown(),'この部分を外して送る',await dropState());
await write(asked);assert.equal(await dropShown(),false,'欄を書き換えたらボタンは消える');
await sendKey();for(let i=0;i<50&&!await dropShown();i++)await wait(100); // 前の理由の赤字が残っているので、ボタンが出るのを待つ
assert.equal(await dropShown(),'この部分を外して送る',await dropState());
// 環境変数 KAGARI_SHOT にフォルダーを入れると、止めた場面の画面の写しを保存する
if(process.env.KAGARI_SHOT){const m=await new Promise(r=>{pending.set(++id,r);ws.send(JSON.stringify({id,method:'Page.captureScreenshot',params:{format:'png'}}))});require('node:fs').writeFileSync(path.join(process.env.KAGARI_SHOT,'reply-blocked.png'),Buffer.from(m.result.data,'base64'))}
assert(!require('node:fs').existsSync(path.join(rootDir,'local/calls')),'止めた依頼は AI に送らない');
// 押すと、止まった行だけを外して（ほかの行・画像は残す）、1回で送る
await ev("document.querySelector('.composer .drop-line').click()");
const fs=require('node:fs'),root=path.join(rootDir,'local/RustAIWorkspace/desktop-replies');
let result;for(let i=0;i<100;i++){await wait(200);if(fs.existsSync(root))for(const d of fs.readdirSync(root)){const f=path.join(root,d,'result');if(fs.existsSync(f))result=fs.readFileSync(f,'utf8')}if(result)break}
assert.equal(result,'ok',String(await ev("document.querySelector('.composer small')?.textContent")));for(let i=0;i<50&&(!fs.existsSync(path.join(rootDir,'local/calls'))||!fs.statSync(path.join(rootDir,'local/calls')).size);i++)await wait(100);
assert.equal(fs.readFileSync(path.join(rootDir,'local/calls'),'utf8').trim(),'fixture');
const task=fs.readFileSync(path.join(rootDir,'local/RustAIWorkspace/workspace.tsv'),'utf8').split(/\r?\n/).find(l=>l.startsWith('T\t')).split('\t');
assert.deepEqual([task[3],task[13],task[15]],['0','gpt-6.2-sol','ultra']); // 選んだ AI・モデル・エフォートで送られ、タスクに残る
const run=path.join(rootDir,'local/RustAIWorkspace/history',task[19]);assert.match(fs.readFileSync(path.join(run,'request.md'),'utf8'),/fixture reply/);assert.match(fs.readFileSync(path.join(run,'request.md'),'utf8'),/D8（D:\\outside\\new\.md に保存してよいか）：許可する/);assert(!fs.readFileSync(path.join(run,'request.md'),'utf8').includes('に保存してください'),'止まった行は外して送る');assert.equal(fs.readFileSync(path.join(run,'images/0001.png')).toString('base64'),imageData);
console.log('PASS inbox, restored draft, image drop, AI, model and effort choice, Ctrl+Enter, receipt');}finally{ws?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});



// 作業ホームの「次にすること」と確認待ちの検証（改善点の整理 B1）。
// 確認待ち 複数／1件／0件、開く対象、戻ったときの扱い、表示のあとでタスクが変わったときに古い対象を開かないこと。
const {launch,taskRow,writeSpace,writeRun,assert,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project');
const A='a'.repeat(32),B='b'.repeat(32),W='c'.repeat(32),N='d'.repeat(32);
const rows=state=>[
 taskRow({project,title:'回答が届いた仕事',state:state.A,id:A,history:'501'}),
 taskRow({project,title:'履歴のない確認待ち',state:state.B,id:B,pinned:true}),
 taskRow({project,title:'進めている仕事',state:1,id:W}),
 taskRow({project,title:'まだの仕事',state:0,id:N})];
// 回答には、引継ぎのメモの書き方（@ai の写し＋読み）を入れておく
const copy='#1 say (ac.halt+fit.did ag:ag.voice th:th"見積もり") !test %100',reading='読み #1：私が見積もりを終える（した）。［試して確かめた・100%］';
writeRun(rootDir,'501','001',{request:'見積もりをまとめる',reply:'見積もりをまとめました。\n\n```ai\n'+copy+'\n```\n> '+reading+'\n\n補足：ふつうの引用は対にしない。\n\n```text\nそのまま\n```\n> ふつうの引用'});
writeSpace(rootDir,project,rows({A:2,B:2}));
const k=await launch(rootDir,19084);
try{
const {ev,text,texts,until,click}=k;
const next=()=>text('.next-action h2'),nextButton=()=>text('.next-action button');
await click('ホーム');await until("!!document.querySelector('.next-action h2')",'ホーム');

// 1. 確認待ちが複数：回答が届いているものを先に出す（ピン留めより先）。一覧には全部出る
assert.equal(await next(),'回答が届いた仕事');
assert.equal(await nextButton(),'成果と受入条件を確認');
assert.deepEqual(await texts('.home-queue .queue-task strong'),['回答が届いた仕事','履歴のない確認待ち']);
assert.deepEqual(await texts('.home-queue .queue-task .reason'),['回答を確認','内容を確認']);
assert.equal(await text('.home-queue .bar button'),'確認待ち 2件を開く');

// 2. ボタンが開くのは表示していた仕事。確認待ちの一覧に絞られ、戻るとホームに戻る
await ev("document.querySelector('.next-action button').click()");
await until("document.querySelector('.heading h2')?.textContent.includes('回答が届いた仕事')",'開いた仕事');
assert.equal(await ev("document.querySelectorAll('.tasklist .task').length"),2);
assert.equal(await ev("document.querySelector('.tasklist .task.active')?.getAttribute('aria-label')"),'回答が届いた仕事');
// 回答の中の @ai の写しと読みは対にして出す（ふつうのコードと引用はそのまま）
await until("!!document.querySelector('.actual .ai-pair')",'写しと読みの対');
assert.equal(await ev("document.querySelectorAll('.actual .ai-pair').length"),1);
assert.equal(await text('.actual .ai-pair .ai-label'),'@ai の写し');
assert.equal((await text('.actual .ai-pair pre.ai-copy')).trim(),copy);
assert.equal((await text('.actual .ai-pair blockquote.ai-reading')).trim(),reading.replace('読み #1：',''));
// 記号の写しは畳み、日本語の読みを先に出す（2026-12-23）
assert.deepEqual(await ev("(()=>{const p=document.querySelector('.actual .ai-pair');return [p.firstElementChild.className,p.querySelector('details').open]})()"),['ai-reading',false]);

assert.equal(await ev("document.querySelectorAll('.actual .markdown > blockquote').length"),1);
await click('前の表示に戻る');await until("!!document.querySelector('.next-action h2')",'ホームへ戻る');
assert.equal(await next(),'回答が届いた仕事');

// 3. 表示のあとで仕事が完了になった：古い対象を確認待ちとして開かず、ホームを新しくして知らせる
writeSpace(rootDir,project,rows({A:3,B:2}));
await ev("document.querySelector('.next-action button').click()");
await until("document.querySelector('.next-action h2')?.textContent==='履歴のない確認待ち'",'新しい「次にすること」');
assert(!await ev("!!document.querySelector('.tasklist')"),'古い対象を開いています');
assert.equal(await text('#status'),'タスクが更新されていたので、ホームを新しくしました');
// 4. 確認待ちが1件：履歴がないので「依頼を読む」
assert.equal(await nextButton(),'依頼を読む');
assert.equal(await text('.home-queue .bar button'),'確認待ち 1件を開く');
// 一覧の行も、表示のあとで変わっていたら開かない
writeSpace(rootDir,project,rows({A:3,B:3}));
await ev("document.querySelector('.home-queue .queue-task').click()");
await until("document.querySelector('.next-action h2')?.textContent==='進めている仕事'",'確認待ち 0件');
assert(!await ev("!!document.querySelector('.tasklist')"));

// 5. 確認待ちが0件：作業中を出す。一覧は「ありません」
assert.equal(await nextButton(),'途中経過を確認');
assert.equal(await text('.home-queue p'),'確認が必要なタスクはありません');
assert(!await ev("!!document.querySelector('.home-queue .bar button')"));
await ev("document.querySelector('.next-action button').click()");
await until("document.querySelector('.heading h2')?.textContent.includes('進めている仕事')",'作業中の仕事');

// 6. 保存データが読めないとき：何が起きたかと「再試行」を出し、直ったら戻る
require('node:fs').writeFileSync(path.join(rootDir,'local/RustAIWorkspace/workspace.tsv'),'V\t0\nT\tx\n');
await click('更新');
await until("!!document.querySelector('#app > button')&&document.querySelector('#app > p')?.textContent.includes('タスクを読み取れません')",'読めないときの表示');
assert.equal(await text('#app > button'),'再試行');
writeSpace(rootDir,project,rows({A:3,B:3}));
await ev("document.querySelector('#app > button').click()");
await until("!!document.querySelector('header')&&!!document.querySelector('.heading h2, .next-action h2')",'再試行のあと');
console.log('PASS home: several/one/zero pending, opens shown task, back, stale target refused, unreadable store');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

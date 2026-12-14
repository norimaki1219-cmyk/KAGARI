// 作業の途中経過の見出しの検証。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 回を実行した AI は、回の記録（meta.txt）から出す（タスクの今の担当ではない）。モデルが使えないと断られた回には、次にできることを添える。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
// タスクの今の担当は Claude Code（3番目の欄が 1）。回は Codex が実行した
const claude=row=>{const r=row.split('\t');r[3]='1';return r.join('\t')};
writeSpace(rootDir,project,[claude(taskRow({project,title:'モデルで止まった作業',state:1,id:'a'.repeat(32),history:'300-01'})),claude(taskRow({project,title:'ほかの理由で止まった作業',state:1,id:'b'.repeat(32),history:'301-01'}))]);
const run=(folder,meta,error)=>{const dir=path.join(store,'history',folder,'20261214-000534');fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'meta.txt'),meta);fs.writeFileSync(path.join(dir,'request.md'),'架空の依頼');fs.writeFileSync(path.join(dir,'error.txt'),error)};
run('300-01','2026/12/14 00:05\u3000Codex / CLIの既定',"The 'm-new' model is not supported when using Codex with a ChatGPT account.\nCLI exit 1");
run('301-01','Codex','ネットワークにつながりません\nCLI exit 1');
const k=await launch(rootDir,19099);
try{
const {ev,text,until,click}=k;
const q=s=>JSON.stringify(s);
const row=name=>"document.querySelector('.task[aria-label="+q(name).replace(/"/g,'\\"')+"]')";
const brief=async name=>{
 await ev(row(name)+".click()");await until("document.querySelector('#detail h2')?.textContent==="+q(name),name+' の詳細');
 // 依頼の関連図の依頼（「1会話 ›」）を開くと、回の行（依頼・作業記録・成果）が出る
 await until("[...document.querySelectorAll('#detail .diagram button')].some(b=>b.textContent.includes('会話'))",'依頼の行');
 await ev("[...document.querySelectorAll('#detail .diagram button')].find(b=>b.textContent.includes('会話')).click()");
 await until("!!document.querySelector('#detail [aria-label=\"作業記録\"]')",'回の行');await ev("document.querySelector('#detail [aria-label=\"作業記録\"]').click()");
 await until("!!document.querySelector('#detail .execution-brief .brief-conclusion')",'途中経過');
};
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
await until('!!'+row('モデルで止まった作業'),'一覧');

// 1. 回を実行した AI とモデルが出る（タスクの今の担当の Claude Code ではない）。モデルが使えないときの案内が付く
await brief('モデルで止まった作業');
const head=await text('#detail .execution-brief small');
assert(head.endsWith(' · Codex / CLIの既定'),head);assert(!head.includes('Claude Code'),head);
assert.equal(await text('#detail .execution-brief h3'),'中断の理由');
assert((await text('#detail .execution-brief .brief-conclusion')).includes("'m-new' model is not supported"));
assert((await text('#detail .execution-brief .brief-hint')).startsWith('このモデルは、依頼を出した CLI では使えませんでした。返信の欄で別のモデルを選んで送り直せます。'));

// 2. 日時のない古い形の記録は、そのまま出る。ほかの理由の中断には、モデルの案内を付けない
await brief('ほかの理由で止まった作業');
await until("document.querySelector('#detail .execution-brief .brief-conclusion')?.textContent.includes('ネットワーク')",'2つ目の途中経過');
assert((await text('#detail .execution-brief small')).endsWith(' · Codex'));
assert.equal(await ev("!!document.querySelector('#detail .execution-brief .brief-hint')"),false);
console.log('PASS run brief: the agent and model of the run (not of the task), hint when the model is refused, no hint for other failures');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
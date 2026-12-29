// タスクを登録する導線（すぐ足す欄）の検証（改善の依頼 L19・Issue #33）。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 絞り込みの外の入口・Ctrl+N・Enter で続けて足す・変換の Enter は登録しない・名前なしは断る・親を選ぶ・「子タスクを足す」・
// 入れかけが残る・「登録して開く」で詳細と返信の欄・処理の側が断ったら増えない。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const P='d'.repeat(32),B='b'.repeat(32);
writeSpace(rootDir,project,[taskRow({project,title:'親の作業',state:0,id:P}),taskRow({project,title:'別の作業',state:1,id:B})]);
const rows=()=>fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split('\n').filter(l=>l.startsWith('T\t')).map(l=>l.split('\t'));
const rowOf=title=>rows().find(r=>r[2]===title);
const k=await launch(rootDir,19095);
try{
const {ev,text,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const box='.quick-add',field=box+' input';
const row=name=>"document.querySelector('.task[aria-label="+q(name).replace(/"/g,'\\"')+"]')";
const type=(sel,value)=>ev("(()=>{const t=document.querySelector("+q(sel)+");t.value="+q(value)+";t.dispatchEvent(new Event('input',{bubbles:true}))})()");
const key=(sel,init)=>ev("document.querySelector("+q(sel)+").dispatchEvent(new KeyboardEvent('keydown',"+JSON.stringify({bubbles:true,cancelable:true,...init})+"))");
const focused=()=>ev("document.activeElement?.getAttribute('aria-label')");
const status=()=>text('#status');
const statusIs=v=>until("document.querySelector('#status')?.textContent==="+q(v),'知らせ：'+v);
const choose=(label,value)=>ev("(()=>{const s=document.querySelector('"+box+" select[aria-label=\""+label+"\"]');s.value="+q(value)+";s.dispatchEvent(new Event('change'))})()");
const added=async title=>{await until("document.querySelector('#status')?.textContent.startsWith("+q('「'+title+'」を登録しました')+")",title+' の登録');assert(rowOf(title),title+' が台帳にある')};
// 起動した直後は「計画」で絞った一覧なので、全フェーズの初めの一覧（未完了だけ・絞り込みは閉じている）にする
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('タスク');
await until('!!'+row('親の作業'),'一覧');

// 1. 絞り込みを閉じたままで「タスクを登録」が見える。Ctrl+N で欄が開き、名前の欄にカーソルがある
assert.equal(await ev("document.querySelector('.task-filters').open"),false);
assert.equal(await ev("(()=>{const b=document.querySelector('.tasklist .bar .quick-open');return !!b&&b.offsetParent!==null&&!b.closest('.task-filters')&&b.getAttribute('aria-expanded')})()"),'false');
assert.equal(await ev("!!document.querySelector('"+box+"')"),false);
await ev("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,bubbles:true,cancelable:true}))");
await until("!!document.querySelector('"+field+"')",'すぐ足す欄');
assert.equal(await focused(),'新しいタスクの名前');
assert.equal(await ev("document.querySelector('.quick-open').getAttribute('aria-expanded')"),'true');
assert.equal(await ev("document.querySelector('"+box+" select[aria-label=\"親タスク\"]').value"),'','親は「なし」から');
assert.equal(await ev("document.querySelector('"+box+" select[aria-label=\"プロジェクト\"]').value"),project);

// 2. 名前を入れて Enter：未着手のタスクが1つ増え、欄は開いたまま・名前は空・カーソルは欄のまま。続けてもう1件足せる
await type(field,'買い出し');await key(field,{key:'Enter'});await added('買い出し');
assert.equal(rowOf('買い出し')[4],'0','未着手');assert.equal(rowOf('買い出し')[21]||'','','親なし');
await until("document.querySelector('"+field+"')?.value===''&&document.activeElement===document.querySelector('"+field+"')",'欄は開いたまま・空・カーソルあり');
await until(row('買い出し')+"?.classList.contains('active')",'足したタスクが一覧で選ばれる');
await type(field,'掃除');await key(field,{key:'Enter'});await added('掃除');
await until("document.querySelector('"+field+"')?.value===''&&document.activeElement===document.querySelector('"+field+"')",'2件目のあとも欄は開いたまま');
assert.equal(rows().length,4);

// 3. 変換を確定する Enter では登録されない。名前が空のときは登録されず、理由が欄の下に出る
await type(field,'へんかんちゅう');await key(field,{key:'Enter',isComposing:true});await wait(500);
assert.equal(rows().length,4,'変換の Enter では増えない');assert.equal(await ev("document.querySelector('"+field+"').value"),'へんかんちゅう');
await type(field,'   ');await key(field,{key:'Enter'});
await until("document.querySelector('"+box+" .quick-error')?.textContent==='タスク名を入れてください'",'名前なしの理由');
assert.equal(rows().length,4);
await type(field,'');
assert.equal(await text(box+' .quick-error'),'','入れ直すと理由は消える');

// 4. 親を選んで登録すると、その親の下に出る（登録と親は1回の保存）。親は続けて足す間そのまま
await choose('親タスク',P);
await type(field,'子その1');await key(field,{key:'Enter'});await added('子その1');
assert.equal(rowOf('子その1')[21],P);
await until("!!"+row('子その1')+"?.closest('.task-children')",'親の下に出る');
assert.equal(await ev("document.querySelector('"+box+" select[aria-label=\"親タスク\"]').value"),P,'親は残る');

// 5. 行のメニュー「子タスクを足す…」から開くと、その行が親に入っている
await ev("(()=>{const b="+row('別の作業')+";const r=b.getBoundingClientRect();b.closest('.task-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))})()");
await until("!!document.querySelector('.task-menu')",'行のメニュー');
await ev("[...document.querySelectorAll('.task-menu button')].find(b=>b.getAttribute('aria-label')==='子タスクを足す…').click()");
await until("document.querySelector('"+box+" select[aria-label=\"親タスク\"]')?.value==="+q(B)+"&&document.activeElement===document.querySelector('"+field+"')",'親が入った欄');
await type(field,'子その2');await key(field,{key:'Enter'});await added('子その2');
assert.equal(rowOf('子その2')[21],B);

// 6. 入れかけのまま Esc で閉じて開き直すと、名前・依頼本文・親が残っている
await type(field,'かきかけ');
await ev("[...document.querySelectorAll('"+box+" button')].find(b=>b.getAttribute('aria-label')==='くわしく…').click()");
await until("!!document.querySelector('"+box+" textarea')",'依頼本文の欄');
await type(box+' textarea','メモの文');
await key(field,{key:'Escape'});
await until("!document.querySelector('"+box+"')",'欄が閉じる');
assert.equal(await focused(),'タスクを登録','閉じたら入口に戻る');
assert.equal(rows().length,6,'閉じただけでは増えない');
await ev("document.querySelector('.quick-open').click()");
await until("document.querySelector('"+field+"')?.value==='かきかけ'",'入れかけの名前');
assert.equal(await ev("document.querySelector('"+box+" textarea')?.value"),'メモの文');
assert.equal(await ev("document.querySelector('"+box+" select[aria-label=\"親タスク\"]').value"),B);

// 7. 「登録して開く」（Ctrl+Enter）：詳細が開き、依頼本文が返信の欄に入っている。AI には送られていない。欄は閉じ、入れかけは消える
await key(field,{key:'Enter',ctrlKey:true});
await until("document.querySelector('#detail h2')?.textContent==='かきかけ'&&document.querySelector('.composer textarea')?.value==='メモの文'",'詳細と返信の欄');
assert.equal(await ev("!!document.querySelector('"+box+"')"),false);
const made=rowOf('かきかけ');
assert.equal(made[4],'0');assert.equal(made[12]||'','','送っていない（履歴なし）');assert.equal(made[21],B);
assert(!fs.existsSync(path.join(store,'history'))||fs.readdirSync(path.join(store,'history')).length===0,'AI への依頼は作られていない');
await ev("document.querySelector('.quick-open').click()");
await until("document.querySelector('"+field+"')?.value===''",'登録できたら入れかけは消える');
assert.equal(await ev("!!document.querySelector('"+box+" textarea')"),false);

// 8. 処理の側が断ったら、理由が欄の下に出て、入れた文が残り、1件も増えない（ない親・よそから消された親）
const call=args=>ev("window.__TAURI__.core.invoke('create_task',"+JSON.stringify(args)+").then(()=>'ok',e=>String(e))");
assert.equal(await call({project,title:'x',note:'',parent:'9'.repeat(32)}),'親にするタスクが見つかりません。一覧を更新してください');
assert.equal(await call({project,title:'x',note:'',parent:'old-3'}),'番号のない旧版の形のタスクは、ここでは変えられません。一覧を更新してください');
assert.equal(await call({project:project+'-none',title:'x',note:''}),'プロジェクトとタスク名を選択してください');
const before=rows().length;
// 画面が親に選んだあとで、台帳からその親が消えた場合
await choose('親タスク',P);
fs.writeFileSync(path.join(store,'workspace.tsv'),fs.readFileSync(path.join(store,'workspace.tsv'),'utf8').split('\n').filter(l=>!(l.startsWith('T\t')&&(l.split('\t')[20]===P||l.split('\t')[21]===P))).join('\n'));
await type(field,'親が消えた');await key(field,{key:'Enter'});
await until("document.querySelector('"+box+" .quick-error')?.textContent==='親にするタスクが見つかりません。一覧を更新してください'",'断られた理由');
assert.equal(await ev("document.querySelector('"+field+"').value"),'親が消えた','入れた文が残る');
assert.equal(rows().length,before-2,'消した2件のほかは増えていない');
console.log('PASS quick add: entry outside filters, Ctrl+N, Enter keeps the box open, composing Enter ignored, empty name refused, parent chosen, add child from row menu, draft kept, add and open without sending, refusal keeps text');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

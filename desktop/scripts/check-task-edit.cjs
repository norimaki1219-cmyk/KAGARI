// タスクの編集の検証（改善の依頼 L18・Issue #31）。隔離した保存フォルダーと架空のデータで、実際の AI は起動しない。
// 一覧の行の札（★・期限）・名前をその場で直す（変換の Enter は保存しない・空は断る・Esc でやめる）・期限・完了条件・
// 描き直しても入れかけが残る・ピンは7件まで・ほかの所で変わっていたら断る・下書きの保存（AI には送らない）・登録の「くわしく」・プロジェクトの登録。
const {launch,taskRow,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),project=path.join(rootDir,'project'),store=path.join(rootDir,'local/RustAIWorkspace');
const id=c=>c.repeat(32),A=id('a'),B=id('b');
const day=n=>{const d=new Date();d.setDate(d.getDate()+n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
writeSpace(rootDir,project,[
 taskRow({project,title:'設計の作業',state:0,id:A}),
 taskRow({project,title:'過ぎた作業',state:1,id:B,due:day(-1),pinned:true}),'CC\t図面がそろう',
 taskRow({project,title:'今日の作業',state:0,id:id('c'),due:day(0)}),
 taskRow({project,title:'近い作業',state:0,id:id('d'),due:day(2)}),
 taskRow({project,title:'先の作業',state:0,id:id('e'),due:day(10)}),
 taskRow({project,title:'済んだ作業',state:3,id:id('f'),due:day(-5),pinned:true}),
 ...[1,2,3,4,5,6].map(n=>taskRow({project,title:'ピン'+n,state:0,id:id(String(n)),pinned:true}))]);
const file=path.join(store,'workspace.tsv');
const lines=()=>fs.readFileSync(file,'utf8').split('\n');
const rows=()=>lines().filter(l=>l.startsWith('T\t')).map(l=>l.split('\t'));
const rowOf=key=>rows().find(r=>r[20]===key);
const conditionOf=key=>{const all=lines(),i=all.findIndex(l=>l.startsWith('T\t')&&l.split('\t')[20]===key);for(let n=i+1;n<all.length&&!all[n].startsWith('T\t');n++)if(all[n].startsWith('CC\t'))return all[n].slice(3);return ''};
const k=await launch(rootDir,19096);
try{
const {ev,text,until,click,wait}=k;
const q=s=>JSON.stringify(s);
const row=name=>"document.querySelector('.task[aria-label="+q(name).replace(/"/g,'\\"')+"]')";
const type=(sel,value)=>ev("(()=>{const t=document.querySelector("+q(sel)+");t.value="+q(value)+";t.dispatchEvent(new Event('input',{bubbles:true}))})()");
const key=(sel,init)=>ev("document.querySelector("+q(sel)+").dispatchEvent(new KeyboardEvent('keydown',"+JSON.stringify({bubbles:true,cancelable:true,...init})+"))");
const statusIs=v=>until("document.querySelector('#status')?.textContent==="+q(v),'知らせ：'+v);
const open=f=>ev("document.querySelector('#detail [data-edit=\""+f+"\"]').click()");
const input='#detail .task-edit-input',error='#detail .task-edit-error';
const select=async name=>{await ev(row(name)+".click()");await until("document.querySelector('#detail h2')?.textContent==="+q(name),name+' の詳細')};
const marks=name=>ev("Array.from("+row(name)+".querySelectorAll('.row-marks span'),e=>e.textContent).join(' ')");
await until("!!document.querySelector('[aria-label=\"全プロジェクトの全タスクを表示\"]')",'起動した直後の一覧');await click('全プロジェクトの全タスクを表示');
await until('!!'+row('設計の作業'),'一覧');

// 1. 一覧の行の札：ピンは ★、期限は 期限超過・本日期限・期限間近。先の期限・完了したタスクには期限の札を出さない
assert.equal(await marks('過ぎた作業'),'★ 期限超過');assert.equal(await marks('今日の作業'),'本日期限');assert.equal(await marks('近い作業'),'期限間近');
assert.equal(await marks('先の作業'),'');assert.equal(await marks('済んだ作業'),'★');assert.equal(await marks('設計の作業'),'');

// 2. 詳細の見出し：名前・✎・ピン・期限・完了条件が見える（ないときも「期限なし」「完了条件を足す」で入口がある）
await select('過ぎた作業');
assert.equal(await text('#detail [data-edit="due"]'),'期限 '+day(-1)+'期限超過');
assert.equal(await text('#detail [data-edit="condition"]'),'完了条件：図面がそろう');
assert.equal(await ev("document.querySelector('#detail [data-edit=\"pin\"]').getAttribute('aria-pressed')"),'true');
await select('設計の作業');
assert.equal(await text('#detail [data-edit="due"]'),'期限なし');assert.equal(await text('#detail [data-edit="condition"]'),'完了条件を足す');
assert.equal(await ev("document.querySelector('#detail [data-edit=\"pin\"]').getAttribute('aria-pressed')"),'false');

// 3. 名前をその場で直す：欄にカーソルがあり、今の名前が入っている。変換の Enter では保存しない。Enter で保存
await open('title');
await until("document.activeElement===document.querySelector('"+input+"')&&document.activeElement.value==='設計の作業'",'名前の欄');
await type(input,'設計の見直し');await key(input,{key:'Enter',isComposing:true});await wait(400);
assert.equal(rowOf(A)[2],'設計の作業','変換の Enter では保存しない');
await key(input,{key:'Enter'});await statusIs('タスク名を保存しました');
assert.equal(rowOf(A)[2],'設計の見直し');assert.equal(await text('#detail h2'),'設計の見直し');assert(await ev('!!'+row('設計の見直し')),'一覧の行も変わる');
assert.equal(await ev("document.activeElement?.dataset.edit"),'title','保存したら入口にカーソルが戻る');
// 空の名前は断られ、理由がその場に出て、欄は開いたまま。Esc でやめると元の名前のまま
await open('title');await until("!!document.querySelector('"+input+"')",'名前の欄');
await type(input,'   ');await key(input,{key:'Enter'});
await until("document.querySelector('"+error+"')?.textContent==='タスク名を入れてください'",'空の名前の理由');
assert(await ev("!!document.querySelector('"+input+"')"),'欄は開いたまま');
await key(input,{key:'Escape'});await until("!document.querySelector('"+input+"')",'やめる');
assert.equal(rowOf(A)[2],'設計の見直し');assert.equal(await text('#detail h2'),'設計の見直し');

// 4. 期限：日付を入れて Enter で保存。札が付く。「期限なしにする」で外せる
await open('due');await until("document.querySelector('"+input+"')?.type==='date'",'期限の欄');
await type(input,day(1));await key(input,{key:'Enter'});await statusIs('期限を保存しました');
assert.equal(rowOf(A)[5],day(1));assert.equal(await text('#detail [data-edit="due"]'),'期限 '+day(1)+'期限間近');assert.equal(await marks('設計の見直し'),'期限間近');
await open('due');await until("!!document.querySelector('"+input+"')",'期限の欄');
await ev("[...document.querySelectorAll('#detail .task-edit button')].find(b=>b.textContent==='期限なしにする').click()");await statusIs('期限をなしにしました');
assert.equal(rowOf(A)[5],'');assert.equal(await text('#detail [data-edit="due"]'),'期限なし');

// 5. 完了条件：入れかけは、詳細を描き直しても残る。240文字を超えると断られ、入れた文は残る。直して保存
await open('condition');await until("!!document.querySelector('"+input+"')",'完了条件の欄');
await type(input,'x'.repeat(241));
await click('詳細を広げる');await until("document.querySelector('"+input+"')?.value.length===241",'描き直しても入れかけが残る');
await click('一覧に戻る');await until('!!'+row('設計の見直し'),'一覧に戻る');
await key(input,{key:'Enter'});
await until("document.querySelector('"+error+"')?.textContent==='完了条件は240文字以内の1行で入力してください'",'長すぎる理由');
assert.equal(await ev("document.querySelector('"+input+"').value.length"),241,'入れた文が残る');assert.equal(conditionOf(A),'');
await type(input,'レビューが通る');await key(input,{key:'Enter'});await statusIs('完了条件を保存しました');
assert.equal(conditionOf(A),'レビューが通る');assert.equal(await text('#detail [data-edit="condition"]'),'完了条件：レビューが通る');
assert.equal(conditionOf(B),'図面がそろう','ほかのタスクの完了条件はそのまま');

// 6. ピンは終わっていないタスクで7件まで（完了したタスクのピンは数えない）。8件目は断られ、外せば付けられる
await ev("document.querySelector('#detail [data-edit=\"pin\"]').click()");
await statusIs('ピン留めは7件までです。ほかのタスクのピンを外してから付けてください');assert.equal(rowOf(A)[11],'0');
await select('過ぎた作業');await ev("document.querySelector('#detail [data-edit=\"pin\"]').click()");await statusIs('ピン留めを外しました');
assert.equal(rowOf(B)[11],'0');assert.equal(await marks('過ぎた作業'),'期限超過');
await select('設計の見直し');await ev("document.querySelector('#detail [data-edit=\"pin\"]').click()");await statusIs('ピン留めしました');
assert.equal(rowOf(A)[11],'1');assert.equal(await marks('設計の見直し'),'★');

// 7. ほかの所で変わっていたら断る（古い表示から上書きしない）。番号のない旧版の形・ない項目も断る
fs.writeFileSync(file,lines().map(l=>{const r=l.split('\t');if(r[0]==='T'&&r[20]===A)r[5]=day(20);return r.join('\t')}).join('\n'));
await open('due');await until("!!document.querySelector('"+input+"')",'期限の欄');
await type(input,day(3));await key(input,{key:'Enter'});
await until("document.querySelector('"+error+"')?.textContent==='ほかの所で変更されています。一覧を更新してください'",'ほかの所で変わった理由');
assert.equal(rowOf(A)[5],day(20),'上書きしていない');
await key(input,{key:'Escape'});await until("!document.querySelector('"+input+"')",'やめる');
const call=(name,args)=>ev("window.__TAURI__.core.invoke("+q(name)+","+JSON.stringify(args)+").then(()=>'ok',e=>String(e))");
const old='番号のない旧版の形のタスクは、ここでは変えられません。一覧を更新してください';
assert.equal(await call('edit_task',{key:'old-3',field:'title',value:'x',expected:'y'}),old);
assert.equal(await call('pin_task',{key:'old-3',pinned:true,expected:false}),old);
assert.equal(await call('save_draft',{key:'old-3',body:'x',seen:''}),old);
assert.equal(await call('edit_task',{key:A,field:'state',value:'3',expected:'0'}),'直す項目が不正です');
assert.equal(await call('edit_task',{key:A,field:'due',value:'12/31',expected:day(20)}),'期限は YYYY-MM-DD で入力してください');
assert.equal(await call('edit_task',{key:A,field:'title',value:'二行\nの名前',expected:'設計の見直し'}),'タスク名は1行で入力してください');

// 8. 下書きの保存：返信の欄の文が台帳の依頼本文に入る。AI には送られていない。ほかの所で書き換わっていたら断る
await select('今日の作業');const C=id('c');
// 返信の欄は履歴が届くと作り直される。使えるようになったのを見た同じ時に入れる（分けると、作り直した直後の読み込み中の欄に入れてしまう）
const draft=value=>until("(()=>{const t=document.querySelector('.composer textarea');if(!t||t.disabled||!document.querySelector('.composer .keep-draft'))return false;t.value="+q(value)+";t.dispatchEvent(new Event('input',{bubbles:true}));return true})()",'返信の欄');
// 保存中はボタンが押せない。押せるのを見た同じ時に押す（台帳のファイルだけを見て次へ進むと、押せないあいだに押して空振りする）
const keep=()=>until("(()=>{const b=document.querySelector('.composer .keep-draft');if(!b||b.disabled)return false;b.click();return true})()",'下書きを保存のボタン');
const said=v=>"document.querySelector('.composer small[role=status]')?.textContent==="+q(v),kept='下書きを保存しました（文だけ。AI には送っていません）';
await draft('図面を直してください');await keep();
await until(said(kept),'保存の知らせ');
assert.equal(rowOf(C)[16],'図面を直してください');assert.equal(rowOf(C)[12]||'','','送っていない');assert.equal(rowOf(C)[19]||'','');
assert(!fs.existsSync(path.join(store,'history'))||fs.readdirSync(path.join(store,'history')).length===0,'AI への依頼は作られていない');
// 欄が作り直されても、保存の知らせは残る
await click('詳細を広げる');assert(await ev(said(kept)),'作り直した欄にも保存の知らせ');await click('一覧に戻る');
// 作り直した直後（書きかけの文を読み終える前）に押しても、無視されずに保存される
await draft('読み込み中に押す');
await ev("(()=>{document.querySelector('[aria-label=\"詳細を広げる\"]').click();document.querySelector('.composer .keep-draft').click()})()");
await until(said(kept),'読み込み中に押した保存の知らせ');assert.equal(rowOf(C)[16],'読み込み中に押す');await click('一覧に戻る');
// 続けて直して保存できる（見ていた下書きが更新されている）
await draft('図面を直してください。寸法も');await keep();
for(let n=0;n<50&&rowOf(C)[16]!=='図面を直してください。寸法も';n++)await wait(100);
assert.equal(rowOf(C)[16],'図面を直してください。寸法も');
fs.writeFileSync(file,lines().map(l=>{const r=l.split('\t');if(r[0]==='T'&&r[20]===C)r[16]='よそで書いた文';return r.join('\t')}).join('\n'));
await draft('上書きしようとする文');await keep();
await until(said('ほかの所で変更されています。一覧を更新してください'),'下書きが変わっていた理由');
assert.equal(rowOf(C)[16],'よそで書いた文');
await select('近い作業');assert.equal(await text('.composer small[role=status]'),'','ほかのタスクには知らせを出さない');

// 9. 登録の「くわしく」に期限・完了条件・ピン。ピンが7件あると断られて増えない。外すと、期限と完了条件つきで登録される
const box='.quick-add';
await ev("document.querySelector('.quick-open').click()");await until("!!document.querySelector('"+box+" input')",'すぐ足す欄');
await ev("[...document.querySelectorAll('"+box+" button')].find(b=>b.getAttribute('aria-label')==='くわしく…').click()");
await until("!!document.querySelector('"+box+" input[aria-label=\"期限\"]')",'期限の欄');
await type(box+' input[aria-label="新しいタスクの名前"]','くわしい登録');
await type(box+' input[aria-label="期限"]',day(5));await type(box+' input[aria-label="完了条件"]','納品できる');
await ev("(()=>{const c=document.querySelector('"+box+" input[type=checkbox]');c.checked=true;c.dispatchEvent(new Event('change'))})()");
const before=rows().length;
await key(box+' input[aria-label="新しいタスクの名前"]',{key:'Enter'});
await until("document.querySelector('"+box+" .quick-error')?.textContent==='ピン留めは7件までです。ほかのタスクのピンを外してから付けてください'",'ピンの上限の理由');
assert.equal(rows().length,before,'断られたら増えない');assert.equal(await ev("document.querySelector('"+box+" input[aria-label=\"完了条件\"]').value"),'納品できる');
await ev("(()=>{const c=document.querySelector('"+box+" input[type=checkbox]');c.checked=false;c.dispatchEvent(new Event('change'))})()");
await key(box+' input[aria-label="新しいタスクの名前"]',{key:'Enter'});
await until("document.querySelector('#status')?.textContent.startsWith('「くわしい登録」を登録しました')",'登録');
const made=rows().find(r=>r[2]==='くわしい登録');
assert(made,'台帳にある');assert.equal(made[5],day(5));assert.equal(made[11],'0');assert.equal(conditionOf(made[20]),'納品できる');
assert.equal(await ev("document.querySelector('"+box+" input[aria-label=\"期限\"]')?.value||''"),'','登録できたら期限の入れかけは消える');

// 10. プロジェクトの登録：見出しの「プロジェクトを登録」でフォルダーを選ぶ（検証では窓の代わりに picked-folder.txt）。
// 登録すると台帳に書かれ、そのプロジェクトが選ばれる。同じフォルダーは増えない。窓でやめたら何もしない。ない場所・ファイルは断る
const second=path.join(rootDir,'second'),picked=path.join(store,'picked-folder.txt');fs.mkdirSync(second);
const plainPath=p=>p.replace(/^\\\\\?\\/,'').toLowerCase();
const projects=()=>lines().filter(l=>l.startsWith('P\t')).map(l=>plainPath(l.split('\t')[1]));
const real=p=>plainPath(fs.realpathSync.native(p));
const addProject=()=>ev("document.querySelector('.projects [aria-label=\"プロジェクトを登録\"]').click()");
const tasksBefore=rows().length;
assert.deepEqual(projects(),[real(project)]);
await addProject();await wait(500);
assert.deepEqual(projects(),[real(project)],'窓でやめたら増えない');
fs.writeFileSync(picked,second+'\n');await addProject();
await statusIs('「second」を登録しました。タスクは「タスクを登録」から足せます');
assert.deepEqual(projects(),[real(project),real(second)]);
await until("document.querySelector('.projects .active .project-label')?.textContent==='second'",'登録したプロジェクトが選ばれる');
assert.equal(await ev("document.querySelectorAll('.tasklist .task').length"),0,'まだタスクのないプロジェクト');
await addProject();await statusIs('「second」はすでに登録してあります');
assert.equal(projects().length,2,'同じフォルダーは増えない');
fs.writeFileSync(picked,path.join(rootDir,'none'));await addProject();await statusIs('フォルダーが見つかりません');
fs.writeFileSync(path.join(rootDir,'file.txt'),'x');fs.writeFileSync(picked,path.join(rootDir,'file.txt'));await addProject();await statusIs('フォルダーを選択してください');
assert.equal(projects().length,2);assert.equal(rows().length,tasksBefore,'タスクはそのまま');
// 登録したプロジェクトに、すぐ足す欄からタスクを足せる
fs.rmSync(picked);
// 9番から開いたままの欄は、いったん閉じて開き直す（入れかけがなければ、いま選んでいるプロジェクトになる）
await ev("document.querySelector('.quick-open').click()");await until("!document.querySelector('"+box+"')",'欄を閉じる');
await ev("document.querySelector('.quick-open').click()");await until("!!document.querySelector('"+box+" select[aria-label=\"プロジェクト\"]')",'すぐ足す欄');
assert.equal(plainPath(await ev("document.querySelector('"+box+" select[aria-label=\"プロジェクト\"]').value")),real(second),'登録したプロジェクトが入っている');
await type(box+' input[aria-label="新しいタスクの名前"]','新しい場所の作業');await key(box+' input[aria-label="新しいタスクの名前"]',{key:'Enter'});
await until("document.querySelector('#status')?.textContent.startsWith('「新しい場所の作業」を登録しました')",'登録したプロジェクトへの登録');
assert.equal(plainPath(rows().find(r=>r[2]==='新しい場所の作業')[1]),real(second));
console.log('PASS task edit: row marks, rename in place (composing Enter ignored, empty refused, Esc cancels), due, condition kept across redraw, pin limit 7, stale screen refused, draft saved without sending, details on quick add, project registered by folder (cancel, duplicate, missing, file)');
}finally{k.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

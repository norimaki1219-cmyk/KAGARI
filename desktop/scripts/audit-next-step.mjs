// 手元の集計（画面は使わない）：保存済みの回答（%LOCALAPPDATA%\RustAIWorkspace\history の reply.md）に「次にすること」の候補づくりを当て、
// 回答から読めた候補と、決まった候補で埋めた候補の数を数える。出すのは件数と見出しの名前だけ（回答の中身は出さない）。
// 使い方：node desktop/scripts/audit-next-step.mjs [日数（既定はすべて）]
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const {nextStep,FIXED_TITLES}=await import(pathToFileURL(path.join(here,'../src/next-step.js')).href);
const root=path.join(process.env.LOCALAPPDATA||'','RustAIWorkspace','history');
const since=Date.now()-(Number(process.argv[2])||36500)*864e5;
// 決まった候補（回答から読んだ物ではない）。next-step.js が名前を出していれば、それを使う
const FIXED=new Set(FIXED_TITLES||['成果をチェックする','完了にする','経過を読み直す','直してほしい所を伝える','確かめていない所を検証してもらう','次に進める案を出してもらう','今の状態を分かりやすく説明してもらう']);
const fixed=c=>FIXED.has(c.title)||/^AI の作業\d+件/.test(c.title);
const files=[];
const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(e.name==='reply.md'&&fs.statSync(p).mtimeMs>=since)files.push(p)}};
if(fs.existsSync(root))walk(root);
const count=(o,k)=>{o[k]=(o[k]||0)+1};
const out={回答:0,案内:{},回答から読めた候補の数:{},先頭が決まった候補:0,節:{},読めなかった回答の見出し:{}};
for(const f of files){
 const reply=fs.readFileSync(f,'utf8');if(!reply.trim())continue;
 out.回答++;
 const s=nextStep({reply}),own=s.choices.filter(c=>!fixed(c)).length;
 // 案内は型ごとに数える（題・件数を伏せる。回答の中身を出さないため）
 let lead=s.lead;for(const c of s.choices){const t=[...c.title];lead=lead.split('「'+(t.length>40?t.slice(0,40).join('')+'…':c.title)+'」').join('「題」')}
 count(out.案内,lead.replace(/\d+件/g,'N件'));count(out.回答から読めた候補の数,own);
 for(const c of s.choices)if(/^(?:AI|利用者|オーナー|あなた)\s*[｜|]/.test(c.title))out.担当が題に残った候補=(out.担当が題に残った候補||0)+1;
 if(s.choices[0]&&fixed(s.choices[0]))out.先頭が決まった候補++;
 const heads=[...reply.replace(/```[\s\S]*?```/g,'').matchAll(/^#{1,6}\s*(.+?)\s*#*$/gm)].map(m=>m[1].replace(/\*\*|`/g,'').replace(/[：:]$/,'').trim());
 const steps=heads.some(h=>/^(?:次にすること|次のアクション|次のステップ|残作業|Next steps)$/i.test(h)),ideas=heads.includes('次の候補');
 count(out.節,(steps?'次にすること○':'次にすること×')+' '+(ideas?'次の候補○':'次の候補×'));
 if(!own)for(const h of new Set(heads))count(out.読めなかった回答の見出し,h);
}
out.読めなかった回答の見出し=Object.fromEntries(Object.entries(out.読めなかった回答の見出し).sort((a,b)=>b[1]-a[1]).slice(0,30));
console.log(JSON.stringify(out,null,1));

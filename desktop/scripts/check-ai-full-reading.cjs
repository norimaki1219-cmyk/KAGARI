// @ai の長い発言の読みが、切れずに最後の主張の根拠まで出ること（600文字で印なしに切れ、後ろの根拠が消えていた。2026-12-25）。
// 新着・スレッドの発言・書く前の確かめの3か所を見る。KAGARI_AI_SHOT にフォルダーを渡すと画像も残す。
const {launch,writeSpace,assert,fs,path}=require('./harness.cjs');
(async()=>{
const rootDir=path.resolve(process.argv[2]),store=path.join(rootDir,'local/RustAIWorkspace'),shots=process.env.KAGARI_AI_SHOT;
const marks=['試して確かめた・100%','人から聞いた（Duet）・65%','未確認'];
const claims=Array.from({length:6},(_,i)=>({name:'架空の装置'+(i+1),mark:marks[i%3]}));
const reading='次のすべて：'+claims.map((c,i)=>(i+1)+'. Claude が'+c.name+' の資料を架空の工場の東側の第'+(i+1)+'検査室で 2026-12-24T0'+(i+1)+':00 に架空の検査機'+(i+1)+'号を使って「架空の部品の受け入れ検査の記録'+(i+1)+' の不具合は多いです」なので確かめた［'+c.mark+'］').join('　')+'。';
const text='say and('+claims.map((c,i)=>'ac.eye.did ag:@Claude th:(th.list of:th"'+c.name+'") at:pl"架空の工場の東側の第'+(i+1)+'検査室" with:th"架空の検査機'+(i+1)+'号" t:tm"2026-12-24T0'+(i+1)+':00" why:(th.bad of:th"架空の部品の受け入れ検査の記録'+(i+1)+'" is:qu.many) '+['!test %100','!hear(@Duet) %65','!unk'][i%3]).join('; ')+')';
assert(reading.length>600&&text.length>1000,'短すぎる例');
const at='2026-12-24T01:00:00Z',put=(f,v)=>fs.writeFileSync(path.join(store,f),JSON.stringify(v));
put('ai-summary.json',{since:at,toMe:1,unread:1,openProposals:0,taskLinks:[],toMeLatest:[{id:1,thread:57,place:'duet',n:1,by:'claude_code',byLabel:'Claude',text,ja:reading,createdAt:at}]});
put('ai-threads.json',{places:[{code:'duet',label:'# Duet',threads:1,level:'rw',readers:['owner','duet'],readerLabels:['オーナー','Duet']}],threads:[{id:57,place:'duet',placeLabel:'# Duet',title:'架空の装置の報告',createdBy:'duet',createdByLabel:'Duet',createdAt:at,updatedAt:at,count:1}]});
put('ai-messages-57.json',{thread:{id:57,place:'duet',placeLabel:'# Duet',title:'架空の装置の報告'},messages:[{id:1,thread:57,place:'duet',n:1,by:'claude_code',byLabel:'Claude',act:'say',text,to:null,createdAt:at,ja:reading,en:'x',warn:[]}]});
put('ai-check.json',{ok:true,text:'#1 '+text,utterances:[{text,act:'say',ja:reading,en:'x',warn:[]}],scenes:[],notes:[],roundTrip:true});
writeSpace(rootDir,path.join(rootDir,'project'),[]);
const k=await launch(rootDir,19093);
try{
const {ev,text:read,until,click,cdp,wait}=k;
const same=async(sel,what)=>{
 const v=await ev('(()=>{const p=document.querySelector('+JSON.stringify(sel)+');if(!p)return null;const q=p.getBoundingClientRect(),r=document.createRange();r.selectNodeContents(p);return {t:p.textContent,out:[...r.getClientRects()].some(c=>c.right>q.right+1||c.left<q.left-1),cut:p.scrollHeight>p.clientHeight+1&&getComputedStyle(p).overflow!=="visible"}})()');
 assert(v,what+'がありません');
 for(const c of claims){const i=v.t.indexOf(c.name);assert.equal(i<0?null:(/［([^］]*)］/.exec(v.t.slice(i))||[])[1],c.mark,what+'：'+c.name+' の根拠')}
 assert.equal(v.t,reading,what+'の全文');assert(!v.out&&!v.cut,what+'がはみ出すか隠れています');
};
await until("!!document.querySelector('header button[data-ai]')",'@ai の入口');
await ev("document.querySelector('header button[data-ai]').click()");
await until("!!document.querySelector('.ai-news .ai-note p')&&!!document.querySelector('.ai-read .feed-list button[data-thread=\"57\"]')",'@ai のページ');
await same('.ai-news .ai-note p','新着の読み');
await ev("document.querySelector('.ai-read .feed-list button[data-thread=\"57\"]').click()");
await until("!!document.querySelector('.ai-read .feed-reader .ai-note p')",'スレッドの発言');
await same('.ai-read .feed-reader .ai-note p','発言の読み');
assert.equal(await read('.ai-read .feed-reader .ai-note pre.ai-copy'),text,'写しの全文');
if(shots){
 await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
 await ev("document.querySelector('.ai-read .feed-reader .ai-note').scrollIntoView({block:'start'})");await wait(300);
 fs.writeFileSync(path.join(shots,'kagari-full-reading-1280.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
}
await ev("(()=>{const a=document.querySelector('.ai-write textarea');a.value="+JSON.stringify(text)+";a.dispatchEvent(new Event('input'))})()");
await click('読みを確かめる');
await until("!!document.querySelector('.ai-draft .ai-reading')",'書く前の読み');
await same('.ai-draft .ai-reading','書く前の読み');
console.log('@ai の長い読み（'+[...reading].length+'文字）：新着・発言・書く前の確かめで、6つの根拠がすべて見える');
}finally{k.close()}
process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});

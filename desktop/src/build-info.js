// ホームの「版の行」：今動いている KAGARI が、いつ・どのコミットから組み立てた物かを1行で見せる（改善の依頼 L13）。
// 形は「版 · 日時 · 番号」。未コミットの変更を含む組み立てには、色の付いた札を付ける。
const pad=n=>String(n).padStart(2,'0');
let asked=null;
export function buildParts(info){
 const d=info?.time?new Date(info.time*1000):null;
 return {
  version:'版 '+(info?.version||'不明'),
  time:d?d.getFullYear()+'/'+pad(d.getMonth()+1)+'/'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes())+' 組み立て':'組み立て日時 不明',
  commit:'コミット '+(info?.commit||'不明'),
  note:info?.dirty==='1'?'未コミットの変更あり':info?.dirty==='0'?'':info?.commit?'変更の有無 不明':'',
 };
}
export function buildText(info){const p=buildParts(info);return [p.version,p.time,p.commit].join(' · ')+(p.note?'（'+p.note+'）':'')}
export function buildLine({doc,invoke}){
 const line=doc('p','build-line','版を確認中…');line.setAttribute('aria-label','KAGARI の版');
 // 動いている間は変わらない値なので、聞くのは1回だけ（ホームを描き直すたびに聞かない）
 (asked||(asked=Promise.resolve().then(()=>invoke('build_info')))).then(info=>{
  const p=buildParts(info);line.title=buildText(info);
  line.replaceChildren(doc('strong','',p.version),' · ',doc('span','',p.time),' · ',doc('code','',p.commit));
  if(p.note)line.append(doc('span','build-note',p.note));
 },()=>{line.textContent='版 不明（取得できませんでした）'});
 return line;
}
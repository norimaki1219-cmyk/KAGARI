export function moduleGraph({body, nodes, links, root, initial, title, select, doc, btn, selector, reader, toolbar}){
 const keys=[...nodes.keys()];
 let selected=initial,whole=true,page=0,zoom=1,all=false,align=false;
 const previous=[],opened=new Set([root]),closedInFull=new Set();
 const bar=doc('div','map-controls'),stage=doc('section','map-stage'),wrap=doc('div','file-graph');
 body.className='module-body file-view';body.replaceChildren(toolbar,bar,wrap);wrap.append(stage,reader);
 const parents=new Map(),children=new Map();
 for(const edge of links){const [from,to]=edge;if(!children.has(from))children.set(from,[]);children.get(from).push(edge);if(!parents.has(to))parents.set(to,[]);parents.get(to).push(edge)}
 function visit(k,remember=true){if(!nodes.has(k))return;if(remember&&k!==selected)previous.push(selected);selected=k;page=0;draw()}
 const pick=selector('モジュールを選択',keys.map(k=>[k,title(k)]),selected,k=>{reveal(k);visit(k)});
 const glyph=k=>k===root?'folder':'tasks';
 function reveal(k){const seen=new Set();while(!seen.has(k)){seen.add(k);const edge=(parents.get(k)||[]).find(e=>e[2]==='構成');if(!edge)break;k=edge[0];opened.add(k)}}
 reveal(initial);
 function draw(){
  bar.replaceChildren();stage.replaceChildren();reader.replaceChildren();pick.value=selected;
  const back=btn('戻る',()=>visit(previous.pop(),false),'back');back.disabled=!previous.length;
  bar.append(back,pick,btn(whole?'選択項目の周辺':'プロジェクト全体',()=>{whole=!whole;reveal(selected);draw()}));
  if(whole){bar.append(btn(all?'選択した枝のみ':'全階層を表示',()=>{all=!all;closedInFull.clear();draw()}),btn(align?'枝ごとに整列':'階層ごとに整列',()=>{align=!align;draw()}))}
  const scale=step=>{zoom=Math.min(4,Math.max(.025,step));canvas.style.zoom=zoom};
  bar.append(btn('縮小',()=>scale(zoom/1.4)),btn('拡大',()=>scale(zoom*1.4)),btn('100%',()=>scale(1)),btn('全体を収める',()=>scale(Math.min(1,stage.clientWidth/width,stage.clientHeight/height))));
  const positions=new Map(),lines=[];let width,height;
  if(whole){
   let row=0,maxDepth=0;const byDepth=new Map();
   function place(k,depth){
    const start=row;const kids=(children.get(k)||[]).filter(e=>e[2]==='構成');
    if((all?!closedInFull.has(k):opened.has(k))&&kids.length){for(const [,child] of kids)place(child,depth+1)}else row++;
    const y=align?(byDepth.get(depth)||0):Math.min((start+row-1)/2,start+2);byDepth.set(depth,y+1);
    positions.set(k,[96+depth*187,48+y*66]);maxDepth=Math.max(maxDepth,depth);
   }
   place(root,0);width=(maxDepth+1)*187+20;height=Math.max(200,row*66+40);
   for(const edge of links)if(positions.has(edge[0])&&positions.has(edge[1]))lines.push(edge);
  }else{
   const inbound=parents.get(selected)||[],outbound=children.get(selected)||[],per=5;
   const left=inbound.slice(page*per,page*per+per),right=outbound.slice(page*per,page*per+per);
   const nav=doc('div','map-controls'),pages=Math.max(1,Math.ceil(Math.max(inbound.length,outbound.length)/per));
   const prev=btn('前へ',()=>{page--;draw()}),next=btn('次へ',()=>{page++;draw()});prev.disabled=!page;next.disabled=page+1>=pages;
   if(pages>1){nav.append(prev,doc('small','',(page+1)+' / '+pages),next);bar.append(nav)}
   width=660;height=Math.max(230,Math.max(left.length,right.length)*72+42);
   positions.set(selected,[330,height/2]);
   for(const [edges,x,side] of [[left,95,0],[right,565,1]])edges.forEach((e,i)=>{
    const k=e[side],slot=side+'|'+i;positions.set(slot,[x,height/2+(i-(edges.length-1)/2)*72,k,e[2]]);
    lines.push(side?[selected,slot,e[2]]:[slot,selected,e[2]]);
   });
  }
  const canvas=doc('div','file-canvas');canvas.style.width=width+'px';canvas.style.height=height+'px';canvas.style.zoom=zoom;stage.append(canvas);
  const svg=(tag)=>document.createElementNS('http://www.w3.org/2000/svg',tag),wire=svg('svg');wire.setAttribute('width',width);wire.setAttribute('height',height);canvas.append(wire);
  const defs=svg('defs'),marker=svg('marker'),tip=svg('path');for(const [k,v] of Object.entries({id:'file-tip',viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:5,markerHeight:5,orient:'auto'}))marker.setAttribute(k,v);tip.setAttribute('d','M0 0 L10 5 L0 10z');tip.setAttribute('fill','#55759e');marker.append(tip);defs.append(marker);wire.append(defs);
  for(const [a,b,type] of lines){const [x,y]=positions.get(a),[u,v]=positions.get(b),line=svg('path'),sign=u>=x?1:-1;
   line.setAttribute('d','M'+(x+sign*18)+' '+(y-8)+' C'+((x+u)/2)+' '+(y-8)+' '+((x+u)/2)+' '+(v-8)+' '+(u-sign*19)+' '+(v-8));line.setAttribute('fill','none');line.setAttribute('stroke','#55759e');line.setAttribute('marker-end','url(#file-tip)');if(type!=='構成')line.setAttribute('stroke-dasharray','5 4');wire.append(line)}
  for(const [slot,[x,y,target,relation]] of positions){
   const k=target||slot,b=btn(title(k),()=>{if(whole){if(all){if(closedInFull.has(k))closedInFull.delete(k);else closedInFull.add(k)}else if(opened.has(k))opened.delete(k);else opened.add(k)}visit(k)},glyph(k),'file-node');
   b.title=title(k);b.dataset.module=k;b.setAttribute('aria-pressed',String(k===selected));b.style.left=x+'px';b.style.top=y+'px';
   if(relation)b.append(doc('small','',relation));canvas.append(b)
  }
  select(selected);
 }
 draw();
 return k=>{reveal(k);visit(k)};
}

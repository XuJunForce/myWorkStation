import {materials,type Material} from './materials'
import {laneHeader,verticalLanes} from './swimlane'
import {clamp, frameColors, isContainer, isShape, lightNoteFills, localImage, noteFills, round, type Box, type Item, type Point, type Scene, type Shape, type Tip} from './model'
import {center, contains, drawingBox, frameHeading, indexItems, inkPath, lineTextBox, mindRoot, port, route, visibleItems, type Index} from './geometry'

// The canvas, document, template thumbnails, clipboard and downloads all draw
// from these same primitives. No HTML, foreignObject, remote fonts or scripts.
type Tag='path'|'rect'|'text'|'g'|'ellipse'|'circle'|'image'
type Attrs=Record<string,string|number|undefined>
export type Graphic = {tag:Tag;attrs:Attrs;children?:Graphic[]|string}
const g=(tag:Tag,attrs:Attrs,children?:Graphic[]|string):Graphic=>({tag,attrs,children})
const path=(d:string,attrs:Attrs={})=>g('path',{d,...attrs})
const rect=(x:number,y:number,width:number,height:number,attrs:Attrs={})=>g('rect',{x,y,width,height,...attrs})
const group=(children:Graphic[],attrs:Attrs={})=>g('g',attrs,children)
export const boardFont='"Board Sans", "Board Sans SC", "Noto Sans SC", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", Tahoma, "PingFang SC", "Microsoft YaHei", Arial, "Hiragino Sans GB", sans-serif'
const translate=(x:number,y:number)=>'translate('+x+' '+y+')'
function polygon(count:number,w:number,h:number,star=false){
  return Array.from({length:count},(_,i)=>{
    const angle=2*Math.PI*i/count-Math.PI/2,scale=star&&i%2?.47:1
    return (i?'L':'M')+round((1+Math.cos(angle)*scale)*w/2)+' '+round((1+Math.sin(angle)*scale)*h/2)
  }).join(' ')+'Z'
}
export function shapeGraphic(kind:Shape,w:number,h:number,{insetRatio,cornerRadius}:Pick<Item,'insetRatio'|'cornerRadius'>={}):Graphic{
  const a=w/2,b=h/2,t=Math.min(w*.21,h*.34),r=Math.min(10,w*.15,h*.15)
  const poly=(...vertices:number[])=>path('M'+vertices.join(' ')+' Z')
  switch(kind){
    case 'rect':return rect(0,0,w,h)
    case 'rounded':return rect(0,0,w,h,{rx:cornerRadius??r})
    case 'pill':return rect(0,0,w,h,{rx:Math.min(a,b)})
    case 'ellipse':return g('ellipse',{cx:a,cy:b,rx:a,ry:b})
    case 'diamond':return poly(a,0,w,b,a,h,0,b)
    case 'hexagon':return poly(0,b,t,0,w-t,0,w,b,w-t,h,t,h)
    case 'triangle':return poly(a,0,w,h,0,h)
    case 'rightTriangle':return poly(0,0,w,h,0,h)
    case 'tag':return poly(0,0,w-t,0,w,b,w-t,h,0,h)
    case 'bubble':return path(['M',.27*w,.84*h,'Q',.3*w,.93*h,.06*w,h,'L',w*.11,h*.68,
      'C',-w*.22,0,.35*w,0,a,0,'C',1.24*w,0,1.15*w,1.07*h,.27*w,.84*h,'Z'].join(' '))
    case 'braceLeft':
    case 'braceRight':{
      const q=Math.min(h*.15,w*.1)
      return path(['M',w,0,'Q',w-q,0,w-q,q,'V',b-q,'Q',w-q,b,w-2*q,b,
        'Q',w-q,b,w-q,b+q,'V',h-q,'Q',w-q,h,w,h].join(' '),
      {fill:'none',...(kind==='braceRight'?{transform:'translate('+w+' 0) scale(-1 1)'}:{})})
    }
    case 'inverted':return poly(0,0,w,0,a,h)
    case 'trapezoid':{
      const inset=insetRatio===undefined?t:w*insetRatio
      return poly(inset,0,w-inset,0,w,h,0,h)
    }
    case 'pentagon':return path(polygon(5,w,h))
    case 'octagon':return poly(t,0,w-t,0,w,t,w,h-t,w-t,h,t,h,0,h-t,0,t)
    case 'star':return path(polygon(10,w,h,true))
    case 'data':return poly(t,0,w,0,w-t,h,0,h)
    case 'process':return group([rect(0,0,w,h),path('M'+w*.1+' 0V'+h+' M'+w*.9+' 0V'+h)])
    case 'document':return path(['M',0,0,'H',w,'V',h*.88,'C',w*.67,h*.57,w*.33,h*1.16,0,h*.88,'Z'].join(' '))
    case 'cylinder':{
      const cap=h*.115
      return group([path(['M',0,cap,'V',h-cap,'C',0,h+cap*.3,w,h+cap*.3,w,h-cap,'V',cap].join(' ')),
        g('ellipse',{cx:a,cy:cap,rx:a,ry:cap})])
    }
    case 'speech':return poly(0,0,w,0,w,h*.8,w*.4,h*.8,w*.19,h,w*.24,h*.8,0,h*.8)
    case 'rightArrow':return poly(0,h*.24,w-t,h*.24,w-t,0,w,b,w-t,h,w-t,h*.76,0,h*.76)
    case 'leftArrow':return poly(w,h*.24,t,h*.24,t,0,0,b,t,h,t,h*.76,w,h*.76)
    case 'bothArrow':return poly(0,b,t,0,t,h*.24,w-t,h*.24,w-t,0,w,b,w-t,h,w-t,h*.76,t,h*.76,t,h)
    case 'chevron':return poly(0,0,w-t,0,w,b,w-t,h,0,h,t,b)
    case 'plus':return poly(.35*w,0,.65*w,0,.65*w,.35*h,w,.35*h,w,.65*h,.65*w,.65*h,.65*w,h,.35*w,h,.35*w,.65*h,0,.65*h,0,.35*h,.35*w,.35*h)
    case 'manual':return poly(0,h*.22,w,0,w,h,0,h)
    case 'page':return group([poly(0,0,w-t,0,w,t,w,h,0,h),path(['M',w-t,0,'V',t,'H',w].join(' '))])
    case 'delay':return path(['M',0,0,'H',a,'A',a,b,0,0,1,a,h,'H',0,'Z'].join(' '))
    case 'display':return path(['M',0,b,t,0,'H',w-t,'A',t,b,0,0,1,w-t,h,'H',t,'Z'].join(' '))
    case 'collate':return poly(0,0,w,0,0,h,w,h)
    case 'actor':return group([g('circle',{cx:a,cy:h*.16,r:Math.min(h,w)*.14}),
      path(['M',a,h*.3,'V',.64*h,'M',0,h*.42,'H',w,'M',w*.17,h,'L',a,h*.64,w*.83,h].join(' '),{fill:'none'})])
    case 'heart':return path(['M',a,h,'C',.34*w,h*.85,0,b,0,h*.27,'C',0,-.04*h,w*.34,-.1*h,a,h*.19,'C',w*.66,-.1*h,w,-.04*h,w,h*.27,'C',w,b,w*.66,h*.85,a,h,'Z'].join(' '))
    case 'cloud':return path(['M',w*.22,h*.95,'C',-w*.07,h*.95,-w*.07,h*.41,w*.13,h*.42,
      'C',w*.11,h*.1,w*.32,h*.08,w*.4,h*.2,'C',w*.48,-h*.1,w*.8,-h*.03,w*.82,h*.34,
      'C',w*1.05,h*.36,w*1.07,h*.95,w*.8,h*.95,'Z'].join(' '))
  }
}

let ctx:CanvasRenderingContext2D|null=null
const widths=new Map<string,number>()
// Only the primary face supplies variable-width characters. Recalculate
// lines measured with a system fallback on the first embedded board.
let ready=false,pending:Promise<void>|undefined
export function prepareBoardFont(){
  if(ready||typeof document==='undefined'||!document.fonts)return
  return pending??=document.fonts.load('400 16px "Board Sans"','Aa').then(()=>{
    widths.clear()
    ready=true
  }).catch(()=>{pending=undefined})
}
export function measure(text:string,n:Item){
  const font=(n.italic?'italic ':'')+(n.bold?'700 ':'400 ')+n.font+'px '+boardFont
  const key=font+text
  const prev=widths.get(key);if(prev!==undefined)return prev
  if(typeof document!=='undefined')ctx??=document.createElement('canvas').getContext('2d')
  if(ctx)ctx.font=font
  const width=ctx?ctx.measureText(text).width:Array.from(text).length*n.font*.83
  if(widths.size>8000)widths.clear()
  if(text.length<180)widths.set(key,width)
  return width
}
export function wrap(n:Item,text:string,limit:number){
  const lines:string[]=[]
  text.split('\n').forEach((row,i)=>{
    let line=n.list==='bullet'?'•  ':n.list==='number'?(i+1)+'. ':n.list==='quote'?'❝  ':'',width=measure(line,n)
    for(const token of row.match(/[A-Za-z0-9_./-]+|./gu)||[]){
      const w=measure(token,n)
      if(width+w>limit&&line){lines.push(line);line='';width=0}
      if(w>limit){
        for(const ch of token){
          const cw=measure(ch,n)
          if(width+cw>limit&&line){lines.push(line);line='';width=0}
          line+=ch;width+=cw
        }
      }else{line+=token;width+=w}
    }
    lines.push(line)
  })
  return lines
}
export const lineHeight=(n:Item)=>round(n.font*1.4)
export function textBounds(n:Item,map:Index):Box{
  if(n.kind==='line')return lineTextBox(n,route(n,map).label)
  if(n.kind==='material'){
    const height=Math.min(n.h*.55,Math.max(n.h*.3,lineHeight(n)+2))
    return {x:n.x+2,y:n.y+n.h-height,w:Math.max(1,n.w-4),h:height}
  }
  if(n.kind==='frame'){
    const inset=n.frameTag?6:0
    return {x:n.x+inset,y:n.y-frameHeading(n),w:Math.max(1,n.w-2*inset),h:n.font*1.6}
  }
  const pad=n.kind==='braceLeft'||n.kind==='braceRight'?Math.min(n.h*.3,n.w*.2)+2:n.kind==='note'?(n.noteAuthor?10:14):n.kind==='text'?2:n.kind==='diamond'?n.w*.19:
    ['hexagon','data','ellipse','trapezoid','process','bothArrow'].includes(n.kind)?n.w*.11:8
  const dy=n.kind==='cylinder'?n.h*.06:['speech','bubble','document','inverted'].includes(n.kind)?-n.h*.075:
    ['triangle','manual'].includes(n.kind)?n.h*.13:0
  const py=n.kind==='note'?14:2
  const footer=n.noteAuthor&&n.h>=64?12:0
  const bounds={x:n.x+pad,y:n.y+py+dy,w:Math.max(1,n.w-pad*2),h:Math.max(1,n.h-py*2-footer)}
  if(!n.textAngle||n.textAngle%180===0)return bounds
  const c=center(bounds)
  return {x:c.x-bounds.h/2,y:c.y-bounds.w/2,w:bounds.h,h:bounds.w}
}
export function fitText(n:Item,autoWidth=false):Item{
  if(!n.text||n.kind==='line'||isContainer(n)||n.cells)return n
  if(autoWidth&&(n.kind==='text'||n.kind==='mind')){
    const maxWidth=n.text.split('\n').reduce((m,row)=>Math.max(m,measure(row,n)),0)
    n={...n,w:clamp(Math.ceil(maxWidth)+(n.kind==='mind'?38:12),n.kind==='mind'?126:40,480)}
  }
  const b=textBounds(n,new Map())
  const gap=n.kind==='note'?(n.noteAuthor?40:28):n.kind==='text'?6:16
  const required=wrap(n,n.text,b.w).length*lineHeight(n)+gap
  if(n.textAngle&&n.textAngle%180)return {...n,w:Math.max(n.w,required)}
  const h=n.kind==='material'?Math.max(n.h,(required-gap+2)/.3):n.kind==='text'?required:Math.max(n.h,required)
  return {...n,h}
}
export function cellBox(n:Item,row:number,col:number):Box{
  if(n.kind==='swimlane')return laneHeader(n,row+col)
  const w=n.w/n.cells![0].length,h=n.h/n.cells!.length
  return {x:n.x+col*w,y:n.y+row*h,w,h}
}
function textLayer(n:Item,b:Box,text:string):Graphic[]{
  if(!text)return []
  const rows=wrap(n,text,b.w),lh=lineHeight(n)
  const count=Math.max(1,Math.floor((b.h+.5)/lh))
  const lines=rows.slice(0,count)
  if(lines.length<rows.length)lines[lines.length-1]=Array.from(lines.at(-1)!).slice(0,-1).join('')+'…'
  const x=b.x+(n.align==='left'?0:n.align==='right'?b.w:b.w/2)
  const y=b.y+(n.vertical==='top'?0:n.vertical==='bottom'?1:.5)*(b.h-lines.length*lh)
  const decorations=[n.underline||n.href?'underline':'',n.strike?'line-through':''].filter(Boolean).join(' ')||undefined
  return [group(lines.map((row,i)=>g('text',{x,y:round(y+i*lh+lh/2+n.font*.35)},row)),{
    fontFamily:boardFont,fontSize:n.font,fontWeight:n.bold?700:400,fontStyle:n.italic?'italic':undefined,
    textDecoration:decorations,textAnchor:n.align==='left'?'start':n.align==='right'?'end':'middle',fill:n.color,
    transform:n.textAngle?'rotate('+n.textAngle+' '+center(b).x+' '+center(b).y+')':undefined,
    stroke:'none',pointerEvents:'none',className:'wb-label',
  })]
}


function tip(p:Point,prev:Point,kind:Tip|undefined,n:Item){
  if(!kind||kind==='none')return []
  const a=180*Math.atan2(p.y-prev.y,p.x-prev.x)/Math.PI,l=clamp(n.weight*3.2+3,8,32),h=l*.52
  const attrs:Attrs={transform:translate(p.x,p.y)+' rotate('+a+')',stroke:n.stroke,strokeWidth:n.weight,
    strokeLinejoin:'round',strokeLinecap:'round',fill:kind==='arrow'?'none':n.stroke}
  if(kind==='dot')return [g('circle',{...attrs,r:h,cx:0,cy:0})]
  return [path('M'+(-l)+' '+(-h)+' L0 0 L'+(-l)+' '+h+
    (kind==='diamond'?' L'+(-2*l)+' 0Z':kind==='triangle'?'Z':''),attrs)]
}
function connector(n:Item,map:Index,interactive:boolean,editing:boolean):Graphic[]{
  const {points,d,label,a,b}=route(n,map)
  const marks=[path(d,{fill:'none'})]
  if(interactive)marks.push(path(d,{stroke:'transparent',strokeWidth:14,fill:'none',pointerEvents:'stroke',vectorEffect:'non-scaling-stroke'}))
  const ends=[...tip(a,points[1]||b,n.startTip,n),...tip(b,points.at(-2)||a,n.endTip,n)]
  if(!editing&&n.text){
    const r=lineTextBox(n,label),width=Math.min(r.w,Math.max(...n.text.split('\n').map(row=>measure(row,n)))+12)
    ends.push(rect(label.x-width/2,r.y,width,r.h,{rx:5,stroke:'none',fill:n.fill==='none'?'#ffffff':n.fill}))
    ends.push(...textLayer(n,r,n.text))
  }
  return [group(marks,stroke(n)),...ends]
}
function stroke(n:Item):Attrs{
  const u=Math.max(1,n.weight)
  return {fill:n.fill,stroke:n.stroke,strokeWidth:n.weight,strokeLinecap:'round',strokeLinejoin:'round',
    strokeDasharray:n.dash==='dot'?'0.1 '+(u*2.6):n.dash==='dash'?u*4+' '+u*3:undefined}
}
export function mindBranch(n:Item,map:Index):Graphic|undefined{
  const p=n.parent&&map.get(n.parent)
  if(!p)return
  const layout=mindRoot(p,map).layout
  const vertical=layout==='top'||layout==='bottom'
  const reverse=vertical?center(n).y<center(p).y:center(n).x<center(p).x
  const a=port(p,vertical?(reverse?'top':'bottom'):(reverse?'left':'right'))
  const b=port(n,vertical?(reverse?'bottom':'top'):(reverse?'right':'left'))
  const x=(a.x+b.x)/2,y=(a.y+b.y)/2
  const control=vertical?[a.x,y,b.x,y]:[x,a.y,x,b.y]
  // The two-sided map shares a short spine between siblings. Keep the
  // corner radius within the available space even for dragged topics.
  const r=Math.min(8,Math.abs(y-a.y),Math.abs(x-a.x))
  const dx=Math.sign(b.x-a.x)*r,dy=Math.sign(b.y-a.y)*r
  const curve=layout==='both'
    ? ['H',x-dx,'Q',x,a.y,x,a.y+dy,'V',b.y-dy,'Q',x,b.y,x+dx,b.y,'H',b.x]
    : ['C',...control,b.x,b.y]
  return path(['M',a.x,a.y,...curve].join(' '),{
    fill:'none',stroke:n.stroke,strokeWidth:2,pointerEvents:'none',
  })
}
export type Ink='auto'|'light'|undefined
// Only default ink follows the canvas. A white lane or frame still needs dark
// labels on a dark canvas. Explicit colours are never rewritten in the model.
export function inkModes(items:Item[],background='none'){
  const modes=new Map<string,Ink>(),surfaces:Item[]=[]
  for(const n of layers(items)){
    if(n.kind==='line')continue
    // A light wash still shows the paper beneath. A solid surface
    // supplies its own contrast, irrespective of the surrounding UI.
    const solid=n.fill!=='none'&&(n.fill.length!==9||parseInt(n.fill.slice(7),16)>=128)
    if(solid||n.kind==='swimlane'){
      if(isContainer(n)||n.kind==='note'||n.kind==='table'||n.kind==='rect'||n.kind==='rounded')surfaces.push(n)
      continue
    }
    if(n.adaptive||(n.kind==='ink'?n.stroke!=='#1f2329':n.color!=='#1f2329'||!canHaveText(n)))continue
    const c=center(n)
    let fill=background
    for(let i=surfaces.length-1;i>=0;i--){
      const under=surfaces[i]
      if(contains(under,c)){
        fill=under.kind==='swimlane'?'#ffffff':under.fill
        break
      }
    }
    if(fill==='none')modes.set(n.id,'auto')
    else{
      const rgb=parseInt(fill.slice(1,7),16)
      if(.299*(rgb>>16)+.587*(rgb>>8&255)+.114*(rgb&255)<136)modes.set(n.id,'light')
    }
  }
  return modes
}
function canHaveText(n:Item){return n.kind!=='picture'&&n.kind!=='frame'}
export function materialArt(key:Material,line?:Attrs){
  const art=materials[key][2]
  if(typeof art==='string'){
    const solid=key==='home'||key==='profile'
    return path(art,{...line,fill:solid?line?.stroke||'currentColor':'none',...(solid?{stroke:'none'}:{})})
  }
  const outline=line?.stroke==='none'?'none':line?.stroke||'#aa5421'
  const scale=Number(line?.strokeWidth??2)/2
  return group(art.map(({d,fill,stroke,width,opacity})=>path(d,{
    fill,opacity,stroke:stroke==='currentColor'?outline:stroke||'none',
    strokeWidth:width&&width*scale,strokeLinecap:'round',strokeLinejoin:'round',
  })),{transform:'scale(.24)'})
}

export function graphic(n:Item,map:Index,interactive=false,editing?:string,ink?:Ink):Graphic{
  if(ink==='light')n=n.kind==='ink'?{...n,stroke:'#ffffff'}:{...n,color:'#ffffff'}
  const {x,y,w,h}=n
  const c=center(n),nodes:Graphic[]=[]
  if(n.kind==='line')nodes.push(...connector(n,map,interactive,editing!==undefined))
  else if(n.kind==='ink'){
    const d=inkPath(n.points!)
    nodes.push(path(d,{...stroke(n),fill:'none'}))
    if(interactive)nodes.push(path(d,{fill:'none',stroke:'transparent',strokeWidth:Math.max(n.weight,14),pointerEvents:'stroke',vectorEffect:'non-scaling-stroke'}))
  }else if(n.kind==='swimlane'&&n.cells){
    const vertical=verticalLanes(n),labels=n.cells.flat()
    const color=stroke(n)
    nodes.push(rect(x,y,w,h,{...color,fill:'#ffffff',pointerEvents:'stroke'}))
    labels.forEach((text,i)=>{
      const b=laneHeader(n,i)
      if(i){
        const d=vertical?'M'+b.x+' '+y+'v'+h:'M'+x+' '+b.y+'h'+w
        nodes.push(path(d,{...color,fill:'none',pointerEvents:'none'}))
      }
      nodes.push(rect(b.x,b.y,b.w,b.h,{...color,pointerEvents:'all'}))
      if(editing!==(vertical?'0,'+i:i+',0'))nodes.push(...textLayer(n,{...b,x:b.x+5,w:Math.max(1,b.w-10)},text))
    })
  }else{
    if(n.kind==='note'){
      nodes.push(rect(x+1,y+4,w,h,{fill:'#182136',opacity:.065,rx:3}),rect(x+1,y+2,w,h,{fill:'#182136',opacity:.04,rx:3}))
    }
    const flip=translate(x+(n.flipX?w:0),y+(n.flipY?h:0))+' scale('+(n.flipX?-1:1)+' '+(n.flipY?-1:1)+')'
    if(isShape(n.kind))nodes.push(group([shapeGraphic(n.kind,w,h,n)],{...stroke(n),transform:flip}))
    else if(n.kind==='material'&&n.material){
      const space=n.text||editing!==undefined?h-textBounds(n,map).h:h
      const size=Math.min(space,w)*.82
      nodes.push(rect(x,y,w,h,{fill:n.fill,rx:Math.min(10,w*.15,h*.15)}))
      nodes.push(group([materialArt(n.material,stroke(n))],{
        transform:flip+' '+translate((w-size)/2,(space-size)/2)+' scale('+(size/24)+')',
      }))
    }
    else if(n.kind==='picture'&&localImage(n.src)){
      nodes.push(g('image',{x:0,y:0,width:w,height:h,transform:flip,href:n.src,preserveAspectRatio:'xMidYMid meet'}))
    }else{
      const rx=n.kind==='note'||n.kind==='text'||n.kind==='table'?0:n.frameTag?5:8
      const tone=n.noteAuthor?noteFills.indexOf(n.fill):-1
      const style=stroke(n)
      if(tone>=0)Object.assign(style,{fill:lightNoteFills[tone],color:n.fill,'data-note-swatch':'true'})
      nodes.push(rect(x,y,w,h,{...style,rx}))
      if(n.noteAuthor&&h>=64&&w>=60){
        const by=y+h-13
        nodes.push(g('circle',{cx:x+12,cy:by,r:6,fill:'#e75568'}),
          g('circle',{cx:x+12,cy:by-1.7,r:1.7,fill:'#fff'}),
          path('M'+(x+9)+' '+(by+3)+'a3 3 0 0 1 6 0',{fill:'#fff'}),
          g('text',{x:x+21,y:by+3,fontFamily:boardFont,fontSize:9,fill:'#1f2329',opacity:.72},n.noteAuthor.slice(0,Math.floor((w-26)/9))))
      }
      if(n.frameTag){
        const label=frameColors.find(c=>c[1]===n.stroke)?.[2]||(n.stroke==='none'?'#646a73':n.stroke)
        const b=textBounds(n,map)
        const width=editing!==undefined||n.align!=='left'?n.w:Math.min(n.w,measure(n.text||'分区',n)+2*(b.x-n.x))
        nodes.push(rect(n.x,b.y,width,b.h,{fill:label,stroke:label,rx:4}))
      }
      if(n.kind==='table'&&n.cells){
        const rows=n.cells.length,cols=n.cells[0].length
        nodes.push(rect(x,y,w,h/rows,{fill:n.stroke,opacity:.15}))
        let d=''
        for(let i=1;i<rows;i++)d+='M'+x+' '+(y+h/rows*i)+'h'+w
        for(let i=1;i<cols;i++)d+='M'+(x+w/cols*i)+' '+y+'v'+h
        nodes.push(path(d,{...stroke(n),fill:'none'}))
        n.cells.forEach((row,r)=>row.forEach((cell,col)=>{
          if(editing===r+','+col)return
          const b=cellBox(n,r,col)
          nodes.push(...textLayer(r===0?{...n,bold:true}:n,{...b,x:b.x+6,w:Math.max(1,b.w-12)},cell))
        }))
      }
    }
    const b=textBounds(n,map)
    if(interactive){
      nodes.push(rect(x,y,w,h,{fill:'transparent',pointerEvents:n.kind==='frame'?'stroke':'all',stroke:'transparent',strokeWidth:n.kind==='frame'?10:0}))
      if(n.kind==='frame')nodes.push(rect(b.x,b.y,b.w,b.h,{fill:'transparent'}))
    }
    if(editing===undefined)nodes.push(...textLayer(n,b,n.text))
  }
  return group(nodes,{'data-adaptive':n.adaptive?'true':undefined,'data-default-ink':ink==='auto'&&n.kind!=='ink'?'true':undefined,
    'data-default-pen':ink==='auto'&&n.kind==='ink'?'true':undefined,
    transform:n.angle?'rotate('+n.angle+' '+c.x+' '+c.y+')':undefined,opacity:n.opacity})
}

export function layers(items:Item[]){
  return [...items.filter(n=>n.kind==='frame'),...items.filter(n=>n.kind==='swimlane'),...items.filter(n=>!isContainer(n))]
}
export const svgNS='http://www.w3.org/2000/svg'
function dom(mark:Graphic):SVGElement{
  const el=document.createElementNS(svgNS,mark.tag)
  for(const [name,value] of Object.entries(mark.attrs)){
    if(value!==undefined)el.setAttribute(name==='className'?'class':name==='preserveAspectRatio'?name:
      name.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),String(value))
  }
  if(typeof mark.children==='string')el.textContent=mark.children
  else if(mark.children)for(const child of mark.children)el.appendChild(dom(child))
  return el
}
export function boardSVG(scene:Scene,pad=24){
  const items=visibleItems(scene.items),map=indexItems(items),b=drawingBox(items,pad)
  const ink=inkModes(items,scene.background)
  const svg=document.createElementNS(svgNS,'svg')
  svg.setAttribute('viewBox',[b.x,b.y,b.w,b.h].join(' '))
  svg.setAttribute('role','img')
  svg.setAttribute('aria-label',scene.title)
  svg.setAttribute('width',String(Math.ceil(b.w)));svg.setAttribute('height',String(Math.ceil(b.h)))
  if(scene.background!=='none')svg.appendChild(dom(rect(b.x,b.y,b.w,b.h,{fill:scene.background})))
  for(const n of layers(items))if(isContainer(n))svg.appendChild(dom(graphic(n,map)))
  for(const n of items){
    const branch=mindBranch(n,map)
    if(branch)svg.appendChild(dom(branch))
  }
  for(const n of items)if(!isContainer(n))svg.appendChild(dom(graphic(n,map,false,undefined,ink.get(n.id))))
  return svg
}


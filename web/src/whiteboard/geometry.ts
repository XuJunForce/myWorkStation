import {canConnect, clamp, isContainer, make, palettes, round, sides, uid, type Box, type Endpoint, type Item, type Point, type Side} from './model'

export type Index = Map<string,Item>
export const indexItems = (items:Item[]):Index => new Map(items.map(n=>[n.id,n]))
export const center = (b:Box):Point=>({x:b.x+b.w/2,y:b.y+b.h/2})
export const add = (a:Point,b:Point):Point=>({x:a.x+b.x,y:a.y+b.y})
export const sub = (a:Point,b:Point):Point=>({x:a.x-b.x,y:a.y-b.y})
export const distance = (a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
export const mid = (a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
export const rectBetween = (a:Point,b:Point):Box=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)})
export const contains = (b:Box,p:Point,pad=0)=>p.x>=b.x-pad&&p.x<=b.x+b.w+pad&&p.y>=b.y-pad&&p.y<=b.y+b.h+pad
export const inside = (a:Box,b:Box)=>contains(b,a)&&contains(b,{x:a.x+a.w,y:a.y+a.h})
export const overlaps = (a:Box,b:Box)=>a.x<=b.x+b.w&&a.x+a.w>=b.x&&a.y<=b.y+b.h&&a.y+a.h>=b.y
export const expand = (b:Box,pad:number):Box=>({x:b.x-pad,y:b.y-pad,w:b.w+2*pad,h:b.h+2*pad})
export function bounds(boxes:Box[]):Box{
  if(!boxes.length)return {x:0,y:0,w:0,h:0}
  let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity
  for(const n of boxes){x=Math.min(x,n.x);y=Math.min(y,n.y);r=Math.max(r,n.x+n.w);b=Math.max(b,n.y+n.h)}
  return {x,y,w:r-x,h:b-y}
}
export function pointBox(points:Point[]):Box{return bounds(points.map(p=>({...p,w:0,h:0})))}
export const opposite = (s:Side)=>sides[(sides.indexOf(s)+2)%4]
export function direction(s:Side,amount=1):Point{
  return {x:s==='right'?amount:s==='left'?-amount:0,y:s==='bottom'?amount:s==='top'?-amount:0}
}
export function rotate(p:Point,c:Point,degrees:number){
  if(!degrees)return p
  const a=degrees*Math.PI/180,s=Math.sin(a),cos=Math.cos(a),v=sub(p,c)
  return {x:c.x+v.x*cos-v.y*s,y:c.y+v.x*s+v.y*cos}
}
export function port(n:Item,side:Side,out=0):Endpoint{
  const c=center(n),d=direction(side)
  const p=rotate({x:c.x+(n.w/2+out)*d.x,y:c.y+(n.h/2+out)*d.y},c,n.angle||0)
  return {...p,target:n.id,side}
}
export function resolve(p:Endpoint,map:Index):Endpoint{
  const target=p.target&&map.get(p.target)
  return target&&p.side?port(target,p.side):p
}
export function hitPort(items:Item[],p:Point,radius:number,except?:string){
  for(let i=items.length-1;i>=0;i--){
    const n=items[i]
    if(n.id===except||!canConnect(n)||!contains(n,rotate(p,center(n),-(n.angle||0)),radius))continue
    return sides.map(s=>port(n,s)).sort((a,b)=>distance(a,p)-distance(b,p))[0]
  }
}
export function connect(a:Endpoint,b:Endpoint,style:Partial<Item>={}){
  return make('line',a.x,a.y,{...rectBetween(a,b),from:a,to:b,...style})
}
const coord = (p:Point)=>round(p.x)+' '+round(p.y)
const horizontal = (s?:Side)=>s==='left'||s==='right'
function tangent(p:Endpoint,q:Point,dist:number){
  if(p.side)return add(p,direction(p.side,dist))
  const dx=q.x-p.x,dy=q.y-p.y
  return Math.abs(dx)>=Math.abs(dy)?{x:p.x+Math.sign(dx)*dist,y:p.y}:{x:p.x,y:p.y+Math.sign(dy)*dist}
}

// Keep approach segments outside attached shapes, including two anchors facing away.
export function route(n:Item,map:Index){
  const a=resolve(n.from!,map),b=resolve(n.to!,map)
  let points:Point[]=[a,b],label=mid(a,b),curve=false
  if(n.lineStyle==='curve'){
    curve=true
    const reach=Math.max(36,Math.min(360,distance(a,b)*.48))
    const c=n.bend?add(n.bend,sub(n.bend,mid(a,b))):tangent(a,b,reach)
    const d=n.bend?c:tangent(b,a,reach)
    points=[a,c,d,b]
    label={x:(a.x+3*c.x+3*d.x+b.x)/8,y:(a.y+3*c.y+3*d.y+b.y)/8}
  }else if(n.lineStyle==='elbow'){
    const h1=a.side?horizontal(a.side):b.side?horizontal(b.side):true
    const h2=b.side?horizontal(b.side):h1
    const gap=clamp(Math.min(Math.abs(a.x-b.x)||60,Math.abs(a.y-b.y)||60)*.35,10,28)
    const u=a.side?tangent(a,b,gap):a,v=b.side?tangent(b,a,gap):b
    const turn=n.bend||mid(u,v)
    const horizontalTurn=(x:number)=>[{x,y:u.y},{x,y:v.y}]
    const verticalTurn=(y:number)=>[{x:u.x,y},{x:v.x,y}]
    let middle:Point[]
    if(h1!==h2&&!n.bend)middle=[h1?{x:v.x,y:u.y}:{x:u.x,y:v.y}]
    else if(!n.bend&&a.side&&b.side===a.side){
      middle=h1?horizontalTurn(a.side==='left'?Math.min(u.x,v.x):Math.max(u.x,v.x)):
        verticalTurn(a.side==='top'?Math.min(u.y,v.y):Math.max(u.y,v.y))
    }else if(!n.bend&&a.side&&b.side&&
      ((v.x-u.x)*direction(a.side).x+(v.y-u.y)*direction(a.side).y)<0){
      const first=map.get(a.target||''),second=map.get(b.target||'')
      const pad=24+(h1?Math.max(first?.h||0,second?.h||0):Math.max(first?.w||0,second?.w||0))/2
      middle=h1?verticalTurn(Math.abs(v.y-u.y)>pad*2?turn.y:Math.min(u.y,v.y)-pad):
        horizontalTurn(Math.abs(v.x-u.x)>pad*2?turn.x:Math.min(u.x,v.x)-pad)
    }else middle=h1?horizontalTurn(turn.x):verticalTurn(turn.y)
    points=[a,u,...middle,v,b].filter((p,i,all)=>!i||distance(p,all[i-1])>.01)
    label=middle.length===2?mid(middle[0],middle[1]):middle[0]
  }else if(n.bend){points=[a,n.bend,b];label=n.bend}
  const d='M'+coord(a)+(curve?' C'+points.slice(1).map(coord).join(' '):points.slice(1).map(p=>' L'+coord(p)).join(''))
  return {d,a,b,label,points}
}
export const frameHeading=(n:Item)=>n.font*1.6+(n.frameTag?Math.round(n.font*.62):5)
export function box(n:Item,map:Index,forExport=false):Box{
  if(n.kind==='line'){
    const {points,label}=route(n,map)
    let r=pointBox(points)
    if(n.text&&forExport)r=bounds([r,lineTextBox(n,label)])
    return forExport?expand(r,n.weight+8):r
  }
  if(n.kind==='frame'&&forExport&&(n.text||n.frameTag)){
    const header=frameHeading(n)
    return {x:n.x,y:n.y-header,w:n.w,h:n.h+header}
  }
  if(n.angle){
    const c=center(n)
    return pointBox([n,{x:n.x+n.w,y:n.y},{x:n.x,y:n.y+n.h},{x:n.x+n.w,y:n.y+n.h}].map(p=>rotate(p,c,n.angle!)))
  }
  return {x:n.x,y:n.y,w:n.w,h:n.h}
}
export function lineTextBox(n:Item,p:Point):Box{
  const lines=n.text.split('\n'),w=Math.max(60,Math.min(390,lines.reduce((m,l)=>Math.max(m,l.length),0)*n.font+16))
  const h=n.font*1.4*Math.max(lines.length,Math.ceil(n.text.length*n.font/(w-8)))+6
  return {x:p.x-w/2,y:p.y-h/2,w,h}
}
export function drawingBox(items:Item[],padding=24):Box{
  if(!items.length)return {x:0,y:0,w:800,h:320}
  const map=indexItems(items)
  return expand(bounds(items.map(n=>expand(box(n,map,true),n.weight/2))),padding)
}
export function visibleItems(items:Item[]){
  if(!items.some(n=>n.collapsed))return items
  const hidden=new Set<string>(),map=indexItems(items)
  for(const n of items){
    let parent=n.parent&&map.get(n.parent)
    for(let depth=0;parent&&depth<102;depth++){
      if(parent.collapsed){hidden.add(n.id);break}
      parent=parent.parent&&map.get(parent.parent)
    }
  }
  return items.filter(n=>!hidden.has(n.id)&&!hidden.has(n.from?.target||'')&&!hidden.has(n.to?.target||''))
}
export function expandSelection(items:Item[],ids:string[],moveContents=false){
  const set=new Set(ids),map=indexItems(items)
  const frames=moveContents?items.filter(n=>isContainer(n)&&set.has(n.id)):[]
  if(frames.length)for(const n of items)if(!n.locked&&frames.some(f=>inside(box(n,map),f)))set.add(n.id)
  let size=-1
  while(size!==set.size){
    size=set.size
    const groups=new Set(items.filter(n=>set.has(n.id)&&n.group).map(n=>n.group))
    for(const n of items){
      if(n.group&&groups.has(n.group)||moveContents&&n.parent&&set.has(n.parent)||
        moveContents&&n.from?.target&&n.to?.target&&set.has(n.from.target)&&set.has(n.to.target))set.add(n.id)
    }
  }
  return set
}
export function transform(n:Item,source:Box,target:Box,selected:Set<string>,map:Index,scaleText=false):Item{
  const sx=source.w?target.w/source.w:1,sy=source.h?target.h/source.h:1
  const move=(p:Point)=>({x:round(target.x+(p.x-source.x)*sx),y:round(target.y+(p.y-source.y)*sy)})
  const next={...n,...move(n),w:round(n.w*sx),h:round(n.h*sy)}
  if(n.points)next.points=n.points.map(move)
  if(n.bend)next.bend=move(n.bend)
  if(n.kind==='line'){
    const end=(p:Endpoint)=>p.target&&selected.has(p.target)?{...p,...move(resolve(p,map))}:move(resolve(p,map))
    next.from=end(n.from!);next.to=end(n.to!)
    Object.assign(next,rectBetween(next.from,next.to))
  }
  if(scaleText)next.font=clamp(Math.round(n.font*Math.min(sx,sy)),6,240)
  return next
}
export function translate(n:Item,delta:Point,selected:Set<string>,map:Index){
  return transform(n,n,{...n,...add(n,delta)},selected,map)
}
export function copyItems(items:Item[],ids:string[],delta:Point={x:0,y:0}):Item[]{
  const selected=expandSelection(items,ids,true),map=indexItems(items)
  const remap=new Map([...selected].map(id=>[id,uid()])),groups=new Map<string,string>()
  return items.filter(n=>selected.has(n.id)).map(n=>{
    const c=translate(n,delta,selected,map)
    c.id=remap.get(n.id)!
    if(c.group){
      if(!groups.has(c.group))groups.set(c.group,uid())
      c.group=groups.get(c.group)
    }
    if(c.parent)c.parent=remap.get(c.parent)
    for(const end of [c.from,c.to])if(end?.target)end.target=remap.get(end.target)
    return c
  })
}
export function without(items:Item[],ids:Set<string>){
  const remove=new Set(ids),map=indexItems(items)
  for(let size=-1;size!==remove.size;){
    size=remove.size
    for(const n of items)if(n.parent&&remove.has(n.parent))remove.add(n.id)
  }
  return items.filter(n=>!remove.has(n.id)&&!(n.kind==='line'&&remove.has(n.from?.target||'')&&remove.has(n.to?.target||''))).map(n=>{
    if(n.kind!=='line')return n
    const end=(p:Endpoint)=>{
      if(!p.target||!remove.has(p.target))return p
      const {x,y}=resolve(p,map)
      return {x,y}
    }
    return {...n,from:end(n.from!),to:end(n.to!)}
  })
}

export type Handle='nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w'
export const handles:Handle[]=['nw','n','ne','e','se','s','sw','w']
export function handlePoint(b:Box,h:Handle){
  return {x:b.x+(h.includes('w')?0:h.includes('e')?b.w:b.w/2),
    y:b.y+(h.includes('n')?0:h.includes('s')?b.h:b.h/2)}
}
export function resizeBox(b:Box,h:Handle,delta:Point,proportional=false,angle=0):Box{
  const d=rotate(delta,{x:0,y:0},-angle)
  const dx=h.includes('w')?-1:h.includes('e')?1:0,dy=h.includes('n')?-1:h.includes('s')?1:0
  let w=clamp(b.w+d.x*dx,12,50000),height=clamp(b.h+d.y*dy,12,50000)
  if(proportional&&b.w&&b.h){
    const k=!dy||dx&&Math.abs(w-b.w)/b.w>=Math.abs(height-b.h)/b.h?w/b.w:height/b.h
    w=b.w*k;height=b.h*k
  }
  const c=center(b),m=rotate({x:c.x+(w-b.w)*dx/2,y:c.y+(height-b.h)*dy/2},c,angle)
  return {x:round(m.x-w/2),y:round(m.y-height/2),w:round(w),h:round(height)}
}
export type Guide={axis:'x'|'y';value:number;lo:number;hi:number}
export function snap(items:Item[],exclude:Set<string>,b:Box,delta:Point,margin:number){
  const guides:Guide[]=[],shift={...delta}
  for(const axis of ['x','y'] as const){
    const other=axis==='x'?'y':'x',length=axis==='x'?'w':'h',height=axis==='x'?'h':'w'
    const at=b[axis]+delta[axis],low=b[other]+delta[other],high=low+b[height]
    let best=margin,guide:Guide|undefined
    for(const n of items){
      if(exclude.has(n.id)||n.kind==='line'||n.kind==='ink'||n[other]+n[height]<low-500||n[other]>high+500)continue
      for(const a of [0,.5,1])for(const t of [0,.5,1]){
        const value=n[axis]+n[length]*t,diff=value-at-b[length]*a
        if(Math.abs(diff)>=best)continue
        best=Math.abs(diff)
        shift[axis]=delta[axis]+diff
        guide={axis,value,lo:Math.min(low,n[other]),hi:Math.max(high,n[other]+n[height])}
      }
    }
    if(guide)guides.push(guide)
  }
  return {shift,guides}
}
export type Alignment='left'|'center'|'right'|'top'|'middle'|'bottom'|'horizontal'|'vertical'
export function alignItems(items:Item[],ids:string[],how:Alignment){
  const map=indexItems(items),all=items.filter(n=>ids.includes(n.id)&&!n.locked&&n.kind!=='line')
  const group=bounds(all.map(n=>box(n,map))),vertical=['top','middle','bottom','vertical'].includes(how)
  const axis=vertical?'y':'x',length=vertical?'h':'w'
  const ratio=['left','top'].includes(how)?0:['center','middle'].includes(how)?.5:1
  const distribute=how==='horizontal'||how==='vertical'
  all.sort((a,b)=>box(a,map)[axis]-box(b,map)[axis])
  const gap=(group[length]-all.reduce((sum,n)=>sum+box(n,map)[length],0))/Math.max(all.length-1,1)
  let pos=group[axis]
  const changed=new Map<string,Item>()
  for(const n of all){
    const b=box(n,map)
    const at=distribute?pos:group[axis]+(group[length]-b[length])*ratio
    changed.set(n.id,translate(n,{x:0,y:0,[axis]:at-b[axis]},new Set(ids),map))
    pos+=b[length]+gap
  }
  return items.map(n=>changed.get(n.id)||n)
}
export function mindChild(parent:Item,theme=0,text='子主题'){
  const colors=palettes[theme],right=parent.x+parent.w+66
  return make('mind',right,parent.y,{parent:parent.id,text,fill:colors.fill,stroke:colors.stroke,color:colors.color,
    w:136,h:44,bold:false,font:15},theme)
}
export function mindRoot(n:Item,map:Index){
  let root=n
  for(let i=0;root.parent&&map.has(root.parent)&&i<100;i++)root=map.get(root.parent)!
  return root
}
// Reserve the larger of the topic and the combined breadth of its subtrees.
// Only the edited tree is rearranged. Other boards, frames and trees stay put.
export function layoutMind(items:Item[],id:string){
  const map=indexItems(items),children=new Map<string,Item[]>()
  const target=map.get(id)
  if(!target)return items
  const root=mindRoot(target,map),mode=root.layout||'right'
  const vertical=mode==='top'||mode==='bottom'
  const span=(n:Item)=>vertical?n.w:n.h
  for(const n of items)if(n.parent){
    if(!children.has(n.parent))children.set(n.parent,[])
    children.get(n.parent)!.push(n)
  }
  const branches=(n:Item)=>n.collapsed?[]:children.get(n.id)||[]
  const widths=new Map<string,number>(),placed=new Map<string,Item>()
  const gap=vertical?28:mode==='both'&&root.font<=14?12:18
  function breadth(nodes:Item[]){
    return nodes.reduce((sum,n)=>sum+measure(n),0)+gap*Math.max(0,nodes.length-1)
  }
  function measure(n:Item):number{
    if(widths.has(n.id))return widths.get(n.id)!
    const value=Math.max(span(n),breadth(branches(n)))
    widths.set(n.id,value)
    return value
  }
  function arrange(n:Item,nodes:Item[],reverse=false){
    let offset=(vertical?center(n).x:center(n).y)-breadth(nodes)/2
    for(const child of nodes){
      const width=measure(child),side=offset+(width-span(child))/2
      const x=vertical?side:reverse?n.x-child.w-64:n.x+n.w+64
      const y=vertical?(reverse?n.y-child.h-54:n.y+n.h+54):side
      const next={...child,x,y}
      placed.set(child.id,next)
      offset+=width+gap
      arrange(next,branches(next),reverse)
    }
  }
  const nodes=branches(root)
  if(mode==='both'){
    const split=Math.ceil(nodes.length/2)
    arrange(root,nodes.slice(0,split))
    arrange(root,nodes.slice(split),true)
  }else arrange(root,nodes,mode==='top'||mode==='left')
  return items.map(n=>placed.get(n.id)||n)
}
export function inkPath(points:Point[]){
  if(points.length<2)return points.length?'M'+coord(points[0])+' l0.01 0.01':''
  let path='M'+coord(points[0])
  for(let i=1;i<points.length-1;i++)path+=' Q'+coord(points[i])+' '+coord(mid(points[i],points[i+1]))
  return path+' L'+coord(points.at(-1)!)
}


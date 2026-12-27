import {useEffect,useRef,useState,type PointerEvent as Pointer,type MouseEvent} from 'react'
import {add,box,bounds,center,connect,copyItems,direction,distance,expandSelection,hitPort,indexItems,inside,mid,opposite,overlaps,pointBox,port,rectBetween,resizeBox,snap,sub,transform,translate,visibleItems,without,type Guide,type Handle} from './geometry'
import {canLabel,clamp,isContainer,type Box,type Endpoint,type Item,type Kind,type Point,type Side} from './model'
import {world,zoomAt,type View} from './render'
import {layers} from './drawing'

export type Tool='select'|'pan'|'eraser'|Kind
export type Popup=
  |{type:'context';point:Point}
  |{type:'link';point:Point;href:string}
  |{type:'shape';point:Point;link?:Endpoint}
export type Settings={grid:boolean;rapid:boolean;precise:boolean;size:boolean;snap:boolean;minimap:boolean;cursors:boolean;toolbar:boolean}
type PointerOptions={
  items:Item[];view:View;ids:string[];tool:Tool;settings:Settings;readOnly:boolean;space:boolean
  select:(ids:string[])=>void;changeTool:(tool:Tool)=>void;setView:(v:View)=>void
  commit:(items:Item[])=>boolean;makeAt:(kind:Kind,p:Point)=>Item
  edit:(item:Item,click?:Point,fresh?:boolean)=>void;stopEdit:()=>void
  popup:(next:Popup|null)=>void;clearUI:()=>void;selectCell:(cell?:[number,number])=>void
}
type Mode='pan'|'resize'|'rotate'|'end'|'move'|'marquee'|'create'|'draw'|'erase'|'line'
type Gesture={
  mode:Mode;start:Point;pixel:Point;id:number;base:Item[];ids:string[];startView:View;initial:string[];moved:boolean
  node?:Item;end?:'from'|'to'|'bend';handle?:Handle;anchor?:Endpoint;initialBox?:Box
  preview?:Item[];target?:Endpoint;cut?:Set<string>;copy?:boolean;hit?:string;keep?:boolean
}
function location(e:Pointer<SVGSVGElement>|MouseEvent<SVGSVGElement>){
  const r=e.currentTarget.getBoundingClientRect()
  return {x:e.clientX-r.left,y:e.clientY-r.top}
}
function constrained(p:Point,a:Point){
  const d=sub(p,a),len=Math.hypot(d.x,d.y),angle=Math.round(Math.atan2(d.y,d.x)/(Math.PI/4))*Math.PI/4
  return {x:a.x+Math.cos(angle)*len,y:a.y+Math.sin(angle)*len}
}
function angleAt(p:Point,c:Point){return Math.atan2(p.y-c.y,p.x-c.x)*180/Math.PI}

export function useBoardPointer(o:PointerOptions){
  const gesture=useRef<Gesture|null>(null),pointers=useRef(new Map<number,Point>())
  const pinch=useRef<{a:Point;b:Point;view:View}|null>(null)
  const [preview,setPreview]=useState<Item[]>(),[hover,setHover]=useState(''),[target,setTarget]=useState<Endpoint>()
  const [marquee,setMarquee]=useState<Box>(),[guides,setGuides]=useState<Guide[]>([])
  const [mode,setMode]=useState<Mode>()
  function reset(){
    gesture.current=null;setPreview(undefined);setMarquee(undefined);setGuides([]);setTarget(undefined);setMode(undefined)
  }
  function cancel(){
    const g=gesture.current
    if(!g)return false
    o.select(g.initial);reset();return true
  }
  useEffect(()=>{
    const blur=()=>{pinch.current=null;pointers.current.clear();cancel()}
    window.addEventListener('blur',blur)
    return ()=>window.removeEventListener('blur',blur)
  })
  function down(e:Pointer<SVGSVGElement>){
    if(e.button>2)return
    const el=e.target as Element
    const pixel=location(e),start=world(o.view,pixel)
    e.preventDefault()
    e.currentTarget.focus({preventScroll:true})
    e.currentTarget.setPointerCapture(e.pointerId)
    if(e.pointerType==='touch'){
      pointers.current.set(e.pointerId,pixel)
      if(pointers.current.size>=2){
        cancel()
        const [a,b]=Array.from(pointers.current.values())
        pinch.current={a,b,view:o.view}
        return
      }
    }
    o.clearUI();o.popup(null);o.stopEdit()
    const target=el.closest<SVGGElement>('[data-node]')?.dataset.node
    const n=o.items.find(item=>item.id===target)
    const initial=o.ids
    const begin=(mode:Mode,patch:Partial<Gesture>={})=>{
      const g:Gesture={mode,start,pixel,id:e.pointerId,base:o.items,ids:o.ids,initial,startView:o.view,moved:false,...patch}
      gesture.current=g;setMode(mode);setHover('')
      return g
    }
    if(o.readOnly||o.space||o.tool==='pan'||e.button!==0||n?.href&&(e.metaKey||e.ctrlKey)){
      begin('pan',{hit:n?.id});return
    }
    const handle=el.closest<SVGElement>('[data-handle]')?.dataset.handle
    const end=el.closest<SVGElement>('[data-end]')?.dataset.end
    const dot=el.closest<SVGElement>('[data-port]')
    const selected=o.items.filter(item=>o.ids.includes(item.id))
    const map=indexItems(o.items)
    if(o.tool==='select'&&handle&&selected.length){
      const single=selected.length===1?selected[0]:undefined
      const initialBox=single||bounds(selected.map(item=>box(item,map)))
      begin(handle==='rotate'?'rotate':'resize',{node:single,handle:handle as Handle,initialBox});return
    }
    if(o.tool==='select'&&end&&selected[0]?.kind==='line'){
      begin('end',{node:selected[0],end:end as Gesture['end']});return
    }
    if(dot||o.tool==='line'){
      const owner=dot&&map.get(dot.dataset.owner||'')
      const at=owner?port(owner,dot!.dataset.port as Side):hitPort(visibleItems(layers(o.items)),start,8/o.view.z)||start
      const line=o.makeAt('line',start)
      begin('line',{node:line,anchor:at});o.select([]);return
    }
    if(o.tool==='eraser'){
      const cut=new Set<string>()
      if(n&&!n.locked&&n.kind==='ink')cut.add(n.id)
      const g=begin('erase',{cut})
      o.select([]);g.preview=without(o.items,cut);setPreview(g.preview)
      return
    }
    if(o.tool!=='select'){
      const item=o.makeAt(o.tool,start)
      o.select([])
      const g=begin(o.tool==='ink'?'draw':'create',{node:item})
      if(o.tool==='ink'){
        item.points=[start];item.w=item.h=0
        g.preview=[...o.items,item];setPreview(g.preview)
      }
      return
    }
    if(!n){
      if(!e.shiftKey&&!e.metaKey&&!e.ctrlKey)o.select([])
      begin('marquee',{keep:e.shiftKey||e.metaKey||e.ctrlKey})
      return
    }
    const group=Array.from(expandSelection(o.items,[n.id]))
    const multiple=e.shiftKey||e.ctrlKey||e.metaKey
    if(multiple&&o.ids.includes(n.id)){
      o.select(o.ids.filter(id=>!group.includes(id)));return
    }
    const ids=multiple?Array.from(new Set([...o.ids,...group])):o.ids.includes(n.id)?o.ids:group
    o.select(ids)
    if(n.cells){
      o.selectCell([clamp(Math.floor((start.y-n.y)/n.h*n.cells.length),0,n.cells.length-1),
        clamp(Math.floor((start.x-n.x)/n.w*n.cells[0].length),0,n.cells[0].length-1)])
    }
    if(n.locked)return
    let movable=Array.from(expandSelection(o.items,ids,true)).filter(id=>!map.get(id)?.locked)
    let base=o.items
    if(e.altKey){
      const clones=copyItems(o.items,movable)
      movable=clones.map(c=>c.id)
      base=[...o.items,...clones]
    }
    begin('move',{base,ids:movable,copy:e.altKey,node:n,keep:multiple})
  }
  function move(e:Pointer<SVGSVGElement>){
    const pixel=location(e)
    if(pointers.current.has(e.pointerId))pointers.current.set(e.pointerId,pixel)
    if(pinch.current){
      if(pointers.current.size===2){
        const [a,b]=Array.from(pointers.current.values()),old=pinch.current
        const factor=distance(a,b)/Math.max(1,distance(old.a,old.b))
        const v=zoomAt(old.view,clamp(factor*old.view.z,.02,8),mid(old.a,old.b))
        o.setView({...v,...add(v,sub(mid(a,b),mid(old.a,old.b)))})
      }
      return
    }
    const g=gesture.current
    if(!g){
      const id=(e.target as Element).closest<SVGGElement>('[data-node]')?.dataset.node||''
      if(id!==hover)setHover(id)
      return
    }
    if(g.id!==e.pointerId||(!g.moved&&distance(pixel,g.pixel)<3))return
    g.moved=true
    const p=world(g.startView,pixel),delta=sub(p,g.start),m=g.mode,n=g.node!
    const show=(items:Item[])=>{g.preview=items;setPreview(items)}
    if(m==='pan'){
      o.setView({...g.startView,...add(g.startView,sub(pixel,g.pixel))})
      return
    }
    const map=indexItems(g.base),ids=new Set(g.ids)
    const chosen=g.base.filter(node=>ids.has(node.id))
    if(m==='move'){
      if(g.copy)o.select(g.ids)
      let d=delta
      if(o.settings.snap&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&n.kind!=='line'){
        const visible=visibleItems(g.base),b=bounds(chosen.map(node=>box(node,map)))
        const result=snap(visible,ids,b,delta,5/g.startView.z)
        d=result.shift;setGuides(result.guides)
      }else setGuides([])
      if(e.shiftKey)d=Math.abs(d.y)>Math.abs(d.x)?{x:0,y:d.y}:{x:d.x,y:0}
      show(g.base.map(item=>ids.has(item.id)?translate(item,d,ids,map):item))
    }else if(m==='marquee'){
      const marquee=rectBetween(g.start,p)
      setMarquee(marquee)
      const selected=visibleItems(g.base).filter(item=>!item.locked&&
        (o.settings.precise||isContainer(item)?inside:overlaps)(box(item,map),marquee)).map(item=>item.id)
      o.select([...expandSelection(g.base,[...(g.keep?g.initial:[]),...selected])])
    }else if(m==='resize'){
      const b=g.initialBox!,next=resizeBox(b,g.handle!,delta,e.shiftKey||n?.kind==='picture'&&!e.altKey,n?.angle)
      show(g.base.map(item=>ids.has(item.id)&&!item.locked?transform(item,b,next,ids,map,selectedScale(g,e.shiftKey)):item))
    }else if(m==='rotate'){
      const c=center(n),angle=(n.angle||0)+angleAt(p,c)-angleAt(g.start,c),step=e.shiftKey?15:1
      show(g.base.map(item=>item.id===n.id?{...n,angle:Math.round(angle/step)*step%360}:item))
    }else if(m==='create'){
      const side=Math.max(Math.abs(delta.x),Math.abs(delta.y))
      const end=e.shiftKey?{x:g.start.x+side*(Math.sign(delta.x)||1),y:g.start.y+side*(Math.sign(delta.y)||1)}:p
      const b=rectBetween(g.start,end)
      show([...g.base,{...n,...b,w:Math.max(20,b.w),h:Math.max(20,b.h)}])
    }else if(m==='draw'){
      const points=n.points!
      for(const event of e.nativeEvent.getCoalescedEvents?.()||[]){
        const r=e.currentTarget.getBoundingClientRect()
        const pos=world(o.view,{x:event.clientX-r.x,y:event.clientY-r.y})
        if(distance(pos,points.at(-1)!)>1.5/o.view.z)points.push(pos)
      }
      if(distance(p,points.at(-1)!)>.6/o.view.z)points.push(p)
      const ink=e.shiftKey?[g.start,p]:points
      show([...g.base,{...n,...pointBox(ink),points:ink}])
    }else if(m==='erase'){
      const hit=document.elementFromPoint(e.clientX,e.clientY)?.closest<SVGGElement>('[data-node]')?.dataset.node
      const mark=hit&&map.get(hit)
      if(mark&&mark.kind==='ink'&&!mark.locked&&!g.cut!.has(mark.id)){
        g.cut!.add(mark.id);show(without(g.base,g.cut!))
      }
    }else if(m==='line'||m==='end'){
      const start=g.anchor||n[g.end==='from'?'to':'from']!
      const endpoint=g.end==='bend'||e.altKey?undefined:hitPort(visibleItems(layers(g.base)),p,13/o.view.z,start.target)
      setTarget(endpoint)
      const end=endpoint||(e.shiftKey?constrained(p,start):p)
      g.target=end
      if(m==='line')show([...g.base,{...n,...rectBetween(start,end),from:start,to:end}])
      else show(g.base.map(item=>item.id===n.id?{...n,[g.end!]:end}:item))
    }
  }
  function selectedScale(g:Gesture,shift:boolean){return shift||g.node?.kind==='text'&&g.handle?.length===2}
  function up(e:Pointer<SVGSVGElement>){
    pointers.current.delete(e.pointerId)
    if(pinch.current){if(!pointers.current.size)pinch.current=null;return}
    const g=gesture.current
    if(!g||e.pointerId!==g.id)return
    const n=g.node!,p=world(g.startView,location(e))
    reset()
    if(g.mode==='pan'){
      if(!g.moved&&e.button===0&&(o.readOnly||e.metaKey||e.ctrlKey)){
        const href=o.items.find(n=>n.id===g.hit)?.href
        if(href)o.popup({type:'link',point:p,href})
      }
      if(!g.moved&&e.button===2&&!o.readOnly){
        const group=[...expandSelection(o.items,g.hit?[g.hit]:[])]
        if(!g.hit||!o.ids.includes(g.hit))o.select(group)
        o.popup({type:'context',point:p})
      }
      return
    }
    if(g.mode==='create'){
      const node=g.preview?.at(-1)||{...n,x:p.x-n.w/2,y:p.y-n.h/2}
      if(node.kind==='text'&&!g.moved){node.x=p.x-3;node.y=p.y-node.h/2}
      if(o.commit([...g.base,node])){
        o.select([node.id]);o.changeTool('select')
        if(['text','note','mind'].includes(node.kind))o.edit(node,undefined,true)
      }
    }else if(g.mode==='line'){
      o.changeTool('select')
      if(g.anchor?.target&&g.anchor.side&&o.settings.rapid&&!g.moved){
        const owner=g.base.find(item=>item.id===g.anchor!.target)!
        const side=g.anchor.side,d=direction(side),v={x:d.x*(owner.w+86),y:d.y*(owner.h+80)}
        const next=copyItems([owner],[owner.id],v)[0]
        next.group=undefined;next.locked=false
        const line=connect(port(owner,side),port(next,opposite(side)),{stroke:n.stroke,lineStyle:n.lineStyle,endTip:n.endTip})
        if(o.commit([...g.base,line,next])){o.select([next.id]);if(canLabel(next))o.edit(next)}
      }else if(g.anchor?.target&&g.moved&&!g.target?.target&&o.settings.rapid&&!e.altKey){
        o.popup({type:'shape',point:g.target||p,link:g.anchor})
      }else{
        const next=g.preview?.at(-1)||{...n,from:g.anchor!,to:add(g.anchor!,{x:146,y:0})}
        if(o.commit([...g.base,next]))o.select([next.id])
      }
    }else if(g.preview&&(g.mode!=='erase'||g.cut?.size)){
      if(o.commit(g.preview)&&g.copy)o.select(g.ids)
    }else if(g.mode==='move'&&!g.keep&&g.initial.length>1)o.select([...expandSelection(o.items,[n.id])])
  }
  function double(e:MouseEvent<SVGSVGElement>){
    if(o.readOnly||o.tool!=='select'||o.space)return
    // Pointer capture retargets click/dblclick to the canvas. Hit-test the visible item.
    const el=document.elementFromPoint(e.clientX,e.clientY)||e.target as Element
    if(el.closest('[data-port],[data-handle],[data-end]'))return
    const p=world(o.view,location(e))
    const item=o.items.find(n=>n.id===el.closest<SVGGElement>('[data-node]')?.dataset.node)
    if(item){
      if(!item.locked&&(canLabel(item)||item.cells)){o.select([item.id]);o.edit(item,p)}
    }else o.popup({type:'shape',point:p})
  }
  return {preview,hover,marquee,guides,target,mode,cancel,
    handlers:{onPointerDown:down,onPointerMove:move,onPointerUp:up,
      onPointerCancel:(e:Pointer<SVGSVGElement>)=>{pointers.current.delete(e.pointerId);pinch.current=null;cancel()},
      onPointerLeave:()=>setHover(''),onDoubleClick:double,
      onContextMenu:(e:MouseEvent<SVGSVGElement>)=>{e.preventDefault()}}}
}

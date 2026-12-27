import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, FileText, Folder, MoreHorizontal } from 'lucide-react'
import { Fade, Spring } from './homeMotion'
import { InlineTreeName } from './InlineTreeName'
import './sidebarTree.css'
export type TreeItem={id:string;kind:'note'|'folder';parent:string;title:string;icon?:string;deleted:boolean;order?:number}
export type TreeRename={id:string;title:string}
type Props={reveal?:{id:string;token:number}|null;items:TreeItem[];active:string;folder:string;renaming:TreeRename|null;onOpen:(item:TreeItem)=>void;onMore:(e:MouseEvent<HTMLButtonElement>,id:string)=>void;onMove:(id:string,parent:string,before:string)=>Promise<void>;onRename:(id:string,title:string)=>Promise<void>;onRenameChange:(draft:TreeRename|null)=>void;onError:(message:string)=>void}
const PITCH=31,ROW_HEIGHT=28,INDENT=18,DWELL=450
const title=(item:TreeItem)=>item.title.trim()||(item.kind==='folder'?'未命名文件夹':'未命名文档')
type Row={item:TreeItem;depth:number;y:number;lo:number;hi:number}
type Painted=Row&{x:number;at:number;width:number;alpha:number;glow:number}
type Fold={h:number;goal:number;from:number;t:number;dur:number;closed:boolean}
type Drag={id:string;start:number[];at:number[];offset:number[];started:boolean;excluded:Set<string>;index:number;depth:number;initialDepth:number;parent:string;originalDepth:number;originalIndex:number;hover:string;since:number;ghost:Spring;lift:Fade}
type Decor={rect:number[];alpha:number}
type StickyHeader={item:TreeItem;left:number;top:number;width:number}
type Frame={rows:Painted[];height:number;slot:Decor|null;zone:Decor|null;ghost:{item:TreeItem;rect:number[];lift:number}|null;sticky:StickyHeader[];reveal:Painted|null}
const emptyFrame:Frame={rows:[],height:0,slot:null,zone:null,ghost:null,sticky:[],reveal:null}
function storedClosed(){try{return new Set<string>(JSON.parse(localStorage.getItem('mws-tree-collapsed')||'[]'))}catch{return new Set<string>()}}
export function SidebarTree(p:Props){
 const ref=useRef<HTMLDivElement>(null),props=useRef(p);props.current=p
 const revealPending=useRef(''),lastRevealed=useRef(0)
 const closed=useRef(storedClosed()),folds=useRef(new Map<string,Fold>()),springs=useRef(new Map<string,Spring>()),glows=useRef(new Map<string,Fade>())
 const drag=useRef<Drag|null>(null),optimistic=useRef<TreeItem[]|null>(null),baseRows=useRef<Row[]>([]),ignoreClick=useRef(false),frameId=useRef(0),last=useRef(0),alive=useRef(true),settling=useRef(false)
 const previousPaint=useRef(emptyFrame),closing=useRef<{rows:Painted[];after:string;top:number;h:number;from:number;t:number;dur:number}|null>(null)
 const zone=useRef<{s:Spring;a:Fade}|null>(null),slot=useRef<{s:Spring;a:Fade}|null>(null)
 const [paint,setPaint]=useState(emptyFrame)
 const saveClosed=()=>localStorage.setItem('mws-tree-collapsed',JSON.stringify([...closed.current]))
 const compute=(dt:number)=>{
  const element=ref.current;if(!element)return false
  const all=(optimistic.current||props.current.items).filter(x=>!x.deleted),byParent=new Map<string,TreeItem[]>()
  for(const x of all){const group=byParent.get(x.parent)||[];group.push(x);byParent.set(x.parent,group)}
  for(const group of byParent.values())group.sort((a,b)=>(a.order??0)-(b.order??0)||a.id.localeCompare(b.id))
  const width=element.clientWidth,d=drag.current?.started?drag.current:null,reduced=matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.motion==='low'&&!d
  // Keep the title and menu reachable in a narrow pane, including deeply nested rows.
  const indent=width<175?10:INDENT
  const inset=(depth:number)=>Math.min(depth*indent,Math.max(0,width-80))
  let moving=false
  const folderSpans:{item:TreeItem;depth:number;y:number;end:number}[]=[]
  const layout=(parent:string,depth:number,start:number,seen:Set<string>):{rows:Row[];height:number}=>{
   if(depth>64||seen.has(parent))return {rows:[],height:0}
   const visited=new Set(seen);visited.add(parent);let y=start;const rows:Row[]=[]
   for(const item of byParent.get(parent)||[]){if(d?.excluded.has(item.id))continue;const rowY=y;rows.push({item,depth,y:rowY,lo:-Infinity,hi:Infinity});y+=PITCH
    if(item.kind==='folder'){
     const children=layout(item.id,depth+1,y,visited),isClosed=closed.current.has(item.id),goal=isClosed?0:children.height
     const viewH=element.clientHeight||460,viewCap=Math.max(PITCH*5,viewH-y+element.scrollTop)
     let f=folds.current.get(item.id);if(!f){f={h:goal,goal,from:goal,t:1,dur:0,closed:isClosed};folds.current.set(item.id,f)}
     if(f.closed!==isClosed){
      f.closed=isClosed
      if(isClosed){
       if(element.scrollTop>y)element.scrollTop=Math.max(0,y-PITCH)
       const visibleH=Math.max(PITCH,Math.min(f.h,element.scrollTop+viewH-y))
       f.from=Math.min(f.h,visibleH)
       f.h=f.from
      }else{
       f.from=f.h
      }
      f.goal=goal;f.t=0
      const targetSpan=isClosed?f.from:Math.min(goal,f.from+viewCap)-f.from
      const span=Math.min(Math.abs(targetSpan),viewCap)
      f.dur=Math.max(.2,Math.min(.32,.16+.012*span/PITCH))
     }else if(f.goal!==goal){f.goal=goal;if(f.t>=f.dur){f.h=goal;f.from=goal}}
     if(reduced||f.dur===0){f.h=goal;f.t=f.dur}
     else if(f.t<f.dur){
      f.t=Math.max(0,Math.min(f.dur,f.t+dt))
      const t=f.t/f.dur
      const ease=.38*(t*t*(3-2*t))+.62*(1-(1-t)**2.6)
      const animGoal=f.closed?0:Math.min(f.goal,f.from+viewCap)
      f.h=t===1?f.goal:f.from+(animGoal-f.from)*ease
      if(t<1)moving=true
     }
     if(f.h>.01){
      const clipping=f.h<children.height-.5
      const animSpan=f.closed?f.from:Math.min(f.goal,viewCap)
      const slide=clipping&&animSpan>0?Math.max(-PITCH*1.6,(f.h-animSpan)*.18):0
      for(const r of children.rows){
       const ry=r.y+slide
       rows.push(clipping?{...r,y:ry,lo:Math.max(r.lo,y),hi:Math.min(r.hi,y+f.h)}:{...r,y:ry})
      }
     }
     y+=f.h
     if(!isClosed&&f.h>1){folderSpans.push({item,depth,y:rowY,end:rowY+PITCH+f.h})}
    }
   }
   return {rows,height:y-start}
  }
  const layoutResult=layout('',0,0,new Set()),raw=layoutResult.rows.filter(r=>r.y<r.hi&&r.y+28>r.lo)
  const leaving=closing.current
  if(leaving){leaving.t=Math.min(leaving.dur,leaving.t+dt);leaving.h=reduced?0:leaving.from*(1-leaving.t/leaving.dur)**3;if(leaving.h<.01)closing.current=null;else moving=true}
  const anchor=closing.current?.after?raw.findIndex(r=>r.item.id===closing.current!.after):-1
  const rows=raw.map((r,index)=>{const shift=anchor>=0&&index>=anchor?closing.current!.h:0;return {...r,y:r.y+shift,lo:r.lo+shift,hi:r.hi+shift}})
  layoutResult.height+=closing.current?.h||0;baseRows.current=rows
  const shiftedSpans=folderSpans.map(s=>{const idx=raw.findIndex(r=>r.item.id===s.item.id);const shift=anchor>=0&&idx>=anchor?closing.current!.h:0;return {...s,y:s.y+shift,end:s.end+shift}})
  const scrollTop=element.scrollTop,stickyHeaders:StickyHeader[]=[]
  if(!d&&!props.current.renaming){
   const candidates=shiftedSpans.filter(s=>s.y<scrollTop&&s.end>scrollTop&&!closed.current.has(s.item.id)).sort((a,b)=>a.depth-b.depth)
   const selected=candidates.length>2?[candidates[0],candidates[candidates.length-1]]:candidates
   selected.forEach((s,i)=>{
    const baseTop=i*ROW_HEIGHT,remaining=s.end-(scrollTop+(i+1)*ROW_HEIGHT),pushY=remaining<0?remaining:0,top=baseTop+pushY
    if(top+ROW_HEIGHT>baseTop){stickyHeaders.push({item:s.item,left:inset(s.depth),top,width})}
   })
  }
  const bounds=element.getBoundingClientRect()
  if(d){
   const pointerY=d.at[1]-bounds.top+element.scrollTop,y=d.at[1]-d.offset[1]-bounds.top+element.scrollTop+15
   const desired=Math.max(0,d.initialDepth+Math.round((d.at[0]-d.start[0])/indent))
   const hit=rows.findIndex((r,i)=>{const top=springs.current.get(r.item.id)?.p[1]??r.y+(i>=d.index?PITCH:0);return r.item.kind==='folder'&&pointerY>top+5&&pointerY<top+26&&d.at[0]-bounds.left>=inset(r.depth)})
   if(hit>=0){const r=rows[hit];if(d.hover!==r.item.id){d.hover=r.item.id;d.since=performance.now();d.initialDepth=r.depth+1;d.start[0]=d.at[0]}
    d.index=hit+1;d.depth=r.depth+1;d.parent=r.item.id
    if(performance.now()-d.since>=DWELL&&closed.current.delete(r.item.id)){saveClosed();moving=true}
   }else{
    d.hover='';const slotY=rows[d.index]?.y??layoutResult.height
    const inSlot=y>=slotY&&y<=slotY+PITCH
    const index=inSlot?Math.min(d.index,rows.length):rows.filter((r,i)=>y>r.y+(i>=d.index?PITCH:0)+15).length
    const previous=rows[index-1],max=previous?previous.depth+Number(previous.item.kind==='folder'):0,min=rows[index]?.depth??0
    d.depth=Math.max(Math.min(min,max),Math.min(max,desired));d.index=index
    d.parent=d.depth===0?'':rows.slice(0,index).reverse().find(r=>r.depth+1===d.depth&&r.item.kind==='folder')?.item.id||''
   }
   if(d.at[1]>=bounds.top&&d.at[1]<=bounds.bottom&&d.at[0]>=bounds.left&&d.at[0]<=bounds.right){const edge=24;if(d.at[1]<bounds.top+edge)element.scrollTop-=Math.min(9,(bounds.top+edge-d.at[1])*.4);else if(d.at[1]>bounds.bottom-edge)element.scrollTop+=Math.min(9,(d.at[1]-bounds.bottom+edge)*.4)}
  }
  const paintedAll:Painted[]=rows.map((r,index)=>{
   const offset=d&&index>=d.index?PITCH:0,target=[inset(r.depth),r.y+offset,Math.max(30,width-inset(r.depth))]
   let spring=springs.current.get(r.item.id);if(!spring){spring=new Spring(target);springs.current.set(r.item.id,spring)}spring.target=target
   const g=glows.current.get(r.item.id);if(g)moving=g.step(dt)||moving
   const useSpring=!reduced&&(!!d||!!closing.current||(g&&g.p>.01))
   if(!useSpring){spring.p=[...target];spring.v=target.map(()=>0)}else{
    if(Math.abs(spring.p[1]-target[1])>800)spring.p[1]=target[1]+Math.sign(spring.p[1]-target[1])*800
    moving=spring.step(dt)||moving
   }
   const [x,at,w]=spring.p,cutTop=Math.max(0,r.lo-r.y),cutBottom=Math.max(0,r.y+28-r.hi),reveal=Math.max(0,Math.min(1,(28-cutTop-cutBottom)/(PITCH*.95)))
   return {...r,lo:cutTop,hi:cutBottom,x,at,width:w,alpha:reveal*reveal*(3-2*reveal),glow:g?.p||0}
  })
  const vTop=element.scrollTop-320,vBottom=element.scrollTop+(element.clientHeight||600)+420
  const painted=paintedAll.length>80&&!d?paintedAll.filter(r=>(r.at+PITCH>=vTop&&r.at<=vBottom)||r.depth===0||(byParent.get(r.item.parent)?.length||0)<=30||r.item.id===props.current.active||r.item.id===props.current.folder||r.item.id===props.current.renaming?.id||r.item.id===revealPending.current):paintedAll
  const updateDecor=(ref:{current:{s:Spring;a:Fade}|null},target:number[]|null)=>{
   if(target){if(!ref.current){const a=new Fade(520,46);a.to=1;ref.current={s:new Spring(target),a}}ref.current.s.target=target;ref.current.a.to=1}else if(ref.current)ref.current.a.to=0
   if(!ref.current)return null
   moving=ref.current.s.step(dt)||moving;moving=ref.current.a.step(dt)||moving
   if(ref.current.a.p<.002&&ref.current.a.to===0){ref.current=null;return null}
   return {rect:[...ref.current.s.p],alpha:Math.max(0,Math.min(1,ref.current.a.p))}
  }
  const receiving=d?.parent?painted.findIndex(r=>r.item.id===d.parent):-1
  let zoneRect:number[]|null=null
  if(receiving>=0){const r=painted[receiving];let end=r.at+PITCH;for(let i=receiving+1;i<painted.length&&painted[i].depth>r.depth;i++)end=Math.max(end,painted[i].at+PITCH);end=Math.max(end,(rows[d!.index]?.y??layoutResult.height)+PITCH);zoneRect=[inset(r.depth)-3,r.at-3,width-inset(r.depth)+3,end-r.at+6]}
  const zonePaint=updateDecor(zone,zoneRect)
  const slotPaint=updateDecor(slot,d?[inset(d.depth),rows[d.index]?.y??layoutResult.height,Math.max(30,width-inset(d.depth)-(receiving>=0?8:0)),28]:null)
  let ghost:Frame['ghost']=null
  if(d){d.lift.to=1;d.lift.step(dt);d.ghost.target=[d.at[0]-d.offset[0]+3*d.lift.p,d.at[1]-d.offset[1]+d.lift.p,Math.max(70,width-inset(d.depth)-6*d.lift.p)];d.ghost.step(dt);const item=all.find(x=>x.id===d.id);if(item)ghost={item,rect:[...d.ghost.p],lift:d.lift.p};moving=true}
  if(closing.current){const c=closing.current,anchorIndex=anchor>=0?anchor:rows.length,top=(anchor>=0?raw[anchor].y:layoutResult.height-c.h)+(d&&d.index<=anchorIndex?PITCH:0);for(const old of c.rows){const at=top+old.at-c.top,cutBottom=Math.max(0,at+28-top-c.h),visible=Math.max(0,Math.min(1,(28-cutBottom)/(PITCH*.7)));painted.push({...old,at,lo:0,hi:cutBottom,alpha:visible*visible*(3-2*visible)})}}
  const reveal=!moving&&revealPending.current?painted.find(r=>r.item.id===revealPending.current&&!r.lo&&!r.hi)??null:null
  const nextFrame={rows:painted,height:layoutResult.height+(d?PITCH:0),zone:zonePaint,slot:slotPaint,ghost,sticky:stickyHeaders,reveal};previousPaint.current=nextFrame;setPaint(nextFrame)
  return moving
 }
 const schedule=()=>{
  if(frameId.current||!alive.current)return;last.current=0
  const tick=(time:number)=>{const dt=last.current?Math.max(1/240,Math.min(.024,(time-last.current)/1000)):1/120;last.current=time;const moving=compute(dt);frameId.current=moving?requestAnimationFrame(tick):0}
  frameId.current=requestAnimationFrame(tick)
 }
 const descendants=(id:string)=>{const all=props.current.items,set=new Set<string>();const visit=(key:string)=>{if(set.has(key))return;set.add(key);for(const x of all)if(!x.deleted&&x.parent===key)visit(x.id)};visit(id);return set}
 const start=(e:ReactPointerEvent,item:TreeItem)=>{
  if(e.button!==0||settling.current||props.current.renaming||(e.target as Element).closest('.tree-more,.tree-folder-toggle,input'))return
  const row=e.currentTarget.getBoundingClientRect(),index=baseRows.current.findIndex(x=>x.item.id===item.id),r=baseRows.current[index];if(!r)return
  drag.current={id:item.id,start:[e.clientX,e.clientY],at:[e.clientX,e.clientY],offset:[e.clientX-row.x,e.clientY-row.y],started:false,excluded:descendants(item.id),index,depth:r.depth,initialDepth:r.depth,parent:item.parent,originalDepth:r.depth,originalIndex:index,hover:'',since:0,ghost:new Spring([row.x,row.y,row.width]),lift:new Fade(520,24)}
  e.preventDefault()
 }
 const finish=async(cancel=false)=>{
  const d=drag.current,element=ref.current;if(!d||!element)return
  if(!d.started){drag.current=null;return}
  compute(0)
  ignoreClick.current=true;setTimeout(()=>{ignoreClick.current=false},0)
  const bounds=element.getBoundingClientRect(),outside=d.at[0]<bounds.left||d.at[0]>bounds.right||d.at[1]<bounds.top||d.at[1]>bounds.bottom
  cancel=cancel||outside
  const rows=baseRows.current,next=rows[d.index],before=next&&next.item.parent===d.parent?next.item.id:''
  const item=props.current.items.find(x=>x.id===d.id);if(!item){drag.current=null;schedule();return}
  const spring=d.ghost;spring.p=[spring.p[0]-bounds.left-3*d.lift.p,spring.p[1]-bounds.top+element.scrollTop-d.lift.p,spring.p[2]+6*d.lift.p];springs.current.set(d.id,spring)
  if(!cancel){
   const all=props.current.items.map(x=>({...x})),moved=all.find(x=>x.id===d.id)!,siblings=all.filter(x=>x.id!==d.id&&!x.deleted&&x.parent===d.parent).sort((a,b)=>(a.order??0)-(b.order??0)||a.id.localeCompare(b.id));const at=before?siblings.findIndex(x=>x.id===before):siblings.length
   moved.parent=d.parent;siblings.splice(Math.max(0,at),0,moved);siblings.forEach((x,i)=>x.order=i);optimistic.current=all
   if(d.parent)closed.current.delete(d.parent)
   if(item.kind==='folder'&&!closed.current.has(item.id))folds.current.set(item.id,{h:0,goal:-1,from:0,t:0,dur:0,closed:true})
   const glow=new Fade(22,9.4);glow.p=1;glows.current.set(item.id,glow);saveClosed()
  }
  drag.current=null;slot.current=null;closing.current=null;schedule()
  if(cancel)return
  settling.current=true
  try{await props.current.onMove(d.id,d.parent,before)}catch(e){props.current.onError((e as Error).message)}finally{optimistic.current=null;settling.current=false;schedule()}
 }
 useLayoutEffect(()=>{revealPending.current=p.active},[p.active])
 useLayoutEffect(()=>{
  const requested=!!p.reveal&&p.reveal.token!==lastRevealed.current,show=requested?p.reveal!.id:p.renaming?.id||p.active||p.folder;if(!show)return
  if(requested){lastRevealed.current=p.reveal!.token;closed.current.delete(p.reveal!.id);revealPending.current=p.reveal!.id}
  let item=p.items.find(x=>x.id===show);const seen=new Set<string>();while(item?.parent&&!seen.has(item.parent)){seen.add(item.parent);closed.current.delete(item.parent);item=p.items.find(x=>x.id===item!.parent)}saveClosed()
 },[p.renaming?.id,p.active,p.folder,p.reveal?.token])
 useLayoutEffect(()=>{compute(1/120);schedule()},[p.items,p.active,p.folder,p.renaming?.id,p.reveal?.token])
 useLayoutEffect(()=>{
  const element=ref.current,row=paint.reveal
  if(!element?.clientHeight||!row||row.item.id!==revealPending.current)return
  // The canvas needs its committed height before the browser can scroll to the row.
  const minTop=row.at+ROW_HEIGHT-element.clientHeight
  const maxTop=Math.max(minTop,row.at-Math.min(row.depth,2)*ROW_HEIGHT)
  element.scrollTop=Math.min(maxTop,Math.max(minTop,element.scrollTop))
  revealPending.current=''
 },[paint.reveal])
 useEffect(()=>{
  const move=(e:globalThis.PointerEvent)=>{const d=drag.current;if(!d)return;d.at=[e.clientX,e.clientY];if(!d.started&&Math.hypot(e.clientX-d.start[0],e.clientY-d.start[1])>=4){d.started=true;ignoreClick.current=true;
   if(d.excluded.size>1){const shown=previousPaint.current.rows,at=shown.findIndex(r=>r.item.id===d.id),children=shown.filter(r=>d.excluded.has(r.item.id)&&r.item.id!==d.id);if(children.length){const top=Math.min(...children.map(r=>r.at)),h=Math.max(...children.map(r=>r.at+PITCH))-top;closing.current={rows:children,after:shown.slice(at+1).find(r=>!d.excluded.has(r.item.id))?.item.id||'',top,h,from:h,t:0,dur:Math.max(.15,Math.min(.25,.13+.012*Math.min(h,ref.current?.clientHeight||h)/PITCH))*.8}}}
   (document.activeElement as HTMLElement)?.blur();if(d.excluded.size>1)for(const id of d.excluded)if(id!==d.id){const glow=glows.current.get(id);if(glow)glow.to=0}}if(d.started){e.preventDefault();schedule()}}
  const up=()=>{void finish(false)},cancel=()=>{void finish(true)},key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&drag.current?.started){e.preventDefault();e.stopPropagation();void finish(true)}}
  window.addEventListener('pointermove',move,{passive:false});window.addEventListener('pointerup',up);window.addEventListener('pointercancel',cancel);window.addEventListener('keydown',key,true);window.addEventListener('blur',cancel)
  const observer=new ResizeObserver(()=>schedule());if(ref.current)observer.observe(ref.current)
  return()=>{alive.current=false;cancelAnimationFrame(frameId.current);observer.disconnect();window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',cancel);window.removeEventListener('keydown',key,true);window.removeEventListener('blur',cancel)}
 },[])
 const toggle=(id:string)=>{closed.current.has(id)?closed.current.delete(id):closed.current.add(id);saveClosed();schedule()}
 // Wait for a second pointer click before opening a page or collapsing a sticky folder.
 const pendingClick=useRef<{button:HTMLButtonElement;timer:number;run:()=>void}|null>(null)
 const clearClick=()=>{
  if(pendingClick.current)clearTimeout(pendingClick.current.timer)
  pendingClick.current=null
 }
 useEffect(()=>{
  const nextPointer=(event:PointerEvent)=>{
   const pending=pendingClick.current
   if(!pending)return
   clearClick()
   if(!pending.button.contains(event.target as Node))pending.run()
  }
  window.addEventListener('pointerdown',nextPointer,true)
  return()=>{clearClick();window.removeEventListener('pointerdown',nextPointer,true)}
 },[])
 const nameButton=(item:TreeItem,sticky=false)=>{
  const rename=()=>{
   clearClick()
   if(!ignoreClick.current)p.onRenameChange({id:item.id,title:item.title})
  }
  return <button className={sticky?'tree-row tree-row-sticky-title':'tree-row'} aria-keyshortcuts="F2" title={title(item)}
   onClick={event=>{
    event.stopPropagation()
    if(ignoreClick.current||event.detail>1)return
    if(!sticky&&(item.id===p.active||item.id===p.folder))return
    const run=()=>sticky?toggle(item.id):props.current.onOpen(item)
    clearClick()
    if(event.detail===0){run();return}
    const timer=window.setTimeout(()=>{pendingClick.current=null;run()},250)
    pendingClick.current={button:event.currentTarget,timer,run}
   }}
   onDoubleClick={rename}
   onKeyDown={event=>{if(event.key==='F2'){event.preventDefault();rename()}}}
  ><span>{title(item)}</span></button>
 }
 return <div className="tree sidebar-tree" ref={ref} aria-label="文档树" onScroll={()=>schedule()}>
 {paint.sticky.length>0&&<div className="sidebar-tree-sticky-wrap">
  {paint.sticky.map((s,idx)=><div className={`tree-entry sidebar-sticky-row ${s.item.id===p.active||s.item.id===p.folder?'selected':''}`} key={s.item.id} data-tree-id={s.item.id} style={{top:s.top,width:s.width,zIndex:15-idx,paddingLeft:s.left}} onClick={()=>{if(!ignoreClick.current)toggle(s.item.id)}} title={`点击收起「${title(s.item)}」`}>
   <div className="sidebar-tree-icon">{s.item.icon?<span className="tree-custom-emoji" style={{fontSize:15,lineHeight:1}}>{s.item.icon}</span>:<Folder size={16}/>}<button className="tree-folder-toggle" aria-label={'收起 '+title(s.item)} aria-expanded="true" onClick={e=>{e.stopPropagation();toggle(s.item.id)}}><ChevronRight size={14} style={{transform:'rotate(90deg)'}}/></button></div>{nameButton(s.item,true)}<button className="tree-more" data-document-menu-trigger aria-label={'更多 '+title(s.item)} title="更多" onClick={e=>{e.stopPropagation();p.onMore(e,s.item.id)}}><MoreHorizontal size={16}/></button>
  </div>)}
 </div>}
 <div className="sidebar-tree-canvas" style={{height:paint.height}}>
 {paint.zone&&<div className="sidebar-receiving" style={{left:paint.zone.rect[0],top:paint.zone.rect[1],width:paint.zone.rect[2],height:paint.zone.rect[3],opacity:paint.zone.alpha}}/>}
 {paint.slot&&<div className="sidebar-drop-slot" data-drop-parent={drag.current?.parent||''} data-drop-before={baseRows.current[drag.current?.index??0]?.item.id||''} style={{left:paint.slot.rect[0],top:paint.slot.rect[1],width:paint.slot.rect[2],height:28,opacity:paint.slot.alpha}}/>}
 {paint.rows.map(r=><div className={`tree-entry sidebar-drag-row ${p.renaming?.id===r.item.id?'tree-row-renaming':r.item.id===p.active||r.item.id===p.folder?'selected':''}`} key={r.item.id} data-tree-id={r.item.id} data-tree-parent={r.item.parent} data-tree-depth={r.depth} data-drop-receiving={drag.current?.parent===r.item.id} style={{left:r.x,top:r.at,width:r.width,opacity:r.alpha,clipPath:r.lo||r.hi?`inset(${r.lo}px 0 ${r.hi}px 0)`:undefined,pointerEvents:r.alpha<.05?'none':undefined,background:r.glow>.01?`rgba(70,130,220,${r.glow*.14})`:undefined}} onPointerDown={e=>start(e,r.item)}>
 <div className="sidebar-tree-icon">
  {r.item.kind==='folder'?<>
   <Folder size={16}/>
   {p.renaming?.id!==r.item.id&&<button className="tree-folder-toggle" aria-label={(closed.current.has(r.item.id)?'展开 ':'收起 ')+title(r.item)} aria-expanded={!closed.current.has(r.item.id)} onClick={e=>{e.stopPropagation();toggle(r.item.id)}}><ChevronRight size={14} style={{transform:closed.current.has(r.item.id)?'rotate(0deg)':'rotate(90deg)'}}/></button>}
  </>:r.item.icon?<span className="tree-custom-emoji" style={{fontSize:15,lineHeight:1}}>{r.item.icon}</span>:<FileText size={15}/>}
 </div>
 {p.renaming?.id===r.item.id?
  <InlineTreeName kind={r.item.kind} value={p.renaming.title}
   onChange={title=>p.onRenameChange({id:r.item.id,title})}
   onCommit={name=>p.onRename(r.item.id,name)} onCancel={()=>p.onRenameChange(null)} onError={p.onError}/>
  :<>
   {nameButton(r.item)}
   <button className="tree-more" data-document-menu-trigger aria-label={'更多 '+title(r.item)} title="更多" onClick={e=>p.onMore(e,r.item.id)}><MoreHorizontal size={16}/></button>
  </>}
 </div>)}
 </div>{!p.items.some(x=>!x.deleted)&&<p className="tree-empty">你的第一篇文档，<br/>从这里开始。</p>}
 {paint.ghost&&createPortal(<div className="sidebar-row-ghost" aria-hidden="true" style={{left:paint.ghost.rect[0],top:paint.ghost.rect[1],width:paint.ghost.rect[2],boxShadow:`0 ${4+6*paint.ghost.lift}px ${12+12*paint.ghost.lift}px rgb(0 0 0 / .16)`}}>{paint.ghost.item.kind==='folder'?<Folder size={16}/>:<FileText size={15}/>}<span>{title(paint.ghost.item)}</span></div>,document.body)}
 </div>
}

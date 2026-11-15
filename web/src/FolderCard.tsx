import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import type { Extensions } from '@tiptap/core'
import { MoreHorizontal, Plus } from 'lucide-react'
import { DocumentPreview, PaperSketch, homeTitle, type HomeItem } from './DocumentPreview'
import { Fade, Spring, folderPose, backPath, glassPath } from './homeMotion'
export type Arrival={folder:string;item:HomeItem;rect:number[];token:number}
export function FolderCard({item,all,width,height,extensions,over,batch,arrival,onOpen,onNew,onMore,onArrivalDone}:{item:HomeItem;all:HomeItem[];width:number;height:number;extensions:Extensions;over:boolean;batch:boolean;arrival:Arrival|null;onOpen:()=>void;onNew:()=>void;onMore:(event:MouseEvent<HTMLButtonElement>)=>void;onArrivalDone:()=>void}){
 const [hot,setHot]=useState(false),[frame,setFrame]=useState(0),[arrivalRect,setArrivalRect]=useState<number[]|null>(null)
 const fx=useRef({open:new Fade(260,21),mouth:new Fade(300,23),papers:[new Fade(320,21),new Fade(230,18),new Fade(170,15.5)],dip:new Fade(520,15),arrival:null as Spring|null})
 const state=useRef({hot:false,over:false});state.current={hot:hot&&!batch,over:over&&!batch}
 const animation=useRef(0),last=useRef(0),alive=useRef(true),geometry=useRef({width,height});geometry.current={width,height}
 const done=useRef(onArrivalDone);done.current=onArrivalDone
 const uid=useId().replaceAll(':',''),f=fx.current,pose=folderPose(width,height,f.open.p,f.mouth.p,f.dip.p,f.papers.map(x=>x.p))
 const run=()=>{
  if(animation.current||!alive.current)return
  last.current=performance.now()
  const tick=(time:number)=>{
   const dt=Math.min((time-last.current)/1000,.032)||1/120;last.current=time
   const f=fx.current,{hot,over}=state.current;f.open.to=hot||over?1:0;f.mouth.to=over?1:0
   const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.motion==='low'&&!over&&!f.arrival
   let moving=false
   for(const s of [f.open,f.mouth,f.dip,...f.papers]){if(f.papers.includes(s))s.to=f.open.to+.35*f.mouth.to;if(reduced){s.p=s.to;s.v=0}else moving=s.step(dt)||moving}
   if(f.arrival){const {width:w,height:h}=geometry.current;const p=folderPose(w,h,f.open.p,f.mouth.p,f.dip.p,f.papers.map(x=>x.p)).papers[0];f.arrival.target=[p.x,p.y,p.w,p.h];const active=f.arrival.step(dt);setArrivalRect([...f.arrival.p]);moving=active||moving;if(!active){f.arrival=null;setArrivalRect(null);done.current()}}
   setFrame(n=>n+1);animation.current=moving?requestAnimationFrame(tick):0
  };animation.current=requestAnimationFrame(tick)
 }
 useEffect(()=>{run()},[hot,over,batch])
 useEffect(()=>{if(arrival?.folder===item.id){fx.current.arrival=new Spring(arrival.rect);fx.current.dip.v+=5.5;setArrivalRect(arrival.rect);run()}},[arrival?.token])
 useEffect(()=>()=>{alive.current=false;cancelAnimationFrame(animation.current)},[])
 const descendants:HomeItem[]=[];const seen=new Set<string>();const collect=(id:string,depth=0)=>{if(depth>32||seen.has(id))return;seen.add(id);for(const x of all.filter(v=>!v.deleted&&v.parent===id)){if(x.kind==='folder')collect(x.id,depth+1);else descendants.push(x)}};collect(item.id)
 descendants.sort((a,b)=>b.updated.localeCompare(a.updated));const lead=arrival?.folder===item.id?arrival.item:undefined
 const papers=(lead?[lead,...descendants.filter(x=>x.id!==lead.id)]:descendants).slice(0,3)
 const count=all.filter(x=>!x.deleted&&x.parent===item.id).length+(lead&&!all.some(x=>x.id===lead.id&&x.parent===item.id)?1:0)
 const reveal=Math.max(0,Math.min(1,f.open.p-f.mouth.p))
 const face=glassPath(width,height+pose.lift,pose.yl,pose.yr,pose.inset)
 return <div className={`native-folder ${batch?'batch-disabled':''}`} data-folder-id={item.id} data-open={f.open.p.toFixed(3)} data-frame={frame} role="button" tabIndex={batch?-1:0} aria-label={homeTitle(item)} onPointerEnter={()=>setHot(true)} onPointerLeave={()=>setHot(false)} onPointerDown={e=>{if(e.button===0&&!(e.target as Element).closest('button')){f.dip.v+=2.2;run()}}} onClick={()=>!batch&&onOpen()} onKeyDown={e=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();onOpen()}}}>
 <svg className="folder-back" width={width} height={height} aria-hidden="true"><defs><linearGradient id={'back-'+uid} x1="0" y1="0" x2="0" y2="1"><stop className="folder-back-top" offset="0"/><stop className="folder-back-bottom" offset="1"/></linearGradient></defs><path d={backPath(width,height,pose.lift)} fill={`url(#back-${uid})`}/></svg>
 {papers.map((paper,i)=>{let p=pose.papers[i];if(i===0&&arrivalRect&&lead)p={...p,x:arrivalRect[0],y:arrivalRect[1],w:arrivalRect[2],h:arrivalRect[3],rot:0};return <div key={paper.id} className="folder-paper" data-paper-index={i} style={{left:p.x,top:p.y,width:p.w,height:p.h,transform:`rotate(${p.rot}deg)`,zIndex:4-i}}>{i===0?<DocumentPreview item={paper} extensions={extensions} pad={12}/>:<PaperSketch seed={paper.id}/>}</div>})}
 <svg className="folder-front" width={width} height={height} aria-hidden="true"><defs><linearGradient id={'front-'+uid} x1="0" y1="0" x2="0" y2="1"><stop className="folder-face-top" offset="0"/><stop className="folder-face-bottom" offset=".42"/></linearGradient><linearGradient id={'tint-'+uid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--folder-tint)" stopOpacity=".012"/><stop offset="1" stopColor="var(--folder-tint)" stopOpacity=".035"/></linearGradient></defs><path className="folder-front-shadow" d={face} fill={`url(#front-${uid})`}/><path d={face} fill={`url(#tint-${uid})`} stroke="var(--folder-edge)" strokeWidth="1"/><path d={face.split(' L '+width+' ')[0]} fill="none" stroke="var(--folder-lit)" strokeWidth="1.5"/></svg>
 <div className="folder-label" style={{bottom:14-pose.lift}}><div><strong>{homeTitle(item)}</strong><span>{count} 项</span></div><div className="folder-card-actions" style={{opacity:reveal,pointerEvents:reveal>.1?'auto':'none',transform:`scale(${.7+.3*reveal})`}}><button aria-label={'在 '+homeTitle(item)+' 新建文档'} title="新建文档" onClick={e=>{e.stopPropagation();onNew()}}><Plus size={15}/></button><button aria-label={'更多 '+homeTitle(item)} data-document-menu-trigger title="更多" onClick={e=>{e.stopPropagation();onMore(e)}}><MoreHorizontal size={15}/></button></div></div>
 </div>
}

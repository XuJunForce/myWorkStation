import {createElement,memo,type ReactElement} from 'react'
import {center, drawingBox, handlePoint, handles, indexItems, port, route, visibleItems, type Guide, type Index} from './geometry'
import {graphic,inkModes,layers,mindBranch,shapeGraphic,type Graphic,type Ink} from './drawing'
import {isContainer,sides,type Box,type Item,type Point,type Shape} from './model'

export type View=Point&{z:number}
export type Size={w:number;h:number}
export const screen=(v:View,p:Point)=>({x:v.x+p.x*v.z,y:v.y+p.y*v.z})
export const world=(v:View,p:Point)=>({x:(p.x-v.x)/v.z,y:(p.y-v.y)/v.z})
export const zoomAt=(v:View,z:number,p:Point):View=>({x:p.x-(p.x-v.x)*z/v.z,y:p.y-(p.y-v.y)*z/v.z,z})
export function fitView(b:Box,size:Size,limit=1.5){
  const z=Math.min(limit,Math.max(.02,Math.min(Math.max(80,size.w-184)/b.w,Math.max(80,size.h-198)/b.h)))
  return {z,x:size.w/2+Math.min(22,size.w*.03)-center(b).x*z,y:size.h/2-center(b).y*z}
}
export function draw(mark:Graphic,i=0):ReactElement{
  return createElement(mark.tag,{...mark.attrs,key:i},Array.isArray(mark.children)?mark.children.map(draw):mark.children)
}
export function ShapeIcon({kind,size=23}:{kind:Shape;size?:number}){
  const w=['triangle','inverted','star','plus','pentagon','octagon','heart'].includes(kind)?24:30
  return <svg width={size} height={size} viewBox="-2 -2 34 32" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <g transform={'translate('+(30-w)/2+' 2)'}>{draw(shapeGraphic(kind,w,24))}</g>
  </svg>
}
const ObjectLayer=memo(function ObjectLayer({n,map,interactive,editing,ink}:{n:Item;map:Index;interactive:boolean;editing?:string;ink?:Ink}){
  return <g data-node={interactive?n.id:undefined} data-kind={interactive?n.kind:undefined} data-locked={n.locked||undefined} data-frame-tag={n.frameTag||undefined}>
    {draw(graphic(n,map,interactive,editing,ink))}
  </g>
},(a,b)=>a.n===b.n&&a.ink===b.ink&&a.editing===b.editing&&a.interactive===b.interactive&&(a.n.kind!=='line'||a.map===b.map))
export type TextEdit={id:string;row?:number;col?:number;fresh?:boolean;typing?:boolean}
export const Art=memo(function Art({items,map,interactive=false,edit,ink=inkModes(items)}:{items:Item[];map:Index;interactive?:boolean;edit?:TextEdit;ink?:Map<string,Ink>}){
  const all=layers(items),first=all.findIndex(n=>!isContainer(n))
  const item=(n:Item)=><ObjectLayer key={n.id} n={n} map={map} interactive={interactive} ink={ink.get(n.id)}
    editing={edit?.id===n.id?edit.row!==undefined?edit.row+','+edit.col:'':undefined}/>
  const branches=items.map(n=>{
    const path=mindBranch(n,map)
    return path?<g key={n.id}>{draw(path)}</g>:null
  })
  return <>{all.slice(0,first<0?all.length:first).map(item)}{branches}{first>=0&&all.slice(first).map(item)}</>
})
export const Thumbnail=memo(function Thumbnail({items,background='none',pad=18,natural=false}:{items:Item[];background?:string;pad?:number;natural?:boolean}){
  const visible=visibleItems(items),map=indexItems(visible),b=drawingBox(visible,pad)
  return <svg style={natural?{maxWidth:b.w,maxHeight:b.h}:undefined}
    viewBox={[b.x,b.y,b.w,b.h].join(' ')} aria-hidden="true" width="100%" height="100%">
    {background!=='none'&&<rect x={b.x} y={b.y} width={b.w} height={b.h} fill={background}/>}
    <Art items={visible} map={map} ink={inkModes(visible,background)}/>
  </svg>
})
export function Outline({b,z,angle=0,accent=false}:{b:Box;z:number;angle?:number;accent?:boolean}){
  return <rect x={b.x-2/z} y={b.y-2/z} width={b.w+4/z} height={b.h+4/z} fill="none" pointerEvents="none"
    stroke={accent?'#f3a717':'var(--wb-selection)'} strokeWidth={accent?2:1.4} vectorEffect="non-scaling-stroke"
    transform={angle?'rotate('+angle+' '+center(b).x+' '+center(b).y+')':undefined}/>
}
export function Ports({item,z,active=false}:{item:Item;z:number;active?:boolean}){
  return <g className="wb-ports">{sides.map(side=>{
    const pt=port(item,side,active?0:17/z)
    return <g key={side} data-port={side} data-owner={item.id} className="wb-port" transform={'translate('+pt.x+' '+pt.y+') scale('+1/z+')'}>
      <circle r="10" fill="transparent"/>
      <circle className="wb-port-dot" r={active?4:5} fill="#99bbff" stroke="#fff" strokeWidth="1.3" pointerEvents="none"/>
    </g>
  })}</g>
}
export function Selection({b,z,item,map,canSpin,locked,showSize,moving,guide}:{b:Box;z:number;item?:Item;map:Index;canSpin:boolean;locked:boolean;showSize:boolean;moving:boolean;guide:Guide[]}){
  const c=center(b)
  if(item?.kind==='line'){
    const {d,a,b:end,label}=route(item,map)
    return <g>
      <path d={d} fill="none" stroke="var(--wb-selection)" strokeWidth={item.weight*z+5} opacity=".21" pointerEvents="none" vectorEffect="non-scaling-stroke"/>
      {!locked&&[a,end,label].map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={(i===2?4:5)/z} className="wb-end"
        fill={i===2?'#c3d8ff':'#fff'} stroke="#3370ff" strokeWidth={1.5/z} data-end={['from','to','bend'][i]}/>)}
    </g>
  }
  return <>
    {guide.map(s=><line key={s.axis} x1={s.axis==='x'?s.value:s.lo} x2={s.axis==='x'?s.value:s.hi}
      y1={s.axis==='y'?s.value:s.lo} y2={s.axis==='y'?s.value:s.hi} stroke="#e85089" strokeWidth={1/z} pointerEvents="none"/>)}
    <g transform={item?.angle?'rotate('+item.angle+' '+c.x+' '+c.y+')':undefined}>
      <Outline b={b} z={z}/>
      {!locked&&!moving&&handles.map(h=>{
        if(h.length===1&&Math.min(b.w,b.h)*z<34)return null
        const p=handlePoint(b,h)
        return <g key={h} className={h.length===1?'wb-side-handle':undefined} data-handle={h} style={{cursor:h+'-resize'}} transform={'translate('+p.x+' '+p.y+') scale('+1/z+')'}>
          <rect x="-7" y="-7" width="14" height="14" fill="transparent"/>
          <rect x="-4" y="-4" width="8" height="8" rx="1.1" fill="var(--wb-panel)" stroke="var(--wb-selection)" strokeWidth="1.2" pointerEvents="none"/>
        </g>
      })}
      {!locked&&!moving&&canSpin&&<g data-handle="rotate" transform={'translate('+(b.x-16/z)+' '+(b.y+b.h+16/z)+') scale('+1/z+')'} style={{cursor:'grab'}}>
        <circle r="11" fill="transparent"/>
        <path d="M6 5Q-6 6-6-6m-3.5 4 3.5-4 3.5 4M2 1l4 4-4 3.5" fill="none" stroke="var(--wb-selection)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
      </g>}
      {showSize&&<g transform={'translate('+c.x+' '+(b.y+b.h+37/z)+') scale('+1/z+')'} pointerEvents="none">
        <rect fill="#3370ff" rx="5" x="-43" y="-10" width="86" height="20"/>
        <text fontSize="11" textAnchor="middle" fill="white" y="4">{Math.round(b.w)} × {Math.round(b.h)}</text>
      </g>}
    </g>
  </>
}

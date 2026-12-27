import {clamp,make,type Box,type Item,type Endpoint,type Point,type Side} from './model'
import {center,indexItems,expandSelection,translate} from './geometry'

// A single row of labels denotes vertical lanes. A single column denotes horizontal lanes.
export const verticalLanes=(n:Item)=>n.cells?.length===1
export function swimlane(vertical=false,labels=['泳道 1','泳道 2','泳道 3']){
  return make('swimlane',0,0,vertical
    ?{cells:[labels],w:labels.length*220,h:470}
    :{cells:labels.map(t=>[t]),h:labels.length*120})
}
export function laneHeader(n:Item,index:number):Box{
  const {x,y,w,h}=n
  if(verticalLanes(n)){
    const width=w/n.cells![0].length
    return {x:x+width*index,y,w:width,h:Math.min(52,h*.28)}
  }
  const height=h/n.cells!.length
  return {x,y:y+height*index,w:Math.min(112,w*.105),h:height}
}
export function changeLaneCount(n:Item,delta:number){
  const cells=n.cells!.flat()
  const count=clamp(cells.length+delta,2,24)
  const ratio=count/cells.length
  if(count<cells.length)cells.pop()
  else if(count>cells.length)cells.push('泳道 '+count)
  return verticalLanes(n)?{...n,cells:[cells],w:n.w*ratio}:{...n,cells:cells.map(t=>[t]),h:n.h*ratio}
}
const transpose:Record<Side,Side>={top:'left',left:'top',right:'bottom',bottom:'right'}
export function turnLanes(items:Item[],lane:Item){
  const labels=lane.cells!.flat(),wasVertical=verticalLanes(lane)
  const next={...lane,cells:wasVertical?labels.map(t=>[t]):[labels],
    w:wasVertical?Math.max(700,lane.h):Math.max(220*labels.length,lane.h),
    h:wasVertical?120*labels.length:Math.max(470,lane.w)}
  const group=expandSelection(items,[lane.id],true)
  const index=indexItems(items)
  const point=(p:Point)=>({x:lane.x+(p.y-lane.y)*next.w/lane.h,y:lane.y+(p.x-lane.x)*next.h/lane.w})
  const endpoint=(p:Endpoint)=>p.target&&p.side?{...p,...point(p),side:transpose[p.side]}:point(p)
  return items.map(n=>{
    if(n.id===lane.id)return next
    if(!group.has(n.id)||n.locked)return n
    if(n.kind==='line'){
      return {...n,from:endpoint(n.from!),to:endpoint(n.to!),bend:n.bend&&point(n.bend)}
    }
    const c=center(n),pos=point(c)
    return translate(n,{x:pos.x-c.x,y:pos.y-c.y},group,index)
  })
}

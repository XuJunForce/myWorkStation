import {sourceBlockIndex,type SourceBlock,type DropPlace} from './blockMovement'
export type BlockRect={left:number;right:number;top:number;bottom:number}
export type BlockDrop={target:number;place:DropPlace;line:BlockRect;hints:number;nest:boolean;area:BlockRect|null}
const flat=(b:SourceBlock)=>!b.folded&&b.children.length>0&&['paragraph','heading','bulletList','orderedList','taskList'].includes(b.kind)
const nestable=(b:SourceBlock)=>!b.folded&&(['bulletList','orderedList','taskList'].includes(b.kind)||['paragraph','heading'].includes(b.kind)&&b.children.length>0)
const union=(a:BlockRect,b:BlockRect):BlockRect=>({left:Math.min(a.left,b.left),right:Math.max(a.right,b.right),top:Math.min(a.top,b.top),bottom:Math.max(a.bottom,b.bottom)})
export function sourceBlockSpan(b:SourceBlock,bounds:Map<number,BlockRect>):BlockRect|null{let own=bounds.get(b.id)||null;if(flat(b))for(const child of b.children){const r=sourceBlockSpan(child,bounds);if(r)own=own?union(own,r):r}return own}
// Port of Quiet.md drag.rs::Walk. Horizontal movement chooses nesting/outdenting,
// rather than making every point near a block mean the same vertical reorder.
export function findSourceBlockDrop(blocks:SourceBlock[],bounds:Map<number,BlockRect>,ids:number[],x:number,y:number,viewport:BlockRect):BlockDrop|null{
 if(x<viewport.left||x>viewport.right||y<viewport.top||y>viewport.bottom)return null;const selected=new Set(ids)
 type Hit={target:SourceBlock;place:DropPlace;right?:number}
 const before=(vis:{block:SourceBlock;span:BlockRect}[],index:number,right?:number):Hit|null=>{const b=vis[index].block,prev=vis[index-1]?.block;if(prev&&!flat(prev)){if(selected.has(prev.id))return selected.has(b.id)?null:{target:b,place:'before',right};const left=bounds.get(prev.id)?.left;if(left===undefined)return null;return {target:prev,place:nestable(prev)&&x-left>36?'child':'after',right}}return selected.has(b.id)?null:{target:b,place:'before',right}}
 const walk=(list:SourceBlock[],right?:number):Hit|null=>{const vis=list.flatMap(block=>{const span=sourceBlockSpan(block,bounds);return span?[{block,span}]:[]});if(!vis.length)return null;let index=vis.findIndex(v=>v.span.bottom>=y);if(index<0)index=vis.length-1;const {block:b,span}=vis[index],own=bounds.get(b.id);if(!own)return null;const dragged=selected.has(b.id);if(dragged&&y>=span.top)return null;const inside=y>=own.top&&y<=own.bottom
  if(b.kind==='columns'&&inside){const cols=b.children.filter(c=>bounds.has(c.id));cols.sort((a,b)=>{const distance=(id:number)=>{const r=bounds.get(id)!;return Math.max(r.left-x,x-r.right,0)};return distance(a.id)-distance(b.id)});const col=cols[0];return col?walk(col.children,bounds.get(col.id)!.right):null}
  if(['blockquote','callout'].includes(b.kind)&&inside){const first=b.children[0]&&sourceBlockSpan(b.children[0],bounds),last=b.children.at(-1)&&sourceBlockSpan(b.children.at(-1)!,bounds);if(first&&last&&y>=first.top&&y<=last.bottom)return walk(b.children,own.right-(b.kind==='callout'?16:0));return y<(own.top+own.bottom)/2?before(vis,index,right):{target:b,place:'after',right}}
  if(flat(b)&&y>own.bottom){const hit=walk(b.children,right);if(!hit)return null;const last=b.children.at(-1),r=bounds.get(hit.target.id);return hit.place==='after'&&last?.id===hit.target.id&&r&&x<r.left-5?{target:b,place:'after',right}:hit}
  if(y<(own.top+own.bottom)/2)return before(vis,index,right);if(dragged)return null;return {target:b,place:flat(b)||nestable(b)&&x-own.left>36?'child':'after',right}
 }
 const hit=walk(blocks);if(!hit)return null;const own=bounds.get(hit.target.id)!,span=sourceBlockSpan(hit.target,bounds)!;const index=sourceBlockIndex(blocks),entry=index.find(x=>x.block.id===hit.target.id)!,chain=hit.place==='child'?[...entry.chain,hit.target]:entry.chain;let hints=hit.place==='child'?1:0
 if(hit.place==='after'){let current=entry;while(current.parent&&flat(current.parent)&&current.parent.children.at(-1)?.id===current.block.id){hints++;current=index.find(x=>x.block.id===current.parent!.id)!}}
 const top=hit.place==='before'?own.top:hit.place==='after'?span.bottom:own.bottom,area=chain.at(-1);return {target:hit.target.id,place:hit.place,line:{left:own.left,right:Math.max(hit.right??own.right,own.left+50),top,bottom:top+2},hints,nest:hit.place==='child',area:area&&!['column','callout','columns'].includes(area.kind)?sourceBlockSpan(area,bounds):null}
}

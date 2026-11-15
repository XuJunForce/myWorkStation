import {Fragment,type Node as PMNode} from '@tiptap/pm/model'
export type DropPlace='before'|'after'|'child'
// Lists are presentation wrappers in ProseMirror; each list item is one source block.
// Positions identify blocks only in this immutable snapshot, never in persisted JSON.
export type SourceBlock={id:number;node:PMNode;original:PMNode;head:number;end:number;kind:string;children:SourceBlock[];folded?:boolean;list?:{node:PMNode;group:number;item:PMNode}}
const listKinds=['bulletList','orderedList','taskList'],textKinds=['paragraph','heading'],containers=['blockquote','callout','column']
export function readSourceBlocks(doc:PMNode):SourceBlock[]{
 const list=(parent:PMNode,start:number,skip=0):SourceBlock[]=>{const out:SourceBlock[]=[];let offset=0;parent.forEach((node,_offset,index)=>{const pos=start+offset;offset+=node.nodeSize;if(index<skip)return
  if(listKinds.includes(node.type.name)){node.forEach((item,rel)=>{const id=pos+1+rel;out.push({id,node:item.firstChild!,original:item,head:id+1,end:id+item.nodeSize,kind:node.type.name,children:list(item,id+1,1),list:{node,group:pos,item}})})}
  else if(node.type.name==='sourceNest')out.push({id:pos,node:node.firstChild!,original:node,head:pos+1,end:pos+node.nodeSize,kind:node.firstChild!.type.name,children:list(node,pos+1,1)})
  else out.push({id:pos,node,original:node,head:pos,end:pos+node.nodeSize,kind:node.type.name,children:containers.includes(node.type.name)||node.type.name==='columns'?list(node,pos+1):[]})
 });return out};const result=list(doc,0);for(const {block,chain} of sourceBlockIndex(result))block.folded=!chain.some(x=>x.kind==='callout')&&!!(block.list?.item||block.node).attrs.folded;return result
}
export function sourceVisibility(blocks:SourceBlock[]){const visible=new Set<number>(),hiddenBy=new Map<number,number[]>();const walk=(list:SourceBlock[],ancestors:number[])=>{const headings:{level:number;id:number}[]=[];for(const b of list){if(b.kind==='heading'){while(headings.length&&headings.at(-1)!.level>=b.node.attrs.level)headings.pop()}const hidden=[...ancestors,...headings.map(x=>x.id)];hiddenBy.set(b.id,hidden);if(!hidden.length)visible.add(b.id);walk(b.children,[...hidden,...(b.folded?[b.id]:[])]);if(b.kind==='heading'&&b.folded)headings.push({level:b.node.attrs.level,id:b.id})}};walk(blocks,[]);return {visible,hiddenBy}}
export function sourceBlockIndex(blocks:SourceBlock[],visible=false){const out:{block:SourceBlock;parent:SourceBlock|null;chain:SourceBlock[]}[]=[],shown=visible?sourceVisibility(blocks).visible:null;const walk=(list:SourceBlock[],chain:SourceBlock[])=>{for(const block of list){if(shown&&!shown.has(block.id))continue;out.push({block,parent:chain.at(-1)||null,chain});walk(block.children,[...chain,block])}};walk(blocks,[]);return out}
export function sourceSelectionIds(blocks:SourceBlock[],anchor:number,head:number){const shown=sourceBlockIndex(blocks,true).filter(x=>x.block.kind!=='column'),all=sourceBlockIndex(blocks).filter(x=>x.block.kind!=='column'),a=shown.findIndex(x=>x.block.id===anchor),h=shown.findIndex(x=>x.block.id===head);if(a<0||h<0)return [];const first=shown[Math.min(a,h)],last=shown[Math.max(a,h)],start=all.findIndex(x=>x.block.id===first.block.id);let end=all.findIndex(x=>x.block.id===last.block.id);const next=shown[Math.max(a,h)+1],limit=next?all.findIndex(x=>x.block.id===next.block.id):all.length;while(end+1<limit&&last.chain.every((b,i)=>all[end+1].chain[i]?.id===b.id))end++;return topmostBlockIds(blocks,all.slice(start,end+1).map(x=>x.block.id))}
export function sourceFoldEnd(blocks:SourceBlock[],id:number){const entry=sourceBlockIndex(blocks).find(x=>x.block.id===id);if(!entry)return id;const b=entry.block;if(b.kind!=='heading'||!b.folded)return b.end;const siblings=entry.parent?.children||blocks,index=siblings.findIndex(x=>x.id===id);let end=b.end;for(const next of siblings.slice(index+1)){if(next.kind==='heading'&&next.node.attrs.level<=b.node.attrs.level)break;end=next.list?next.list.group+next.list.node.nodeSize:next.end}return end}
export function sourceVisibleFragment(doc:PMNode,ids:number[]){const blocks=readSourceBlocks(doc),chosen=new Set(topmostBlockIds(blocks,ids)),shown=sourceVisibility(blocks).visible,items=sourceBlockIndex(blocks).filter(x=>chosen.has(x.block.id)).map(x=>x.block),filter=(list:SourceBlock[]):SourceBlock[]=>list.filter(b=>shown.has(b.id)).map(b=>({...b,children:filter(b.children)}));return serializeBlocks(doc,filter(items)).doc.content}
export function topmostBlockIds(blocks:SourceBlock[],ids:number[]){const set=new Set(ids);return sourceBlockIndex(blocks).filter(x=>set.has(x.block.id)&&!x.chain.some(a=>set.has(a.id))).map(x=>x.block.id)}
export function canBlockParent(block:SourceBlock){return textKinds.includes(block.kind)||listKinds.includes(block.kind)||containers.includes(block.kind)}
export function serializeBlocks(doc:PMNode,blocks:SourceBlock[]){
 const emitted=new Map<PMNode,number>(),schema=doc.type.schema
 const one=(b:SourceBlock):PMNode=>{let node:PMNode;const kids=write(b.children)
  if(b.list){node=b.list.item.type.create(b.list.item.attrs,[b.node,...kids],b.list.item.marks)}
  else if(textKinds.includes(b.kind)){node=kids.length?schema.nodes.sourceNest.create(b.original.type.name==='sourceNest'?b.original.attrs:null,[b.node,...kids]):b.node.type.create(b.node.attrs,b.node.content,b.node.marks)}
  else if(containers.includes(b.kind)||b.kind==='columns')node=b.node.type.create(b.node.attrs,kids.length?kids:[schema.nodes.paragraph.create()],b.node.marks)
  else node=b.node.type.create(b.node.attrs,b.node.content,b.node.marks)
  emitted.set(node,b.id);return node
 }
 const write=(list:SourceBlock[]):PMNode[]=>{const out:PMNode[]=[];let pending:{source:SourceBlock['list'];items:PMNode[]}|null=null;const flush=()=>{if(pending){out.push(pending.source!.node.type.create(pending.source!.node.attrs,pending.items,pending.source!.node.marks));pending=null}}
  for(const block of list){const node=one(block);if(block.list){if(pending&&pending.source!.group===block.list.group)pending.items.push(node);else{flush();pending={source:block.list,items:[node]}}}else{flush();out.push(node)}}flush();return out
 }
 const nodes=write(blocks),result=doc.copy(Fragment.fromArray(nodes.length?nodes:[schema.nodes.paragraph.create()])),positions=new Map<number,number>();result.descendants((node,pos)=>{const key=emitted.get(node);if(key!==undefined)positions.set(key,pos)});return {doc:result,positions}
}
export function selectedBlockFragment(doc:PMNode,ids:number[]){const blocks=readSourceBlocks(doc),chosen=new Set(topmostBlockIds(blocks,ids)),items=sourceBlockIndex(blocks).filter(x=>chosen.has(x.block.id)).map(x=>x.block);return items.length?serializeBlocks(doc,items).doc.content:Fragment.empty}
export function moveSourceBlocks(doc:PMNode,ids:number[],target:number,place:DropPlace){
 const blocks=readSourceBlocks(doc),index=sourceBlockIndex(blocks),keys=topmostBlockIds(blocks,ids),set=new Set(keys),destination=index.find(x=>x.block.id===target);if(!keys.length||ids.some(id=>!index.some(x=>x.block.id===id))||!destination||set.has(target)||destination.chain.some(x=>set.has(x.id)))return null
 if(place==='child'&&!canBlockParent(destination.block))return null
 const chain=place==='child'?[...destination.chain,destination.block]:destination.chain;if(chain.length+1>16)return null
 const quote=chain.some(x=>x.kind==='blockquote'),callout=chain.some(x=>x.kind==='callout'),moved=index.filter(x=>set.has(x.block.id)).map(x=>x.block)
 if(moved.some(b=>b.kind==='column'||b.kind==='columns'&&chain.length>0||b.kind==='blockquote'&&quote||['callout','table'].includes(b.kind)&&(quote||callout)))return null
 const remove=(list:SourceBlock[]):SourceBlock[]=>list.filter(b=>!set.has(b.id)).map(b=>({...b,children:remove(b.children)})),remaining=remove(blocks)
 const find=(list:SourceBlock[]):{list:SourceBlock[];index:number}|null=>{for(let i=0;i<list.length;i++){if(list[i].id===target)return {list,index:i};const child=find(list[i].children);if(child)return child}return null},at=find(remaining);if(!at)return null
 if(place==='child')at.list[at.index].children.unshift(...moved);else at.list.splice(at.index+(place==='after'?1:0),0,...moved)
 try{const result=serializeBlocks(doc,remaining);result.doc.check();if(result.doc.eq(doc))return null;return {...result,moved:keys.map(key=>result.positions.get(key)!).filter(pos=>pos!==undefined)}}catch{return null}
}
export function replaceSourceBlocks(doc:PMNode,ids:number[],nodes:PMNode[]=[]){
 const blocks=readSourceBlocks(doc),keys=topmostBlockIds(blocks,ids),set=new Set(keys);if(!keys.length)return null
 let serial=-1;const groups=new Map<number,number>();const replacement=readSourceBlocks(doc.type.create(doc.attrs,nodes));for(const {block} of sourceBlockIndex(replacement)){block.id=serial--;if(block.list){const old=block.list.group;if(!groups.has(old))groups.set(old,serial--);block.list={...block.list,group:groups.get(old)!}}}
 let inserted=false;const remove=(list:SourceBlock[]):SourceBlock[]=>{const out:SourceBlock[]=[];for(const b of list){if(set.has(b.id)){if(!inserted){out.push(...replacement);inserted=true}}else out.push({...b,children:remove(b.children)})}return out}
 try{const result=serializeBlocks(doc,remove(blocks));result.doc.check();return {...result,inserted:replacement.length?result.positions.get(replacement[0].id):undefined}}catch{return null}
}
export function nestSourceBlocks(doc:PMNode,ids:number[],out=false){const blocks=readSourceBlocks(doc),index=sourceBlockIndex(blocks),keys=topmostBlockIds(blocks,ids),set=new Set(keys),entries=index.filter(x=>set.has(x.block.id));if(!entries.length||entries.some(x=>x.parent?.id!==entries[0].parent?.id))return null;const parent=entries[0].parent,siblings=parent?.children||blocks,first=siblings.findIndex(x=>x.id===keys[0]);if(!out){const prev=siblings[first-1];if(!prev||!textKinds.includes(prev.kind)&&!listKinds.includes(prev.kind))return null;return moveSourceBlocks(doc,keys,prev.id,'child')}
 if(!parent||!textKinds.includes(parent.kind)&&!listKinds.includes(parent.kind))return null;const last=siblings.findIndex(x=>x.id===keys.at(-1)),moved=siblings.filter(b=>set.has(b.id)),following=siblings.slice(last+1);parent.children=siblings.slice(0,last+1).filter(b=>!set.has(b.id));const end=moved.at(-1)!;if(textKinds.includes(end.kind)||listKinds.includes(end.kind))end.children.push(...following);else moved.push(...following)
 const container=index.find(x=>x.block.id===parent.id)!.parent?.children||blocks,at=container.findIndex(x=>x.id===parent.id);container.splice(at+1,0,...moved);try{const result=serializeBlocks(doc,blocks);result.doc.check();if(result.doc.eq(doc))return null;return {...result,moved:keys.map(key=>result.positions.get(key)!).filter(pos=>pos!==undefined)}}catch{return null}
}

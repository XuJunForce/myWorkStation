import type {Node as PMNode} from '@tiptap/pm/model'
import {readSourceBlocks,sourceBlockIndex,topmostBlockIds,serializeBlocks,type SourceBlock} from './blockMovement'
import {newCalloutAttrs} from './calloutStyle'
const lists=['bulletList','orderedList','taskList'],texts=['paragraph','heading',...lists,'codeBlock'],containers=['blockquote','callout']
// Core::turn_into / wrap_blocks / turn_one (Quiet.md, MIT).
export function turnSourceBlocks(doc:PMNode,ids:number[],kind:string,codeLanguage='Plain Text'){
 const blocks=readSourceBlocks(doc),keys=topmostBlockIds(blocks,ids),chosen=new Set(keys),schema=doc.type.schema,foldUpdates:Record<string,boolean>={};let serial=-1
 if(!chosen.size||!['paragraph','h1','h2','h3','h4','h5',...lists,'codeBlock',...containers].includes(kind))return null
 const wrapper=(children:SourceBlock[]):SourceBlock=>{const node=schema.nodes[kind].create(kind==='callout'?newCalloutAttrs():null);return {id:serial--,node,original:node,head:-1,end:-1,kind,children}}
 const walk=(siblings:SourceBlock[],parent?:SourceBlock):SourceBlock[]=>{
  if(containers.includes(kind)){const out:SourceBlock[]=[];let run:SourceBlock[]=[];const flush=()=>{if(run.length){out.push(wrapper(run));run=[]}};for(const b of siblings){const pick=chosen.has(b.id)&&parent?.kind!==kind&&!(kind==='blockquote'&&['blockquote','table'].includes(b.kind));if(pick)run.push(b);else{flush();b.children=walk(b.children,b);out.push(b)}}flush();return out}
  const out:SourceBlock[]=[];for(const b of siblings){b.children=walk(b.children,b);if(!chosen.has(b.id)||!texts.includes(b.kind)){out.push(b);continue}
   const previous=b.kind,owner=b.list?.item||b.node,folded=(previous==='heading')===/^h[1-5]$/.test(kind)?!!owner.attrs.folded:false,attrs={...b.node.attrs,blockUid:owner.attrs.blockUid,folded},content=b.node.content,marks=b.node.marks
   if(owner.attrs.blockUid)foldUpdates[owner.attrs.blockUid]=folded
   if(lists.includes(kind)){const node=schema.nodes.paragraph.create({...attrs,blockUid:null,folded:false},content,marks),item=schema.nodes[kind==='taskList'?'taskItem':'listItem'].create({...b.list?.item.attrs,blockUid:attrs.blockUid,folded,checked:previous==='taskList'?owner.attrs.checked:false},node),same=previous===kind,adjacent=out.at(-1)?.list,group=same?b.list!.group:adjacent?.node.type.name===kind?adjacent.group:serial--,list=same?b.list!.node:adjacent?.node.type.name===kind?adjacent.node:schema.nodes[kind].create();b.node=node;b.kind=kind;b.list={item,node:list,group}}
   else{const type=kind.startsWith('h')?'heading':kind;b.node=schema.nodes[type].create({...attrs,...(type==='heading'?{level:Number(kind[1])}:type==='codeBlock'?{language:codeLanguage,caption:null,wrap:false}:{})},type==='codeBlock'?(b.node.content.size?schema.text(b.node.textBetween(0,b.node.content.size,'\n',node=>node.type.name==='equation'?node.attrs.latex:'\n')):null):content,type==='codeBlock'?undefined:marks);b.kind=type;b.list=undefined}
   b.folded=folded;out.push(b);if(kind==='codeBlock'){out.push(...b.children);b.children=[]}
  }return out
 }
 try{const result=serializeBlocks(doc,walk(blocks));result.doc.check();if(result.doc.eq(doc))return null;return {...result,foldUpdates,changed:keys.map(id=>result.positions.get(id)).filter((id):id is number=>id!==undefined)}}catch{return null}
}
// Core::lift_out_of_container: a middle child splits its quote/callout in two.
export function unwrapSourceBlocks(doc:PMNode,ids:number[]){
 const blocks=readSourceBlocks(doc),chosen=new Set(topmostBlockIds(blocks,ids));let serial=-1
 const walk=(siblings:SourceBlock[]):SourceBlock[]=>{const out:SourceBlock[]=[];for(const b of siblings){b.children=walk(b.children);if(!containers.includes(b.kind)||!b.children.some(c=>chosen.has(c.id))){out.push(b);continue}let run:SourceBlock[]=[],first=true;const flush=()=>{if(run.length){out.push({...b,id:first?b.id:serial--,children:run});first=false;run=[]}};for(const child of b.children){if(chosen.has(child.id)){flush();out.push(child)}else run.push(child)}flush()}return out}
 try{const result=serializeBlocks(doc,walk(blocks));result.doc.check();if(result.doc.eq(doc))return null;return {...result,foldUpdates:{} as Record<string,boolean>,changed:[...chosen].map(id=>result.positions.get(id)).filter((id):id is number=>id!==undefined)}}catch{return null}
}
export function conversionActive(doc:PMNode,id:number,kind:string){const entry=sourceBlockIndex(readSourceBlocks(doc)).find(x=>x.block.id===id);if(!entry)return false;const matches=(b:SourceBlock)=>kind.startsWith('h')?b.kind==='heading'&&b.node.attrs.level===Number(kind[1]):b.kind===kind;return entry.block.kind==='callout'&&kind!=='callout'?entry.block.children.length>0&&entry.block.children.every(matches):matches(entry.block)}

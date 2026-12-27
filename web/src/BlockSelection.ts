import {isDocumentSelectAll,isMacLineMovement} from './documentKeys'
import {Extension} from '@tiptap/core'
import {Fragment,Slice,type Node as PMNode} from '@tiptap/pm/model'
import {Selection,SelectionRange,TextSelection,Plugin,PluginKey,type Transaction,type SelectionBookmark,type EditorState} from '@tiptap/pm/state'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import type {Mappable} from '@tiptap/pm/transform'
import {closeHistory} from '@tiptap/pm/history'
import {sourceCanFold,toggleSourceFold} from './SourceFolding'
import {readSourceBlocks,sourceBlockIndex,sourceVisibility,topmostBlockIds,sourceSelectionIds,selectedBlockFragment,replaceSourceBlocks,nestSourceBlocks} from './blockMovement'
export class BlockSelection extends Selection{
 readonly anchorBlock:number;readonly headBlock:number;readonly ids:number[];readonly boxHits:number[]|undefined;visible=false
 constructor(doc:PMNode,anchor:number,head:number,boxHits?:readonly number[]){
  const blocks=readSourceBlocks(doc),index=sourceBlockIndex(blocks),visibility=sourceVisibility(blocks)
  const shown=visibility.visible,targets=boxHits&&new Set(boxHits)
  const hits=targets&&index.filter(({block})=>block.kind!=='column'&&shown.has(block.id)&&targets.has(block.id)).map(({block})=>block.id)
  if(hits){
   if(!hits.length)throw new RangeError('Empty box selection')
   if(!hits.includes(anchor))anchor=hits[0]
   if(!hits.includes(head))head=hits.at(-1)!
  }else if(!shown.has(anchor)||!shown.has(head))throw new RangeError('Block selection outside document')
  const ids=hits?topmostBlockIds(blocks,[...hits,...index.filter(({block})=>block.kind!=='column'&&!shown.has(block.id)&&visibility.hiddenBy.get(block.id)?.some(id=>targets!.has(id))).map(({block})=>block.id)]):sourceSelectionIds(blocks,anchor,head)
  const picked=new Set(ids),selected=index.filter(({block})=>picked.has(block.id)).map(({block})=>block)
  if(!selected.length)throw new RangeError('Empty block selection')
  const from=doc.resolve(selected[0].id),to=doc.resolve(selected.at(-1)!.end)
  const ranges=hits?selected.map(block=>new SelectionRange(doc.resolve(block.id),doc.resolve(block.end))):[new SelectionRange(from,to)]
  super(anchor<=head?from:to,anchor<=head?to:from,ranges)
  this.anchorBlock=anchor;this.headBlock=head;this.ids=ids;this.boxHits=hits
 }
 map(doc:PMNode,mapping:Mappable):Selection{return this.getBookmark().map(mapping).resolve(doc)}
 content(){return new Slice(selectedBlockFragment(this.$from.doc,this.ids),0,0)}
 eq(other:Selection){return other instanceof BlockSelection&&other.anchorBlock===this.anchorBlock&&other.headBlock===this.headBlock&&(!this.boxHits&&!other.boxHits||!!this.boxHits&&!!other.boxHits&&this.boxHits.length===other.boxHits.length&&this.boxHits.every((id,i)=>id===other.boxHits![i]))}
 toJSON(){return {type:'sourceBlock',anchorBlock:this.anchorBlock,headBlock:this.headBlock,...(this.boxHits&&{boxHits:this.boxHits})}}
 getBookmark(){return new BlockBookmark(this.anchorBlock,this.headBlock,this.boxHits)}
 static fromJSON(doc:PMNode,json:{anchorBlock:number;headBlock:number;boxHits?:number[]}){return new BlockSelection(doc,json.anchorBlock,json.headBlock,json.boxHits)}
 replace(tr:Transaction,content=Slice.empty){const nodes:PMNode[]=[];content.content.forEach(node=>nodes.push(node.isInline?tr.doc.type.schema.nodes.paragraph.create(null,node):node));const result=replaceSourceBlocks(tr.doc,this.ids,nodes);if(!result)return;tr.replaceWith(0,tr.doc.content.size,result.doc.content);const at=result.inserted??Math.min(this.from,tr.doc.content.size);tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size,at+(nodes.length?1:0)))))}
 replaceWith(tr:Transaction,node:PMNode){this.replace(tr,new Slice(Fragment.from(node),0,0))}
}
class BlockBookmark implements SelectionBookmark{
 constructor(readonly anchor:number,readonly head:number,readonly boxHits?:number[]){}
 map(mapping:Mappable){return new BlockBookmark(mapping.map(this.anchor,1),mapping.map(this.head,1),this.boxHits?.map(id=>mapping.map(id,1)))}
 resolve(doc:PMNode):Selection{try{return new BlockSelection(doc,this.anchor,this.head,this.boxHits)}catch{return TextSelection.near(doc.resolve(Math.max(0,Math.min(doc.content.size,this.head))))}}
}
// The source's intermediate stop inside a table is the cell's blocks, not
// a rectangle of table cells. Keep that content range without selecting the
// surrounding table structure, so typing/deleting leaves the cell in place.
export class CellContentSelection extends Selection{
 visible=false
 constructor(doc:PMNode,readonly cell:number){const node=doc.nodeAt(cell);if(!node||!['tableCell','tableHeader'].includes(node.type.name))throw new RangeError('Selection outside table cell');super(doc.resolve(cell+1),doc.resolve(cell+node.nodeSize-1))}
 eq(other:Selection){return other instanceof CellContentSelection&&other.cell===this.cell}
 map(doc:PMNode,mapping:Mappable):Selection{try{return new CellContentSelection(doc,mapping.map(this.cell,1))}catch{return TextSelection.near(doc.resolve(Math.min(doc.content.size,mapping.map(this.from,1))))}}
 content(){return new Slice(this.$from.doc.nodeAt(this.cell)!.content,0,0)}
 toJSON(){return {type:'sourceCellContent',cell:this.cell}}
 static fromJSON(doc:PMNode,json:{cell:number}){return new CellContentSelection(doc,json.cell)}
 getBookmark():SelectionBookmark{return cellBookmark(this.cell)}
}
function cellBookmark(cell:number):SelectionBookmark{return {map(mapping){return cellBookmark(mapping.map(cell,1))},resolve(doc){try{return new CellContentSelection(doc,cell)}catch{return TextSelection.near(doc.resolve(Math.min(doc.content.size,cell)))}}}}
Selection.jsonID('sourceCellContent',CellContentSelection)

// core.rs::select_all / stop_chain: text -> cell / table / callout -> root.
// Quotes, lists, nested paragraphs and columns are transparent stops.
export function sourceSelectAll(state:EditorState):Selection{
 const {doc,selection:sel}=state,blocks=readSourceBlocks(doc),index=sourceBlockIndex(blocks),same=(a:number[],b:number[])=>a.length===b.length&&a.every((id,i)=>id===b[i]);
 if(sel instanceof TextSelection&&sel.$from.sameParent(sel.$to)&&sel.$from.parent.isTextblock){const start=sel.$from.start(),end=sel.$from.end();if(end>start&&(sel.from!==start||sel.to!==end))return TextSelection.create(doc,start,end)}
 const textPositions:number[]=[];if(!(sel instanceof BlockSelection)&&!(sel instanceof CellContentSelection))doc.nodesBetween(sel.from,sel.to,(node,pos)=>{if(node.isTextblock||node.isAtom&&node.isBlock)textPositions.push(pos)})
 const current=sel instanceof BlockSelection?sel.ids:sel instanceof CellContentSelection?readSourceBlocks(doc.copy(doc.nodeAt(sel.cell)!.content)).map(b=>b.id+sel.cell+1):textPositions.map(pos=>index.find(x=>x.block.head===pos)?.block.id??pos)
 for(let d=sel.$from.depth;d>0;d--){const node=sel.$from.node(d),pos=sel.$from.before(d);if(sel.to>sel.$from.end(d))continue
  if(['tableCell','tableHeader'].includes(node.type.name)){
   const offset=pos+1,local=readSourceBlocks(doc.copy(node.content)),localIndex=sourceBlockIndex(local),ids=local.map(b=>b.id+offset),within=sel instanceof CellContentSelection?current:textPositions.map(p=>(localIndex.find(x=>x.block.head===p-offset)?.block.id??p-offset)+offset)
   if(!same(ids,[...new Set(within)]))return new CellContentSelection(doc,pos)
  }else if(['table','callout'].includes(node.type.name)&&!same([pos],current)){
   return new BlockSelection(doc,pos,pos)
  }
 }
 if(!same(blocks.map(b=>b.id),current)){const shown=sourceBlockIndex(blocks,true).filter(x=>x.block.kind!=='column');if(shown.length)return new BlockSelection(doc,shown[0].block.id,shown.at(-1)!.block.id)}
 return sel
}
Selection.jsonID('sourceBlock',BlockSelection)
export const blockDecorationKey=new PluginKey<{dragging:number[];flash:number[];preview:number[]|null}>('sourceBlockDecorations')
export const SourceBlockSelection=Extension.create({name:'sourceBlockSelection',priority:1100,addProseMirrorPlugins(){const editor=this.editor;return [new Plugin({key:blockDecorationKey,state:{init:()=>({dragging:[],flash:[],preview:null}),apply(tr,previous){const meta=tr.getMeta(blockDecorationKey);if(meta)return {...previous,...meta};if(!tr.docChanged)return tr.selectionSet&&previous.preview!==null?{...previous,preview:null}:previous;return {dragging:previous.dragging.map(p=>tr.mapping.map(p)).filter(p=>!!tr.doc.nodeAt(p)),flash:previous.flash.map(p=>tr.mapping.map(p)).filter(p=>!!tr.doc.nodeAt(p)),preview:null}}},props:{
 decorations:state=>{const interaction=blockDecorationKey.getState(state)!,selection=state.selection;const selected=interaction.preview??(selection instanceof BlockSelection?selection.ids:selection instanceof CellContentSelection?readSourceBlocks(state.doc.copy(state.doc.nodeAt(selection.cell)!.content)).map(b=>b.id+selection.cell+1):[]);const groups:[number[],string][]=[[selected,'source-block-selected'],[interaction.dragging,'source-block-dimmed'],[interaction.flash,'source-block-flash']];return DecorationSet.create(state.doc,groups.flatMap(([ids,name])=>ids.filter(pos=>!!state.doc.nodeAt(pos)).map(pos=>Decoration.node(pos,pos+state.doc.nodeAt(pos)!.nodeSize,{class:name}))))},
 attributes:state=>({'data-source-selection':blockDecorationKey.getState(state)?.preview!=null||state.selection instanceof BlockSelection||state.selection instanceof CellContentSelection?'blocks':'text'}),
 handleDOMEvents:{keydown(view,event){
  if((event.target as HTMLElement).closest('input,textarea,select'))return false
  // Let the browser move by visual line, bypassing Tiptap's textblock shortcuts.
  if(isMacLineMovement(event))return true
  if(!event.isComposing&&isDocumentSelectAll(event)){
   view.dispatch(view.state.tr.setSelection(sourceSelectAll(view.state)).setMeta('addToHistory',false));
   event.preventDefault();
   return true;
  }
  if(event.isComposing)return false
  if(event.key==='Escape'&&view.state.selection instanceof BlockSelection){
   view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.selection.$from)).setMeta('addToHistory',false));event.preventDefault();return true
  }
  return false
 },mousedown(view,event){const sel=view.state.selection;if(!(sel instanceof BlockSelection)&&!(sel instanceof CellContentSelection)||event.button!==0)return false;const point=view.posAtCoords({left:event.clientX,top:event.clientY});if(!point)return false;if(event.shiftKey&&sel instanceof BlockSelection){const hit=sourceBlockIndex(readSourceBlocks(view.state.doc)).filter(x=>x.block.kind!=='column'&&point.pos>x.block.id&&point.pos<x.block.end).at(-1);if(hit){view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc,sel.anchorBlock,hit.block.id)));event.preventDefault();return true}}view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(point.pos))));return false}},
 handleKeyDown(view,event){if(!editor.isEditable||event.isComposing)return false;let sel=view.state.selection;if(!(sel instanceof BlockSelection)&&!(event.shiftKey&&!event.metaKey&&!event.ctrlKey&&!event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)))return false;if(sel instanceof TextSelection){const native=view.dom.ownerDocument.getSelection();if(native?.anchorNode&&native.focusNode&&view.dom.contains(native.anchorNode)&&view.dom.contains(native.focusNode)){try{const anchor=view.posAtDOM(native.anchorNode,native.anchorOffset),head=view.posAtDOM(native.focusNode,native.focusOffset);sel=TextSelection.create(view.state.doc,anchor,head)}catch{}}}const order=sourceBlockIndex(readSourceBlocks(view.state.doc),true).filter(x=>x.block.kind!=='column').map(x=>x.block)
  if(sel instanceof BlockSelection){
   if(['Backspace','Delete'].includes(event.key)){const tr=closeHistory(view.state.tr);sel.replace(tr);view.dispatch(tr.scrollIntoView());event.preventDefault();return true}
   if(event.key==='Tab'){const result=nestSourceBlocks(view.state.doc,sel.ids,event.shiftKey);if(result){const tr=closeHistory(view.state.tr).replaceWith(0,view.state.doc.content.size,result.doc.content);tr.setSelection(new BlockSelection(tr.doc,result.moved[0],result.moved.at(-1)!));view.dispatch(tr.scrollIntoView())}event.preventDefault();return true}
   const isKeyA=event.key.toLowerCase()==='a'||event.code==='KeyA';if(isKeyA&&(event.metaKey||event.ctrlKey)&&!event.shiftKey&&!event.altKey){if(order.length)view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc,order[0].id,order.at(-1)!.id)));event.preventDefault();return true}
   if(['ArrowLeft','ArrowRight'].includes(event.key)&&!event.metaKey&&!event.ctrlKey&&!event.altKey){const entries=sourceBlockIndex(readSourceBlocks(view.state.doc)),entry=entries.find(x=>x.block.id===sel.headBlock);if(entry){const b=entry.block;if(event.key==='ArrowRight'){if(b.folded)toggleSourceFold(editor,b.id);else{const child=b.children.find(c=>c.kind!=='column')||b.children[0]?.children[0];if(child)view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc,child.id,child.id)))}}else if(!b.folded&&sourceCanFold(b,entry.chain)){toggleSourceFold(editor,b.id);view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc,b.id,b.id)))}else{const parent=entry.parent?.kind==='column'?entry.chain.at(-2):entry.parent;if(parent)view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc,parent.id,parent.id)))}}event.preventDefault();return true}
   if(['ArrowUp','ArrowDown'].includes(event.key)&&!event.metaKey&&!event.ctrlKey&&!event.altKey){const down=event.key==='ArrowDown',edge=event.shiftKey?sel.headBlock:down?sel.ids.at(-1)!:sel.ids[0],at=order.findIndex(x=>x.id===edge),next=down?(event.shiftKey?order[at+1]:order.slice(at+1).find(x=>x.id>=order[at].end)):order[at-1];if(next)view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc,event.shiftKey?sel.anchorBlock:next.id,next.id)).scrollIntoView());else if(down&&!event.shiftKey){const last=view.state.doc.lastChild!,tr=closeHistory(view.state.tr),end=view.state.doc.content.size;if(last.type.name==='paragraph'&&!last.content.size)tr.setSelection(TextSelection.create(tr.doc,end-1));else{tr.insert(end,view.state.schema.nodes.paragraph.create());tr.setSelection(TextSelection.create(tr.doc,end+1))}view.dispatch(tr.scrollIntoView())}event.preventDefault();return true}
  }else if(sel instanceof TextSelection&&event.shiftKey&&!event.metaKey&&!event.ctrlKey&&!event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)){
   for(let d=1;d<=sel.$head.depth;d++)if(sel.$head.node(d).type.name==='table')return false;const down=event.key==='ArrowDown',atEdge=sel.$head.parentOffset===(down?sel.$head.parent.content.size:0);if(!atEdge)return false;const current=order.filter(x=>sel.head>x.id&&sel.head<x.end).at(-1);if(!current)return false;const at=order.indexOf(current),next=order[at+(down?1:-1)];if(next){view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc,current.id,next.id)));event.preventDefault();return true}
  }
  return false
 },
 }})]},})

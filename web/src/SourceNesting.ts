import {Node,mergeAttributes,type Editor} from '@tiptap/core'
import {Fragment,type Node as PMNode} from '@tiptap/pm/model'
import {TextSelection,NodeSelection,type Transaction} from '@tiptap/pm/state'
import {closeHistory} from '@tiptap/pm/history'
import {readSourceBlocks,sourceSelectionIds,nestSourceBlocks} from './blockMovement'

// A source text/heading owns block children. Keep that structure in the model,
// rather than representing Tab with a cosmetic margin on independent paragraphs.
export const SourceNest=Node.create({
 name:'sourceNest',group:'block',content:'(paragraph|heading) block+',defining:true,
 addGlobalAttributes(){return [{types:['paragraph','heading','blockquote'],attributes:{
  blockAlign:{default:null,parseHTML:el=>['left','center','right'].includes(el.style.textAlign)?el.style.textAlign:null,renderHTML:attrs=>attrs.blockAlign?{style:`text-align:${attrs.blockAlign}`}:{}} ,
  blockColor:{default:null,parseHTML:el=>el.getAttribute('data-block-color'),renderHTML:attrs=>/^(gray|red|orange|yellow|green|blue|purple)$/.test(attrs.blockColor)?{'data-block-color':attrs.blockColor,style:`color:var(--color-${attrs.blockColor})`}:{}},
  blockBg:{default:null,parseHTML:el=>el.getAttribute('data-block-bg'),renderHTML:attrs=>/^(?:(?:light-|medium-)?(?:gray|red|orange|yellow|green|blue|purple))$/.test(attrs.blockBg)?{'data-block-bg':attrs.blockBg,style:`background-color:var(--background-${['red','orange','yellow','green','blue','purple'].includes(attrs.blockBg)?'medium-':''}${attrs.blockBg})`}:{}},
 }}]},
 parseHTML:()=>[{tag:'div[data-type="nested"]'}],
 addKeyboardShortcuts(){const nest=(out=false)=>{const {$from}=this.editor.state.selection;if(!$from.depth||this.editor.isActive('table')||this.editor.isActive('listItem')||this.editor.isActive('taskItem'))return false;return changeBlockNesting(this.editor,logicalBlockPosition(this.editor.state.doc,$from.before($from.depth)),out)};return {Tab:()=>nest(), 'Shift-Tab':()=>nest(true)}},
 renderHTML:({HTMLAttributes})=>['div',mergeAttributes(HTMLAttributes,{'data-type':'nested',class:'source-nested-block'}),0],
})
type Change={from:number;to:number;nodes:PMNode[];selected:number}
const textParent=(node:PMNode)=>['paragraph','heading','sourceNest'].includes(node.type.name)
const listParent=(node:PMNode)=>['bulletList','orderedList','taskList'].includes(node.type.name)
const children=(node:PMNode)=>Array.from({length:node.childCount},(_,i)=>node.child(i))
const withChildren=(node:PMNode,kids:PMNode[],doc:PMNode)=>node.type.name==='sourceNest'?node.copy(node.content.append(Fragment.fromArray(kids))):doc.type.schema.nodes.sourceNest.create(null,[node,...kids])
const shrink=(node:PMNode,kids:PMNode[])=>kids.length===1&&node.type.name==='sourceNest'?kids[0]:node.copy(Fragment.fromArray(kids))
function validChange(doc:PMNode,change:Change):Change|null{const $at=doc.resolve(change.from),parent=$at.parent,index=$at.index(),last=doc.resolve(change.to).index();return parent.canReplace(index,last,Fragment.fromArray(change.nodes))?change:null}
export function indentBlockChange(doc:PMNode,pos:number):Change|null{
 const node=doc.nodeAt(pos);if(!node||node.type.name==='column')return null;const $at=doc.resolve(pos),index=$at.index();if(index===0)return null
 let depth=0;for(let d=1;d<=$at.depth;d++)if(['sourceNest','listItem','taskItem'].includes($at.node(d).type.name))depth++;if(depth>=16)return null
 const prev=$at.parent.child(index-1);if(!textParent(prev)&&!listParent(prev))return null
 // A sourceNest's first node is its own text, not a preceding sibling block.
 if($at.parent.type.name==='sourceNest'&&index===1)return null
 const from=pos-prev.nodeSize;let parent:PMNode,childPos:number
 if(listParent(prev)){const items=children(prev),last=items.pop()!;items.push(last.copy(last.content.append(Fragment.from(node))));parent=prev.copy(Fragment.fromArray(items));childPos=from+1+prev.content.size-1}
 else{parent=withChildren(prev,[node],doc);childPos=from+1+(prev.type.name==='sourceNest'?prev.content.size:prev.nodeSize)}
 return validChange(doc,{from,to:pos+node.nodeSize,nodes:[parent],selected:childPos})
}
export function outdentBlockChange(doc:PMNode,pos:number):Change|null{
 const node=doc.nodeAt(pos),$at=doc.resolve(pos);if(!node||$at.depth===0||$at.index()===0)return null
 if(['listItem','taskItem'].includes($at.parent.type.name)&&$at.depth>=2){
  const item=$at.parent,list=$at.node($at.depth-1),all=children(item),index=$at.index(),following=all.slice(index+1),remaining=item.copy(Fragment.fromArray(all.slice(0,index))),items=children(list),itemIndex=$at.index($at.depth-1),prefix=list.copy(Fragment.fromArray([...items.slice(0,itemIndex),remaining])),tail=items.slice(itemIndex+1),lifted=textParent(node)&&following.length?[withChildren(node,following,doc)]:[node,...following],from=$at.before($at.depth-1)
  return validChange(doc,{from,to:from+list.nodeSize,nodes:[prefix,...lifted,...(tail.length?[list.copy(Fragment.fromArray(tail))]:[])],selected:from+prefix.nodeSize})
 }
 if($at.parent.type.name!=='sourceNest')return null
 const parent=$at.parent,index=$at.index(),all=children(parent),remaining=shrink(parent,all.slice(0,index)),following=all.slice(index+1),lifted=textParent(node)&&following.length?[withChildren(node,following,doc)]:[node,...following],from=$at.before($at.depth)
 return validChange(doc,{from,to:from+parent.nodeSize,nodes:[remaining,...lifted],selected:from+remaining.nodeSize})
}
export function logicalBlockPosition(doc:PMNode,pos:number){const $at=doc.resolve(pos);if($at.depth&&$at.index()===0&&['sourceNest','listItem','taskItem'].includes($at.parent.type.name))return $at.before($at.depth);return pos}
export function selectBlockTransaction(tr:Transaction,pos:number){const node=tr.doc.nodeAt(pos);if(!node)return tr;let target=pos;while(['sourceNest','listItem','taskItem','blockquote','callout'].includes(tr.doc.nodeAt(target)?.type.name||''))target++;const at=tr.doc.nodeAt(target);return tr.setSelection(at?.isTextblock?TextSelection.create(tr.doc,target+1):NodeSelection.create(tr.doc,pos))}
export function canChangeBlockNesting(editor:Editor,pos:number,out=false){const ids=sourceSelectionIds(readSourceBlocks(editor.state.doc),pos,pos);if(ids.length>1)return !!nestSourceBlocks(editor.state.doc,ids,out);const node=editor.state.doc.nodeAt(pos);if(node&&['listItem','taskItem'].includes(node.type.name)){const chain=editor.can().chain().setTextSelection(pos+2);return (out?chain.liftListItem(node.type.name):chain.sinkListItem(node.type.name)).run()}return !!(out?outdentBlockChange:indentBlockChange)(editor.state.doc,pos)}
export function changeBlockNesting(editor:Editor,pos:number,out=false){if(!editor.isEditable)return false;const ids=sourceSelectionIds(readSourceBlocks(editor.state.doc),pos,pos);if(ids.length>1){const result=nestSourceBlocks(editor.state.doc,ids,out);if(!result)return false;const tr=closeHistory(editor.state.tr).replaceWith(0,editor.state.doc.content.size,result.doc.content);selectBlockTransaction(tr,result.moved[0]);editor.view.dispatch(tr.scrollIntoView());editor.view.focus();return true}const node=editor.state.doc.nodeAt(pos);if(node&&['listItem','taskItem'].includes(node.type.name)){const chain=editor.chain().command(({tr})=>{closeHistory(tr);return true}).setTextSelection(pos+2);const changed=(out?chain.liftListItem(node.type.name):chain.sinkListItem(node.type.name)).run();if(changed)editor.view.focus();return changed}const change=(out?outdentBlockChange:indentBlockChange)(editor.state.doc,pos);if(!change)return false;const tr=closeHistory(editor.state.tr).replaceWith(change.from,change.to,change.nodes);selectBlockTransaction(tr,change.selected);editor.view.dispatch(tr.scrollIntoView());editor.view.focus();return true}

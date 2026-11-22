import type {Editor} from '@tiptap/core'
import {TextSelection,NodeSelection,Selection} from '@tiptap/pm/state'
import {closeHistory} from '@tiptap/pm/history'
import {BlockSelection} from './BlockSelection'
import {readSourceBlocks,sourceBlockIndex,topmostBlockIds} from './blockMovement'
import {turnSourceBlocks,unwrapSourceBlocks,conversionActive} from './blockConversion'
import {foldMutation} from './SourceFolding'
import {lastCodeLanguage} from './codePreferences'
// Shared source transformation for toolbar and rebound keyboard commands.
export function convertSourceSelection(editor:Editor,kind:string,toggle=true){
 if(!editor.isEditable)return false;let sel=editor.state.selection;if(sel instanceof TextSelection&&editor.view.hasFocus()){const native=editor.view.dom.ownerDocument.getSelection();if(native?.anchorNode&&native.focusNode&&editor.view.dom.contains(native.anchorNode)&&editor.view.dom.contains(native.focusNode)){try{sel=TextSelection.create(editor.state.doc,editor.view.posAtDOM(native.anchorNode,native.anchorOffset),editor.view.posAtDOM(native.focusNode,native.focusOffset))}catch{}}}
 if('$anchorCell' in sel)return false;for(const point of [sel.$from,sel.$to])for(let d=1;d<=point.depth;d++)if(point.node(d).type.name==='table')return false
 const blocks=readSourceBlocks(editor.state.doc),index=sourceBlockIndex(blocks),ids=sel instanceof BlockSelection?sel.ids:sel instanceof NodeSelection?index.filter(x=>x.block.id===sel.from).map(x=>x.block.id):topmostBlockIds(blocks,index.filter(({block:b})=>b.node.isTextblock&&sel.to>=b.head+1&&sel.from<=b.head+1+b.node.content.size).map(x=>x.block.id));if(!ids.length)return false
 const quoted=kind==='blockquote'&&ids.every(id=>index.find(x=>x.block.id===id)?.parent?.kind==='blockquote'),same=ids.every(id=>conversionActive(editor.state.doc,id,kind)),result=toggle&&quoted?unwrapSourceBlocks(editor.state.doc,ids):turnSourceBlocks(editor.state.doc,ids,toggle&&same?'paragraph':kind,lastCodeLanguage(editor));if(!result)return true
 const tr=closeHistory(editor.state.tr).replaceWith(0,editor.state.doc.content.size,result.doc.content),next=sourceBlockIndex(readSourceBlocks(tr.doc))
 const mapPoint=(pos:number)=>{const old=index.filter(({block:b})=>pos>=b.head+1&&pos<=b.head+1+b.node.content.size).at(-1),mapped=old&&result.positions.get(old.block.id),entry=next.find(x=>x.block.id===mapped);return entry?entry.block.head+1+Math.min(pos-old!.block.head-1,entry.block.node.content.size):Math.min(tr.doc.content.size,pos)}
 if(sel instanceof BlockSelection){const a=result.positions.get(sel.anchorBlock),h=result.positions.get(sel.headBlock);try{tr.setSelection(new BlockSelection(tr.doc,a!,h!,sel.boxHits?.flatMap(id=>{const at=result.positions.get(id);return at===undefined?[]:[at]})))}catch{tr.setSelection(Selection.near(tr.doc.resolve(Math.min(tr.doc.content.size,a??0))))}}
 else if(sel instanceof NodeSelection){const at=result.positions.get(sel.from);if(at!==undefined)tr.setSelection(NodeSelection.create(tr.doc,at))}
 else if(sel instanceof TextSelection)tr.setSelection(TextSelection.create(tr.doc,mapPoint(sel.anchor),mapPoint(sel.head)))
 const updates:Record<string,boolean>={...result.foldUpdates};tr.doc.descendants(node=>{if(node.attrs.blockUid)updates[node.attrs.blockUid]=!!node.attrs.folded});editor.view.dispatch(tr.setMeta(foldMutation,{updates,explicit:true}).scrollIntoView());editor.view.focus();return true
}

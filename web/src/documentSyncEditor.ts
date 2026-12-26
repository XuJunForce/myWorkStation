import type {Editor,JSONContent} from '@tiptap/react'
import {foldMutation} from './SourceFolding'

// Dispatch the changed range as a remote transaction so selections and local
// undo history can map through it. Loading a different document still resets
// history through the editor's normal setContent path.
export function applyDocumentContent(editor:Editor,content:JSONContent){
 const {state}=editor
 const next=state.schema.nodeFromJSON(content)
 const start=state.doc.content.findDiffStart(next.content)
 if(start===null)return
 const end=state.doc.content.findDiffEnd(next.content)!
 const overlap=Math.max(0,start-Math.min(end.a,end.b))
 let transaction=state.tr.replace(start,end.a+overlap,next.slice(start,end.b+overlap))
 if(!transaction.doc.eq(next))transaction=state.tr.replaceWith(0,state.doc.content.size,next.content)
 const updates:Record<string,boolean>={}
 next.descendants(node=>{if(node.attrs.blockUid)updates[node.attrs.blockUid]=!!node.attrs.folded})
 editor.view.dispatch(transaction.setMeta('addToHistory',false).setMeta(foldMutation,{updates,explicit:true}))
}

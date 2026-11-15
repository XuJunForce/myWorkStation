import {Extension,isTextSelection,resolveFocusPosition,isAndroid,isiOS,isSafari} from '@tiptap/core'
import {Plugin,TextSelection,NodeSelection} from '@tiptap/pm/state'
import type {EditorView} from '@tiptap/pm/view'
// Tiptap's MIT focus command defers React focus to the next animation frame.
// Cancel that request if the user has meanwhile chosen a title, search or caption field.
export const SourceFocus=Extension.create<Record<string,never>,{epoch:number;frames:Set<number>}>({
 name:'sourceFocus',priority:0,
 addStorage(){return {epoch:0,frames:new Set()}},
 addCommands(){return {focus:(position=null,options={})=>({editor,view,tr,dispatch})=>{
  try{if(position===false||view.hasFocus()&&position===null)return true}catch{return false}
  if(dispatch){
   if(position!==null||isTextSelection(editor.state.selection)){const selection=resolveFocusPosition(tr.doc,position)||editor.state.selection,same=editor.state.selection.eq(selection);if(!same)tr.setSelection(selection);if(same&&tr.storedMarks)tr.setStoredMarks(tr.storedMarks)}
   const token=++this.storage.epoch
   if(isiOS()||isAndroid())view.dom.focus();else if(isSafari())view.dom.focus({preventScroll:true})
   const frame=requestAnimationFrame(()=>{this.storage.frames.delete(frame);if(!editor.isDestroyed&&this.storage.epoch===token){view.focus();if(options.scrollIntoView!==false)editor.commands.scrollIntoView()}});this.storage.frames.add(frame)
  }
  return true
 }}},
 addProseMirrorPlugins(){const storage=this.storage;return [new Plugin({view(view){const doc=view.dom.ownerDocument,focus=(event:FocusEvent)=>{const target=event.target as HTMLElement;if(!view.dom.contains(target)||target.matches('input,textarea,select,button,[contenteditable=false]'))storage.epoch++};doc.addEventListener('focusin',focus);return {destroy(){doc.removeEventListener('focusin',focus);for(const frame of storage.frames)cancelAnimationFrame(frame);storage.frames.clear()}}}})]},
})

// Native caret navigation can precede Chrome's selectionchange event. Resolve
// it before the next editing command, retaining explicit block/node selections.
export function syncSourceNativeSelection(view:EditorView){const selection=view.state.selection,native=view.dom.ownerDocument.getSelection();if(!view.hasFocus()||selection instanceof NodeSelection||!selection.visible||!native?.anchorNode||!native.focusNode||!view.dom.contains(native.anchorNode)||!view.dom.contains(native.focusNode)||!(selection instanceof TextSelection)&&!native.isCollapsed)return;try{const anchor=view.posAtDOM(native.anchorNode,native.anchorOffset),head=view.posAtDOM(native.focusNode,native.focusOffset),next=TextSelection.between(view.state.doc.resolve(anchor),view.state.doc.resolve(head));if(!next.eq(selection))view.dispatch(view.state.tr.setSelection(next).setMeta('addToHistory',false))}catch{}}

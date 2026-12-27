import type {Editor} from '@tiptap/core'
import {TextSelection} from '@tiptap/pm/state'
import type {Suggestion} from './documentSuggestions'

// Map the same point between the original document and the proposed version.
// Positions of unchanged text are exact, even with insertions above the caret.
export function projectPosition(pos:number,changes:Suggestion[],toDraft:boolean){
 let offset=0
 for(const c of changes){
  const start=toDraft?c.before:c.after,end=toDraft?c.after:c.before
  if(pos<start.from)break
  if(pos<start.to)return Math.min(end.to,end.from+pos-start.from)
  offset=end.to-start.to
 }
 return pos+offset
}

type Viewport={position:number;offset:number}
function paneFor(editor:Editor){
 return editor.view.dom.closest<HTMLElement>('.document-scroll,.writing-review-scroll')
}

// The panes can have different widths and header heights. Save a visible
// text block (including paragraphs inside tall tables), not a scroll fraction.
export function captureViewport(editor:Editor):Viewport|undefined{
 if(editor.isDestroyed)return
 const pane=paneFor(editor)
 if(!pane)return
 if(!pane.scrollTop)return {position:0,offset:0}
 const top=pane.getBoundingClientRect().top
 for(const node of editor.view.dom.querySelectorAll('h1,h2,h3,h4,h5,h6,p,pre,figure')){
  const r=node.getBoundingClientRect()
  if(!r.height||r.bottom<top+16||r.top>top+pane.clientHeight)continue
  const position=editor.view.posAtDOM(node,0)
  if(position>=0)return {position,offset:r.top-top}
 }
}

export function restoreViewport(editor:Editor,view:Viewport|undefined,changes:Suggestion[],toDraft:boolean){
 if(!view||editor.isDestroyed||!editor.view.dom.isConnected)return
 const pane=paneFor(editor)
 if(!pane)return
 if(!view.position){pane.scrollTop=0;return}
 const pos=Math.min(editor.state.doc.content.size,projectPosition(view.position,changes,toDraft))
 const {node}=editor.view.domAtPos(pos)
 const block=(node instanceof Element?node:node.parentElement)?.closest('p,h1,h2,h3,h4,h5,h6,pre,figure')
 const top=block?.getBoundingClientRect().top??editor.view.coordsAtPos(pos).top
 pane.scrollTop+=top-pane.getBoundingClientRect().top-view.offset
}

export function enterReview(source:Editor,draft:Editor,changes:Suggestion[]){
 const view=captureViewport(source)
 const {selection}=source.state
 if(selection instanceof TextSelection){
  const point=(p:number)=>draft.state.doc.resolve(Math.min(draft.state.doc.content.size,projectPosition(p,changes,true)))
  const proposed=TextSelection.between(point(selection.anchor),point(selection.head))
  draft.view.dispatch(draft.state.tr.setSelection(proposed).setMeta('addToHistory',false))
  draft.view.focus()
 }
 restoreViewport(draft,view,changes,true)
}

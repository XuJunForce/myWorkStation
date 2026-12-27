import type {Editor} from '@tiptap/core'
import type {Node as PMNode} from '@tiptap/pm/model'
import {Plugin,PluginKey,type Transaction} from '@tiptap/pm/state'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import {revealFoldedPosition} from './SourceFolding'

// An annotation belongs to a range in the ProseMirror document, never to a
// DOM text node. The original quotation on the thread remains unchanged.
export type CommentAnchor={
 from:number;to:number;text:string
 before:string;after:string;block?:string;offset:number;detached?:boolean;board?:string
}
type Range={from:number;to:number}
export type Quoted={id:string;quote?:string;anchor?:CommentAnchor;resolved?:boolean}
const excerpt=(doc:PMNode,from:number,to:number)=>doc.textBetween(from,to,'\n','\uFFFC')
export function anchorAt(doc:PMNode,{from,to}:Range):CommentAnchor|undefined{
 if(from<0||to>doc.content.size||to<=from)return
 const node=to===from+1?doc.nodeAt(from):null
 const board=node?.type.name==='whiteboard'?node.attrs.blockUid:undefined
 const text=board?'[画板] '+(node!.attrs.scene?.title||'画板'):excerpt(doc,from,to)
 if(!text.trim())return
 const start=doc.resolve(from)
 return {from,to,text,board,block:board||start.parent.attrs.blockUid||undefined,offset:start.parentOffset,
  before:excerpt(doc,Math.max(0,from-32),from),after:excerpt(doc,to,Math.min(doc.content.size,to+32))}
}

export function selectedAnchor(editor:Editor){
 const {doc,selection}=editor.state
 const native=window.getSelection()
 if(native&&!native.isCollapsed&&native.rangeCount){
  const range=native.getRangeAt(0)
  if(editor.view.dom.contains(range.commonAncestorContainer)){
   const from=editor.view.posAtDOM(range.startContainer,range.startOffset)
   const to=editor.view.posAtDOM(range.endContainer,range.endOffset)
   return anchorAt(doc,{from,to})
  }
 }
 return anchorAt(doc,selection)
}

// A reload or an external edit can replace the complete document. Look for
// context as well as text, and never silently pick the first duplicate.
function indexText(doc:PMNode){
 let text=''
 const pos:number[]=[]
 doc.descendants((node,at)=>{
  if(node.isTextblock&&text){text+='\n';pos.push(at)}
  if(node.isText){
   text+=node.text
   for(let i=0;i<node.nodeSize;i++)pos.push(at+i)
  }else if(node.isLeaf){text+='\uFFFC';pos.push(at)}
 })
 return {text,pos}
}
// A board is an atom. Its title, position and whole scene can be replaced
// without changing its identity. Never reattach its thread to a named copy.
function boardAnchor(doc:PMNode,a:CommentAnchor,at=a.from){
 const matches=(node:PMNode|null)=>node?.type.name==='whiteboard'&&node.attrs.blockUid===a.board
 if(at>=0&&at<doc.content.size&&matches(doc.nodeAt(at)))return anchorAt(doc,{from:at,to:at+1})
 let found:CommentAnchor|undefined
 doc.descendants((n,p)=>{
  if(matches(n))found=anchorAt(doc,{from:p,to:p+1})
  return !found
 })
 return found
}
export function locateThreads(doc:PMNode,items:Quoted[]){
 let index:ReturnType<typeof indexText>|undefined
 const result=new Map<string,CommentAnchor>()
 for(const {id,quote,anchor} of items){
  if(anchor?.board){
   const location=boardAnchor(doc,anchor)
   if(location)result.set(id,location)
   continue
  }
  const target=anchor?.text||quote
  if(!target?.trim())continue
  const direct=anchor&&anchorAt(doc,anchor)
  if(direct&&anchor&&direct.text===target&&(
    direct.before===anchor.before&&direct.after===anchor.after||
    !anchor.detached&&anchor.block&&direct.block===anchor.block)){
   result.set(id,direct)
   continue
  }
  if(anchor?.detached)continue
  index??=indexText(doc)
  let best:CommentAnchor|undefined,score=-1,tied=false
  for(let i=index.text.indexOf(target);i!==-1;i=index.text.indexOf(target,i+1)){
   const candidate=anchorAt(doc,{from:index.pos[i],to:index.pos[i+target.length-1]+1})
   if(!candidate||candidate.text!==target)continue
   // Older files mint new block ids each time they open. Require context
   // when the saved id cannot be found in the reloaded document.
   if(anchor?.block&&candidate.block!==anchor.block&&
     candidate.before!==anchor.before&&candidate.after!==anchor.after)continue
   let weight=0
   if(anchor){
    if(anchor.block&&candidate.block===anchor.block)weight+=4
    if(candidate.before===anchor.before)weight+=2
    if(candidate.after===anchor.after)weight+=2
    if(candidate.offset===anchor.offset)weight++
   }
   if(weight>score){score=weight;best=candidate;tied=false}
   else if(weight===score)tied=true
  }
  if(best&&!tied)result.set(id,best)
 }
 return result
}

// Exclude insertions touching either edge. When the whole quote disappears
// keep a tombstone, so another occurrence cannot inherit its discussion.
export function mapAnchor(tr:Transaction,anchor:CommentAnchor):CommentAnchor{
 const from=tr.mapping.map(anchor.from,1),to=tr.mapping.map(anchor.to,-1)
 if(anchor.board)return boardAnchor(tr.doc,anchor,from)??{...anchor,detached:true}
 if(!anchor.detached){
  const next=anchorAt(tr.doc,{from,to})
  if(next)return next
 }
 const restored=anchorAt(tr.doc,anchor)
 if(restored&&restored.text===anchor.text&&restored.before===anchor.before&&restored.after===anchor.after)return restored
 return anchor.detached?anchor:{...anchor,detached:true}
}

const markerKey=new PluginKey<DecorationSet>('documentComments')
export const commentHighlights=()=>new Plugin({
 key:markerKey,
 state:{
  init:()=>DecorationSet.empty,
  apply:(tr,current)=>tr.getMeta(markerKey)??(tr.docChanged?current.map(tr.mapping,tr.doc):current)
 },
 props:{decorations:state=>markerKey.getState(state)}
})

export function paintComments(editor:Editor,ranges:Map<string,CommentAnchor>,active:string){
 if(editor.isDestroyed||!markerKey.getState(editor.state))return
 const {doc,tr}=editor.state
 const marks:Decoration[]=[]
 for(const [id,a] of ranges){
  if(a.detached||a.to>doc.content.size)continue
  const attrs={'data-discussion-id':id,class:'discussion-mark'+(id===active?' is-current':'')}
  if(doc.nodeAt(a.from)?.isBlock&&doc.nodeAt(a.from)?.nodeSize===a.to-a.from){
   marks.push(Decoration.node(a.from,a.to,attrs))
  }else marks.push(Decoration.inline(a.from,a.to,attrs))
 }
 editor.view.dispatch(tr.setMeta(markerKey,DecorationSet.create(doc,marks)).setMeta('addToHistory',false))
}

export function revealComment(editor:Editor,anchor:CommentAnchor){
 if(editor.isDestroyed||anchor.detached||anchor.to>editor.state.doc.content.size)return
 revealFoldedPosition(editor,anchor.from)
 const pane=editor.view.dom.closest('.document-scroll')
 if(!pane)return
 const point=editor.view.coordsAtPos(anchor.from)
 const {node}=editor.view.domAtPos(anchor.from)
 const container=(node instanceof Element?node:node.parentElement)?.closest('.tableWrapper,pre')
 if(container&&container.scrollWidth>container.clientWidth){
  const rect=container.getBoundingClientRect()
  if(point.left<rect.left+8||point.right>rect.right-48){
   container.scrollLeft+=point.left-rect.left-24
  }
 }
 pane.scrollTop+=point.top-pane.getBoundingClientRect().top-pane.clientHeight*.32
}

// Hold the first visible block in place while ResizeObserver recalculates
// margins and the outline after opening or dismissing the discussion rail.
export function keepDiscussionPosition(){
 const pane=document.querySelector('.editor-pane .document-scroll')
 if(!pane?.scrollTop)return
 const top=pane.getBoundingClientRect().top
 const node=Array.from(pane.querySelectorAll('.writing-area > *')).find(el=>el.getBoundingClientRect().bottom>top+16)
 if(!node)return
 const offset=node.getBoundingClientRect().top-top
 const restore=()=>{
  if(node.isConnected)pane.scrollTop+=node.getBoundingClientRect().top-pane.getBoundingClientRect().top-offset
 }
 requestAnimationFrame(()=>{restore();requestAnimationFrame(restore)})
}

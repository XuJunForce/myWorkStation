import type {Node as PMNode} from '@tiptap/pm/model'
import {Plugin,PluginKey,type Transaction} from '@tiptap/pm/state'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import type {Editor} from '@tiptap/core'
import {compareDocumentBlocks,matchingBlocks} from './documentVersionDiff'
import {foldOnlyChange} from './SourceFolding'
import type {Discussion} from './Discussion'

type Span={from:number;to:number}
export type Suggestion={
 before:Span;after:Span;previous:string;proposed:string;inline:boolean
 kind:'插入'|'删除'|'替换'|'格式';detail?:string;breakAt?:number
}
export type ReviewNote=Discussion&{id:string;created:string}
export type Change=Suggestion&{note:ReviewNote}

const names:Record<string,string>={
 image:'图片',whiteboard:'画板',columns:'分栏',table:'表格',paragraph:'段落',bulletList:'无序列表',
 orderedList:'有序列表',taskList:'任务列表',heading:'标题',codeBlock:'代码块',callout:'高亮块',
 hardBreak:'换行',horizontalRule:'分割线',blockquote:'引用',equation:'公式',attachment:'附件',
 bold:'加粗',italic:'斜体',strike:'删除线',underline:'下划线',link:'链接',code:'行内代码',
 textColor:'文字颜色',sourceTextColor:'文字颜色',highlight:'背景色',sourceHighlight:'背景色',
 personMention:'提及',localVideo:'视频',column:'栏',tableCell:'单元格',tableHeader:'表头',tableRow:'表格行',listItem:'列表项'
}
const label=(node:PMNode)=>names[node.type.name]||node.type.name
const short=(text:string)=>text.length>240?text.slice(0,237)+'…':text
const sample=(node?:PMNode)=>node?short(node.textBetween(0,node.content.size,' ',part=>label(part)))||label(node):''
const attrs=(node:PMNode)=>JSON.stringify(node.attrs,(key,value)=>key==='blockUid'||key==='folded'?undefined:value)
const segments=new Intl.Segmenter('zh',{granularity:'grapheme'})

// Offsets are UTF-16 positions in the editor. Match grapheme clusters so a
// single emoji, combining mark or inline node is never cut in half.
function inlineUnits(node:PMNode,start:number){
 const units:{from:number;text:string;key:string;marks:string[]}[]=[]
 node.forEach((child,offset)=>{
  const marks=child.marks.map(mark=>names[mark.type.name]||mark.type.name)
  if(child.isText){
   const style=JSON.stringify(child.marks.map(m=>m.toJSON()))
   for(const part of segments.segment(child.text!)){
    units.push({from:start+offset+part.index,text:part.segment,key:part.segment+'\0'+style,marks})
   }
  }else units.push({from:start+offset,text:label(child),key:JSON.stringify(child.toJSON()),marks})
 })
 return units
}

function inlineChanges(a:PMNode,b:PMNode,fromA:number,fromB:number):Suggestion[]{
 const left=inlineUnits(a,fromA+1),right=inlineUnits(b,fromB+1)
 const matches=matchingBlocks(left.map(v=>v.key),right.map(v=>v.key))
 const changes:Suggestion[]=[]
 const startA=(i:number)=>left[i]?.from??fromA+a.nodeSize-1
 const startB=(i:number)=>right[i]?.from??fromB+b.nodeSize-1
 let i=0,j=0
 for(const [x,y] of [...matches,[left.length,right.length]]){
  if(i<x||j<y){
   const previous=short(left.slice(i,x).map(v=>v.text).join(''))
   const proposed=short(right.slice(j,y).map(v=>v.text).join(''))
   const kind=i===x?'插入':j===y?'删除':previous===proposed?'格式':'替换'
   let detail:string|undefined
   if(kind==='格式'){
    const old=left[i].marks,next=right[j].marks
    detail=[...old.filter(v=>!next.includes(v)).map(v=>'取消'+v),...next.filter(v=>!old.includes(v))].join('、')||'更改样式'
   }
   changes.push({before:{from:startA(i),to:startA(x)},after:{from:startB(j),to:startB(y)},inline:true,kind,previous,proposed,detail})
  }
  i=x+1;j=y+1
 }
 return changes
}

function comparePair(left:PMNode,right:PMNode,a:number,b:number):Suggestion[]{
 if(left===right||foldOnlyChange(left,right))return []
 if(left.type===right.type&&attrs(left)===attrs(right)){
  if(left.isTextblock)return inlineChanges(left,right,a,b)
  // Localise changes within stable table cells, list items and grid columns.
  // Treat a reshaped container as one change to keep its schema valid.
  if(!left.isLeaf&&left.childCount===right.childCount){
   const result:Suggestion[]=[]
   let x=a+1,y=b+1
   for(let i=0;i<left.childCount;i++){
    const l=left.child(i),r=right.child(i)
    result.push(...comparePair(l,r,x,y))
    x+=l.nodeSize;y+=r.nodeSize
   }
   return result
  }
 }
 const previous=sample(left),proposed=sample(right)
 const detail=left.type===right.type?'更改'+label(right)+'样式':label(left)+' → '+label(right)
 return [{before:{from:a,to:a+left.nodeSize},after:{from:b,to:b+right.nodeSize},inline:false,
  previous,proposed,kind:left.textContent===right.textContent?'格式':'替换',detail}]
}
// Enter moves the suffix into the following paragraph. A deletion of
// that suffix and an independent insertion could lose it on partial review.
// Express a split/join as one open slice across the paragraph boundary.
function paragraphBreak(whole:PMNode,head:PMNode,tail:PMNode,a:number,b:number,split:boolean):Suggestion|undefined{
 if(!whole.isTextblock||whole.type!==head.type||head.type!==tail.type||
  attrs(whole)!==attrs(head)||attrs(head)!==attrs(tail))return
 const full=inlineUnits(whole,0),first=inlineUnits(head,0),last=inlineUnits(tail,0)
 let i=0,j=0
 while(i<full.length&&i<first.length&&full[i].key===first[i].key)i++
 while(j<full.length-i&&j<last.length&&full[full.length-1-j].key===last[last.length-1-j].key)j++
 if(i+j!==full.length||!i||!j)return
 const offset=full[i].from
 const left={from:a+1+offset,to:a+1+offset}
 const right={from:b+1+offset,to:b+head.nodeSize+1+last[last.length-j].from}
 const text=short(first.slice(i).map(unit=>unit.text).join('')+'↵'+last.slice(0,last.length-j).map(unit=>unit.text).join(''))
 return split?{before:left,after:right,previous:'',proposed:text,kind:'插入',inline:true,breakAt:b+head.nodeSize-1}:
  {before:right,after:left,previous:text,proposed:'',kind:'删除',inline:true}
}

export function suggestions(before:PMNode,after:PMNode){
 const result:Suggestion[]=[]
 let a=0,b=0
 const rows=compareDocumentBlocks(before,after)
 for(let i=0;i<rows.length;i++){
  // Unchanged rows only carry the after node. Advance both offsets.
  const row=rows[i],left=row.change?row.before:row.after
  let right=row.after
  const next=rows[i+1]
  if(row.change==='updated'&&left&&right&&next){
   const split=next.change==='added'
   const tail=split?next.after:next.change==='removed'?next.before:undefined
   const newline=tail&&(split?paragraphBreak(left,right,tail,a,b,true):paragraphBreak(right,left,tail,b,a,false))
   if(tail&&newline){
    result.push(newline)
    a+=left.nodeSize+(split?0:tail.nodeSize)
    b+=right.nodeSize+(split?tail.nodeSize:0)
    i++
    continue
   }
  }
  // Pair adjacent remove+insert operations when a block changed type.
  if(left&&!right&&rows[i+1]?.change==='added')right=rows[++i].after
  const endA=a+(left?.nodeSize||0),endB=b+(right?.nodeSize||0)
  if(row.change){
   if(left&&right)result.push(...comparePair(left,right,a,b))
   else result.push({before:{from:a,to:endA},after:{from:b,to:endB},inline:false,
    previous:sample(left),proposed:sample(right),kind:left?'删除':'插入'})
  }
  a=endA;b=endB
 }
 return result
}

// Apply the exact slices, from the end, to keep the mapping for unrelated
// comments and selections. Both nodes must come from the same schema.
export function applySuggestion(target:PMNode,other:PMNode,change:Suggestion,accept:boolean){
 const to=accept?change.before:change.after,from=accept?change.after:change.before
 return target.replace(to.from,to.to,other.slice(from.from,from.to))
}
export function writeSuggestions(tr:Transaction,target:PMNode){
 const patches=suggestions(tr.doc,target)
 for(const {before,after} of patches.reverse()){
  tr.replace(before.from,before.to,target.slice(after.from,after.to))
 }
 if(!foldOnlyChange(tr.doc,target))throw new Error('文档结构有变化，请重新核对后再采纳。')
 return tr
}

const reviewKey=new PluginKey<DecorationSet>('suggestions')
export function reviewHighlights(){
 return new Plugin<DecorationSet>({
  key:reviewKey,
  state:{init:()=>DecorationSet.empty,apply:(tr,last)=>tr.getMeta(reviewKey)??(tr.docChanged?last.map(tr.mapping,tr.doc):last)},
  props:{decorations:state=>reviewKey.getState(state)}
 })
}
export function paintSuggestions(editor:Editor,changes:Change[],active:number){
 if(editor.isDestroyed||!reviewKey.getState(editor.state))return
 const marks:Decoration[]=[]
 changes.forEach((c,i)=>{
  const {from,to}=c.after
  const id=String(i),current=i===active?' is-current':''
  if(c.kind==='删除'||c.kind==='替换'){
   marks.push(Decoration.widget(from,()=>{
    const tag=document.createElement(c.inline?'span':'div')
    tag.className='revision-deleted'+current
    tag.setAttribute('data-revision',id)
    tag.setAttribute('data-removed',c.previous)
    tag.setAttribute('contenteditable','false')
    tag.setAttribute('aria-label','删除 '+c.previous)
    return tag
   },{side:-1,ignoreSelection:true,key:[id,current,c.previous].join(':')}))
  }
  if(c.breakAt!==undefined)marks.push(Decoration.widget(c.breakAt,()=>{
   const tag=document.createElement('span')
   tag.setAttribute('data-revision',id)
   tag.setAttribute('aria-label','插入换行')
   tag.className='revision-break revision-added'+current
   return tag
  },{side:-1,ignoreSelection:true,key:'break:'+id+current}))
  if(from<to){
   const attrs={class:(c.kind==='格式'?'revision-format':'revision-added')+current,'data-revision':id}
   marks.push(c.inline?Decoration.inline(from,to,attrs):Decoration.node(from,to,attrs))
  }
 })
 const {doc,tr}=editor.state
 editor.view.dispatch(tr.setMeta(reviewKey,DecorationSet.create(doc,marks)).setMeta('addToHistory',false))
}

import {Node, type Editor} from '@tiptap/core'
import {Plugin,NodeSelection} from '@tiptap/pm/state'
import type {Node as PMNode} from '@tiptap/pm/model'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import {boardText,readScene,safeLink,type Scene} from './model'
import {boardSVG,prepareBoardFont} from './drawing'
import {bindBoard,boardControls,setEmbedSize} from './inlineBoard'

export const boardEvent='mws-open-whiteboard'
export type OpenRequest={pos?:number;insertAt?:number;action?:'open'|'view'|'import'|'edit'|'export'|'comment'|'share'|'place'|'rename'}
export function openBoard(editor:Editor,request:OpenRequest={}){
  editor.view.dom.dispatchEvent(new CustomEvent(boardEvent,{detail:request}))
}

export function originalLink(node:PMNode){
  const link=node.firstChild?.marks.find(m=>m.type.name==='link')
  const href=safeLink(link?.attrs.href)
  const name=String(link?.attrs.title||node.textContent).trim()
  return {href,title:(!name||/^(暂时无法在飞书文档外展示此内容|在飞书中查看原文画板|查看画板)$/.test(name))?'画板':name.slice(0,120)}
}
function el(tag:string,className:string,text=''){
  const dom=document.createElement(tag)
  dom.className=className
  if(text)dom.textContent=text
  return dom
}
function action(label:string,method:OpenRequest['action'],aria=label){
  const b=document.createElement('button')
  b.type='button';b.setAttribute('aria-label',aria);b.title=aria
  b.dataset.boardAction=method
  b.textContent=label
  return b
}
function legacyLabel(name:string){
  const row=el('span','doc-board-legacy')
  row.contentEditable='false'
  const icon=el('span','doc-board-symbol')
  icon.setAttribute('aria-hidden','true')
  row.append(icon,el('span','doc-board-name',name==='画板'?'飞书画板':name))
  const controls=el('span','doc-board-options')
  controls.append(action('导入','import','导入画板'),action('打开画板','open'))
  row.append(controls)
  return row
}
function build(scene:Scene,source:string,interactive=false){
  const card=el('div','doc-board')
  card.dataset.type='whiteboard'
  card.contentEditable='false'
  if(!interactive)card.dataset.boardScene=JSON.stringify(scene)
  setEmbedSize(card,scene)
  if(source)card.dataset.source=source
  const pane=el('div','doc-board-art')
  if(scene.items.length){
    const svg=boardSVG(scene,2)
    pane.dataset.transparent=String(scene.background==='none')
    if(scene.background!=='none')pane.style.backgroundColor=scene.background
    pane.append(svg)
    if(interactive)void prepareBoardFont()?.then(()=>{
      // Retain the original SVG element and its temporary reader zoom.
      if(svg.isConnected)svg.replaceChildren(...boardSVG(scene,2).childNodes)
    })
  }else pane.append(el('span','doc-board-empty','空白画板'))
  const caption=el('div','doc-board-caption')
  caption.append(el('span','doc-board-title',scene.title))
  if(source){
    const a=document.createElement('a')
    a.href=source;a.target='_blank';a.rel='noopener noreferrer';a.textContent='查看飞书原图 ↗'
    caption.append(a)
  }
  if(interactive){
    pane.tabIndex=0;pane.role='button';pane.setAttribute('aria-label','打开画板 '+scene.title)
    pane.title='双击打开画板'
    boardControls(card)
  }
  card.prepend(pane)
  card.append(caption)
  return card
}
function display(node:PMNode,interactive:boolean,scene=readScene(node.attrs.scene)){
  if(scene)return build(scene,safeLink(node.attrs.source),interactive)
  const failed=el('div','doc-board-error','无法显示此版本的画板，原始数据已保留。')
  failed.contentEditable='false'
  return failed
}
const selector='div[data-type="whiteboard"][data-board-scene]'
export const Whiteboard=Node.create({
  name:'whiteboard',group:'block',atom:true,selectable:true,draggable:true,isolating:true,
  addAttributes:()=>({
    scene:{default:null,rendered:false},
    source:{default:null,rendered:false},
  }),
  parseHTML:()=>[{tag:selector,getAttrs:element=>{
    const scene=readScene(element.getAttribute('data-board-scene'))
    return scene?{scene,source:safeLink(element.getAttribute('data-source'))||null}:false
  }}],
  renderHTML:({node})=>display(node,false),
  renderText:({node})=>{
    const scene=readScene(node.attrs.scene)
    return scene?boardText(scene):'画板'
  },
  addNodeView(){
    return ({node,editor,getPos})=>{
      const scene=readScene(node.attrs.scene)
      const dom=display(node,true,scene)
      const open=(action:OpenRequest['action']='open')=>{
        const pos=getPos()
        if(typeof pos==='number')openBoard(editor,{pos,action})
      }
      const destroy=scene?bindBoard(dom,editor,getPos,node,scene,safeLink(node.attrs.source),open):undefined
      return {dom,destroy,ignoreMutation:()=>true,stopEvent:event=>{
        const target=event.target as Element
        return !!target?.closest?.('button,a,input,[data-resize-board],.doc-board-art[data-pan=true]')
      }}
    }
  },
  addKeyboardShortcuts(){return {Enter:()=>{
    const sel=this.editor.state.selection
    if(!(sel instanceof NodeSelection)||sel.node.type.name!=='whiteboard')return false
    openBoard(this.editor,{pos:sel.from});return true
  }}},
  // Old Feishu clipboards may contain only a link. The widget is view-only:
  // opening it, reading it and cancelling it must never rewrite the paragraph.
  addProseMirrorPlugins(){
    const editor=this.editor
    return [new Plugin({props:{
      decorations(state){
        const decorations:Decoration[]=[]
        state.doc.descendants((node,pos)=>{
          if(node.type.name!=='paragraph'||node.attrs.documentRole!=='board')return
          const {title,href}=originalLink(node)
          if(href&&node.textContent.trim()==='暂时无法在飞书文档外展示此内容'){
            decorations.push(Decoration.node(pos,pos+node.nodeSize,{class:'doc-board-link-only'}))
          }
          decorations.push(Decoration.widget(pos+1,(view,at)=>{
            const row=legacyLabel(title)
            row.addEventListener('mousedown',e=>e.preventDefault())
            row.addEventListener('click',e=>{
              const method=(e.target as Element).closest<HTMLElement>('[data-board-action]')?.dataset.boardAction
              const position=at()
              if(!method||position===undefined||!view.dom.contains(row))return
              e.preventDefault();e.stopPropagation()
              openBoard(editor,{pos:position-1,action:method as OpenRequest['action']})
            })
            return row
          },{key:'board:'+title,side:-1,marks:[],stopEvent:()=>true,ignoreSelection:true}))
          return false
        })
        return DecorationSet.create(state.doc,decorations)
      },
      handleDoubleClickOn(_view,_pos,node,pos,event){
        if(node.attrs.documentRole!=='board'||(event.target as Element)?.closest?.('a,button'))return false
        openBoard(editor,{pos});return true
      }
    }})]
  }
})


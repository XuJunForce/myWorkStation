import type {Editor} from '@tiptap/core'
import type {Node as PMNode} from '@tiptap/pm/model'
import {closeHistory} from '@tiptap/pm/history'
import {NodeSelection} from '@tiptap/pm/state'
import {clamp,round,type Scene} from './model'
import {svgNS} from './drawing'
import {selectionData,writeClipboard} from './clipboard'
import type {OpenRequest} from './extension'

// Node views are created by ProseMirror. Avoid a second React root for every
// diagram in the article (including ones outside the viewport).
const glyph={
  edit:'M3 14v-3L13 1l3 3-10 10zM11 3l3 3M3 17h14',
  export:'M10 2v11m-4-4 4 4 4-4M3 13v4h14v-4',
  rename:'M8 17H3V2h12v6M6 6h6M6 10h3m1 7v-2l6-6 2 2-6 6z',
  minus:'M15 8.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zm-1.7 4.8L18 18M6 8.5h5',
  plus:'M15 8.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zm-1.7 4.8L18 18M6 8.5h5m-2.5-2.5v5',
  copy:'M6 16H3V2h12v3M11 13l-1 1a2.55 2.55 0 0 0 3.6 3.6l1.7-1.7a2.5 2.5 0 0 0-.2-3.7M16 13l1-1a2.55 2.55 0 0 0-3.6-3.6l-1.7 1.7a2.5 2.5 0 0 0 .2 3.7',
  share:'M2 17q1-10 9-10V3l7 7-7 7v-4q-5-1-9 4z',
  comment:'M2 4h16v10h-5l-3 3-3-3H2zM6 9h8',
  place:'M9 16l-3-3H2V3h15v5M6 8h5m4 3v7m-3.5-3.5h7',
}
function control(action:keyof typeof glyph|'view',label:string,text=''){
  const b=document.createElement('button')
  b.type='button'
  b.title=label
  b.setAttribute('aria-label',label)
  b.dataset.boardAction=action
  if(action!=='view'){
    const svg=document.createElementNS(svgNS,'svg'),path=document.createElementNS(svgNS,'path')
    svg.setAttribute('viewBox','0 0 20 20')
    svg.setAttribute('aria-hidden','true')
    path.setAttribute('d',glyph[action])
    svg.append(path)
    b.append(svg)
  }
  if(text)b.append(text)
  return b
}
function divider(){
  const span=document.createElement('span')
  span.className='doc-board-divider'
  return span
}
const sides=['nw','n','ne','e','se','s','sw','w']
export function setEmbedSize(card:HTMLElement,scene:Pick<Scene,'embedWidth'|'embedHeight'>){
  const {embedWidth:w,embedHeight:h}=scene
  if(w&&h){
    card.style.setProperty('--embed-w',w+'%')
    card.style.setProperty('--embed-h',h+'cqi')
    card.dataset.resized='true'
  }else{
    card.style.removeProperty('--embed-w')
    card.style.removeProperty('--embed-h')
    delete card.dataset.resized
  }
}
export function boardControls(card:HTMLElement){
  const toolbar=document.createElement('div')
  toolbar.className='doc-board-options'
  toolbar.role='toolbar'
  toolbar.setAttribute('aria-label','画板操作')
  toolbar.append(control('edit','编辑画板','编辑'),control('export','导出画板'),divider(),
    control('rename','编辑画板标题'),divider(),control('minus','缩小画板预览'),
    control('view','放大查看画板','100%'),control('plus','放大画板预览'),divider(),
    control('copy','复制画板'),control('share','分享画板'),control('comment','评论画板'))
  const guide=document.createElement('div')
  guide.className='doc-board-guide'
  guide.append(control('place','画板内评论','画板内评论'))
  for(const side of sides){
    const knob=document.createElement('span')
    knob.dataset.resizeBoard=side
    knob.setAttribute('aria-hidden','true')
    knob.style.cursor=side+'-resize'
    guide.append(knob)
  }
  card.append(toolbar,guide)
}

// A drag previews only CSS until pointerup. Capture binds all listeners to
// this element and lets us abandon a gesture if the block disappears.
function drag(e:PointerEvent,target:HTMLElement,move:(dx:number,dy:number)=>void,done:(commit:boolean)=>void){
  const {pointerId,clientX,clientY}=e
  e.preventDefault()
  e.stopPropagation()
  target.setPointerCapture(pointerId)
  const controller=new AbortController(),opts={signal:controller.signal}
  let changed=false
  const finish=(ok:boolean)=>{
    controller.abort()
    if(target.hasPointerCapture(pointerId))target.releasePointerCapture(pointerId)
    done(ok&&changed)
  }
  target.addEventListener('pointermove',ev=>{
    if(ev.pointerId!==pointerId)return
    const dx=ev.clientX-clientX,dy=ev.clientY-clientY
    if(!changed&&Math.hypot(dx,dy)<2)return
    changed=true
    move(dx,dy)
  },opts)
  target.addEventListener('pointerup',ev=>{if(ev.pointerId===pointerId)finish(true)},opts)
  target.addEventListener('lostpointercapture',ev=>{if(ev.pointerId===pointerId)finish(false)},opts)
  target.addEventListener('pointercancel',ev=>{if(ev.pointerId===pointerId)finish(false)},opts)
  window.addEventListener('keydown',ev=>{
    if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();finish(false)}
  },{...opts,capture:true})
  window.addEventListener('blur',()=>finish(false),opts)
  return ()=>finish(false)
}

const scales=[25,50,75,100,125,150,200,250,300,400]
export function bindBoard(card:HTMLElement,editor:Editor,getPos:()=>number|undefined,node:PMNode,scene:Scene,source:string,
  open:(action?:OpenRequest['action'])=>void){
  const pane=card.querySelector<HTMLElement>('.doc-board-art')!
  const art=pane.querySelector('svg')
  const button=(name:string)=>card.querySelector<HTMLButtonElement>('[data-board-action='+name+']')!
  let level=scales.indexOf(100),x=0,y=0
  let cancelDrag:(()=>void)|undefined,copyTimer:number|undefined
  const zoom=()=>{
    const scale=scales[level]/100
    const mx=pane.clientWidth*Math.max(0,scale-1)/2,my=pane.clientHeight*Math.max(0,scale-1)/2
    x=clamp(x,-mx,mx);y=clamp(y,-my,my)
    if(art)art.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')'
    button('minus').disabled=!art||level===0
    button('plus').disabled=!art||level===scales.length-1
    button('view').textContent=scales[level]+'%'
    pane.dataset.pan=String(scale>1)
  }
  // Keep the controls below the sticky document bar if there isn't room above.
  const locate=()=>{
    const top=pane.getBoundingClientRect().top
    const parent=card.closest('.editor-scroll,.writing-scroll,.document-scroll')
    const edge=parent?.getBoundingClientRect().top||48
    card.style.setProperty('--embed-tools-y',Math.min(Math.max(0,edge+48-top),Math.max(0,pane.clientHeight-4))+'px')
  }
  const patch=(changes:Partial<Scene>)=>{
    if(editor.isDestroyed||!editor.isEditable||!card.isConnected)return
    const pos=getPos()
    if(pos===undefined||!editor.state.doc.nodeAt(pos)?.eq(node))return
    const tr=closeHistory(editor.state.tr)
    tr.setNodeMarkup(pos,undefined,{...node.attrs,scene:{...node.attrs.scene,...changes}})
    tr.setSelection(NodeSelection.create(tr.doc,pos))
    editor.view.dispatch(tr)
  }
  function rename(){
    if(!editor.isEditable){open('rename');return}
    const title=card.querySelector<HTMLElement>('.doc-board-title')!
    if(title.hidden)return
    const input=document.createElement('input')
    input.type='text';input.maxLength=120;input.value=scene.title
    input.setAttribute('aria-label','画板标题')
    input.className='doc-board-edit-title'
    title.hidden=true
    title.after(input)
    input.focus({preventScroll:true});input.select()
    let cancelled=false
    input.addEventListener('keydown',e=>{
      e.stopPropagation()
      if(e.isComposing||e.key!=='Escape'&&e.key!=='Enter')return
      e.preventDefault()
      cancelled=e.key==='Escape'
      input.blur()
      if(pane.isConnected)pane.focus({preventScroll:true})
    })
    input.addEventListener('blur',()=>{
      const titleText=input.value.trim()
      title.hidden=false;input.remove()
      if(!cancelled&&titleText&&titleText!==scene.title)patch({title:titleText})
    },{once:true})
  }
  card.addEventListener('pointerenter',locate)
  card.addEventListener('focusin',locate)
  card.addEventListener('dragstart',e=>{if(cancelDrag||(e.target as Element).closest('button,input'))e.preventDefault()})
  card.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button||cancelDrag)return
    const t=e.target as HTMLElement,side=t.dataset.resizeBoard
    if(side&&editor.isEditable){
      const frame=pane.getBoundingClientRect(),container=card.getBoundingClientRect().width
      const min=Math.min(144,container)
      let size:Partial<Scene>={}
      card.dataset.resizing='true'
      cancelDrag=drag(e,t,(dx,dy)=>{
        const w=clamp(frame.width+(side.includes('e')?2:side.includes('w')?-2:0)*dx,min,container)
        const h=clamp(frame.height+(side.includes('s')?1:side.includes('n')?-1:0)*dy,Math.min(104,container),container*1.8)
        size={embedWidth:round(100*w/container),embedHeight:round(100*h/container)}
        setEmbedSize(card,size)
      },ok=>{
        cancelDrag=undefined;delete card.dataset.resizing
        setEmbedSize(card,scene)
        if(ok)patch(size)
      })
    }else if(t.closest('.doc-board-art')&&scales[level]>100){
      const startX=x,startY=y
      cancelDrag=drag(e,pane,(dx,dy)=>{x=startX+dx;y=startY+dy;zoom()},ok=>{
        cancelDrag=undefined
        if(!ok){x=startX;y=startY;zoom()}
      })
    }
  })
  card.addEventListener('dblclick',e=>{
    const target=e.target as Element
    if(target.closest('button,a,input,[data-resize-board]'))return
    e.preventDefault()
    if(target.closest('.doc-board-caption'))rename()
    else open()
  })
  card.addEventListener('keydown',e=>{
    if((e.key==='Enter'||e.key===' ')&&e.target===pane){
      e.preventDefault();e.stopPropagation();open()
    }
  })
  const copy=button('copy'),copyIcon=copy.firstElementChild!
  const report=(text:string)=>{
    clearTimeout(copyTimer)
    copy.textContent=text
    copyTimer=window.setTimeout(()=>copy.replaceChildren(copyIcon),1800)
  }
  card.addEventListener('click',e=>{
    const method=(e.target as Element).closest<HTMLElement>('[data-board-action]')?.dataset.boardAction
    if(!method)return
    e.preventDefault();e.stopPropagation()
    switch(method){
      case 'copy':
        void writeClipboard(selectionData(scene.items,scene,{source})).then(()=>report('已复制'),()=>report('复制失败'))
        break
      case 'minus':case 'plus':
        level=clamp(level+(method==='minus'?-1:1),0,scales.length-1)
        zoom()
        break
      case 'rename':rename();break
      default:open(method as OpenRequest['action'])
    }
  })
  zoom()
  return ()=>{cancelDrag?.();clearTimeout(copyTimer)}
}

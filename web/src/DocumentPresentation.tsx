import {useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {generateHTML,type Editor,type JSONContent,type Extensions} from '@tiptap/core'
import {ChevronLeft,ChevronRight,Expand,ListTree,Minus,Plus,Shrink,X} from 'lucide-react'
import {safeHTML} from './formats'
import {coverObjectPosition,type CoverData} from './DocumentCover'
import {WritingDialog} from './WritingDialog'
import {resolveSnapshotLinks} from './DocLinks'
import {readScene,safeLink,type Scene} from './whiteboard/model'
import {BoardViewer} from './whiteboard/WhiteboardHost'

type Props={title:string;icon?:string;cover?:CoverData|null;width:number;onClose:()=>void}&(
 {editor:Editor;onOpen?:never}|{content:JSONContent;extensions:Extensions;onOpen:()=>void}
)
type Picture={src:string;alt:string}

export function ImagePreview({images,start,onClose}:{images:Picture[];start:number;onClose:()=>void}){
 const [index,setIndex]=useState(start),[scale,setScale]=useState(1)
 const viewport=useRef<HTMLDivElement>(null),photo=images[index]
 const step=(n:number)=>{if(n>=0&&n<images.length){setIndex(n);setScale(1)}}
 const zoom=(n:number)=>setScale(Math.max(.5,Math.min(4,n)))
 useLayoutEffect(()=>{
  const el=viewport.current!
  el.scrollTo((el.scrollWidth-el.clientWidth)/2,(el.scrollHeight-el.clientHeight)/2)
 },[index,scale])
 return <WritingDialog className="writing-image-viewer" label="图片预览" onClose={onClose} onKeyDown={event=>{
  if(event.metaKey||event.ctrlKey||event.altKey)return
  if(event.key==='ArrowLeft')step(index-1)
  else if(event.key==='ArrowRight')step(index+1)
  else if(event.key==='+'||event.key==='=')zoom(scale+.25)
  else if(event.key==='-')zoom(scale-.25)
  else if(event.key==='0')zoom(1)
  else return
  event.preventDefault()
 }}>
  <div className="writing-view-tools">
   <button aria-label="上一张" disabled={!index} onClick={()=>step(index-1)}><ChevronLeft size={18}/></button>
   <span aria-live="polite">{index+1} / {images.length}</span>
   <button aria-label="下一张" disabled={index===images.length-1} onClick={()=>step(index+1)}><ChevronRight size={18}/></button>
   <i/>
   <button aria-label="缩小图片" disabled={scale<=.5} onClick={()=>zoom(scale-.25)}><Minus size={16}/></button>
   <button title="重置缩放" onClick={()=>zoom(1)}>{Math.round(scale*100)}%</button>
   <button aria-label="放大图片" disabled={scale>=4} onClick={()=>zoom(scale+.25)}><Plus size={16}/></button>
   <i/>
   <button aria-label="关闭图片预览" onClick={onClose}><X size={18}/></button>
  </div>
  <div className="writing-view-photo" ref={viewport} onClick={event=>{if(event.target===event.currentTarget)onClose()}}>
   <img key={index} src={photo.src} alt={photo.alt} draggable={false} style={{zoom:scale}} onClick={()=>zoom(scale===1?2:1)}/>
  </div>
  <div className="writing-photo-caption" aria-live="polite">{photo.alt}</div>
 </WritingDialog>
}

export function imageGallery(root:HTMLElement,current:HTMLImageElement){
 const elements=[...root.querySelectorAll<HTMLImageElement>('img[src]')].filter(img=>!img.closest('button,.callout-icon,[data-type=docLink]'))
 const start=elements.indexOf(current)
 if(start<0)return null
 const images=elements.map(img=>({src:img.currentSrc||img.src,alt:(img.nextElementSibling?.matches('[data-document-role=caption]')?img.nextElementSibling.textContent:'')||img.alt||''}))
 return {images,start}
}

function presentationHTML(props:Props){
 const template=document.createElement('template')
 template.innerHTML=safeHTML('editor' in props?props.editor.getHTML():generateHTML(props.content,props.extensions))
 resolveSnapshotLinks(template.content)
 for(const pane of template.content.querySelectorAll<HTMLElement>('[data-board-scene] > .doc-board-art')){
  pane.tabIndex=0;pane.role='button';pane.title='放大查看画板'
  pane.setAttribute('aria-label','放大查看画板 '+(pane.parentElement?.querySelector('.doc-board-title')?.textContent||''))
 }
 for(const field of template.content.querySelectorAll('input'))field.disabled=true
 for(const icon of template.content.querySelectorAll('.callout-icon')){
  for(const key of ['role','tabindex','title','aria-label'])icon.removeAttribute(key)
 }
 for(const table of template.content.querySelectorAll('table')){
  const wrapper=document.createElement('div')
  wrapper.className='tableWrapper'
  table.replaceWith(wrapper)
  wrapper.append(table)
 }
 for(const link of template.content.querySelectorAll<HTMLAnchorElement>('a[href]')){
  link.target='_blank';link.rel='noopener noreferrer'
 }
 return template.innerHTML
}

export function DocumentPresentation(props:Props){
 const {title,icon,cover,width,onClose,onOpen}=props
 const [html]=useState(()=>{try{return presentationHTML(props)}catch{return null}})
 const root=useRef<HTMLDivElement>(null),scroller=useRef<HTMLDivElement>(null),body=useRef<HTMLDivElement>(null)
 const [index,setIndex]=useState(0),[scale,setScale]=useState(1),[full,setFull]=useState(false)
 const [outline,setOutline]=useState(false),[photo,setPhoto]=useState<ReturnType<typeof imageGallery>>(null)
 const [board,setBoard]=useState<{scene:Scene;source:string}|null>(null)
 const openBoard=(target:Element)=>{
  const card=target.closest('.doc-board-art')?.closest<HTMLElement>('[data-board-scene]')
  if(!card)return
  const scene=readScene(card.dataset.boardScene)
  if(scene)setBoard({scene,source:safeLink(card.dataset.source)})
 }
 const [message,setMessage]=useState('')
 const [entries,setEntries]=useState<{node:HTMLElement;text:string;level:number}[]>([])
 // Keep static markup mounted when changing sections or zoom.
 const content=useMemo(()=>({__html:html??''}),[html])
 useLayoutEffect(()=>{
  const heads=[...body.current!.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5')].filter(n=>n.textContent?.trim())
  setEntries(heads.map(node=>({node,text:node.textContent?.trim()||'',level:Number(node.tagName.slice(1))})))
  const change=()=>setFull(document.fullscreenElement===root.current)
  document.addEventListener('fullscreenchange',change)
  return ()=>document.removeEventListener('fullscreenchange',change)
 },[])
 const go=(section:number)=>{
  const scroll=scroller.current!
  if(section<0||section>entries.length)return
  const y=section?entries[section-1].node.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop-36:0
  scroll.scrollTo({top:y})
  setIndex(section)
 }
 const spy=()=>{
  const scroll=scroller.current!
  const offset=scroll.getBoundingClientRect().top+48
  let now=0
  for(const {node} of entries){if(node.getBoundingClientRect().top>offset)break;now++}
  setIndex(now)
 }
 // A new line break above the active section can otherwise move a long
 // preview by several pages when zooming or showing the outline.
 const anchor=useRef<{node:Element;fraction:number}|null>(null)
 const rememberPosition=()=>{
  const scroll=scroller.current!
  if(!scroll.scrollTop)return
  const y=scroll.getBoundingClientRect().top+36
  for(const node of body.current!.children){
   const bounds=node.getBoundingClientRect()
   if(bounds.bottom<y||!bounds.height)continue
   anchor.current={node,fraction:(y-bounds.top)/bounds.height}
   break
  }
 }
 useLayoutEffect(()=>{
  if(!anchor.current)return
  const scroll=scroller.current!,{node,fraction}=anchor.current
  const box=node.getBoundingClientRect()
  scroll.scrollTop+=box.top+box.height*fraction-scroll.getBoundingClientRect().top-36
  anchor.current=null
 },[outline,scale])
 const zoom=(step:number)=>{
  const next=step===0?1:Math.max(.7,Math.min(2,Math.round((scale+step)*10)/10))
  if(next===scale)return
  rememberPosition()
  setScale(next)
 }
 const keys=(event:KeyboardEvent<HTMLDialogElement>)=>{
  if(event.metaKey||event.ctrlKey||event.altKey||photo||board)return
  if(event.key==='ArrowRight')go(index+1)
  else if(event.key==='ArrowLeft')go(index-1)
  else if(event.key==='Home')go(0)
  else if(event.key==='End')go(entries.length)
  else if(event.key==='+'||event.key==='=')zoom(.1)
  else if(event.key==='-')zoom(-.1)
  else if(event.key==='0')zoom(0)
  else if(['PageDown','PageUp','ArrowDown','ArrowUp'].includes(event.key)){
   const scroll=scroller.current!
   scroll.scrollBy(0,(event.key.endsWith('Down')?1:-1)*(event.key.startsWith('Page')?scroll.clientHeight*.9:64))
  }else return
  event.preventDefault()
 }
 const toggleFull=async()=>{
  try{
   if(full)await document.exitFullscreen()
   else await root.current!.requestFullscreen()
  }catch{setMessage('浏览器未允许全屏，仍可在窗口中演示。')}
 }
 return <WritingDialog className="writing-presentation" label={onOpen?'文档预览':'演示模式'} onKeyDown={keys} onClose={onClose}>
  <div className="writing-presentation-shell" ref={root}>
   <header className="writing-view-tools">
    <button aria-label={onOpen?'预览目录':'演示目录'} aria-pressed={outline} onClick={()=>{rememberPosition();setOutline(!outline)}} disabled={!entries.length}><ListTree size={18}/></button>
    <span className="writing-tool-title">{title}</span>
    <button aria-label="上一节" onClick={()=>go(index-1)} disabled={index===0}><ChevronLeft size={18}/></button>
    <span aria-live="polite">{index+1} / {entries.length+1}</span>
    <button aria-label="下一节" onClick={()=>go(index+1)} disabled={index===entries.length}><ChevronRight size={18}/></button>
    <i/>
    <button aria-label="缩小" disabled={scale===.7} onClick={()=>zoom(-.1)}><Minus size={16}/></button>
    <button aria-label="重置缩放" onClick={()=>zoom(0)}>{Math.round(scale*100)}%</button>
    <button aria-label="放大" disabled={scale===2} onClick={()=>zoom(.1)}><Plus size={16}/></button>
    {document.fullscreenEnabled&&<button aria-label={full?'退出全屏':'全屏'} onClick={toggleFull}>{full?<Shrink size={17}/>:<Expand size={17}/>}</button>}
    {onOpen&&<button className="writing-primary" onClick={onOpen}>打开文档</button>}
    <button aria-label={onOpen?'关闭文档预览':'退出演示'} onClick={onClose}><X size={18}/></button>
   </header>
   {message&&<div role="status">{message}</div>}
   <div className="writing-presentation-main">
    {outline&&<nav aria-label={onOpen?'预览章节':'演示章节'}>
     {[{text:title,level:1},...entries].map(({text,level},i)=><button key={i} style={{paddingLeft:12+(level-1)*14}}
      aria-current={index===i?'location':undefined} onClick={()=>{go(i);if(matchMedia('(max-width:720px)').matches)setOutline(false)}} title={text}>{text}</button>)}
    </nav>}
    <div className="writing-presentation-scroll" tabIndex={0} ref={scroller} onScroll={spy}>
     <article className="source-document" style={{maxWidth:width,zoom:scale}}>
      {cover&&<img className="writing-presentation-cover" src={cover.src} alt="" style={{objectPosition:coverObjectPosition(cover.x,cover.y)}}/>}
      <h1>{icon&&icon+' '}{title}</h1>
      {html===null&&<p role="alert">当前无法预览此文档的正文。</p>}
      <div className="writing-area" ref={body} dangerouslySetInnerHTML={content} onKeyDown={event=>{
       if((event.key==='Enter'||event.key===' ')&&(event.target as Element).matches('.doc-board-art')){
        event.preventDefault();openBoard(event.target as Element)
       }
      }} onClick={event=>{
       if(event.target instanceof HTMLImageElement&&!event.target.closest('a'))setPhoto(imageGallery(body.current!,event.target))
       else openBoard(event.target as Element)
      }}/>
     </article>
    </div>
   </div>
  </div>
  {board&&<BoardViewer {...board} onClose={()=>setBoard(null)}/>}
  {photo&&<ImagePreview {...photo} onClose={()=>setPhoto(null)}/>}
 </WritingDialog>
}

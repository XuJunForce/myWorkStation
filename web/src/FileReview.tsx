import { createContext, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Download, FileSearch, Maximize, Quote, Scan, Send, X } from 'lucide-react'
import type { PDFDocumentProxy, TextLayer } from 'pdfjs-dist'
import { readAgentResponse, sendAgentMessage, type AgentAttachment, type AgentMessage, type ReviewPoint } from './agentWorkspaceApi'
import { locateText, pointLabel, ReviewDocument, selectedText } from './ReviewDocument'
import './fileReview.css'

export type FileTarget={message:AgentMessage;file:string;source:string;point?:ReviewPoint}
export const FileViewerContext=createContext<((target:FileTarget)=>void)|undefined>(undefined)
export function FileButton({message,file}:{message:AgentMessage;file?:AgentAttachment}){
  const show=useContext(FileViewerContext)
  if(!show)return null
  const ref=message.reference
  if(file)return <button className="rc-file-trigger" type="button" aria-label={'预览并引用 '+file.name} title="预览并引用" onClick={e=>{
    e.stopPropagation();show({message,file:file.id,source:message.id})
  }}><FileSearch size={14}/>预览并引用</button>
  return ref?<button type="button" className="rc-file-quote" onClick={e=>{
    e.stopPropagation();show({message,file:ref.file,source:ref.message,point:ref.point})
  }}>
    <span><Quote size={13}/><strong>{ref.label}</strong><small>定位引用</small></span>
    <span>{pointLabel(ref.point)}</span>
    {ref.point.kind!=='text'&&ref.point.quote&&<span>{ref.point.quote}</span>}
  </button>:null
}

type Sheet={title:string;rows:string[][]}
type Preview={file:AgentAttachment;kind:string;content?:string;pages?:string[];sheets?:Sheet[];notice?:string}
type Select={point:ReviewPoint;onSelect:(p:ReviewPoint)=>void;page?:number}
function Region({point,onSelect,page,enabled,children}:Select & {enabled:boolean;children:ReactNode}){
  const start=useRef<number[]|undefined>(undefined)
  const [temp,drag]=useState<number[]>()
  const position=(e:PointerEvent<HTMLDivElement>)=>{
    const b=e.currentTarget.getBoundingClientRect()
    const limit=(v:number)=>Math.max(0,Math.min(1,v))
    return [limit((e.clientX-b.left)/b.width),limit((e.clientY-b.top)/b.height)]
  }
  const box=(e:PointerEvent<HTMLDivElement>)=>{
    const [x,y]=start.current!,[a,b]=position(e)
    return [Math.min(x,a),Math.min(y,b),Math.abs(x-a),Math.abs(y-b)]
  }
  const region=temp||(point.kind==='region'&&point.page===page?point.region:undefined)
  return <div className="rc-file-region" data-draw={enabled}
    onPointerDown={e=>{
      if(!enabled||e.button!==0)return
      e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);start.current=position(e);drag(undefined)
    }}
    onPointerMove={e=>{if(start.current)drag(box(e))}}
    onPointerCancel={()=>{start.current=undefined;drag(undefined)}}
    onPointerUp={e=>{
      if(!start.current)return
      const region=box(e)
      start.current=undefined;drag(undefined)
      if(region[2]>.004&&region[3]>.004)onSelect({kind:'region',page,region})
    }}>
    {children}
    {region&&<div className="rc-file-selection" style={{left:region[0]*100+'%',top:region[1]*100+'%',width:region[2]*100+'%',height:region[3]*100+'%'}}/>}
  </div>
}
type PageProps={page:number;count:number;go:(n:number)=>void}
function Pages({page,count,go}:PageProps){
  return <span className="rc-hstack">
    <button aria-label="上一页" disabled={page<=1} onClick={()=>go(page-1)}><ChevronLeft size={15}/></button>
    <label><input type="number" aria-label="前往页码" min={1} max={count} key={page} defaultValue={page} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}} onBlur={e=>{
      const n=Math.floor(e.currentTarget.valueAsNumber)
      if(n>=1&&n<=count)go(n)
      else e.currentTarget.value=String(page)
    }}/> / {count}</label>
    <button aria-label="下一页" disabled={page>=count} onClick={()=>go(page+1)}><ChevronRight size={15}/></button>
  </span>
}

function PdfReader({url,initial,point,onSelect}:{url:string;initial?:ReviewPoint}&Select){
  const [pdf,setPDF]=useState<PDFDocumentProxy>()
  const [number,setNumber]=useState(initial?.page||1)
  const [zoom,scale]=useState(1)
  const [draw,setDraw]=useState(false)
  const [error,setError]=useState('')
  const stage=useRef<HTMLDivElement>(null)
  const rendered=useRef<HTMLDivElement>(null)
  const [width,setWidth]=useState(0)
  useEffect(()=>{
    const el=stage.current!
    const observer=new ResizeObserver(()=>setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    let closed=false,stop:(()=>void)|undefined
    async function open(){
      try{
        const [lib,worker]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
        if(closed)return
        lib.GlobalWorkerOptions.workerSrc=worker.default
        const task=lib.getDocument({url,useWorkerFetch:false,enableXfa:false,disableFontFace:false,useSystemFonts:true,maxImageSize:16000000})
        stop=()=>{void task.destroy().catch(()=>{})}
        const doc=await task.promise
        if(!closed){setNumber(n=>Math.min(doc.numPages,n));setPDF(doc)}
      }catch{if(!closed)setError('PDF 无法打开。请检查密码保护或下载原件。')}
    }
    void open()
    return ()=>{closed=true;stop?.()}
  },[url])
  useEffect(()=>{
    if(!pdf||!width||!rendered.current)return
    const wrap=rendered.current
    let cancelled=false,stop:(()=>void)|undefined,layer:TextLayer|undefined
    async function paint(doc:PDFDocumentProxy){
      try{
        setError('')
        const [page,lib]=await Promise.all([doc.getPage(number),import('pdfjs-dist')])
        if(cancelled)return
        const size=page.getViewport({scale:1})
        const ratio=Math.min(Math.min(880,Math.max(180,width-48))*zoom/size.width,4096/Math.max(size.width,size.height))
        const viewport=page.getViewport({scale:ratio})
        const dpr=Math.min(window.devicePixelRatio||1,2,Math.sqrt(8000000/(viewport.width*viewport.height)))
        const canvas=document.createElement('canvas')
        const text=document.createElement('div')
        text.className='rc-pdf-layer'
        text.style.setProperty('--total-scale-factor',String(viewport.scale*viewport.userUnit))
        canvas.width=Math.ceil(viewport.width*dpr);canvas.height=Math.ceil(viewport.height*dpr)
        canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px'
        wrap.replaceChildren(canvas,text)
        const render=page.render({canvas,viewport,transform:[dpr,0,0,dpr,0,0]})
        stop=()=>render.cancel()
        await render.promise
        if(cancelled)return
        layer=new lib.TextLayer({container:text,viewport,textContentSource:page.streamTextContent()})
        await layer.render()
        if(!cancelled&&initial?.kind==='text'&&initial.page===number)locateText(text,initial)
      }catch{if(!cancelled)setError('此页未能完整显示，请下载 PDF 查看')}
    }
    void paint(pdf)
    return ()=>{cancelled=true;stop?.();layer?.cancel()}
  },[pdf,width,number,zoom,initial])
  return <div className="rc-pdf-reader" ref={stage}>
    <div className="rc-hstack rc-doc-controls">
      {pdf&&<Pages page={number} count={pdf.numPages} go={n=>{setNumber(n);onSelect({kind:'page',page:n})}}/>}
      <button disabled={!pdf} onClick={()=>onSelect({kind:'page',page:number})}>引用本页</button>
      <button className="rc-auto" aria-pressed={draw} onClick={()=>setDraw(!draw)}><Scan size={14}/>{draw?'退出框选':'框选区域'}</button>
      <button onClick={()=>scale(zoom>=2?1:zoom+.25)}><Maximize size={13}/>{zoom*100}%</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {!pdf&&!error&&<p>正在载入 PDF…</p>}
    <Region page={number} point={point} onSelect={onSelect} enabled={draw}>
      <div ref={rendered} className="rc-pdf-page" onMouseUp={()=>{
        if(!draw){const sel=selectedText(rendered.current?.querySelector('.rc-pdf-layer')||null,number);if(sel)onSelect(sel)}
      }}/>
    </Region>
  </div>
}
function MediaReader({url,kind,initial,onSelect}:{url:string;kind:string;initial?:ReviewPoint;onSelect:(p:ReviewPoint)=>void}){
  const ref=useRef<HTMLVideoElement>(null)
  const [failed,setFailed]=useState(false)
  const mediaProps={src:url,controls:true,preload:'metadata',onError:()=>setFailed(true),onLoadedMetadata:()=>{
    if(ref.current&&initial?.kind==='time')ref.current.currentTime=initial.seconds||0
  }}
  return <div className="rc-file-media">
    {kind==='video'?<video ref={ref} {...mediaProps}/>:<audio ref={ref} {...mediaProps}/>}
    <div className="rc-hstack">{failed?<p role="alert">浏览器不能播放此格式，请下载原件</p>:<button onClick={()=>{
      if(!ref.current)return
      ref.current.pause()
      onSelect({kind:'time',seconds:Math.round(ref.current.currentTime*1000)/1000})
    }}>引用当前时间点</button>}</div>
  </div>
}

function PlainReader({text,page,initial,onSelect}:{text:string;page?:number;initial?:ReviewPoint;onSelect:(p:ReviewPoint)=>void}){
  const el=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(initial?.kind==='text'&&initial.page===page)locateText(el.current,initial)},[page,initial])
  const select=()=>{const sel=selectedText(el.current,page);if(sel)onSelect(sel)}
  return <div ref={el} className="rc-plain-doc" onMouseUp={select} onKeyUp={select}>{text||'空白页'}</div>
}
export function FileReview({target,close,open}:{target:FileTarget;close:()=>void;open:(m:AgentMessage)=>void}){
  const {source,file,message,point:initial}=target
  const url='/api/agents/messages/'+encodeURIComponent(source)+'/attachments/'+encodeURIComponent(file)
  const [preview,setPreview]=useState<Preview>()
  const [point,select]=useState<ReviewPoint>(initial||{kind:'file'})
  const [page,setPage]=useState(initial?.page||1)
  const [sheet,setSheet]=useState(initial?.sheet||0)
  const [content,setContent]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const ref=useRef<HTMLDialogElement>(null)
  const posting=useRef(false)
  useEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    const abort=new AbortController()
    fetch(url+'/preview',{signal:abort.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error('未找到附件，原消息可能已撤回')
      return readAgentResponse<Preview>(r)
    }).then(setPreview).catch(e=>{if(!abort.signal.aborted)setError(e.message)})
    return ()=>{abort.abort();dialog.close()}
  },[url])
  async function submit(){
    if(!preview||posting.current||!content.trim())return
    posting.current=true;setBusy(true);setError('')
    try{
      const data=await sendAgentMessage({channel:message.channel,content:content.trim(),thread:message.thread||message.id,discussion:message.discussion?message.taskId:undefined,
        reference:{message:source,file,label:preview.file.name,point},quoteId:source},[])
      if(data.message)open(data.message)
      close()
    }catch(e){setError((e as Error).message)}
    finally{posting.current=false;setBusy(false)}
  }
  return <dialog ref={ref} className="rc-file-review" aria-label="附件预览与引用" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header className="rc-hstack">
      <strong>{preview?.file.name||'附件预览'}</strong>
      {preview&&<a title="下载原件" aria-label="下载原件" href={url+'?download=1'} download={preview.file.name}><Download size={16}/></a>}
      <button disabled={busy} aria-label="关闭附件预览" onClick={close}><X size={16}/></button>
    </header>
    {error&&<div role="alert" className="rc-review-error">{error}</div>}
    {preview?.notice&&<div className="rc-review-note">{preview.notice}</div>}
    <div className="rc-file-reader">
      {!preview&&!error&&<p>载入附件…</p>}
      {preview&&(preview.kind==='binary'?<div className="rc-review-empty"><Download size={25}/>可下载原件，或直接引用整个文件。</div>:
        preview.kind==='pdf'?<PdfReader url={url} initial={initial} point={point} onSelect={select}/>:
        preview.kind==='image'?<><div className="rc-hstack rc-doc-controls"><small>拖动框选要讨论的区域</small></div>
          <Region point={point} onSelect={select} enabled><img src={url} alt={preview.file.name} draggable={false} onError={()=>setError('图片无法显示，请下载原件')}/></Region></>:
        preview.kind==='audio'||preview.kind==='video'?<MediaReader url={url} kind={preview.kind} initial={initial} onSelect={select}/>:
        preview.kind==='text'?<PlainReader text={preview.content||''} initial={initial} onSelect={select}/>:
        preview.pages?<><div className="rc-hstack rc-doc-controls"><Pages page={page} count={preview.pages.length} go={n=>{setPage(n);select({kind:'page',page:n})}}/>
          <button onClick={()=>select({kind:'page',page})}>引用本页</button></div><PlainReader page={page} text={preview.pages[page-1]} initial={initial} onSelect={select}/></>:
        <>{preview.sheets&&<div className="rc-hstack rc-doc-controls">
          <select aria-label="切换工作表" value={sheet} onChange={e=>{setSheet(Number(e.target.value));select({kind:'file'})}}>
            {preview.sheets.map((s,i)=><option key={i} value={i}>{s.title}</option>)}
          </select>
        </div>}
        <ReviewDocument interactive key={sheet} kind={preview.kind} content={preview.content||''} table={preview.sheets?.[sheet]?.rows} sheet={preview.sheets?sheet:undefined}
          point={point} focus={(initial?.sheet||0)===sheet?initial:undefined} onSelect={p=>select(p||{kind:"file"})}/></>)}
    </div>
    {preview&&<footer>
      <div className="rc-hstack">
        <Quote size={14}/><small title={pointLabel(point)}>{pointLabel(point)}</small>
        {point.kind!=='file'&&<button aria-label="取消选区" onClick={()=>select({kind:'file'})}><X size={12}/></button>}
      </div>
      <form onSubmit={e=>{e.preventDefault();void submit()}}>
        <textarea aria-label="回复附件" rows={2} placeholder="选中内容或位置，在原消息列中回复…" value={content} disabled={busy}
          onChange={e=>setContent(e.target.value)} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing)void submit()}}/>
        <button aria-label="发送附件引用" type="submit" disabled={busy||!content.trim()}><Send size={17}/></button>
      </form>
    </footer>}
  </dialog>
}

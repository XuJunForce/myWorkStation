import { useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import { ChevronLeft, ChevronRight, MousePointer2 } from 'lucide-react'
import type { ReviewPoint } from './agentWorkspaceApi'
import './review.css'

const markdown=new Marked({breaks:true,gfm:true})
// Documents are untrusted. Display content only, never a live document with
// forms, navigable URLs, remote images, script or global style rules.
export function readableHTML(body:string,kind:string){
  const rendered=kind==='markdown'?markdown.parse(body,{async:false}):body
  const fragment=DOMPurify.sanitize(rendered,{
    RETURN_DOM_FRAGMENT:true,
    USE_PROFILES:{html:true,svg:true},
    FORBID_TAGS:['style','iframe','audio','video','source','object','embed','input','button','select','textarea','form','link','meta','foreignObject','use','animate','animateTransform','set'],
    FORBID_ATTR:['style','class','id','name','tabindex','srcset','href','xlink:href','autofocus','download','target','contenteditable','srcdoc','formaction','ping','action'],
    ALLOW_DATA_ATTR:false
  })
  const div=document.createElement('div')
  div.appendChild(fragment)
  div.querySelectorAll('[src]').forEach(el=>{
    if(el.tagName!=='IMG'||!/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(el.getAttribute('src')||''))el.removeAttribute('src')
  })
  return div.innerHTML
}

export function pointLabel(p?:ReviewPoint){
  if(!p)return ''
  const range=p.start===p.end?String(p.start):p.start+'–'+p.end
  const page=p.page?'第 '+p.page+' 页':''
  const q=p.quote?.trim()
  switch(p.kind){
    case 'text':return [page,q?'「'+q+'」':'选中文字'].filter(Boolean).join(' · ')
    case 'time':{
      const seconds=p.seconds??0
      return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')+'.'+Math.floor(seconds*10)%10
    }
    case 'element':return '元素 '+(q||p.start)
    case 'lines':return '第 '+range+' 行'
    case 'rows':return (p.sheet!==undefined?'表 '+(p.sheet+1)+' · ':'')+'第 '+range+' 行'
    case 'region':return page+' 选区'
    case 'page':return page
    default:return '整个文件'
  }
}
export function selectedText(el:HTMLElement|null,page?:number):ReviewPoint|undefined{
  const s=window.getSelection()
  if(!el||!s||!s.rangeCount||s.isCollapsed||!s.toString().trim())return
  const range=s.getRangeAt(0)
  if(!el.contains(range.startContainer)||!el.contains(range.endContainer))return
  const prefix=document.createRange()
  prefix.selectNodeContents(el)
  prefix.setEnd(range.startContainer,range.startOffset)
  const start=prefix.toString().length
  return {kind:'text',quote:range.toString().slice(0,1000),start,end:start+range.toString().length,page}
}
export function locateText(el:HTMLElement|null,p:ReviewPoint){
  if(!el||p.kind!=='text')return
  let start=p.start??0, end=p.end??start
  if(p.quote&&(!end||!el.textContent?.startsWith(p.quote,start))){
    const offset=el.textContent?.indexOf(p.quote)??-1
    if(offset<0)return
    start=offset;end=offset+p.quote.length
  }
  const tree=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
  const range=document.createRange()
  let offset=0,found=false
  while(tree.nextNode()){
    const node=tree.currentNode
    const size=node.textContent?.length||0
    if(!found&&start<=offset+size){range.setStart(node,start-offset);found=true}
    if(found&&end<=offset+size){
      range.setEnd(node,Math.max(0,end-offset))
      const s=window.getSelection()
      s?.removeAllRanges();s?.addRange(range)
      range.startContainer.parentElement?.scrollIntoView({block:'center',inline:'nearest'})
      return
    }
    offset+=size
  }
}

export function splitTable(body:string,separator=','){
  const rows:string[][]=[]
  let field='',quoted=false,row:string[]=[]
  const push=()=>{if(row.length<256)row.push(field);field=''}
  for(let n=0;n<body.length;n++){
    const c=body[n]
    if(c==='"'){
      if(quoted&&body[n+1]==='"'){field+='"';n++}
      else if(!field||quoted)quoted=!quoted
      else field+=c
    }else if(!quoted&&c===separator)push()
    else if(!quoted&&(c==='\n'||c==='\r')){
      push();rows.push(row);row=[]
      if(c==='\r'&&body[n+1]==='\n')n++
    }else field+=c
  }
  if(field||row.length){push();rows.push(row)}
  return rows
}
type Props={interactive?:boolean;kind:string;content:string;point?:ReviewPoint;focus?:ReviewPoint;onSelect?:(p?:ReviewPoint)=>void;table?:string[][];sheet?:number}
export function ReviewDocument({interactive,kind,content,table,sheet,point,focus,onSelect}:Props){
  const rich=kind==='markdown'||kind==='html'
  const html=useMemo(()=>rich?readableHTML(content,kind):'',[kind,content,rich])
  const lines=useMemo(()=>table||(rich?[]:kind==='csv'||kind==='tsv'?splitTable(content,kind==='csv'?',':'\t'):content.split(/\r?\n/).map(line=>[line])),[table,rich,kind,content])
  const wrap=useRef<HTMLDivElement>(null)
  const [element,setElement]=useState(false)
  const [preview,showPreview]=useState<string>()
  useEffect(()=>{showPreview(undefined)},[focus,content])
  const anchor=useRef(0)
  const [page,setPage]=useState(0)
  const count=150
  const pages=Math.ceil(lines.length/count)
  const tabular=!!table||kind==='csv'||kind==='tsv'
  const upper=Math.max(0,pages-1)
  const current=Math.min(upper,page)
  const first=current*count
  useEffect(()=>{
    if(!focus)return
    if(focus.kind==='rows'||focus.kind==='lines')setPage(Math.max(0,Math.floor(((focus.start||1)-1)/count)))
    const frame=requestAnimationFrame(()=>{
      if(focus.kind==='text')locateText(wrap.current,focus)
      else if(focus.kind==='element'){
        const target=wrap.current?.querySelectorAll('*').item(focus.start||0)
        target?.scrollIntoView({block:'center'})
        target?.animate([{outline:'3px solid #ffcf25'},{outline:'3px solid transparent'}],{duration:2500})
      }else wrap.current?.querySelector('[data-picked=true]')?.scrollIntoView({block:'center'})
    })
    return ()=>cancelAnimationFrame(frame)
  },[focus,html,lines])
  if(rich&&kind==='html'&&interactive&&preview!==undefined&&preview===content)return <div className="rc-html-preview">
    <div className="rc-hstack rc-doc-controls"><small>交互预览 · 请勿输入敏感信息</small>
      <button type="button" className="rc-auto" onClick={()=>showPreview(undefined)}>返回批注</button></div>
    <iframe sandbox="allow-scripts" title="HTML 交互预览" referrerPolicy="no-referrer" src="/api/agents/review-preview"
      onLoad={e=>e.currentTarget.contentWindow?.postMessage(preview,'*')}/>
  </div>
  if(rich)return <>
    {kind==='html'&&onSelect&&<div className="rc-hstack rc-doc-controls">
      <button type="button" aria-pressed={element} onClick={()=>setElement(!element)}><MousePointer2 size={13}/>选元素</button>
      {interactive&&<button type="button" className="rc-auto" onClick={()=>{
        if(window.confirm('交互预览会在隔离窗口中运行此版本的内嵌脚本。仅打开来源可信的内容，请勿在预览中输入密码等敏感信息。')){setElement(false);showPreview(content)}
      }}>交互预览</button>}
    </div>}
    <div ref={wrap} className={'rc-rich-doc'+(element?' selecting':'')} onMouseUp={()=>{
      if(!element){const p=selectedText(wrap.current);if(p)onSelect?.(p)}
    }} onKeyUp={()=>{const p=selectedText(wrap.current);if(p)onSelect?.(p)}} onClick={e=>{
      e.preventDefault()
      if(!element||!(e.target instanceof Element)||e.target===e.currentTarget)return
      const el=e.target
      onSelect?.({kind:'element',start:Array.from(e.currentTarget.querySelectorAll('*')).indexOf(el),quote:(el.textContent||el.getAttribute('alt')||el.tagName).slice(0,400)})
      setElement(false)
    }} dangerouslySetInnerHTML={{__html:html}}/>
  </>
  const pick=(idx:number,range:boolean)=>{
    if(!onSelect)return
    if(!range||!anchor.current)anchor.current=idx
    const start=Math.min(idx,anchor.current),end=Math.max(idx,anchor.current)
    const quote=lines.slice(start-1,Math.min(start+10,end)).map(r=>r.join(' · ')).join('\n').slice(0,1000)
    onSelect({kind:tabular?'rows':'lines',sheet,start,end,quote})
  }
  return <div className="rc-line-doc" ref={wrap}>
    <div className="rc-hstack rc-doc-controls">
      <small>{lines.length} 行{onSelect&&' · 按住 Shift 可连续选行'}</small>
      {pages>1&&<><button className="rc-auto" type="button" aria-label="上一组行" onClick={()=>setPage(current-1)} disabled={!current}><ChevronLeft size={13}/></button>
      <small>{current+1} / {pages}</small><button type="button" aria-label="下一组行" onClick={()=>setPage(current+1)} disabled={current>=upper}><ChevronRight size={13}/></button></>}
    </div>
    <table><tbody>{lines.slice(first,first+count).map((row,i)=>{
      const idx=i+first+1
      const selected=point&&(point.kind==='rows'||point.kind==='lines')&&(sheet??0)===(point.sheet??0)&&idx>=(point.start||0)&&idx<=(point.end||0)
      return <tr key={idx} data-picked={!!selected} onClick={e=>pick(idx,e.shiftKey)}>
        <th scope="row"><button type="button" aria-label={'选择第 '+idx+' 行'} aria-pressed={selected} disabled={!onSelect}>{idx}</button></th>
        {row.map((v,j)=><td key={j}>{v||' '}</td>)}
      </tr>
    })}</tbody></table>
  </div>
}

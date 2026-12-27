import {useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react'
import {generateHTML, type Extensions} from '@tiptap/core'
import {ArrowLeft, Check, Eye, Search, X} from 'lucide-react'
import {WritingDialog} from './WritingDialog'
import {sizePreviewTable} from './DocumentPreview'
import {safeHTML} from './formats'
import {categories, hasDiagram, matchTemplate, type Category, type WritingTemplate} from './templateCatalog'
import {TemplateThumbnail, coverURL} from './TemplateThumbnail'

const filters=['文档','图文模板','画板模板'] as const
type Filter=typeof filters[number]
type GalleryProps={
  initialQuery:string
  personal:WritingTemplate[]
  catalog:WritingTemplate[]
  extensions:Extensions
  error:string
  onApply:(item:WritingTemplate)=>void
  onClose:()=>void
}

function LibraryIcon(){
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20">
    <circle cx="6.5" cy="11.6" r="5.4" fill="#6668e8"/>
    <rect x="9.6" y=".8" width="10.2" height="10.2" rx="1.7" transform="rotate(16 9.6 .8)" fill="#f7ba1e"/>
    <path d="M11.6 9q.9-1.6 1.8 0l4.7 8q.9 1.7-1 1.7H7.8q-1.9 0-1-1.7Z" fill="#f25b55"/>
  </svg>
}

function DocumentIcon({icon}:{icon?:string}){
  if(icon)return <span className="template-emoji" aria-hidden="true">{icon}</span>
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
    <path d="M2 2a1 1 0 0 1 1-1h9a4 4 0 0 1 4 4v11a1 1 0 0 1-1 1H6a4 4 0 0 1-4-4Z" fill="#4e83fd"/>
    <path d="M6 6.5h6M6 9h6m-6 2.5h3.5" stroke="white" strokeLinecap="round"/>
  </svg>
}

function TypeFilter({value,onChange}:{value:Filter;onChange:(value:Filter)=>void}){
  const [open,setOpen]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const menu=useRef<HTMLDivElement>(null)
  const close=()=>{setOpen(false);trigger.current?.focus({preventScroll:true})}
  useLayoutEffect(()=>{
    if(open)menu.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({preventScroll:true})
  },[open])
  return <div className="template-type-filter" data-local-escape={open?'':undefined}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}}
    onKeyDown={e=>{
      if(e.key==='Escape'&&open){e.preventDefault();close();return}
      if(!['ArrowDown','ArrowUp'].includes(e.key))return
      e.preventDefault()
      if(!open){setOpen(true);return}
      const options=Array.from(menu.current!.querySelectorAll('button'))
      const index=options.indexOf(e.target as HTMLButtonElement)
      options[(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length]?.focus()
    }}>
    <button ref={trigger} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {value}<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <path d="M5.4 10V7L1.9 5.1Q1.6 4.9 1.6 4.4V2.6Q1.6 1.7 2.5 1.7h9q.9 0 .9.9v1.8q0 .5-.3.7L8.6 7v5.4"
          stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.2"/>
      </svg>
    </button>
    {open&&<div role="menu" aria-label="模板类型" ref={menu}>
      {filters.map(type=><button key={type} role="menuitemradio" aria-checked={value===type}
        onClick={()=>{onChange(type);close()}}>{type}{type===value&&<Check size={15}/>}</button>)}
    </div>}
  </div>
}

// Keep arrow-key navigation in visual rows when a resize changes the grid.
function moveChoice(event:KeyboardEvent<HTMLDivElement>){
  if(event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||event.nativeEvent.isComposing)return
  const button=event.target as HTMLElement
  if(!button.matches('.template-choice,.template-inspect')||!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(event.key))return
  const current=button.closest('.template-card')?.querySelector<HTMLButtonElement>('.template-choice')
  if(!current)return
  event.preventDefault()
  const choices=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.template-choice'))
  const index=choices.indexOf(current)
  if(event.key==='ArrowUp'||event.key==='ArrowDown'){
    // Each section starts a fresh row, even when the preceding row is incomplete.
    const {x,y}=current.getBoundingClientRect()
    const step=event.key==='ArrowDown'?1:-1
    let row:number|undefined, distance=Infinity, target=current
    for(let i=index+step;choices[i];i+=step){
      const rect=choices[i].getBoundingClientRect()
      if(rect.y===y)continue
      row??=rect.y
      if(rect.y!==row)break
      const dx=Math.abs(rect.x-x)
      if(dx<distance){distance=dx;target=choices[i]}
    }
    target.focus()
    return
  }
  const next=event.key==='Home'?0:event.key==='End'?choices.length-1:index+(event.key==='ArrowRight'?1:-1)
  choices[next]?.focus()
}

const categoryLabel=(category:Category)=>(
  <>{category==='最新'&&<span aria-hidden="true">🆕</span>}{category==='先进团队实践'&&<span aria-hidden="true">🔥</span>}{category}</>
)
const sectionInfo:Partial<Record<Category,string>>={最新:'最近更新模板',热门模板:'最受用户欢迎的模板'}

function TemplateDetails({item,extensions,onApply,onClose,error}:Pick<GalleryProps,'extensions'|'onApply'|'onClose'|'error'>&{
  item:WritingTemplate
}){
  const html=useMemo(()=>{
    try {
      const copy=document.createElement('template')
      copy.innerHTML=safeHTML(generateHTML(item.content,extensions))
      for(const link of copy.content.querySelectorAll('a'))link.removeAttribute('href')
      for(const control of copy.content.querySelectorAll('input'))control.disabled=true
      for(const icon of copy.content.querySelectorAll('.callout-icon')){
        for(const key of ['role','tabindex','title','aria-label'])icon.removeAttribute(key)
      }
      for(const table of copy.content.querySelectorAll('table')){
        sizePreviewTable(table,'detail')
        const wrapper=document.createElement('div')
        wrapper.className='tableWrapper'
        table.replaceWith(wrapper)
        wrapper.append(table)
      }
      return {__html:copy.innerHTML}
    }catch{return null}
  },[item,extensions])
  return <WritingDialog className="template-details" label="模板预览" onClose={onClose}>
    <header>
      <button onClick={onClose} aria-label="返回模板库"><ArrowLeft size={18}/></button>
      <h2>{item.title}</h2>
      <button className="writing-primary" disabled={!html} onClick={()=>onApply(item)}>使用模板</button>
      <button onClick={onClose} aria-label="关闭模板预览"><X size={20}/></button>
    </header>
    {error&&<p role="alert">{error}</p>}
    <div className="template-detail-scroll" tabIndex={0}>
      <article className="source-document">
        {item.cover&&<img alt="" src={coverURL(item)}/>}
        <h1>{item.title}</h1>
        {html?<div className="writing-area" dangerouslySetInnerHTML={html}/>:<p role="alert">暂时无法预览此模板</p>}
      </article>
    </div>
  </WritingDialog>
}

export function TemplateLibrary({initialQuery,catalog,personal,extensions,onApply,onClose,error}:GalleryProps){
  const [category,setCategory]=useState<Category>('推荐')
  const [filter,setFilter]=useState<Filter>('文档')
  const [query,setQuery]=useState(initialQuery)
  const [preview,setPreview]=useState<WritingTemplate|null>(null)
  const results=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const searching=!!query.trim()
  const sections=useMemo(()=>{
    const matches=(item:WritingTemplate)=>filter==='文档'||(filter==='画板模板')===hasDiagram(item)
    const items=[...personal,...catalog].filter(matches)
    if(searching)return [{label:'搜索结果',items:items.filter(item=>matchTemplate(item,query))}]
    const groups:Category[]=category==='推荐'?['推荐','最新','热门模板']:[category]
    return groups.map(group=>{
      const entries=items.filter(item=>item.categories.includes(group))
      return {
        label:group==='推荐'?'为你推荐':group,category:group,
        items:category==='推荐'&&group==='热门模板'?entries.slice(0,1):entries,
        description:category==='推荐'?sectionInfo[group]:undefined,
      }
    }).filter(section=>section.items.length)
  },[personal,catalog,searching,query,category,filter])
  const hasResults=sections.some(section=>section.items.length)
  const select=(next:Category)=>{
    setCategory(next);setQuery('')
    results.current?.scrollTo(0,0)
  }
  useLayoutEffect(()=>{results.current?.scrollTo(0,0)},[filter,query])
  useLayoutEffect(()=>{
    if(initialQuery)input.current?.focus({preventScroll:true})
  },[initialQuery])
  const reset=()=>{setFilter('文档');select('推荐')}
  return <>
    <WritingDialog className="template-library" label="模板库" onClose={onClose}>
      <section aria-label="文档模板" className="template-library-shell">
        <header className="template-library-header">
          <h2 tabIndex={-1}><LibraryIcon/>模板库</h2>
          <label>
            <Search size={17} aria-hidden="true"/>
            <input type="search" ref={input} placeholder="搜索模板" aria-label="搜索模板" value={query}
              onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
                if(!e.nativeEvent.isComposing&&(e.key==='Enter'||e.key==='ArrowDown')&&hasResults){
                  e.preventDefault()
                  results.current?.querySelector<HTMLButtonElement>('.template-choice')?.focus()
                }
              }}/>
            {query&&<button aria-label="清空搜索" onClick={()=>{setQuery('');input.current?.focus()}}><X size={15}/></button>}
          </label>
          <div className="template-library-tools">
            <TypeFilter value={filter} onChange={setFilter}/>
            <span aria-hidden="true"/>
            <button aria-label="关闭模板库" onClick={onClose}><X size={22}/></button>
          </div>
        </header>
        <nav aria-label="模板分类">
          {categories.map(group=><button key={group} aria-label={group} aria-current={!searching&&group===category?'page':undefined}
            onClick={()=>select(group)}>{categoryLabel(group)}</button>)}
        </nav>
        <div className="template-results" ref={results} onKeyDown={moveChoice}>
          {error&&<p role="alert">{error}</p>}
          {hasResults?sections.map(section=><section key={section.label} className="template-group" aria-label={section.label}>
            <header>
              <h3>{'category' in section&&section.category==='最新'?categoryLabel('最新'):section.label}</h3>
              {'description' in section&&section.description&&<span>{section.description}</span>}
              {searching&&<span role="status">{section.items.length} 个模板</span>}
              {category==='推荐'&&section.label==='最新'&&<button onClick={()=>select('最新')}>查看更多</button>}
            </header>
            <div className="template-grid">
              {section.items.map(item=><div className="template-card" role="group" aria-label={item.title} key={item.id}>
                <button className="template-choice" aria-label={item.title} onClick={()=>onApply(item)}>
                  <span className="template-card-title"><DocumentIcon icon={item.icon}/><span title={item.title}>{item.title}</span></span>
                  <TemplateThumbnail item={item} extensions={extensions}/>
                  <span className="template-footnote" title={item.referenceUses?'飞书模板库截图中的使用量，仅作参考':undefined}>
                    {item.referenceUses?item.referenceUses+' 万人已使用':item.categories.find(c=>c!=='热门模板')||'文档'}
                  </span>
                  <span className="template-use">使用</span>
                </button>
                <button className="template-inspect" aria-label="预览" aria-description={item.title} onClick={()=>setPreview(item)}>
                  <Eye size={15}/>预览
                </button>
              </div>)}
            </div>
          </section>):<div className="template-empty" role="status">
            <LibraryIcon/>
            {searching?'没有匹配的模板':category==='我的模板'&&personal.length===0?'还没有个人模板':category==='与我共享'?'暂无共享模板':'这个分类下没有匹配的模板'}
            {!searching&&category==='我的模板'&&!personal.length&&<small>在文档的「更多」菜单中选择「转换为模板」，即可在这里使用。</small>}
            {!searching&&category==='与我共享'&&<small>本地工作空间未连接飞书共享模板。</small>}
            <button onClick={reset}>查看推荐模板</button>
          </div>}
        </div>
      </section>
    </WritingDialog>
    {preview&&<TemplateDetails item={preview} extensions={extensions} onApply={onApply} error={error} onClose={()=>setPreview(null)}/>}
  </>
}

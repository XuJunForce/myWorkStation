import {useMemo, useRef, useState} from 'react'
import {LayoutGrid, Presentation, Search, X} from 'lucide-react'
import type {Editor, JSONContent} from '@tiptap/core'
import {closeHistory} from '@tiptap/pm/history'
import {TextSelection} from '@tiptap/pm/state'
import {openBoard} from './whiteboard/extension'
import {type HomeItem, homeTitle} from './DocumentPreview'
import {createCatalog, matchTemplate, quickTemplates, type WritingTemplate} from './templateCatalog'
import {TemplateThumbnail} from './TemplateThumbnail'
import {TemplateLibrary} from './TemplateLibrary'
import './templateLibrary.css'

export function emptyDocument(value?:JSONContent){
  return !value?.content?.length || (value.content.length===1 && value.content[0].type==='paragraph' && !value.content[0].content?.length)
}

// A copied document must neither reuse source block identities nor inherit folds.
function cloneTemplate(source:JSONContent) {
  const copy=structuredClone(source)
  const reset=(node:JSONContent)=>{
    if(node.attrs){delete node.attrs.blockUid;delete node.attrs.folded}
    node.content?.forEach(reset)
  }
  reset(copy)
  return copy
}

function MoreTemplatesIcon() {
  return <svg width="52" height="56" viewBox="0 0 52 56" fill="none" aria-hidden="true">
    <rect x="6" y="6" width="40" height="47" rx="2" fill="currentColor" opacity=".56"/>
    <path d="M15 21h22M15 27h13" stroke="currentColor"/>
    <rect x="4" y="35" width="17.5" height="20" rx=".5" fill="var(--tpl-card)" stroke="currentColor" strokeWidth=".6"/>
    <path d="M8 40h10M8 44.5h10M8 49h10" stroke="currentColor" strokeWidth="2" opacity=".6"/>
    <circle cx="43" cy="11" r="9" fill="#4e83fd"/>
    <path d="m41.5 8 3 3-3 3" stroke="white" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

export function DocumentTemplates({editor,saved=[]}:{editor:Editor;saved?:HomeItem[]}){
  const [query,setQuery]=useState('')
  const [hidden,setHidden]=useState(false)
  const [error,setError]=useState('')
  const [library,setLibrary]=useState(false)
  const opener=useRef<HTMLElement|null>(null)
  const catalog=useMemo(createCatalog,[])
  const personal=useMemo(()=>saved.filter(t=>!t.deleted && t.content && !emptyDocument(t.content)).map((t):WritingTemplate=>({
    id:t.id,title:homeTitle(t),keywords:'我的模板 本地模板',categories:['我的模板'],content:t.content!,text:t.text,icon:t.icon,
  })),[saved])
  const searching=!!query.trim()
  const displayed=(searching ? [...personal,...catalog].filter(item=>matchTemplate(item,query)) : [...personal,...quickTemplates]).slice(0,4)

  function apply(template:WritingTemplate){
    if(editor.isDestroyed || !editor.isEditable || !emptyDocument(editor.getJSON())){
      setError('文档已发生变化，请在可编辑的空白文档中使用模板。')
      return
    }
    try{
      const {state}=editor
      const content=state.schema.nodeFromJSON(cloneTemplate(template.content))
      content.check()
      const tr=closeHistory(state.tr).replaceWith(0,state.doc.content.size,content.content)
      tr.setSelection(TextSelection.atStart(tr.doc))
      editor.view.dispatch(tr.scrollIntoView())
      editor.view.dispatch(closeHistory(editor.state.tr))
      setLibrary(false)
      setQuery('')
      requestAnimationFrame(()=>{if(!editor.isDestroyed&&editor.isEditable)editor.view.focus()})
    }catch{
      setError('暂时无法使用此模板，文档内容保持不变。')
    }
  }

  function openLibrary(trigger:HTMLElement){
    setError('')
    opener.current=trigger
    setLibrary(true)
  }
  function closeLibrary(){
    setLibrary(false)
    setError('')
    requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}))
  }

  if(hidden)return <button className="writing-show-templates" onClick={()=>setHidden(false)}><LayoutGrid size={15}/>显示模板</button>
  return <>
    <section className="writing-templates" aria-label={library?undefined:'文档模板'} onKeyDown={event=>{
      if(event.nativeEvent.isComposing || event.key!=='Escape')return
      event.preventDefault()
      event.stopPropagation()
      if(query)setQuery('')
      else editor.view.focus()
    }}>
      <div className="writing-template-header">
        <label>
          <Search size={16}/>
          <input type="search" placeholder="输入关键词搜索模板" aria-label="搜索模板" value={query}
            onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
              if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();openLibrary(e.currentTarget)}
            }}/>
        </label>
        <button className="template-board-link" aria-label="插入画板" title="插入画板" onClick={()=>openBoard(editor)}><Presentation size={15}/>画板</button>
        <button onClick={()=>{setHidden(true);editor.view.focus()}} title="隐藏模板" aria-label="隐藏模板">隐藏</button>
      </div>
      <div className="writing-template-options">
        {displayed.map(item=><button key={item.id} onClick={()=>apply(item)} title={item.title} aria-label={item.title}>
          <span className="writing-template-name">{item.title}</span>
          <TemplateThumbnail item={item} extensions={editor.options.extensions}/>
        </button>)}
        {!displayed.length&&<div role="status">没有匹配的模板<button onClick={()=>setQuery('')}><X size={14}/>清空搜索</button></div>}
        <button className="writing-more-templates" onClick={e=>openLibrary(e.currentTarget)} aria-haspopup="dialog">
          <MoreTemplatesIcon/>更多模板
        </button>
      </div>
      {error&&!library&&<p role="alert">{error}</p>}
    </section>
    {library&&<TemplateLibrary initialQuery={query} personal={personal} catalog={catalog} extensions={editor.options.extensions}
      error={error} onApply={apply} onClose={closeLibrary}/>}
  </>
}

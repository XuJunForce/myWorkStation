import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Plus, RefreshCw, Search, X } from 'lucide-react'
import { modelCapabilities, runtimeId, useRuntimeModels, type RuntimeModel } from './runtimeModels'

export type RuntimeConfiguration = {model:string;reasoning:string;fastMode:boolean;env:[string,string][];runtimeCommand:string}
export const emptyRuntimeConfiguration = ():RuntimeConfiguration => ({model:'',reasoning:'',fastMode:false,env:[],runtimeCommand:''})
export function runtimeConfigurationBody(config:RuntimeConfiguration) {
 const env:Record<string,string>={}
 for(const [raw,value] of config.env){const key=raw.trim();if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))throw new Error('环境变量名称无效');if(Object.hasOwn(env,key))throw new Error(`环境变量 ${key} 重复`);env[key]=value}
 return {model:config.model.trim(),reasoning:config.reasoning,fastMode:config.fastMode,env,runtimeCommand:config.runtimeCommand.trim()}
}
const effortDescriptions:Record<string,string>={off:'关闭额外推理',minimal:'最少推理，优先响应速度',low:'较轻的推理，响应更快',medium:'平衡速度和推理深度',high:'适合复杂问题的深入推理',xhigh:'更高的推理深度',max:'为高难度任务提供最大推理深度',ultra:'最高推理深度与自动任务委派'}
const effortLabel=(value:string)=>value==='xhigh'?'XHigh':value?value[0].toUpperCase()+value.slice(1):'默认'

// Both forms use this same select, including keyboard navigation and current
// custom model preservation. Option IDs are submitted; labels are display only.
function Choice({label,value,options,onChange,search=false,onCustom,children}:{label:string;value:string;options:RuntimeModel[];onChange:(id:string)=>void;search?:boolean;onCustom?:()=>void;children?:React.ReactNode}) {
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[active,setActive]=useState(0)
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),input=useRef<HTMLInputElement>(null)
 const id=useId(),listId=id+'-list'
 const [placement,setPlacement]=useState<React.CSSProperties>({})
 const visible=options.filter(o=>`${o.label} ${o.id}`.toLowerCase().includes(query.toLowerCase()))
 const close=()=>{setOpen(false);setQuery('');trigger.current?.focus()}
 useLayoutEffect(()=>{
  if(!open)return
  const position=()=>{
   const rect=trigger.current?.getBoundingClientRect();if(!rect)return
   const below=window.innerHeight-rect.bottom-14,above=rect.top-14,up=below<220&&above>below
   const next:React.CSSProperties={position:'fixed',width:Math.min(rect.width,window.innerWidth-24),left:Math.max(12,Math.min(rect.left,window.innerWidth-rect.width-12)),top:up?'auto':rect.bottom+6,bottom:up?window.innerHeight-rect.top+6:'auto',maxHeight:Math.max(100,Math.min(360,up?above:below))}
   setPlacement(previous=>JSON.stringify(previous)===JSON.stringify(next)?previous:next)
  }
  position();window.addEventListener('resize',position);window.addEventListener('scroll',position,true)
  return()=>{window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true)}
 },[open])
 useEffect(()=>{if(open)document.getElementById(listId+'-option-'+active)?.scrollIntoView({block:'nearest'})},[open,active,listId])

 useEffect(()=>{
  if(!open)return
  const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node)){setOpen(false);setQuery('')}}
  document.addEventListener('pointerdown',outside)
  if(search)input.current?.focus()
  return()=>document.removeEventListener('pointerdown',outside)
 },[open,search])
 return <div className="raft-ca-field raft-select-wrap runtime-choice" ref={root} onKeyDown={e=>{
  if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();close()}
  if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();if(!open){setOpen(true);setActive(Math.max(0,visible.findIndex(o=>o.id===value)))}else setActive(i=>e.key==='Home'?0:e.key==='End'?visible.length-1:(i+(e.key==='ArrowDown'?1:-1)+visible.length)%Math.max(1,visible.length))}
  if(e.key==='Enter'&&open){e.preventDefault();if(visible[active]){onChange(visible[active].id);close()}else if(search&&query.trim()){onChange(query.trim());close()}}
 }}>
  <label className="raft-ca-label" id={id}>{label}</label>
  <button ref={trigger} type="button" role="combobox" className={`raft-ca-select-trigger ${open?'open':''}`} aria-labelledby={id} aria-controls={listId} aria-expanded={open} aria-haspopup="listbox" aria-activedescendant={open&&visible[active]?listId+'-option-'+active:undefined} onClick={()=>{setOpen(!open);setQuery('');setActive(Math.max(0,options.findIndex(o=>o.id===value)))}}><span>{options.find(o=>o.id===value)?.label||value||'默认'}</span><ChevronDown size={14}/></button>
  {children}
  {open&&<div className="raft-ca-dropdown-popover runtime-choice-popover" style={placement}>
   {search&&<label className="runtime-model-search"><Search size={14}/><input ref={input} aria-label="搜索模型" value={query} onChange={e=>{setQuery(e.target.value);setActive(0)}} placeholder="搜索模型或填写模型 ID"/></label>}
   <div role="listbox" aria-label={`选择${label}`} id={listId}>{visible.map((option,i)=><button type="button" role="option" id={listId+'-option-'+i} aria-selected={value===option.id} key={option.id} className={`raft-ca-dropdown-option ${i===active?'keyboard-active':''} ${value===option.id?'active':''}`} onMouseEnter={()=>setActive(i)} onClick={()=>{onChange(option.id);close()}}><span className="raft-ca-option-text">{option.label}{label==='推理强度'&&<small>{effortDescriptions[option.id]}</small>}</span>{value===option.id&&<Check size={14}/>}</button>)}</div>
   {visible.length===0&&<p className="runtime-empty-models">没有匹配的模型</p>}
   {search&&query.trim()&&!options.some(o=>o.id===query.trim())&&<button type="button" className="raft-ca-dropdown-action-btn" onClick={()=>{onChange(query.trim());close()}}>使用「{query.trim()}」作为模型 ID</button>}
   {onCustom&&<button type="button" className="raft-ca-dropdown-action-btn" onClick={()=>{onCustom();close()}}>自定义模型 ID…</button>}
  </div>}
 </div>
}

export function RuntimeConfigurationFields({runtime,value,onChange,initializeDefaults=false,paired=false,apiRoot}:{apiRoot?:string;paired?:boolean;runtime:string;value:RuntimeConfiguration;onChange:React.Dispatch<React.SetStateAction<RuntimeConfiguration>>;initializeDefaults?:boolean}) {
 const catalog=useRuntimeModels(runtime,apiRoot),rt=runtimeId(runtime),capabilities=modelCapabilities(catalog,value.model)
 const [advanced,setAdvanced]=useState(false),[custom,setCustom]=useState(false)
 const previous=useRef(rt)
 const defaultsPending=useRef(initializeDefaults)
 const picked=useRef({model:false,reasoning:false})
 const model=value.model
 useLayoutEffect(()=>{
  if(previous.current!==rt){
   previous.current=rt
   setCustom(false)
   setAdvanced(false)
   defaultsPending.current=true
   picked.current={model:false,reasoning:false}
  }
  if(catalog.loading||!rt)return
  // Suggestions are already interactive while the local CLI catalog loads.
  // Only apply untouched defaults and normalize unsupported capabilities.
  const initialize=defaultsPending.current
  defaultsPending.current=false
  const manual=picked.current
  onChange(current=>{
   const selected=initialize&&!manual.model ? current.model||catalog.defaultModel||'' : current.model
   const caps=modelCapabilities(catalog,selected)
   const unsupported=current.reasoning&&!catalog.customReasoning&&!caps.efforts.includes(current.reasoning)
   const reasoning=unsupported||(initialize&&!manual.reasoning&&!current.reasoning) ? caps.defaultEffort : current.reasoning
   const fastMode=current.fastMode&&caps.fastMode
   if(current.model===selected&&current.reasoning===reasoning&&current.fastMode===fastMode)return current
   return {...current,model:selected,reasoning,fastMode}
  })
 },[rt,catalog.loading,catalog.defaultModel,catalog.models,catalog.reasoningEfforts,catalog.fastMode,catalog.customReasoning,model,onChange])
 const update=(patch:Partial<RuntimeConfiguration>)=>{
  if('reasoning' in patch)picked.current={...picked.current,reasoning:true}
  onChange(current=>({...current,...patch}))
 }
 const selectModel=(selected:string)=>{
  picked.current={model:true,reasoning:false}
  const caps=modelCapabilities(catalog,selected)
  onChange(current=>({...current,model:selected,reasoning:caps.defaultEffort,fastMode:caps.fastMode&&current.fastMode}))
 }
 const choices=[{id:'',label:'默认'},...catalog.models]
 if(model&&!choices.some(m=>m.id===model))choices.splice(1,0,{id:model,label:`${model}（当前模型）`})
 const providerCustom=rt==='claude'&&value.env.some(([k])=>['ANTHROPIC_BASE_URL','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN'].includes(k))
 const envValue=(key:string)=>value.env.find(([k])=>k===key)?.[1]||''
 const setEnvValue=(key:string,next:string)=>onChange(current=>({...current,env:[...current.env.filter(([k])=>k!==key),[key,next]]}))
 const providerKeys=['ANTHROPIC_BASE_URL','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN']
 const envRows=value.env.map((pair,index)=>({pair,index})).filter(({pair:[key]})=>!(rt==='claude'&&providerKeys.includes(key)))
 const tokenAuth=value.env.some(([key])=>key==='ANTHROPIC_AUTH_TOKEN')
 return <div className="runtime-config-fields">
  {rt==='claude'&&<div className="raft-ca-field"><label className="raft-ca-label" htmlFor="runtime-provider-mode">提供方</label><select id="runtime-provider-mode" aria-label="提供方" className="raft-ca-input" value={providerCustom?'custom':'default'} onChange={e=>update({env:e.target.value==='default'?value.env.filter(([k])=>!providerKeys.includes(k)):[...value.env.filter(([k])=>!providerKeys.includes(k)),['ANTHROPIC_BASE_URL','https://']]})}><option value="default">默认</option><option value="custom">自定义</option></select><p className="runtime-field-hint">默认模式沿用 Claude Code 的提供方配置。自定义模式仅对这个 Agent 生效。</p>
   {providerCustom&&<div className="runtime-provider-fields"><label>API 地址<input aria-label="提供方 API 地址" type="url" required value={envValue('ANTHROPIC_BASE_URL')} onChange={e=>setEnvValue('ANTHROPIC_BASE_URL',e.target.value)} placeholder="https://api.example.com"/></label><label>认证方式<select aria-label="认证方式" value={tokenAuth?'token':'key'} onChange={e=>update({env:[...value.env.filter(([k])=>!['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN'].includes(k)),[e.target.value==='token'?'ANTHROPIC_AUTH_TOKEN':'ANTHROPIC_API_KEY',envValue(tokenAuth?'ANTHROPIC_AUTH_TOKEN':'ANTHROPIC_API_KEY')]]})}><option value="key">API Key</option><option value="token">Auth Token</option></select></label><label>凭据<input aria-label="提供方凭据" type="password" autoComplete="off" value={envValue(tokenAuth?'ANTHROPIC_AUTH_TOKEN':'ANTHROPIC_API_KEY')} onChange={e=>setEnvValue(tokenAuth?'ANTHROPIC_AUTH_TOKEN':'ANTHROPIC_API_KEY',e.target.value)}/></label></div>}
  </div>}
  <div className="runtime-refresh-field"><Choice label="模型" value={model} options={choices} onChange={selected=>{setCustom(false);selectModel(selected)}} search onCustom={()=>{setCustom(true);selectModel('')}}><p className="runtime-field-hint">{catalog.hint}</p></Choice><button type="button" className="runtime-refresh" aria-label="刷新模型列表" title="刷新模型列表" disabled={catalog.loading} onClick={catalog.refresh}><RefreshCw size={15} className={catalog.loading?'spin':''}/></button></div>
  {custom&&<input autoFocus className="raft-ca-input" aria-label="自定义模型 ID" placeholder="填写当前运行时支持的模型 ID" value={model} onChange={e=>selectModel(e.target.value)}/>}
  {catalog.error&&<p className="runtime-field-hint" role="status">{catalog.error}</p>}
  {capabilities.efforts.length>0&&<div className="runtime-refresh-field"><Choice label="推理强度" value={value.reasoning} options={[{id:'',label:'默认'},...capabilities.efforts.map(id=>({id,label:effortLabel(id)}))]} onChange={reasoning=>update({reasoning})}><p className="runtime-field-hint">可选值取决于所选模型。</p></Choice><button type="button" className="runtime-refresh" aria-label="刷新推理强度列表" title="刷新推理强度列表" disabled={catalog.loading} onClick={catalog.refresh}><RefreshCw size={15} className={catalog.loading?'spin':''}/></button></div>}
  {catalog.customReasoning&&<label className="runtime-command-field">推理强度<input aria-label="推理强度" placeholder="默认（High）" value={value.reasoning} maxLength={32} onChange={e=>update({reasoning:e.target.value})}/><small>该 CLI 未提供推理档位目录，可填写运行时支持的档位；留空使用默认值。</small></label>}
  {!paired&&capabilities.fastMode&&<div className="raft-ca-fast-mode-wrap"><label className="raft-ca-fast-mode-card"><input aria-label="快速模式" type="checkbox" className="raft-ca-checkbox" checked={value.fastMode} onChange={e=>update({fastMode:e.target.checked})}/><div className="raft-ca-fast-mode-info"><strong className="raft-ca-fast-mode-title">快速模式</strong><p className="raft-ca-fast-mode-desc">以更高的单 token 成本换取更快的速度启动此运行时。</p></div></label><p className="raft-ca-fast-mode-note">以更高的单 token 成本换取更快的速度启动此运行时。</p></div>}
  {!paired&&<div className="raft-ca-advanced-wrap"><button type="button" className="raft-ca-advanced-toggle" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}><ChevronRight size={13} className={`raft-ca-advanced-arrow ${advanced?'open':''}`}/>高级</button>
   {advanced&&<div className="raft-ca-advanced-body"><h4>环境变量</h4><p className="runtime-field-hint">这些变量会注入到运行时命令的环境中。</p>{envRows.map(({pair:[key,val],index},n)=><div className="runtime-env-row" key={index}><input aria-label={`变量名 ${n+1}`} placeholder="KEY" value={key} pattern="[A-Za-z_][A-Za-z0-9_]*" required onChange={e=>update({env:value.env.map((p,i)=>i===index?[e.target.value,p[1]]:p)})}/><input aria-label={`变量值 ${n+1}`} placeholder="VALUE" type="password" autoComplete="off" value={val} onChange={e=>update({env:value.env.map((p,i)=>i===index?[p[0],e.target.value]:p)})}/><button type="button" aria-label={`删除变量 ${n+1}`} onClick={()=>update({env:value.env.filter((_,i)=>i!==index)})}><X size={14}/></button></div>)}<button type="button" className="runtime-add-variable" onClick={()=>update({env:[...value.env,['','']]})}><Plus size={15}/>添加变量</button>{rt!=='deepseek'&&rt!=='external'&&<label className="runtime-command-field">启动命令<input aria-label="启动命令" placeholder={rt==='codex'?'codex':rt==='doubao'?'doubao':rt==='hermes'?'hermes-agent':'claude'} value={value.runtimeCommand} onChange={e=>update({runtimeCommand:e.target.value})}/><small>可填写 CLI 路径或带参数的命令，例如 npx @anthropic-ai/claude-code。留空使用默认命令。</small></label>}</div>}
  </div>}
 </div>
}

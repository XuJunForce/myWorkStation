import {Fragment,useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react'
import {createPortal} from 'react-dom'
import {Node, type Editor} from '@tiptap/core'
import {NodeViewWrapper,ReactNodeViewRenderer,type NodeViewProps} from '@tiptap/react'
import {closeHistory} from '@tiptap/pm/history'
import {ChevronDown,Palette,PencilLine,X} from 'lucide-react'
import {countdownAttributes,countdownColors,countdownData,countdownDateTime,countdownDeadline,countdownDigits,countdownField,countdownFields,countdownFromElement,countdownOptions,countdownRemaining,countdownUnits,countdownZone,defaultCountdown,type CountdownData} from './countdown'

const newCountdowns=new WeakMap<Editor,string>()
export function prepareCountdown(editor:Editor){
 const key=crypto.randomUUID()
 newCountdowns.set(editor,key)
 return {type:'countdown',attrs:{key}}
}

function CountdownSettings({data,onClose,onSave}:{data:CountdownData;onClose:()=>void;onSave:(data:CountdownData)=>boolean}){
 const dialog=useRef<HTMLDialogElement>(null),choices=useRef<HTMLDivElement>(null)
 const initial=countdownDateTime(Date.now())
 const [date,setDate]=useState(data.date||initial.date),[time,setTime]=useState(data.time||initial.time)
 const [timing,setTiming]=useState(data.timing),[notify,setNotify]=useState(data.notify)
 const [values,setValues]=useState(()=>countdownFields.map(unit=>String(data[unit])))
 const [drop,setDrop]=useState<number|null>(null),[error,setError]=useState('')
 useLayoutEffect(()=>{dialog.current?.showModal()},[])
 useLayoutEffect(()=>{choices.current?.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({block:'nearest'})},[drop])
 const field=(index:number,value:string)=>setValues(current=>current.map((previous,i)=>i===index?value:previous))
 const confirm=()=>{
  const now=Date.now(),[days,hours,minutes,seconds]=values.map(countdownField)
  const end=countdownDeadline(date,time)
  if(timing==='date'&&(!Number.isFinite(end)||end<now)){setError(`设置的倒计时时间必须晚于当前 ${countdownZone} 的时间`);return}
  const duration=(timing==='date'?(end-now)/1000:days*86400+hours*3600+minutes*60+seconds)+1
  if(onSave({...data,duration,start:now,timing,notify,date,time,days,hours,minutes,seconds}))onClose()
 }
 return createPortal(<dialog ref={dialog} className="writing-countdown-dialog" aria-labelledby="countdown-settings-title"
  onCancel={event=>{event.preventDefault();if(drop!==null)setDrop(null);else onClose()}}
  onMouseDown={event=>{if(event.target===event.currentTarget)onClose();else if(!(event.target as Element).closest('.countdown-number'))setDrop(null)}}>
  <form onSubmit={event=>{event.preventDefault();confirm()}}>
   <header><h2 id="countdown-settings-title">倒计时设置</h2><button type="button" aria-label="关闭" onClick={onClose}><X size={18}/></button></header>
   <fieldset className="countdown-settings-group">
    <label><input type="radio" name="countdown-timing" checked={timing==='duration'} onChange={()=>{setTiming('duration');setError('')}}/>输入倒计时时长</label>
    <div className="countdown-fields">{countdownUnits.map((unit,i)=><div key={unit} className="countdown-number">
     <div className="countdown-number-input">
      <input aria-label={unit} inputMode="numeric" disabled={timing!=='duration'} maxLength={i===0?3:2} value={values[i]} onChange={event=>field(i,event.target.value.replace(/\D/g,''))} onBlur={()=>field(i,String(countdownField(values[i],i)))}/>
      <button type="button" aria-label={`选择${unit}`} disabled={timing!=='duration'} aria-expanded={drop===i} onClick={()=>setDrop(drop===i?null:i)}><ChevronDown size={13}/></button>
     </div><span>{unit}</span>
     {drop===i&&<div ref={choices} className="countdown-number-options" role="listbox" aria-label={`选择${unit}`}>{Array.from({length:countdownOptions[i]},(_,value)=><button key={value} type="button" role="option" aria-selected={Number(values[i])===value} onClick={()=>{field(i,String(value));setDrop(null)}}>{value}{unit}</button>)}</div>}
    </div>)}</div>
   </fieldset>
   <fieldset className="countdown-settings-group">
    <label><input type="radio" name="countdown-timing" checked={timing==='date'} onChange={()=>{setTiming('date');setDrop(null);setError('')}}/>选择具体日期</label>
    <div className="countdown-date"><input type="date" aria-label="日期" disabled={timing!=='date'} value={date} onChange={event=>{setDate(event.target.value);setError('')}}/><input type="time" aria-label="时间" disabled={timing!=='date'} value={time} onChange={event=>{setTime(event.target.value);setError('')}}/><span>{countdownZone}</span></div>
   </fieldset>
   {error&&<div className="countdown-error" role="alert">{error}</div>}
   <footer><label><input type="checkbox" checked={notify} onChange={event=>setNotify(event.target.checked)}/>倒计时结束时显示气泡提醒</label><div><button className="secondary" type="button" onClick={onClose}>取消</button><button className="primary" type="submit">确定</button></div></footer>
  </form>
 </dialog>,document.body)
}

function CountdownView({node,editor,getPos,extension}:NodeViewProps){
 const data=countdownData(node.attrs)
 const [editing,setEditing]=useState(()=>data.key!==null&&newCountdowns.get(editor)===data.key)
 const [palette,setPalette]=useState(false),[editable,setEditable]=useState(editor.isEditable)
 const [left,setLeft]=useState(()=>countdownRemaining(data)),block=useRef<HTMLDivElement>(null)
 const paletteTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
 useEffect(()=>{
  if(data.key&&newCountdowns.get(editor)===data.key)newCountdowns.delete(editor)
  const update=()=>{setEditable(editor.isEditable);if(!editor.isEditable){setEditing(false);setPalette(false)}}
  const observer=new MutationObserver(update)
  observer.observe(editor.view.dom,{attributes:true,attributeFilter:['contenteditable']})
  return()=>{observer.disconnect();clearTimeout(paletteTimer.current)}
 },[editor])
 useEffect(()=>{
  let previous=countdownRemaining(data)
  setLeft(previous)
  if(previous<=0)return
  const timer=setInterval(()=>{
   const next=countdownRemaining(data)
   if(previous===next)return
   setLeft(next);previous=next
   if(next===0){
    clearInterval(timer)
    const bounds=block.current?.getBoundingClientRect(),viewport=block.current?.closest('.document-scroll')?.getBoundingClientRect()
    if(data.notify&&bounds&&bounds.height>0&&viewport&&bounds.bottom>viewport.top&&bounds.top<viewport.bottom)extension.options.onFinished()
   }
  },250)
  return()=>clearInterval(timer)
 },[data.start,data.duration,data.notify,extension])
 const change=(attrs:Partial<CountdownData>)=>{
  const pos=getPos()
  if(!editor.isEditable||typeof pos!=='number')return false
  const current=editor.state.doc.nodeAt(pos)
  if(current?.type!==node.type)return false
  editor.view.dispatch(closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,{...current.attrs,...attrs}))
  return true
 }
 const showPalette=()=>{clearTimeout(paletteTimer.current);setPalette(true)}
 const hidePalette=()=>{paletteTimer.current=setTimeout(()=>setPalette(false),120)}
 const closeSettings=()=>{setEditing(false);if(editor.isEditable)editor.view.focus()}
 const percentage=data.duration?Math.min(1,left/data.duration):0
 const style={'--countdown-color':data.color,'--countdown-wave':`${49-60*percentage}px`} as CSSProperties
 return <NodeViewWrapper ref={block} className="countdown-block" data-type="countdown" contentEditable={false} style={style}>
  <div className="countdown-face" role="timer" aria-label="倒计时">
   {countdownDigits(left).map((value,i)=><Fragment key={countdownUnits[i]}>{i>0&&<span className="countdown-separator" aria-hidden="true">:</span>}<div className="countdown-part"><strong>{value}</strong><span>{countdownUnits[i]}</span></div></Fragment>)}
   <div className="countdown-wave" aria-hidden="true"/>
  </div>
  {editable&&<div className="countdown-tools">
   <button aria-label="倒计时设置" title="设置" onClick={()=>{setPalette(false);setEditing(true)}}><PencilLine size={18}/></button>
   <button aria-label="倒计时颜色" title="颜色" aria-expanded={palette} onPointerEnter={showPalette} onPointerLeave={hidePalette} onClick={showPalette}><Palette size={18}/></button>
  </div>}
  {editable&&palette&&<div className="countdown-palette" role="group" aria-label="倒计时颜色" onPointerEnter={showPalette} onPointerLeave={hidePalette} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setPalette(false)}}}>
   <span>颜色</span><div>{countdownColors.map(([color,label])=><button key={color} aria-pressed={data.color===color} aria-label={label} title={label} style={{background:color}} onClick={()=>{if(data.color!==color)change({color});setPalette(false)}}/>)}</div>
  </div>}
  {editable&&editing&&<CountdownSettings data={data} onSave={change} onClose={closeSettings}/>}
 </NodeViewWrapper>
}

export const Countdown=Node.create<{onFinished:()=>void}>({
 name:'countdown',group:'block',atom:true,selectable:true,
 addOptions:()=>({onFinished:()=>{}}),
 addAttributes:()=>Object.fromEntries(Object.entries(defaultCountdown).map(([key,value])=>[key,{default:value,rendered:false}])),
 parseHTML:()=>[{tag:'div[data-type="countdown"]',getAttrs:element=>countdownFromElement(element,true)}],
 renderHTML:({node})=>{
  const data=countdownData(node.attrs)
  return ['div',{'data-type':'countdown',class:'countdown-block',style:`--countdown-color:${data.color}`,...countdownAttributes(data)},['div',{class:'countdown-face'},...countdownDigits(countdownRemaining(data)).flatMap((value,i)=>[
   ...(i>0?[['span',{class:'countdown-separator'},':']]:[]),['div',{class:'countdown-part'},['strong',{},value],['span',{},countdownUnits[i]]],
  ])]]
 },
 addNodeView(){return ReactNodeViewRenderer(CountdownView)},
})

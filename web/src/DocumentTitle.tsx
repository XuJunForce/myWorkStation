import {useImperativeHandle,useLayoutEffect,useRef,type ChangeEvent,type Ref} from 'react'

export type TitleHistoryAction='undo'|'redo'
type TitleSelection=[number,number,HTMLTextAreaElement['selectionDirection']]
type TitleSnapshot={value:string;selection:TitleSelection}
type InputGroup={type:string;end:number;time:number}
type TitleHistory={
 value:string
 undo:TitleSnapshot[]
 redo:TitleSnapshot[]
 before?:TitleSelection
 group?:InputGroup
 restore?:TitleSelection
}
const emptyHistory=(value:string):TitleHistory=>({value,undo:[],redo:[]})
const titleSelection=(field:HTMLTextAreaElement):TitleSelection=>[field.selectionStart,field.selectionEnd,field.selectionDirection]

// The source title is text on the page: it wraps with the column instead of scrolling in a field.
export function DocumentTitle({value,readOnly,onChange,historyRef,onSelectAllDoc}:{value:string;readOnly:boolean;onChange:(value:string)=>void;historyRef:Ref<(action:TitleHistoryAction)=>void>;onSelectAllDoc?:()=>void}){
 const ref=useRef<HTMLTextAreaElement>(null)
 const history=useRef(emptyHistory(value))

 const moveHistory=(action:TitleHistoryAction)=>{
  const field=ref.current
  if(!field||field.readOnly)return
  const state=history.current,next=state[action].pop()
  if(!next)return
  state[action==='undo'?'redo':'undo'].push({value:state.value,selection:titleSelection(field)})
  state.value=next.value
  state.restore=next.selection
  state.before=state.group=undefined
  onChange(next.value)
 }
 useImperativeHandle(historyRef,()=>moveHistory)

 const changeTitle=(event:ChangeEvent<HTMLTextAreaElement>)=>{
  const field=event.currentTarget,next=field.value.replace(/[\r\n]+/g,' ')
  const state=history.current,after=titleSelection(field),before=state.before??after
  state.before=undefined
  if(next===state.value)return

  const input=event.nativeEvent as InputEvent
  const type=input.isComposing||input.inputType==='insertFromComposition'?'insertCompositionText':input.inputType
  const composition=type==='insertCompositionText'
  const groupable=['insertText','deleteContentBackward','deleteContentForward'].includes(type)
  const time=performance.now()
  const group=state.group
  if(!(group?.type===type&&(composition||groupable&&before[0]===before[1]&&group.end===before[0]&&time-group.time<=700))){
   state.undo.push({value:state.value,selection:before})
   if(state.undo.length>100)state.undo.shift()
  }
  state.redo.length=0
  state.group=composition||groupable?{type,end:after[0],time}:undefined
  state.value=next
  onChange(next)
 }

 useLayoutEffect(()=>{
  const field=ref.current!
  const beforeInput=(event:InputEvent)=>{
   if(event.cancelable&&(event.inputType==='historyUndo'||event.inputType==='historyRedo')){
    event.preventDefault()
    moveHistory(event.inputType==='historyUndo'?'undo':'redo')
   }else history.current.before=titleSelection(field)
  }
  field.addEventListener('beforeinput',beforeInput)
  return()=>field.removeEventListener('beforeinput',beforeInput)
 },[moveHistory])

 useLayoutEffect(()=>{
  const field=ref.current!;let width=-1
  if(history.current.value!==value)history.current=emptyHistory(value)
  const restore=history.current.restore
  if(restore){field.setSelectionRange(...restore);history.current.restore=undefined}
  const fit=()=>{field.style.height='0px';field.style.height=field.scrollHeight+'px'}
  fit()
  const observer=new ResizeObserver(([entry])=>{if(entry.contentRect.width!==width){width=entry.contentRect.width;fit()}})
  observer.observe(field)
  const theme=new MutationObserver(fit);theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-document-theme','data-theme','data-ui-size']})
  document.fonts.addEventListener('loadingdone',fit)
  return()=>{observer.disconnect();theme.disconnect();document.fonts.removeEventListener('loadingdone',fit)}
 },[value])
 return <textarea ref={ref} className="doc-title" aria-label="文档标题" readOnly={readOnly} value={value} rows={1} maxLength={200} placeholder="请输入标题" onKeyDown={event=>{
  if(event.key==='Enter'&&!event.nativeEvent.isComposing)event.preventDefault();
  const isKeyA=event.key.toLowerCase()==='a'||event.code==='KeyA';
  if((event.metaKey||event.ctrlKey)&&!event.shiftKey&&!event.altKey&&isKeyA&&!event.nativeEvent.isComposing){
   const field=event.currentTarget;
   if(field.selectionStart===0&&field.selectionEnd===field.value.length){
    event.preventDefault();
    event.stopPropagation();
    onSelectAllDoc?.();
   }else{
    event.preventDefault();
    event.stopPropagation();
    field.select();
   }
  }
 }} onBlur={()=>{history.current.before=history.current.group=undefined}} onCompositionStart={()=>{history.current.group=undefined}} onChange={changeTitle}/>
}

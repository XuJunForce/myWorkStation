import {useEffect,useRef,useState} from 'react'
import {MAX_FILE,MAX_ITEMS,type Scene} from './model'
import {mergeBoards} from './sync'

// Gesture previews do not enter history. Typing, arrow repeats and sliders
// coalesce within a short interval, but each drag is one independent step.
export function useBoardHistory(initial:Scene,save:(scene:Scene)=>void){
  const [scene,setScene]=useState(initial),current=useRef(initial),lastSaved=useRef(initial)
  const undo=useRef<Scene[]>([]),redo=useRef<Scene[]>([])
  const [error,setError]=useState(''),[pending,setPending]=useState(false)
  const previous=useRef({time:0,key:''}),saveRef=useRef(save)
  saveRef.current=save
  function flush(){
    const value=current.current
    if(lastSaved.current===value){setPending(false);setError('');return true}
    try{
      saveRef.current(value)
      lastSaved.current=value
      setPending(false);setError('')
      return true
    }catch(e){setError((e as Error).message);return false}
  }
  useEffect(()=>{
    if(current.current===lastSaved.current)return
    const timer=setTimeout(flush,420)
    return ()=>clearTimeout(timer)
  },[scene])
  useEffect(()=>{
    const hide=()=>{if(document.hidden)flush()}
    const warn=(event:BeforeUnloadEvent)=>{if(!flush()){event.preventDefault();event.returnValue=true}}
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('beforeunload',warn,true)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('beforeunload',warn,true)
    }
  },[])
  function display(value:Scene){
    current.current=value;setScene(value)
    setPending(lastSaved.current!==value);setError('')
  }
  function receive(remote:Scene){
    const next=current.current===lastSaved.current?remote:mergeBoards(lastSaved.current,current.current,remote)
    if(!next){setError('另一窗口修改了同一图形。请导出本地副本，避免覆盖其他修改。');return false}
    // Undo must never resurrect objects removed in a different window.
    undo.current=[]
    redo.current=[]
    previous.current={time:0,key:''}
    lastSaved.current=remote
    display(JSON.stringify(remote)===JSON.stringify(next)?remote:next)
    return true
  }
  function apply(value:Scene,key=''){
    const before=current.current
    if(before===value)return false
    if(value.items.length>MAX_ITEMS||JSON.stringify(value).length>MAX_FILE){
      setError('画板已达到容量上限，请将部分内容移到其他画板。')
      return false
    }
    const time=Date.now(),prev=previous.current
    if(!key||prev.key!==key||time-prev.time>1200){
      undo.current.push(before)
      if(undo.current.length>100)undo.current.shift()
    }
    previous.current={key,time}
    redo.current=[]
    display(value)
    return true
  }
  function travel(forward=false){
    const source=forward?redo:undo,other=forward?undo:redo,next=source.current.pop()
    if(!next)return
    previous.current={time:0,key:''}
    other.current.push(current.current)
    display(next)
  }
  return {current,scene,apply,receive,items:(items:Scene['items'],key='')=>apply({...current.current,items},key),
    travel,canUndo:undo.current.length>0,canRedo:redo.current.length>0,flush,pending,error}
}


import {useEffect,useState} from 'react'
import {Check,HardDrive,Plus} from 'lucide-react'
import {FolderPickerModal} from './FolderPickerModal'

type Location={id:string;path:string}
type Libraries={locations:Location[];active:string}
export const currentLibrary=()=>document.cookie.split('; ').find(v=>v.startsWith('mws-library='))?.split('=')[1]||'default'
export function DocumentLibraries({onSwitch}:{onSwitch:(id:string)=>Promise<void>}){
 const [selectedLibrary]=useState(currentLibrary)
 const [data,setData]=useState<Libraries>(),[pickerOpen,setPickerOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const request=async(method='GET',body?:object)=>{
  const r=await fetch('/api/libraries',{method,headers:{'Content-Type':'application/json','X-Document-Library':selectedLibrary},body:body?JSON.stringify(body):undefined})
  const result=await r.json();if(!r.ok)throw new Error(result.error||'操作失败，请重试');if(method==='GET'&&result.active!==selectedLibrary)window.location.replace('/settings/library');return result as Libraries
 }
 useEffect(()=>{request().then(setData).catch(e=>setError(e.message))},[])
 const run=async(work:()=>Promise<void>)=>{setBusy(true);setError('');setMessage('');try{await work()}catch(e){setError(e instanceof Error?e.message:'操作失败，请重试')}finally{setBusy(false)}}
 return <div className="document-libraries">
  <div className="settings-row"><div><span>文档库位置</span><small>添加多个文件夹，切换使用。每个文档库独立保存文档、图片和附件。</small></div><div><button disabled={busy||!data} onClick={()=>setPickerOpen(true)} aria-expanded={pickerOpen}><Plus size={15}/>添加位置</button></div></div>
  {!data&&!error&&<p role="status">正在读取…</p>}
  {data?.locations.map(location=><div className="settings-row library-location" key={location.id} data-active={data.active===location.id}>
   <div><span><HardDrive size={16}/>{location.path.split('/').filter(Boolean).pop()||location.path}{data.active===location.id&&<small className="library-current"><Check size={13}/>当前使用</small>}</span><small className="library-path">{location.path}</small></div>
   <div>{data.active!==location.id&&<button disabled={busy} aria-label={'使用文档库 '+location.path} onClick={()=>void run(()=>onSwitch(location.id))}>使用</button>}{location.id!=='default'&&data.active!==location.id&&<button disabled={busy} aria-label={'移除文档库 '+location.path} onClick={()=>void run(async()=>{setData(await request('DELETE',{id:location.id}));setMessage('已移除位置，磁盘文件仍保留。')})}>移除</button>}</div>
  </div>)}
  {pickerOpen&&<FolderPickerModal existingLocations={data?.locations||[]} onClose={()=>setPickerOpen(false)} onSelect={async(chosenPath)=>{await run(async()=>{setData(await request('POST',{path:chosenPath}));setPickerOpen(false);setMessage('文档库位置已添加，点击“使用”切换。')})}} busy={busy}/>}
  {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
 </div>
}

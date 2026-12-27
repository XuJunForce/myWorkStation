import {useEffect,useState} from 'react'
import {ArrowUpRight} from 'lucide-react'
import type {WorkspaceMode} from './Workbench'

type KnowledgeStatus={
 state:string;embeddingModel:string;embeddingReady:boolean;ollamaError:string
 total:number;indexed:number;pending:number;syncing:boolean;progress:string;error:string;autoSync:boolean
 images?:{total:number;indexed:number;running:boolean;error?:string}
}

export function KnowledgeSettings({onOpenWorkspace}:{onOpenWorkspace:(mode:WorkspaceMode)=>void}){
 const [status,setStatus]=useState<KnowledgeStatus|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 useEffect(()=>{
  const controller=new AbortController()
  let timer:ReturnType<typeof setTimeout>
  async function refresh(){
   try{
    const response=await fetch('/api/knowledge',{signal:controller.signal})
    if(!response.ok)throw new Error('无法读取知识库索引进度')
    const data:KnowledgeStatus=await response.json()
    if(!controller.signal.aborted){setStatus(data);setError('')}
   }catch{
    if(!controller.signal.aborted)setError('无法读取最新索引进度，正在重试。')
   }finally{
    if(!controller.signal.aborted)timer=setTimeout(refresh,3000)
   }
  }
  void refresh()
  return()=>{controller.abort();clearTimeout(timer)}
 },[retry])
 const percent=status&&status.total>0?Math.min(100,Math.max(0,status.indexed/status.total*100)):0
 const label=status?(status.syncing?'正在索引':status.error?'索引未完成':status.total===0?'暂无文档':status.pending>0?'等待索引':'索引已完成'):''
 return <div className="settings-module">
  <div className="settings-group">
   <div className="settings-row"><div><span>知识库索引</span><small>写作空间中的文档会同步到知识库，供知识问答检索。此页面每 3 秒自动刷新。</small></div><div><button onClick={()=>onOpenWorkspace('knowledge')}>打开知识问答<ArrowUpRight size={14}/></button></div></div>
   {!status&&!error&&<p className="settings-knowledge-notice" role="status">正在读取索引进度…</p>}
   {status&&<>
    <div className="settings-knowledge-progress">
     <div className="settings-knowledge-summary"><strong>{label}</strong><span>{status.total>0?`${Math.floor(percent)}%`:'—'}</span></div>
     <progress aria-label="知识库索引进度" max={status.total||1} value={status.indexed}/>
     <div className="settings-knowledge-counts"><span>已索引 <strong>{status.indexed}</strong> 篇</span><span>待处理 <strong>{status.pending}</strong> 篇</span><span>共 <strong>{status.total}</strong> 篇文档</span></div>
     <p role="status">{status.syncing?(status.progress||'正在更新知识索引…'):status.error?'同步未完成，请查看下方异常信息。':status.total===0?'在写作空间添加文档后，即可建立知识索引。':status.pending>0?'新增或修改的文档尚未完成索引。':'所有文档均已完成索引。'}</p>
    </div>
    {status.images && status.images.total>0 && <div className="settings-row">
     <div><span>图片索引</span><small>{status.images.running?'正在后台处理配图，已索引的内容可随时检索。':'包括配图说明和图中识别出的文字。'}</small></div>
     <div>{status.images.indexed} / {status.images.total} 张</div>
    </div>}
    <div className="settings-row"><div><span>知识问答服务</span></div><div>{status.state==='ready'?'已就绪':status.state==='starting'?'正在启动':'未启动'}</div></div>
    <div className="settings-row"><div><span>索引模型</span><small>{status.embeddingModel}</small></div><div>{status.embeddingReady?'已就绪':'未就绪'}</div></div>
    <div className="settings-row"><div><span>自动同步</span><small>自动同步开启时，每 15 分钟检查文档变化并更新索引。</small></div><div>{status.autoSync?'已开启':'已关闭'}</div></div>
   </>}
  </div>
  {error&&<div className="settings-module-actions"><span role="alert">{error}{status&&' 当前显示上次读取的数据。'}</span><button onClick={()=>setRetry(value=>value+1)}>重试</button></div>}
  {status?.error&&<p role="alert">索引异常：{status.error}</p>}
  {status?.images?.error&&<p role="alert">图片索引异常：{status.images.error}</p>}
  {status?.ollamaError&&<p role="alert">模型服务异常：{status.ollamaError}</p>}
 </div>
}

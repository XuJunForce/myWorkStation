import {useEffect,useState} from 'react'
import {ArrowUpRight} from 'lucide-react'
import {KnowledgeSettings} from './KnowledgeSettings'
import type {WorkspaceMode} from './ActivityBar'
import type {MonitorSettings} from './MonitorView'

export function WorkspaceSettings({page,monitorSettings,onSaveMonitorSettings,onOpenWorkspace}:{page:string;monitorSettings:MonitorSettings|undefined;onSaveMonitorSettings:(patch:{refreshSeconds?:number;deepseekApiKey?:string})=>Promise<void>;onOpenWorkspace:(mode:WorkspaceMode)=>void}){
 const [refresh,setRefresh]=useState(String(monitorSettings?.refreshSeconds||10)),[key,setKey]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('')
 useEffect(()=>{setRefresh(String(monitorSettings?.refreshSeconds||10))},[monitorSettings?.refreshSeconds])
 useEffect(()=>{setKey('');setMessage('');setError('')},[page])
 if(page==='knowledge-index')return <KnowledgeSettings onOpenWorkspace={onOpenWorkspace}/>
 if(page.startsWith('monitor-'))return <form className="settings-module" onSubmit={async e=>{e.preventDefault();setBusy(true);setMessage('');setError('');try{await onSaveMonitorSettings(page==='monitor-general'?{refreshSeconds:Number(refresh)}:{deepseekApiKey:key.trim()});setKey('');setMessage('设置已保存')}catch(e){setError(e instanceof Error?e.message:'保存失败，请重试')}finally{setBusy(false)}}}>
  <div className="settings-group">{page==='monitor-general'?<label className="settings-row"><div><span>画板刷新间隔</span><small>仅控制画板刷新频率，采集周期在各项信源中设置。</small></div><div><input aria-label="画板刷新间隔" type="number" min={3} max={3600} required value={refresh} onChange={e=>setRefresh(e.target.value)}/><span>秒</span></div></label>:<label className="settings-row"><div><span>DeepSeek API Key</span><small>{monitorSettings?.hasDeepseekKey?`已绑定：${monitorSettings.deepseekKeyMasked}`:'配置后可查看 DeepSeek 账户余额。'}</small></div><div><input aria-label="DeepSeek API Key" type="password" autoComplete="off" required value={key} placeholder="输入新密钥" onChange={e=>setKey(e.target.value)}/></div></label>}</div>
  <div className="settings-module-actions"><button type="submit" disabled={busy||!monitorSettings}>{busy?'正在保存…':'保存设置'}</button><span role="status">{message}</span></div>{error&&<p role="alert">{error}</p>}
  <div className="settings-group"><div className="settings-row"><div><span>信源与监控卡片</span><small>在数据监控中管理信源、分组和各项指标。</small></div><div><button type="button" onClick={()=>onOpenWorkspace('monitor')}>打开数据监控<ArrowUpRight size={14}/></button></div></div></div>
 </form>
 const agents=page.startsWith('agents-')
 const detail=page==='agents-members'?['成员与 Agent','在多 Agent 工作区管理成员、创建 Agent，并查看各 Agent 的资料与运行信息。']:page==='agents-general'?['多 Agent 工作区','管理会话、任务与协作，让 Agent 结合文档和监控指标开展工作。']:page==='dpsk-models'?['模型与扩展','在 Harness 原版设置中配置模型凭据，管理 MCP、技能和插件。']:['本机 Harness','在 DPSK 工作区启动本机 Harness，选择本地文件夹并管理会话和终端。']
 return <div className="settings-group"><div className="settings-row"><div><span>{detail[0]}</span><small>{detail[1]}</small></div><div><button onClick={()=>onOpenWorkspace(agents?'agents':'dpsk')}>打开{agents?'多 Agent':'DPSK'}<ArrowUpRight size={14}/></button></div></div></div>
}

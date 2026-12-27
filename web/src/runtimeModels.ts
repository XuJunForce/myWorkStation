import { useEffect, useState } from 'react'
export type RuntimeModel = { id: string; label: string; supportedReasoningEfforts?: string[]; defaultReasoningEffort?: string; supportsFastMode?: boolean }
export type RuntimeCatalog = { runtime: string; models: RuntimeModel[]; source: 'suggestions' | 'cli_cache' | 'harness_config' | 'harness_missing' | 'harness_error'; customAllowed: boolean; defaultModel?: string; reasoningEfforts: string[]; fastMode: boolean; customReasoning?: boolean }
export const runtimeId = (runtime: string) => ({ 'claude code':'claude', 'codex cli':'codex', 'deepseek api':'deepseek', 'deepseek harness':'deepseek', 'doubao cli':'doubao', 'hermes agent':'hermes' }[runtime.toLowerCase().trim()] || runtime.toLowerCase().trim())
export function normalizedModel(runtime: string, model: string) {
 return ['默认','default',''].includes(model.trim().toLowerCase()) || runtimeId(runtime) === runtimeId(model) ? '' : model.trim()
}
export function runtimeModelFallback(runtime: string): RuntimeCatalog {
 const reasoningEfforts = runtime === 'claude' ? ['low','medium','high','xhigh','max'] : runtime === 'codex' ? ['low','medium','high','xhigh','max','ultra'] : []
 return {runtime,customReasoning:runtime==='doubao',source:'suggestions',customAllowed:true,reasoningEfforts,fastMode:['claude','codex'].includes(runtime),defaultModel:runtime==='claude'?'opus':undefined,models:(runtime==='claude'?[['opus','Claude Opus'],['fable','Claude Fable'],['sonnet','Claude Sonnet'],['haiku','Claude Haiku']]:[]).map(([id,label])=>({id,label,...(runtime==='claude'&&id!=='haiku'?{supportedReasoningEfforts:reasoningEfforts}:{})}))}
}
export function modelCapabilities(catalog: RuntimeCatalog, model: string) {
 const choice=catalog.models.find(m=>m.id===model)
 const efforts=choice?.supportedReasoningEfforts?.length?choice.supportedReasoningEfforts:catalog.reasoningEfforts
 return {efforts,defaultEffort:choice?.defaultReasoningEffort||'',fastMode:catalog.fastMode && !(catalog.runtime==='claude'&&model==='claude-opus-4-8') && choice?.supportsFastMode!==false}
}
export function useRuntimeModels(runtime: string, apiRoot='/api/agents') {
 const id=runtimeId(runtime)
 const [result,setResult]=useState<RuntimeCatalog|null>(null),[revision,setRevision]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState('')
 useEffect(()=>{
  const controller=new AbortController();setLoading(true);setResult(null);setError('')
  if(!id){setLoading(false);return}
  fetch(`${apiRoot}/runtime-models/${encodeURIComponent(id)}`,{signal:controller.signal}).then(async r=>{
   if(!r.ok)throw new Error('模型目录暂不可用')
   const data=await r.json() as RuntimeCatalog
   if(data.runtime!==id||!Array.isArray(data.models))throw new Error('无效模型目录')
   if(!controller.signal.aborted)setResult({...runtimeModelFallback(id),...data})
  }).catch(()=>{if(!controller.signal.aborted){setResult(runtimeModelFallback(id));setError(id==='deepseek'?'暂时无法读取 DeepSeek Harness 配置，请刷新重试。':'暂时无法读取本机目录，正在显示运行时建议。')}}).finally(()=>{if(!controller.signal.aborted)setLoading(false)})
  return ()=>controller.abort()
 },[apiRoot,id,revision])
 const catalog=result?.runtime===id?result:runtimeModelFallback(id)
 const pending=!!id&&(loading||result?.runtime!==id)
 let hint=catalog.source==='cli_cache'?'这台电脑上 Codex CLI 的模型目录。也可以直接填写模型 ID。':'当前运行时的模型建议。也可以直接填写模型 ID。'
 if(id==='deepseek'){
  if(pending)hint='正在检测本机 DeepSeek Harness…'
  else if(catalog.source==='harness_missing')hint='未检测到 DeepSeek Harness。请先安装 dsh，再刷新模型列表。'
  else if(catalog.source==='harness_error')hint='无法读取 DeepSeek Harness 配置，请检查 cordis.patch.yml 后刷新。'
  else if(catalog.source==='harness_config')hint=catalog.defaultModel
   ?`已检测到 DeepSeek Harness，本机默认模型为 ${catalog.defaultModel}。选择「默认」可跟随本机配置。`
   :'已检测到 DeepSeek Harness，未指定默认模型。留空将使用 Harness 的默认设置。'
  else hint='模型由本机 DeepSeek Harness 提供。'
 }
 return {...catalog,loading:pending,error,refresh:()=>setRevision(n=>n+1),hint}
}

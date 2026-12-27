import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, FileCode2, Paperclip, Pencil, Send, X } from 'lucide-react'
import type { AgentArtifact, ArtifactComment, ReviewPoint } from './agentWorkspaceApi'
import { ReviewDocument, pointLabel } from './ReviewDocument'

export type ReviewSummary = Pick<AgentArtifact,'id'|'title'|'author'|'version'|'updated'|'final'> & {here:boolean}
type ReviewDetails = {
  revision: Pick<AgentArtifact,'title'|'author'|'kind'|'content'|'version'>
  versions:number[]
  readOnly:boolean
  manage:boolean
  canResolve:string[]
  comments:ArtifactComment[]|null
}
type Props = {
  reviews:ReviewSummary[]
  selected:string
  open:(id:string)=>void
  api:<T>(url:string,body?:object)=>Promise<T>
  endpoint:string
  refresh:()=>Promise<void>
}
export function PortalReviews(props:Props) {
  const [filter,choose]=useState('all')
  const [search,find]=useState('')
  const {reviews,selected,open}=props
  const item=reviews.find(a=>a.id===selected)
  if(selected) return <>
    <button onClick={()=>open('')}><ArrowLeft/>全部成果</button>
    {item?<PortalDocument key={selected} {...props} item={item}/>:<p>找不到成果或你没有访问权限。</p>}
  </>
  const rows=reviews.filter(a=>a.title.toLowerCase().includes(search.trim().toLowerCase())&&
    (filter==='all'||filter==='here'&&a.here||filter==='final'&&a.final||filter==='draft'&&!a.final)).sort((a,b)=>b.updated.localeCompare(a.updated))
  return <div className="pc-reviews">
    <input type="search" placeholder="按标题搜索成果" value={search} onChange={e=>find(e.target.value)}/>
    <select aria-label="筛选成果" value={filter} onChange={e=>choose(e.target.value)}>
      <option value="all">全部</option><option value="here">当前频道</option>
      <option value="draft">未定稿</option><option value="final">已定稿</option>
    </select>
    {rows.length?rows.map(a=><button className="pc-task" key={a.id} onClick={()=>open(a.id)}>
      <FileCode2/><span>{a.title}<small>v{a.version} · {a.author} · {a.final?'已定稿':'未定稿'}</small></span><ChevronRight/>
    </button>):<p>暂无可查看的成果</p>}
  </div>
}
function PortalDocument({item,api,refresh,endpoint}:Props&{item:ReviewSummary}) {
  const [version,choose]=useState(0)
  const [data,show]=useState<ReviewDetails>(),[error,fail]=useState(''),[busy,wait]=useState(false)
  const [parent,respond]=useState<ArtifactComment>(),[text,write]=useState(''),[rename,edit]=useState(false)
  const [mark,pick]=useState<ReviewPoint>(),[focus,jump]=useState<ReviewPoint>()
  const editor=useRef<HTMLTextAreaElement>(null)
  const path='/reviews/'+encodeURIComponent(item.id)
  useEffect(()=>{
    let active=true
    api<ReviewDetails>(path+(version?'?version='+version:'')).then(d=>{if(active){show(d);fail('')}})
      .catch(e=>{if(active){show(undefined);fail(e.message)}})
    return ()=>{active=false}
  },[path,version,item.updated])
  const change=async (body:object,done?:()=>void)=>{
    if(busy)return
    wait(true);fail('')
    try{await api(path,body);done?.();await refresh()}
    catch(e){fail((e as Error).message)}
    finally{wait(false)}
  }
  const view=(n:number,p?:ReviewPoint)=>{
    if(text.trim()&&!confirm('切换位置将清空还没发送的评论。继续？'))return
    respond(undefined);write('');pick(undefined);jump(p?{...p}:undefined);choose(n)
    if(n!==(data?.revision.version||0)&&n!==version)show(undefined)
  }
  if(!data)return <p role="status">{error||'正在加载…'}</p>
  const d=data.revision
  const notes=data.comments||[]
  const renderNote=(c:ArtifactComment)=><div key={c.id} className="pc-note">
    <small>{c.author} · {new Date(c.created).toLocaleString('zh-CN')}</small>
    {(c.version||c.point)&&!c.parent&&<button disabled={busy} onClick={()=>view(c.version||0,c.point)}>v{c.version} {pointLabel(c.point)||c.anchor}</button>}
    <p>{c.content}</p>
    {c.messageId&&c.attachments?.map(f=><a className="pc-file" key={f.id} download href={endpoint+'/file/'+encodeURIComponent(c.messageId!)+'/'+encodeURIComponent(f.id)+'?download=1'}><Paperclip/>{f.name}</a>)}
  </div>
  return <section className="pc-review">
    <header><h2>{d.title}</h2>
      {!data.readOnly&&data.manage&&<button aria-label="重命名" onClick={()=>edit(!rename)}><Pencil/></button>}
    </header>
    {rename&&<form onSubmit={e=>{e.preventDefault();void change({action:'rename',title:new FormData(e.currentTarget).get('title')},()=>edit(false))}}>
      <input name="title" defaultValue={item.title} required maxLength={160}/><button disabled={busy}>保存标题</button>
    </form>}
    <select aria-label="版本历史" value={version||d.version} onChange={e=>view(Number(e.target.value))}>
      {data.versions.map(n=><option key={n} value={n}>v{n}{n===item.version?' · 最新版':''}</option>)}
    </select>
    <small>{d.author} · {d.version===item.version?(item.final?'已定稿':'未定稿'):'历史版本'}</small>
    <ReviewDocument kind={d.kind} content={d.content||''} focus={focus} point={mark}
      onSelect={data.readOnly?undefined:p=>{if(!version)choose(d.version);respond(undefined);pick(p)}}/>
    {error&&<p role="alert">{error}</p>}
    {!data.readOnly&&<form onSubmit={e=>{
       e.preventDefault()
       void change({action:'comment',parent:parent?.id,content:text,version:d.version,point:mark},()=>{respond(undefined);pick(undefined);write('')})
    }}>
      {(parent||mark)&&<button type="button" onClick={()=>{pick(undefined);respond(undefined)}}>{parent?'回复 '+parent.author:pointLabel(mark)+' '+mark?.quote}<X/></button>}
      <textarea ref={editor} maxLength={4000} placeholder={'评论 v'+(parent?.version||d.version)} value={text} onChange={e=>{if(!version)choose(d.version);write(e.target.value)}}/>
      <button className="pc-primary" disabled={!text.trim()||busy}><Send/>发送评论</button>
    </form>}
    <h4>评论 {notes.length}</h4>
    {notes.filter(c=>!c.parent).map(c=><section key={c.id}>
      {renderNote(c)}
      {notes.filter(n=>n.parent===c.id).map(renderNote)}
      {c.resolved&&<small><Check/>{c.resolver} 已解决</small>}
      {!data.readOnly&&<footer>
        <button onClick={()=>{if(!version)choose(d.version);pick(undefined);respond(c);editor.current?.focus()}}>回复</button>
        {data.canResolve.includes(c.id)&&<button disabled={busy} onClick={()=>void change({action:c.resolved?'reopen':'resolve',comment:c.id})}>{c.resolved?'重新打开':'解决'}</button>}
      </footer>}
    </section>)}
  </section>
}

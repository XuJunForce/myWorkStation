import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Bell, BellOff, Check, ChevronDown, Clipboard, FileCode2, ImagePlus, MessageSquare, MoreHorizontal, Pencil, Pin, Search, Send, Share2, X } from 'lucide-react'
import { agentApi, readAgentResponse, type AgentArtifact, type AgentWorkspace, type ArtifactComment, type ReviewPoint } from './agentWorkspaceApi'
import { ReviewDocument, pointLabel } from './ReviewDocument'
import { chatPath } from './RaftPanels'

type Author=(id:string)=>{name:string}
type Revision=Pick<AgentArtifact,'title'|'version'|'kind'|'author'|'content'|'created'|'summary'>
type Note={version:number;content:string;point?:ReviewPoint;parent?:string}
type Draft=Note & {key:string;saved:number}
const when=(s:string)=>new Date(s).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
const pathFor=(a:AgentArtifact)=>chatPath(a.channel)+'?artifact='+encodeURIComponent(a.id)

export function ArtifactLibrary({ws,author,open,files}:{ws:AgentWorkspace;author:Author;open:(art:AgentArtifact)=>void;files:()=>void}){
  const [filter,setFilter]=useState('open')
  const [channel,setChannel]=useState('')
  const [creator,setCreator]=useState('')
  const [search,setSearch]=useState('')
  const [mine,setMine]=useState(false)
  const channels=new Map(ws.channels.filter(c=>!c.left).map(c=>[c.id,(c.isDm?'@':'#')+c.name]))
  const all=(ws.artifacts||[]).filter(a=>channels.has(a.channel))
  const shown=all.filter(a=>{
    if(filter==='open'&&a.final||filter==='final'&&!a.final||channel&&a.channel!==channel||creator&&a.author!==creator)return false
    if(mine&&!a.unseen)return false
    return [a.title,a.summary,author(a.author).name,channels.get(a.channel)].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  }).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||b.updated.localeCompare(a.updated))
  return <div className="rc-review-library" aria-label="全部 Artifacts">
    <header className="rc-hstack"><b>Artifacts</b><button className="rc-auto" onClick={files}>当前会话文件</button></header>
    <small>交互式报告与版本化文件 · {shown.length} 项</small>
    <label className="rc-review-find"><Search size={15}/><input type="search" placeholder="搜索标题、作者或会话" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    <div className="rc-hstack">{[['open','未定稿'],['final','已定稿'],['all','全部']].map(([key,label])=><button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</button>)}
      <button className="rc-auto" aria-pressed={mine} onClick={()=>setMine(!mine)}>和我有关</button>
    </div>
    <div className="rc-review-pickers">
      <select aria-label="按会话筛选" value={channel} onChange={e=>setChannel(e.target.value)}><option value="">全部会话</option>
        {Array.from(new Set(all.map(a=>a.channel)),id=><option key={id} value={id}>{channels.get(id)}</option>)}</select>
      <select aria-label="按创建者筛选" value={creator} onChange={e=>setCreator(e.target.value)}><option value="">全部创建者</option>
        {Array.from(new Set(all.map(a=>a.author)),id=><option key={id} value={id}>{author(id).name}</option>)}</select>
    </div>
    <div className="rc-review-results">{shown.map(a=>
      <button key={a.id} className="rc-review-row" onClick={()=>open(a)}>
        <span><FileCode2 size={18}/><strong>{a.title}</strong>{a.pinned&&<Pin size={13}/>}{a.followed&&<Bell size={13}/>}<code>v{a.version}</code></span>
        <span>{a.summary||'无摘要'}</span>
        <span><small>{author(a.author).name} · {channels.get(a.channel)}</small><small>{when(a.updated)}</small></span>
        <span><small>{a.final?'已定稿':'未定稿'} · {a.comments.length} 条评论</small>{a.unseen&&<em>有更新</em>}</span>
      </button>)}
      {!shown.length&&<div className="rc-review-empty"><FileCode2 size={26}/>没有符合条件的 Artifact
        <button onClick={files}>在当前会话中发布</button></div>}
    </div>
  </div>
}

function draftsFor(key:string):Draft[]{
  try{
    const list=JSON.parse(localStorage.getItem(key)||'[]')
    return Array.isArray(list)?list.filter(d=>d?.saved>Date.now()-30*86400000&&typeof d?.content==='string').slice(0,50):[]
  }catch{return []}
}

export function ArtifactPanel({artifact:a,ws,author,onClose,refresh,jump}:{artifact:AgentArtifact;ws:AgentWorkspace;author:Author;onClose:()=>void;refresh:()=>void;jump:()=>void}){
  const base='/artifacts/'+encodeURIComponent(a.id)
  const draftsKey='mws.review.drafts.'+a.id
  const [drafts,setDrafts]=useState<Draft[]>(()=>draftsFor(draftsKey))
  const [older,setOlder]=useState<Revision>()
  const [history,setHistory]=useState<Revision[]>([])
  const [edit,setEdit]=useState<Revision>()
  const [comments,setComments]=useState(false)
  const [menu,setMenu]=useState<'more'|'sharing'|'rename'|'delete'|'versions'>()
  const [destination,sendTo]=useState('')
  const [memberUrl,setMemberUrl]=useState('')
  useEffect(()=>{
    if(menu!=='sharing')return
    const controller=new AbortController()
    fetch('/api/agents/settings',{cache:'no-store',signal:controller.signal}).then(r=>readAgentResponse<{publicUrl:string}>(r))
      .then(conf=>{if(!controller.signal.aborted)setMemberUrl((conf.publicUrl||location.origin)+'/collab/?artifact='+encodeURIComponent(a.id))})
      .catch(()=>{if(!controller.signal.aborted)setError('无法读取协作地址')})
    return ()=>controller.abort()
  },[menu,a.id])
  const [scope,setScope]=useState('')
  const options=ws.channels.filter(c=>c.id!=='inbox'&&!c.left&&!c.archived&&(!c.isDm||ws.agents.some(agent=>agent.id===c.dmAgent&&agent.enabled&&!agent.archived)))
  const dst=options.find(c=>c.id===destination)
  const cross=!!dst&&dst.id!==a.channel
  const [link,setLink]=useState('')
  const [title,setTitle]=useState(a.title)
  const [resolved,setResolved]=useState(false)
  const [point,setPoint]=useState<ReviewPoint>()
  const [focus,setFocus]=useState<ReviewPoint>()
  const [parent,setParent]=useState<ArtifactComment>()
  const [content,setContent]=useState('')
  const [files,setFiles]=useState<File[]>([])
  const [note,setNote]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const input=useRef<HTMLTextAreaElement>(null)
  const file=useRef<HTMLInputElement>(null)
  const area=useRef<HTMLDivElement>(null)
  const rev=older||a
  const roots=useMemo(()=>a.comments.filter(c=>!c.parent),[a.comments])
  const active=roots.filter(c=>!c.resolved).length
  const action=(action:string,body={})=>agentApi(base+'/actions',{action,...body})
  const read=async<T,>(query:string)=>readAgentResponse<T>(await fetch('/api/agents'+base+'/history'+query,{cache:'no-store'}))
  useEffect(()=>{
    if(!a.unseen||older)return
    let alive=true
    action('view',{version:a.version,through:a.noticedAt||a.updated}).then(()=>{if(alive)refresh()}).catch(e=>{if(alive)setError(e.message)})
    return ()=>{alive=false}
  },[a.id,a.unseen,a.version,a.noticedAt,older])
  useEffect(()=>{if(!a.shared)setLink('')},[a.shared])
  async function run(fn:()=>Promise<unknown>,sync=true){
    if(lock.current)return
    lock.current=true
    setBusy(true);setError('');setNote('')
    try{await fn()}catch(e){setError((e as Error).message||'操作失败')}
    finally{lock.current=false;setBusy(false);if(sync)refresh()}
  }
  const store=(next:Draft[])=>{
    try{localStorage.setItem(draftsKey,JSON.stringify(next))}catch{throw Error('浏览器无法保存本地草稿，请直接发送')}
    setDrafts(next)
  }
  const version=async(n:number,position?:ReviewPoint)=>{
    const row=n&&n!==a.version?await read<Revision>('?version='+n):undefined
    setOlder(row);setMenu(undefined);setComments(false);setPoint(position);setParent(undefined)
    setFocus(position?{...position}:undefined)
    if(area.current)area.current.scrollTop=0
  }
  function select(p?:ReviewPoint){
    setParent(undefined);setPoint(p);setFocus(undefined)
  }
  const send=async(value:Note,pics:File[]=[])=>{
    if(!pics.length)return agentApi(base+'/comments',value)
    const form=new FormData()
    form.append('message',JSON.stringify({review:value}))
    for(const f of pics)form.append('file',f)
    return readAgentResponse(await fetch('/api/agents'+base+'/comments',{method:'POST',body:form,headers:{'X-Agent-View':'compact'}}))
  }
  function addImages(incoming:FileList|null){
    if(busy||!incoming?.length)return
    const next=[...files,...Array.from(incoming)]
    if(next.length>4||next.some(f=>f.size>10*1024*1024)){setError('最多 4 张图片，每张不超过 10 MB');return}
    if(next.some(f=>!/^image\/(?:png|jpeg|webp|gif)$/.test(f.type))){setError('请选择 PNG、JPEG、WebP 或 GIF 图片');return}
    setError('');setFiles(next)
  }
  function submit(draft=false){
    const value={content:content.trim(),point,version:parent?.version||rev.version,parent:parent?.id}
    if(!value.content)return
    void run(async()=>{
      if(draft){
        if(files.length)throw Error('带图片的批注需直接发送')
        if(drafts.length>=50)throw Error('已保存 50 条草稿，请先发送或移除部分草稿')
        store([...drafts,{...value,key:crypto.randomUUID(),saved:Date.now()}]);setNote('已存为本机草稿，保留 30 天')
      }else{await send(value,files);setResolved(false);setComments(true)}
      setContent('');setFiles([]);setParent(undefined);setPoint(undefined)
    },!draft)
  }
  const copy=async(value:string)=>{await navigator.clipboard.writeText(value);setNote('已复制到剪贴板')}
  const activate=(name:typeof menu)=>{setError('');setNote('');setMenu(name===menu?undefined:name)}
  const toggle=(key:'final'|'pin'|'follow',current?:boolean)=>run(async()=>{await action(key,{value:!current,version:a.version});setMenu(undefined)})
  const showComment=(c:ArtifactComment)=><div key={c.id} className="rc-review-text">
    <strong>{author(c.author).name}</strong> <small>{when(c.created)}</small>
    <p>{c.content}</p>
    {c.attachments?.map(f=>{
      const url='/api/agents/messages/'+encodeURIComponent(c.messageId||'')+'/attachments/'+encodeURIComponent(f.id)
      return <a key={f.id} href={url} target="_blank" rel="noreferrer"><img loading="lazy" src={url} alt={f.name}/></a>
    })}
  </div>
  return <aside className="aw-thread raft-artifact-pane rc-review" aria-label="Artifact 审阅面板" onKeyDown={e=>{
    if(e.key==='Escape'&&menu){e.stopPropagation();setMenu(undefined)}
  }}>
    <header className="rc-hstack rc-review-title">
      <strong title={rev.title}>{rev.title}</strong>
      <button disabled={busy||!!edit} title="查看版本历史" aria-label="查看版本历史" onClick={()=>run(async()=>{
        if(menu!=='versions')setHistory(await read<Revision[]>(''))
        activate('versions')
      },false)}>v{rev.version}<ChevronDown size={12}/></button>
      <button disabled={!!edit} aria-label={comments?'查看正文':'查看评论'} aria-pressed={comments} onClick={()=>{setMenu(undefined);setComments(!comments)}}><MessageSquare size={15}/>{active}</button>
      <button disabled={!!edit} aria-label="分享 Artifact" aria-pressed={menu==='sharing'} onClick={()=>activate('sharing')}><Share2 size={15}/></button>
      <button disabled={!!edit} aria-label="Artifact 更多操作" onClick={()=>activate('more')}><MoreHorizontal size={16}/></button>
      <button aria-label="关闭 Artifact" onClick={onClose}><X size={16}/></button>
    </header>
    {menu&&<section className="rc-review-options">
      {menu==='versions'&&<><b>版本历史</b>{history.map(h=><button key={h.version} onClick={()=>run(()=>version(h.version),false)}><code>v{h.version}</code> {author(h.author).name}<small>{when(h.created)}</small>{h.version===rev.version&&<Check size={14}/>}</button>)}
      {history.length<a.version&&<small>早期版本未保存正文</small>}</>}
      {menu==='more'&&<>
        <button onClick={()=>{setEdit({...a});setMenu(undefined)}}><Pencil size={14}/>编辑并发布新版</button>
        <button onClick={()=>{setTitle(a.title);setMenu('rename')}}>重命名</button>
        <button onClick={()=>toggle('pin',a.pinned)}>{a.pinned?'取消置顶':'置顶'}</button>
        <button onClick={()=>toggle('follow',a.followed)}>{a.followed?<BellOff size={14}/>:<Bell size={14}/>}{a.followed?'取消关注':'关注更新'}</button>
        <button onClick={()=>toggle('final',a.final)}>{a.final?'撤销定稿':'将最新版定稿'}</button>
        <button onClick={jump}>在会话中查看</button>
        <a href={pathFor(a)} target="_blank" rel="noreferrer">在新标签页打开<ArrowUpRight size={14}/></a>
        <button onClick={()=>run(()=>copy(new URL(pathFor(a),location.href).href),false)}>复制工作区链接</button>
        <button onClick={()=>setMenu('sharing')}>共享与嵌入</button>
        <button onClick={()=>{setMenu(undefined);setComments(true);setContent('显示问题 · v'+rev.version+' · '+window.innerWidth+' × '+window.innerHeight+' · '+navigator.userAgent+'\n');requestAnimationFrame(()=>input.current?.focus())}}>反馈显示问题</button>
        <button className="rc-danger" onClick={()=>setMenu('delete')}>删除 Artifact</button>
      </>}
      {menu==='rename'&&<form className="rc-settings-form" onSubmit={e=>{e.preventDefault();void run(async()=>{await action('rename',{title});setMenu(undefined)})}}>
        <label>重命名<input autoFocus maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <footer><button type="button" onClick={()=>activate(undefined)}>取消</button><button className="aw-primary" disabled={busy||!title.trim()}>保存</button></footer>
      </form>}
      {menu==='delete'&&<><b>删除《{a.title}》？</b><small>所有版本和批注都会删除，分享链接随即失效。已发送的会话消息会保留。</small><div className="rc-hstack"><button onClick={()=>setMenu(undefined)}>取消</button><button disabled={busy} onClick={()=>run(async()=>{await action('delete');onClose()})}>确认删除</button></div></>}
      {menu==='sharing'&&<>
        <b>工作区内的可见范围</b>
        <small>选择全工作区会同时开放历史版本和评论。单频道访客和外部服务器仍限于原频道。</small>
        <select aria-label="可见范围" value={a.scope||'channel'} onChange={e=>run(()=>action('scope',{scope:e.target.value}))}><option value="channel">仅原会话成员</option><option value="workspace">工作区所有成员</option></select>
        {memberUrl&&<button onClick={()=>run(()=>copy(memberUrl),false)}><Clipboard size={13}/>复制成员访问链接</button>}
        <b>发到对话</b>
        <form className="rc-settings-form" onSubmit={e=>{e.preventDefault();if(!dst||cross&&!scope)return
          void run(async()=>{await action('send',{destination:dst.id,scope,acknowledge:cross,version:a.version});sendTo('');setScope('');setNote('已发送至 '+dst.name);setMenu(undefined)})
        }}>
          <select aria-label="发送到对话" value={destination} onChange={e=>{sendTo(e.target.value);setScope('')}}>
            <option value="">选择频道或私信</option>
            {options.map(c=><option key={c.id} value={c.id}>{(c.isDm?'@':'#')+c.name}</option>)}
          </select>
          {cross&&<><small>对方可能没有访问权限。保留权限时，无法访问的成员只会看到受限提示。</small>
            <select aria-label="分享时的权限" value={scope} onChange={e=>setScope(e.target.value)}>
              <option value="">确认可见范围</option>
              <option value="keep">仅发链接，保留原权限</option>
              {a.scope!=='workspace'&&<option value="workspace">同时向工作区所有成员开放全部版本和评论</option>}
            </select></>}
          <button className="aw-primary" disabled={!dst||busy||cross&&!scope}>发送到所选对话</button>
        </form>
        <b>只读分享 {a.shared?'已开启':'未开启'}</b>
        <small>持链接者可查看最新正文，不含历史和评论。未配置协作地址时，仅限本机使用。</small>
        {link?<><input aria-label="只读链接" readOnly value={link} onFocus={e=>e.target.select()}/><div className="rc-hstack">
          <button onClick={()=>run(()=>copy(link),false)}><Clipboard size={13}/>复制链接</button>
          <button onClick={()=>run(()=>copy('<iframe src="'+link+'" title="Artifact" loading="lazy" width="100%" height="600"></iframe>'),false)}>复制嵌入代码</button></div></>:
        <button disabled={busy} onClick={()=>run(async()=>{const res=await action('share');if(res.link)setLink(new URL(res.link,location.href).href)})}>{a.shared?'查看链接':'开启只读分享'}</button>}
        {a.shared&&<button onClick={()=>run(async()=>{await action('unshare');setLink('')})}>停止分享</button>}
        <button onClick={()=>activate(undefined)}>关闭</button>
      </>}
    </section>}
    {error&&<div className="rc-review-error" role="alert">{error}</div>}
    {note&&<div className="rc-review-note" role="status">{note}</div>}
    {edit?<form className="rc-settings-form rc-review-editor" onSubmit={e=>{
      e.preventDefault()
      void run(async()=>{
        await agentApi('/artifacts',{id:a.id,title:edit.title,kind:edit.kind,content:edit.content,summary:edit.summary,baseVersion:edit.version})
        setOlder(undefined);setEdit(undefined);setComments(false);select(undefined)
      })
    }}>
      <b>发布新版本</b>
      <small>基于 v{edit.version} 编辑，之前的版本和批注会保留。{a.final?'发布后需重新定稿。':''}</small>
      <input aria-label="版本标题" maxLength={160} value={edit.title} onChange={e=>setEdit({...edit,title:e.target.value})}/>
      <input aria-label="版本摘要" maxLength={400} value={edit.summary} onChange={e=>setEdit({...edit,summary:e.target.value})}/>
      <select aria-label="版本格式" value={edit.kind} onChange={e=>setEdit({...edit,kind:e.target.value as Revision['kind']})}>
        {['markdown','html','code','csv','text'].map(k=><option key={k} value={k}>{k.toUpperCase()}</option>)}
      </select>
      <textarea aria-label="版本正文" value={edit.content} maxLength={120000} onChange={e=>setEdit({...edit,content:e.target.value})}/>
      <footer><button type="button" onClick={()=>setEdit(undefined)}>取消</button><button className="aw-primary" disabled={busy||!edit.title.trim()||!edit.content.trim()}>发布新版</button></footer>
    </form>:<>
      {comments?<div className="rc-review-conversation">
        <div className="rc-hstack"><button onClick={()=>setComments(false)}><ArrowLeft size={13}/>正文</button><button aria-pressed={!resolved} onClick={()=>setResolved(false)}>待解决 {active}</button><button aria-pressed={resolved} onClick={()=>setResolved(true)}>已解决 {roots.length-active}</button></div>
        {roots.filter(c=>!!c.resolved===resolved).map(c=><article key={c.id}>
          <button className="rc-review-anchor" onClick={()=>run(()=>version(c.version||a.version,c.point|| (c.anchor?{kind:'text',quote:c.anchor}:undefined)),false)}>
            {c.version?'v'+c.version+' · ':''}{pointLabel(c.point)||c.anchor||'全文批注'}
          </button>
          {showComment(c)}
          {a.comments.filter(x=>x.parent===c.id).map(showComment)}
          <div className="rc-hstack">
            <button onClick={()=>{setParent(c);setPoint(c.point);input.current?.focus()}}>回复</button>
            <button disabled={busy} onClick={()=>run(async()=>{
              await action(c.resolved?'reopen':'resolve',{comment:c.id})
              if(parent?.id===c.id)setParent(undefined)
            })}>{c.resolved?'重新打开':'解决'}</button>
            {c.resolved&&<small>{author(c.resolver||'user').name} · {when(c.resolved)} 解决</small>}
          </div>
        </article>)}
        {!roots.some(c=>!!c.resolved===resolved)&&<div className="rc-review-empty"><MessageSquare size={23}/>暂无{resolved?'已解决':'待解决'}的批注</div>}
      </div>:<>
        <div className="rc-review-version rc-hstack">
          <small>{older?'历史版本 · ':a.final?'已定稿 · ':''}{author(rev.author).name} · {when(older?rev.created:a.updated)}</small>
          {older?<button className="rc-auto" onClick={()=>run(()=>version(a.version),false)}>返回最新 v{a.version}</button>:
          <button className="rc-auto" disabled={busy} onClick={()=>toggle('final',a.final)}><Check size={13}/>{a.final?'撤销定稿':'定稿'}</button>}
        </div>
        <div ref={area} className="rc-review-body">
          <ReviewDocument interactive key={rev.version} kind={rev.kind} content={rev.content} point={point} focus={focus} onSelect={select}/>
        </div>
      </>}
      {drafts.length>0&&<details className="rc-review-drafts">
        <summary>本机草稿 · {drafts.length}</summary>
        {drafts.map(d=><div key={d.key} className="rc-hstack">
          <button title={d.content} disabled={!!content||busy} onClick={()=>run(async()=>{
            await version(d.version,d.point)
            store(drafts.filter(x=>x.key!==d.key));setParent(roots.find(c=>c.id===d.parent));setContent(d.content)
          },false)}>v{d.version} · {d.content}</button>
          <button aria-label="移除草稿" disabled={busy} onClick={()=>run(async()=>store(drafts.filter(x=>x!==d)),false)}><X size={12}/></button>
        </div>)}
        <div className="rc-hstack"><button disabled={busy} onClick={()=>run(async()=>{
          let remaining=drafts
          for(const d of drafts){
            const {version,point,parent,content}=d
            await send({version,point,parent,content})
            remaining=remaining.slice(1);store(remaining)
          }
          setComments(true);setResolved(false)
        })}>发送全部草稿</button></div>
      </details>}
      <div className="rc-review-composer"
        onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();e.stopPropagation();addImages(e.clipboardData.files)}}}
        onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy'}}}
        onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();e.stopPropagation();addImages(e.dataTransfer.files)}}}>
        {(parent||point)&&<div className="rc-hstack"><small>{parent?'回复 '+author(parent.author).name+' · v'+(parent.version||rev.version)+' ':''}{pointLabel(point)||parent?.content}</small><button aria-label="清除批注目标" onClick={()=>select(undefined)}><X size={13}/></button></div>}
        <textarea ref={input} placeholder={'选中正文后批注，或评论 v'+(parent?.version||rev.version)+'，可 @成员'} aria-label="添加审阅评论" maxLength={4000} rows={2} value={content} disabled={busy} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing)submit()}} onChange={e=>setContent(e.target.value)}/>
        <input hidden type="file" aria-label="批注图片" ref={file} accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={e=>{
          addImages(e.target.files);e.target.value=''
        }}/>
        <div className="rc-hstack">{files.map((f,i)=><button key={i} aria-label={'移除图片 '+f.name} onClick={()=>setFiles(files.filter((_,j)=>i!==j))}>{f.name.slice(0,15)}<X size={11}/></button>)}</div>
        <div className="rc-hstack"><button disabled={busy} title="可直接粘贴或拖入图片，最多 4 张" aria-label="附加批注图片" onClick={()=>file.current?.click()}><ImagePlus size={15}/></button>
          <button className="rc-auto" onClick={()=>submit(true)} disabled={busy||!content.trim()||!!files.length}>存草稿</button>
          <button className="rc-review-send" disabled={busy||!content.trim()} onClick={()=>submit()}><Send size={13}/>{parent?'发送回复':'发送评论'}</button>
        </div>
      </div>
    </>}
  </aside>
}

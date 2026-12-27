import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { AtSign, Bookmark, Check, ChevronDown, FileCode2, Hash, ListChecks, ListFilter, Lock, MessageSquareDot, MessagesSquare, Pin, Undo2, Users } from 'lucide-react'
import { PixelAvatar } from './AgentConversation'
import { stateLabel } from './taskStatus'
import type { AgentActivityRow, AgentChannel, AgentTask } from './agentWorkspaceApi'

function cleanActivitySnippet(content?: string): string {
  if (!content) return ''
  return content
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/\|[^\n]+\|/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^\s)]*\)/g, '$1')
    .replace(/(^|\s)(?:>+|#{1,6})\s+/g, '$1')
    .replace(/(?:\*\*|__|~~|`+)/g,'')
    .replace(/\s+/g, ' ')
    .trim()
}

export function formatActivityDateGroup(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return '较早'
  const now = new Date()
  const isToday = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  if (isToday) return '今天'

  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const isYesterday = d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate()
  if (isYesterday) return '昨天'

  const days = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  const dayOfWeek = days[d.getDay()]
  const year = d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '年'
  return `${year}${d.getMonth() + 1}月${d.getDate()}日${dayOfWeek}`
}

function formatActivityTimeLabel(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return ''
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMin / 60)

  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟`
  if (diffHours < 24 && d.getDate() === now.getDate()) return `${diffHours} 小时`
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}


const filters = [
  ['all','全部',ListFilter],['unread','未读',MessageSquareDot],['mentions','提及',AtSign],
  ['pinned','已置顶',Pin],['saved','已保存',Bookmark],['artifacts','Artifacts',FileCode2],
  ['channel','频道',Hash],['dm','私信',Users],['thread','消息列',MessagesSquare],['task','任务',ListChecks],['done','已完成',Check]
] as const
export type ActivityFilter = typeof filters[number][0]
export function activityFilterFromURL():ActivityFilter {
  if (typeof window==='undefined' || !location.pathname.endsWith('/activity')) return 'all'
  const query = new URLSearchParams(location.search).get('filter')
  return filters.find(([id])=>id===query)?.[0] ?? 'all'
}

// Only these filters change which message represents a given conversation.
export function matchesActivityMessage(filter:ActivityFilter) {
  return ['mentions','saved','pinned','artifacts'].includes(filter)
}

const doneKey='mws-agent-activity-done'
const rowId=(row:AgentActivityRow)=>row.artifactId?'artifact:'+row.artifactId:row.taskId?'task:'+row.taskId:row.thread?'thread:'+row.thread:row.channel
const stamp=(row:AgentActivityRow)=>row.message+'/'+row.created
function loadDone():Record<string,string> {
  try {
    const done=JSON.parse(localStorage.getItem(doneKey)||'{}')
    if (Array.isArray(done)) return Object.fromEntries(done.map(id=>[id,'legacy']))
    if (done && typeof done==='object') return done
  } catch {}
  return {}
}
export function AgentActivity({done:remoteDone,onApply,rows,channelById,tasks,author,active,filter,onFilter,onOpen}:{
  done?:Record<string,string>
  onApply:(body:unknown)=>Promise<boolean>
  rows?:AgentActivityRow[]
  channelById:Map<string,AgentChannel>
  tasks:AgentTask[]
  author:(id:string)=>ComponentProps<typeof PixelAvatar>
  active:string
  filter:ActivityFilter
  onFilter:(v:ActivityFilter)=>void
  onOpen:(row:AgentActivityRow)=>void
}) {
  const [legacy,setLegacy]=useState(loadDone)
  const done={...legacy,...remoteDone}
  const [pending,setPending]=useState(false)
  const [open,setOpen]=useState(false)
  const menu=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const viewport=useRef<HTMLDivElement>(null)
  const taskMap=useMemo(()=>new Map(tasks.map(t=>[t.id,t])),[tasks])
  const isDone=(row:AgentActivityRow)=>done[rowId(row)]==='legacy'||done[rowId(row)]===stamp(row)
  const toggleDone=async (row:AgentActivityRow) => {
    if(pending)return
    setPending(true)
    const id=rowId(row)
    try {
      if(await onApply({action:isDone(row)?'restore':'done',id,message:row.message,created:row.created})){
        const next={...legacy}
        delete next[id]
        setLegacy(next)
        try {localStorage.setItem(doneKey,JSON.stringify(next))} catch {}
      }
    }finally{setPending(false)}
  }
  const through=Object.fromEntries([...channelById].filter(([,c])=>!c.left&&!c.archived&&!c.dmHidden&&((c.unread||0)+(c.dmUnread||0)>0)).map(([key,c])=>[key,(c.isDm?c.dmLatest:c.latestId)||'']))
  for(const row of rows||[])if(row.artifactId&&row.unread)through['artifact:'+row.artifactId]=row.created
  const readAll=async()=>{
    setPending(true)
    try{await onApply({action:'read_all',through})}finally{setPending(false)}
  }
  const visible=(rows||[]).filter(row=>{
    if (filter==='done') return isDone(row)
    if (isDone(row)) return false
    if (['channel','dm','thread','task'].includes(filter)) return row.kind===filter
    return filter!=='unread'||row.unread
  })
  const unread=visible.filter(r=>r.unread)
  const groups=new Map<string,AgentActivityRow[]>()
  for(const row of visible) {
    const date=formatActivityDateGroup(row.created)
    if (!groups.has(date)) groups.set(date,[])
    groups.get(date)!.push(row)
  }
  const nextUnread=()=>{
    if (!unread.length) return
    const row=unread[(unread.findIndex(r=>rowId(r)===active)+1)%unread.length]
    if (row) {
      onOpen(row)
      viewport.current?.querySelector(`[data-testid="activity-item-${CSS.escape(rowId(row))}"]`)?.scrollIntoView({block:'nearest'})
    }
  }
  useEffect(()=>{
    if(!open)return
    const dismiss=(event:PointerEvent)=>{ if(!menu.current?.contains(event.target as Node)) setOpen(false) }
    const escape=(event:KeyboardEvent)=>{ if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus()} }
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('keydown',escape)
    return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape)}
  },[open])
  const selected=filters.find(([id])=>id===filter)!
  return <div className="raft-activity-sidebar-inner rc-activity">
    <header className="raft-activity-header-titles" title="双击跳转到下一条未读动态" onDoubleClick={nextUnread}>
      <h2>动态</h2>
      <button type="button" onClick={e=>{e.stopPropagation();nextUnread()}} onDoubleClick={e=>e.stopPropagation()}
        disabled={!unread.length} aria-label={unread.length+' 条未读，跳转到下一条未读动态'}>{unread.length} 条未读</button>
      <button type="button" className="rc-activity-read" disabled={pending||!Object.keys(through).length} onClick={()=>void readAll()}>全部已读</button>
    </header>
    <div className="rc-activity-tools" ref={menu}>
      <button type="button" tabIndex={0} data-testid="activity-filter-trigger" ref={trigger} aria-haspopup="menu"
        aria-expanded={open} className="rc-filter-button" onClick={()=>setOpen(v=>!v)}
        onKeyDown={e=>{
          if (!['ArrowDown','ArrowUp'].includes(e.key)) return
          e.preventDefault()
          setOpen(true)
          const first=e.key==='ArrowDown'
          requestAnimationFrame(()=>menu.current?.querySelectorAll<HTMLButtonElement>('button[role=menuitemradio]').item(first?0:filters.length-1)?.focus())
        }}>
        <ListFilter size={16}/>{filter==='all'?'筛选':selected[1]}<ChevronDown size={14}/>
      </button>
      {open && <div role="menu" aria-label="动态筛选" data-testid="activity-filter-menu" className="rc-activity-menu"
        onKeyDown={event=>{
          if(event.key==='Tab'){setOpen(false);return}
          if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return
          event.preventDefault()
          const options=Array.from(event.currentTarget.querySelectorAll('button'))
          const i=options.indexOf(document.activeElement as HTMLButtonElement)
          const next=event.key==='Home'?0:event.key==='End'?options.length-1:(i+(event.key==='ArrowUp'?-1:1)+options.length)%options.length
          options[next]?.focus()
        }}>
        {filters.map(([id,label,Icon])=><button key={id} type="button" role="menuitemradio" aria-checked={id===filter}
          onClick={()=>{onFilter(id);setOpen(false);trigger.current?.focus();viewport.current?.scrollTo({top:0})}}>
          <Icon size={16}/>{label}{id===filter && <Check size={14}/>}
        </button>)}
      </div>}
    </div>
    <div className="raft-activity-list-viewport" ref={viewport}>
      {rows && !visible.length && <div className="rc-activity-empty" data-slot="empty-state">没有符合条件的动态</div>}
      {Array.from(groups,([date,entries])=><section key={date}>
        <h3 className="raft-activity-date-heading">{date}</h3>
        {entries.map(row=>{
          const id=rowId(row), channel=channelById.get(row.channel)
          const task=row.taskId?taskMap.get(row.taskId):null
          const sender=author(row.author)
          const sub=row.kind==='thread'||row.kind==='task'||row.kind==='artifact'
          const locked=channel?.visibility==='private'
          const Icon=row.kind==='artifact'?FileCode2:row.kind==='task'?ListChecks:row.kind==='thread'?MessagesSquare:locked?Lock:Hash
          const label=sub?cleanActivitySnippet(row.title)||row.title:row.title
          const title=(row.kind==='channel'?'#':row.kind==='dm'?'@':'')+label
          return <div key={id} className="rc-activity-row" data-slot="inbox-item" data-kind={row.kind}
            data-testid={'activity-item-'+id} data-active={active===id||undefined} data-unread={row.unread||undefined}>
            <button type="button" tabIndex={0} className="rc-activity-open" aria-current={active===id?'true':undefined}
              title={title} onClick={()=>onOpen(row)}>
              {row.kind==='dm'?<PixelAvatar {...author(channel?.dmAgent||row.channel.slice(3))}/>:
                <span className="rc-activity-icon"><Icon size={19}/>{locked && sub && <Lock size={12}/>}</span>}
              <span className="rc-activity-line">
                <strong data-slot="inbox-item-title">{label}</strong>
                <time dateTime={row.created} title={new Date(row.created).toLocaleString('zh-CN')} data-slot="inbox-item-timestamp">{formatActivityTimeLabel(row.created)}</time>
              </span>
              <span className="rc-activity-body" data-slot="inbox-item-body">
                <span>
                  {sub && channel && (channel.isDm?'@':'#')+channel.name+' · '}
                  {!sub && row.kind!=='dm' && row.author!=='system' && <PixelAvatar {...sender} small/>}
                  {(row.kind!=='dm'||row.author==='user') && <b>{sender.name}: </b>}
                  {cleanActivitySnippet(row.snippet)}
                </span>
                {task && <small className={'rc-task-state '+task.status}><i/>{stateLabel(task.status)}</small>}
              </span>
            </button>
            <button type="button" tabIndex={0} disabled={pending} className="raft-inbox-done-btn" aria-label={isDone(row)?'恢复 '+title:'将 '+title+' 标记为完成'}
              title={isDone(row)?'恢复动态':'标记为完成'} onClick={()=>toggleDone(row)}>
              {isDone(row)?<Undo2 size={16}/>:<Check size={16}/>}
            </button>
          </div>
        })}
      </section>)}
    </div>
  </div>
}

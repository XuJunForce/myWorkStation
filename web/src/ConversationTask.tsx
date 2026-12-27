import { useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, ArrowRight, MessagesSquare, Pencil, Text, Plus, UserRound } from 'lucide-react'
import { PixelAvatar } from './AgentConversation'
import type { Agent, AgentChannel, AgentMessage, AgentTask, AgentTrace } from './agentWorkspaceApi'
import { STATUS_LABEL, hhmm } from './agentWorkspaceLabels'
import { TaskHistory } from './TaskHistory'

type Author = (id: string) => ComponentProps<typeof PixelAvatar>

import { TaskStatusControl } from './TaskStatusMenu'
import { stateLabel } from './taskStatus'

// Task messages used to use the first line as the title. Newer messages
// store a truncated single line. Both should share one expandable summary.
export function taskSummary(task: AgentTask) {
  const {title, description} = task
  if (task.source === 'message' && description && (
    description.startsWith(title+'\n') || (title.endsWith('…') && description.startsWith(title.slice(0,-1)))
  )) return description
  return title
}

export function ConversationTaskCard({ task, count, author, open }: {
  task: AgentTask
  count?: number
  author: Author
  open: () => void
}) {
  const owner = task.assignee ? author(task.assignee) : null
  return (
    <button type="button" className={'aw-task-chip rc-task-card '+task.status}
      aria-label={'打开任务 #'+task.number+' '+task.title+' '+STATUS_LABEL[task.status]}
      title={taskSummary(task)} onClick={open}>
      <span className="rc-card-title">
        <b>#{task.number}</b>
        <strong>{taskSummary(task)}</strong>
      </span>
      <span className="rc-card-info">
        {!!count && <small aria-label={'任务里有 '+count+' 条讨论'}><MessagesSquare size={13}/>{count}</small>}
        {owner && <span><PixelAvatar {...owner} small/><span>{owner.name}</span></span>}
        <span className={'rc-task-state '+task.status}><i/>{stateLabel(task.status)}</span>
      </span>
    </button>
  )
}

function TaskTitle({ task, description, readOnly, onTask }: {
  task: AgentTask
  description: string
  readOnly: boolean
  onTask: (id: string, body: unknown) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<{title:string; description:string; focus:'title'|'description'}>()
  const [expanded, setExpanded] = useState(false)
  const [saving, setSaving] = useState(false)
  const edit = (focus: 'title'|'description') => setDraft({title:task.title,description,focus})
  if (draft && !readOnly) return (
    <form className="rc-task-edit" onSubmit={async e=>{
      e.preventDefault()
      if (!draft.title.trim() || saving) return
      setSaving(true)
      try {
        if (await onTask(task.id, {action:'edit',title:draft.title,description:draft.description})) setDraft(undefined)
      } finally { setSaving(false) }
    }} onKeyDown={e=>{if(e.key==='Escape'&&!saving){e.stopPropagation();setDraft(undefined)}}}>
      <input aria-label="编辑任务标题" maxLength={160} value={draft.title} disabled={saving} autoFocus={draft.focus==='title'}
        onChange={e=>setDraft({...draft,title:e.target.value})}/>
      <textarea aria-label="编辑任务描述" rows={4} maxLength={20000} value={draft.description}
        disabled={saving} autoFocus={draft.focus==='description'} onChange={e=>setDraft({...draft,description:e.target.value})}/>
      <div><button type="button" disabled={saving} onClick={()=>setDraft(undefined)}>取消</button>
      <button type="submit" disabled={saving || !draft.title.trim()}>保存编辑</button></div>
    </form>
  )
  const heading = taskSummary(task)
  const body = heading === task.title && description !== heading ? description : ''
  return <>
    <div className="rc-task-heading">
      <h3>
        <button type="button" className="rc-full-title" aria-expanded={expanded} title={heading}
          onClick={()=>setExpanded(v=>!v)}>{heading}</button>
      </h3>
      {!readOnly && <div className="rc-heading-actions">
        <button type="button" onClick={()=>edit('title')} aria-label="编辑标题" title="编辑标题"><Pencil size={14}/></button>
        <button type="button" aria-label={description?'编辑描述':'添加描述'} title={description?'编辑描述':'添加描述'}
          onClick={()=>edit('description')}>{description ? <Text size={14}/> : <Plus size={14}/>}</button>
      </div>}
    </div>
    {body && <p className="rc-task-description">{body}</p>}
  </>
}

export function TaskDetails({task,root,channel,agents,author,traces,returned,onTask,onSource,onAgent,readOnly,children}:{
  task: AgentTask
  root: AgentMessage
  channel: AgentChannel
  agents: Agent[]
  author: Author
  traces: AgentTrace[]
  returned: Set<string>
  onTask: (id:string, body:unknown)=>Promise<boolean>
  onSource: ()=>void
  onAgent?: (id:string)=>void
  readOnly: boolean
  children?: ReactNode
}) {
  const paused=task.status==='paused'
  const finished=task.status==='done'||task.status==='closed'
  const owner = task.assignee && author(task.assignee)
  const creator = task.createdBy && author(task.createdBy)
  const eligible = agents.filter(a=>a.enabled&&!a.archived&&(channel.isDm?a.id===channel.dmAgent:channel.members.includes(a.id)))
  const description = task.description===task.title ? '' : task.description.startsWith(task.title+'\n') ?
    task.description.slice(task.title.length).trim() : task.description
  const src = root.recalled?'消息已撤回':root.content || ((root.attachments?.length || 0)+' 个附件')
  return (
    <section className="rc-task-details" aria-label="任务信息">
      <TaskTitle task={task} description={description} readOnly={readOnly} onTask={onTask}/>
      <dl>
        <div><dt>状态</dt><dd>
          <TaskStatusControl task={task} disabled={readOnly} onTask={onTask}/>
        </dd></div>
        <div><dt>负责人</dt><dd>
          {owner && (owner.isAgent&&onAgent ?
            <button type="button" aria-label={'打开 '+owner.name+' 的资料'} onClick={()=>onAgent(task.assignee)}><PixelAvatar {...owner} small/></button> :
            <PixelAvatar {...owner} small/>)}
          <span className="rc-choice">
            {!owner && <UserRound size={13}/>}<span>{owner?owner.name:'未指派'}</span>
            <ChevronDown size={13}/>
            <select aria-label="指派 Agent" disabled={readOnly||paused||finished||task.status==='in_review'} value={task.assignee}
              onChange={e=>void onTask(task.id,{action:'assign',agent:e.target.value})}>
              <option value="">未指派</option>
              <option value="user">{author('user').name} (我)</option>
              {owner && task.assignee!=='user' && !eligible.some(m=>m.id===task.assignee) && <option disabled value={task.assignee}>{owner.name}</option>}
              {eligible.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </span>
        </dd></div>
        <div><dt>来源</dt><dd><button type="button" aria-label="打开来源消息" className="rc-source" onClick={onSource} title={src}>
          <PixelAvatar {...author(root.author)} small/><b>{author(root.author).name}</b><span>{src}</span><time>{hhmm(root.created)}</time><ArrowRight size={14}/>
        </button></dd></div>
        {creator && <div><dt>创建人</dt><dd title={new Date(task.created).toLocaleString('zh-CN')}>{creator.name}</dd></div>}
      </dl>
      <TaskHistory key={task.id} task={task} agents={agents} traces={traces} author={author} returned={returned}/>
      {children}
    </section>
  )
}

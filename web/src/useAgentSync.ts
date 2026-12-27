import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { displayPresence } from './agentPresence'
import { readAgentResponse, type AgentSections, type AgentView } from './agentWorkspaceApi'

type AgentSyncState = {
  sections: AgentSections
  channel: string
  thread: string
  query: string
}

export function useAgentSync(query: string, channel: string, thread: string, apiRoot = '/api/agents') {
  const [state, setState] = useState<AgentSyncState>({ sections: {}, channel: '', thread: '', query: '' })
  const [syncError, setSyncError] = useState('')
  const [refreshCount, setRefreshCount] = useState(0)
  const active = useRef<AbortController | null>(null)
  const cache = useRef({ sections: {} as AgentSections, query: '', etag: '' })

  const refresh = useCallback(() => {
    active.current?.abort()
    setRefreshCount(count => count + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      let failed = false
      try {
        const previous = cache.current
        const headers: Record<string, string> = {
          'X-Agent-Sections': JSON.stringify(Object.fromEntries(Object.entries(previous.sections).map(([key, section]) => [key, section.key])))
        }
        if (previous.query === query && previous.etag) headers['If-None-Match'] = previous.etag
        const response = await fetch(apiRoot + '/sync?' + query, {
          headers, cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)])
        })
        if (response.status !== 304) {
          const changes = await readAgentResponse<AgentSections>(response)
          if (controller.signal.aborted) return
          const sections = { ...previous.sections, ...changes }
          cache.current = { sections, query, etag: response.headers.get('ETag') || '' }
          if (previous.query !== query || Object.keys(changes).length) {
            setState({ sections, query, channel, thread })
          }
        }
        if (!controller.signal.aborted) setSyncError('')
      } catch (error) {
        if (controller.signal.aborted) return
        failed = true
        setSyncError((error as Error).message)
      } finally {
        if (!controller.signal.aborted) {
          const busy = cache.current.sections.status?.data.busy
          timer = setTimeout(poll, failed ? 2000 : busy ? 1000 : 3800)
        }
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [apiRoot, query, channel, thread, refreshCount])

  const { sections } = state
  const requested = new URLSearchParams(query)
  const received = new URLSearchParams(state.query)
  const mode = requested.get('mode')
  const sameMode = mode === received.get('mode')
  const sameFilter = requested.get('filter') === received.get('filter')
  const metadata = sections.workspace?.data
  const messages = sameMode && mode ? sections.messages?.data : undefined
  const inbox = mode === 'inbox' && sameMode ? sections.inbox?.data : undefined
  const traces = sections.traces?.data
  const directory = sections.agents?.data
  const [checkTime,setCheckTime] = useState(Date.now)
  useEffect(()=>{
    if(!directory?.some(a=>a.runtime==='external')) return
    const tick=window.setInterval(()=>setCheckTime(Date.now()),30000)
    return ()=>window.clearInterval(tick)
  },[directory])
  const agents=useMemo(()=>directory?.map(a=>displayPresence(a,Math.max(Date.now(),checkTime))),[directory,checkTime])
  // A pending human decision belongs in "mine". Keep the submitting agent
  // for the approval view and for server-side feedback, including legacy tasks.
  const tasks = useMemo(()=>sections.tasks?.data?.map(t=>
    t.status==='in_review' && t.approval?.state==='pending'
      ? {...t, assignee:'user',approval:{...t.approval,requester:t.approval.requester||t.assignee}} : t
  ),[sections.tasks?.data])
  const jobs = sections.queue?.data
  const artifacts = sections.artifacts?.data
  const reminders = sections.reminders?.data
  const workspace = useMemo(() => metadata
    ? { ...metadata, agents: agents || [], tasks: tasks || [], pendingJobs: jobs || [], artifacts: artifacts || [],
        reminders: reminders || [], messages: messages || [], inbox: inbox || [], traces: traces || [] }
    : undefined, [metadata, agents, tasks, jobs, artifacts, reminders, messages, inbox, traces])

  const view: Partial<AgentView> = {
    workspace,
    computer: sections.computer?.data,
    status: sections.status?.data,
    counts: sections.counts?.data,
    activity: mode==='activity' && sameMode && sameFilter ? sections.activity?.data : undefined,
    channel: state.channel === channel ? sections.channel?.data : undefined,
    files: state.query === query ? sections.files?.data : undefined,
    pins: state.query === query ? sections.pins?.data : undefined,
    quotes: state.channel === channel ? sections.quotes?.data : undefined,
    previews: state.channel === channel ? sections.previews?.data : undefined,
    discussion: received.get('discussion') === requested.get('discussion') && state.channel === channel
      ? sections.discussion?.data : undefined,
    thread: state.thread === thread && state.channel === channel ? sections.thread?.data : undefined,
    jobs: sections.jobs?.data
  }
  return { view, syncError, refresh, synced: state.query === query }
}

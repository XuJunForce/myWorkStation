import { ReturnToWorkbench, WorkbenchButton } from '../Workbench'
import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'

// -agents mock is the offline test harness. A failed native connection never
// silently opens the legacy database or replays work through the test runner.
const OfflineBots = lazy(() => import('./MockBotsWorkspace').then((m) => ({ default: m.BotsWorkspace })))

function currentBot() {
  const name = location.pathname.split('/')[2] || ''
  try {
    return decodeURIComponent(name)
  } catch {
    return ''
  }
}

function currentRoute() {
  const search = new URLSearchParams(location.search)
  return { bot: currentBot(), room: search.get('room') ?? '', tab: search.get('tab') ?? '' }
}

function initialURL(dark: boolean) {
  const params = new URLSearchParams({ theme: dark ? 'dark' : 'light', ...currentRoute() })
  return '/agec-bots/web-index.html?' + params
}

export function BotsWorkspace({ dark }: { dark: boolean }) {
  const goHome = useContext(ReturnToWorkbench)
  const frame = useRef<HTMLIFrameElement>(null)
  const [mode, setMode] = useState<'agec' | 'mock'>()
  const [failure, setFailure] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [url, setURL] = useState(() => initialURL(dark))
  const theme = dark ? 'dark' : 'light'
  useEffect(() => {
    const abort = new AbortController()
    let timer = 0
    const until = Date.now() + 95000
    const connect = async () => {
      try {
        const response = await fetch('/api/bots/engine', { signal: abort.signal, cache: 'no-store' })
        if (!response.ok) throw new Error()
        const engine = await response.json()
        if (abort.signal.aborted) return
        if (engine.state === 'ready' && (engine.mode === 'agec' || engine.mode === 'mock')) {
          setMode(engine.mode)
          return
        }
        if (Date.now() >= until) throw new Error()
        timer = window.setTimeout(connect, engine.state === 'starting' ? 350 : 1500)
      } catch {
        if (!abort.signal.aborted) setFailure('无法连接本机 Bots 服务')
      }
    }
    void connect()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [attempt])

  useEffect(() => {
    if (mode !== 'agec') return
    const send = (data: object) => frame.current?.contentWindow?.postMessage(data, location.origin)
    const onRoute = () => send({ type: 'bots:open', ...currentRoute() })
    const onTheme = () => send({ type: 'bots:theme', theme })
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return
      const data = event.data
      if (data?.type === 'bots:home') goHome()
      if (data?.type === 'bots:ready') onTheme()
      if (data?.type === 'bots:error') setFailure(data.message || '无法连接本机 Bots 服务')
      if (data?.type !== 'bots:active' || typeof data.bot !== 'string' || typeof data.room !== 'string') return
      const { bot, room } = currentRoute()
      if (data.room ? room === data.room : !data.bot || (bot === data.bot && !room)) return
      const target = data.room ? '/bots?room=' + encodeURIComponent(data.room) : '/bots/' + encodeURIComponent(data.bot)
      if (bot || room) history.pushState(history.state, '', target)
      else history.replaceState(history.state, '', target)
    }
    window.addEventListener('message', receive)
    window.addEventListener('popstate', onRoute)
    onTheme()
    return () => {
      window.removeEventListener('message', receive)
      window.removeEventListener('popstate', onRoute)
    }
  }, [theme, mode, goHome])

  if (failure)
    return (
      <div className="agec-bots-status" role="alert">
        <WorkbenchButton />
        {failure}
        <button
          type="button"
          onClick={() => {
            setFailure('')
            setMode(undefined)
            setURL(initialURL(dark))
            setAttempt((value) => value + 1)
          }}
        >
          重试
        </button>
      </div>
    )
  if (mode === 'mock')
    return (
      <Suspense fallback={null}>
        <OfflineBots />
      </Suspense>
    )
  if (mode !== 'agec')
    return (
      <div className="agec-bots-status" role="status">
        正在连接 Bots…
      </div>
    )
  return (
    <iframe
      ref={frame}
      className="agec-bots-client"
      title="Bots"
      src={url}
      allow="clipboard-read; clipboard-write; microphone"
    />
  )
}

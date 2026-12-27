import { useEffect, useState } from 'react'
import { getFrontOpenDialog, isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'

// In a normal Chrome tab the browser consumes Cmd+W before DOM keydown.
// Only the foreground Bots page can keep a native shortcut request open.
export function useCloseShortcut(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const outer = window.parent
    if (outer === window || !/Macintosh.* Chrome\//.test(navigator.userAgent) || /Edg\//.test(navigator.userAgent)) return
    let disposed = false
    const focused = () =>
      !disposed &&
      /^\/bots(?:\/|$)/.test(outer.location.pathname) &&
      outer.document.visibilityState === 'visible' &&
      outer.document.hasFocus()
    let active: AbortController | undefined
    let retry = 0

    const listen = async (signal: AbortSignal) => {
      const response = await fetch('/api/bots/close-shortcut', {
        method: 'POST', headers: { 'X-Workstation-Bots': '1' }, signal,
      })
      if (!response.ok || !response.body) return
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let pending = ''
      while (!signal.aborted) {
        const { value, done } = await reader.read()
        if (done || signal.aborted || !focused()) return
        const lines = (pending + value).split('\n')
        pending = lines.pop()!
        for (const line of lines) {
          if (line === 'ready') setReady(true)
          if (line === 'close' && !isModalBackdropShown() && !getFrontOpenDialog() &&
              !document.querySelector('[data-shortcut-recorder-active]')) {
            // The built-in command protects main chat, pinned tabs and unsaved changes.
            dispatchWorkspaceTabCommand({ type: 'close' })
          }
        }
      }
    }
    const stop = () => {
      clearTimeout(retry)
      active?.abort()
      active = undefined
      setReady(false)
    }
    const sync = () => {
      if (!focused()) return stop()
      if (active) return
      const request = new AbortController()
      active = request
      void listen(request.signal).catch(() => {}).finally(() => {
        if (active !== request) return
        stop()
        if (focused()) retry = window.setTimeout(sync, 3000)
      })
    }
    // The top window blurs when focus moves into this same-origin iframe.
    // Check the whole document, including the editor, after the transfer.
    const resync = () => queueMicrotask(() => { if (!disposed) sync() })
    for (const win of [window, outer]) {
      win.addEventListener('focus', resync)
      win.addEventListener('blur', resync)
    }
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', sync)
    sync()
    return () => {
      disposed = true
      stop()
      for (const win of [window, outer]) {
        win.removeEventListener('focus', resync)
        win.removeEventListener('blur', resync)
      }
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('pageshow', sync)
    }
  }, [])
  return ready
}

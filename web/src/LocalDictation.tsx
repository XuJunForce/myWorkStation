import { useEffect, useRef, useState } from 'react'
import { Mic, Square, X } from 'lucide-react'

type Recognition = {
  processLocally: boolean
  lang: string
  continuous: boolean
  onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void
  onerror: () => void
  onend: () => void
  start: () => void
  stop: () => void
  abort: () => void
}
type RecognitionAPI = {
  new (): Recognition
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>
}

// This workspace never falls back to cloud dictation. Where the browser
// lacks an installed language pack the user can explicitly record a draft.
export function LocalDictation({
  trigger,
  value,
  files,
  onChange,
  attach
}: {
  trigger?: React.Ref<HTMLButtonElement>
  value: string
  files: File[]
  onChange: (text: string) => void
  attach: (files: File[]) => void
}) {
  const [state, setState] = useState<'idle' | 'checking' | 'speaking' | 'recording' | 'fallback' | 'error'>('idle')
  const active = useRef<{ stop: () => void; cancel: () => void } | undefined>(undefined)
  const version = useRef(0)
  const latest = useRef({ value, files, onChange, attach })
  latest.current = { value, files, onChange, attach }
  const listening = state === 'speaking' || state === 'recording'
  useEffect(
    () => () => {
      version.current++
      active.current?.cancel()
    },
    []
  )
  const stop = () => {
    active.current?.stop()
  }
  const start = async (audio: boolean) => {
    const token = ++version.current
    const current = () => token === version.current
    setState('checking')
    try {
      if (!audio) {
        const w = window as Window & { SpeechRecognition?: RecognitionAPI; webkitSpeechRecognition?: RecognitionAPI }
        const API = w.SpeechRecognition || w.webkitSpeechRecognition
        const available =
          API?.available && (await API.available({ langs: ['zh-CN'], processLocally: true }).catch(() => 'unavailable'))
        if (!current()) return
        if (!API || available !== 'available') {
          setState('fallback')
          return
        }
        const rec = new API()
        if (!('processLocally' in rec)) {
          setState('fallback')
          return
        }
        rec.lang = 'zh-CN'
        rec.processLocally = true
        rec.continuous = true
        rec.onresult = (event) => {
          if (!current()) return
          const text = Array.from(event.results)
            .slice(event.resultIndex)
            .filter((result) => result.isFinal)
            .map((result) => result[0].transcript)
            .join('')
          if (text) latest.current.onChange(latest.current.value + text)
        }
        rec.onerror = () => {
          if (current()) setState('error')
        }
        rec.onend = () => {
          if (current()) {
            active.current = undefined
            setState((old) => (old === 'error' ? old : 'idle'))
          }
        }
        active.current = { stop: () => rec.stop(), cancel: () => rec.abort() }
        rec.start()
        setState('speaking')
        return
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const release = () => stream.getTracks().forEach((track) => track.stop())
      if (!current()) {
        release()
        return
      }
      try {
        const recorder = new MediaRecorder(stream)
        const chunks: Blob[] = []
        let failed = false
        // Device initialization can take longer than the whole clip. Wait
        // until the encoder is actually running before showing “recording”.
        recorder.onstart = () => {
          if (current() && recorder.state === 'recording') setState('recording')
        }
        recorder.onerror = () => {
          failed = true
          release()
          if (current()) setState('error')
        }
        recorder.ondataavailable = (e) => {
          if (e.data.size) chunks.push(e.data)
        }
        recorder.onstop = () => {
          release()
          if (!current()) return
          if (!failed && chunks.length) {
            const ext = recorder.mimeType.includes('mp4') ? 'm4a' : recorder.mimeType.includes('ogg') ? 'ogg' : 'webm'
            const file = new File(chunks, '语音-' + Date.now() + '.' + ext, { type: recorder.mimeType })
            latest.current.attach([...latest.current.files, file])
          }
          active.current = undefined
          setState(failed || !chunks.length ? 'error' : 'idle')
        }
        const end = () => {
          if (recorder.state !== 'inactive') recorder.stop()
          release()
        }
        active.current = { stop: end, cancel: end }
        recorder.start()
      } catch (err) {
        release()
        throw err
      }
    } catch {
      if (current()) setState('error')
    }
  }
  const label = state === 'recording' ? '结束录音并附加到草稿' : listening ? '结束语音输入' :
    state === 'checking' ? '取消语音准备' : '语音输入'
  const cancel = () => {
    version.current++
    active.current?.cancel()
    active.current = undefined
    setState('idle')
  }
  return (
    <>
      {(state === 'fallback' || state === 'error') && (
        <div className="rc-voice-info" role="status">
          {state === 'fallback'
            ? '浏览器未提供本机中文听写。可以改为录制语音附件。'
            : '麦克风或本机听写不可用，请检查浏览器权限。'}
          {state === 'fallback' && !!window.MediaRecorder && (
            <button type="button" onClick={() => void start(true)}>
              录制附件
            </button>
          )}
          <button type="button" aria-label="关闭语音提示" onClick={() => setState('idle')}>
            <X size={14} />
          </button>
        </div>
      )}
      <button
        type="button"
        className="raft-composer-icon-btn"
        ref={trigger}
        title={label}
        aria-label={label}
        aria-pressed={listening}
        onClick={() => (state === 'checking' ? cancel() : listening ? stop() : void start(false))}
      >
        {listening || state === 'checking' ? <Square size={16} fill="currentColor" /> : <Mic size={17} />}
      </button>
    </>
  )
}

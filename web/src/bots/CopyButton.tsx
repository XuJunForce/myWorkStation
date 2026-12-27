import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { ManagementDialog } from '../ManagementDialog'

export function CopyButton({ value, title = '复制' }: { value: string; title?: string }) {
  const [state, set] = useState('')
  const [failed, manual] = useState(false)
  useEffect(() => {
    if (state) {
      const timer = setTimeout(() => set(''), 1700)
      return () => clearTimeout(timer)
    }
  }, [state])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      set('已复制')
    } catch {
      manual(true)
    }
  }
  return (
    <>
      <button
        type="button"
        className="bt-icon"
        title={state || title}
        aria-label={state || title}
        onClick={() => void copy()}
      >
        {state ? <Check size={14} /> : <Copy size={14} />}
      </button>
      {failed && (
        <ManagementDialog title="手动复制" close={() => manual(false)}>
          <div className="bt-fields">
            <textarea autoFocus readOnly rows={6} value={value} onFocus={(e) => e.target.select()} />
          </div>
        </ManagementDialog>
      )}
    </>
  )
}

import { useLayoutEffect, useRef, useState } from 'react'

type Props = {
  kind: 'note' | 'folder'
  value: string
  onChange: (value: string) => void
  onCommit: (title: string) => Promise<void>
  onCancel: () => void
  onError: (error: string) => void
}

export function InlineTreeName({kind, value, onChange, onCommit, onCancel, onError}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const finishing = useRef(false)
  const failed = useRef(false)
  const [saving, setSaving] = useState(false)
  const label = kind === 'folder' ? '文件夹' : '文档'

  useLayoutEffect(() => {
    const field = input.current!
    field.focus({preventScroll: true})
    field.select()
    field.scrollIntoView({block: 'nearest'})
    return () => {
      // Restore keyboard focus on Enter/Escape, leaving outside clicks alone.
      if (document.activeElement !== field) return
      const row = field.parentElement
      queueMicrotask(() => row?.querySelector<HTMLButtonElement>('button.tree-row')?.focus({preventScroll: true}))
    }
  }, [])

  const finish = async (cancel = false) => {
    if (finishing.current) return
    finishing.current = true
    if (failed.current) onError('')
    const title = value.trim()
    if (cancel || !title) {
      onCancel()
      return
    }
    setSaving(true)
    try {
      await onCommit(title)
    } catch (error) {
      finishing.current = false
      failed.current = true
      setSaving(false)
      onError((error as Error).message)
      input.current?.focus()
    }
  }

  return <input ref={input} className="tree-row inline-tree-name" aria-label={label + '名称'}
    placeholder={'未命名' + label} value={value} maxLength={200} readOnly={saving}
    onChange={event => onChange(event.target.value)}
    onBlur={() => void finish()}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      void finish(event.key === 'Escape')
    }}
  />
}

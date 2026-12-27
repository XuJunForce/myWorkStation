import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, Search, Settings } from 'lucide-react'
import { modelLabel } from '../agentWorkspaceLabels'
import type { Agent } from '../agentWorkspaceApi'
import { modelCapabilities, useRuntimeModels } from '../runtimeModels'
import { memberPath, root, runtimeNames, useBotAction } from './api'
import { ClaudeIcon, OpenAIIcon } from './ProviderIcons'

const effortLabels: Record<string, string> = {
  off: '关闭',
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最高',
  ultra: '极高',
}
type Props = { bot: Agent; settings?: () => void; refresh: () => void }

export function ModelPicker({ bot, settings, refresh }: Props) {
  const [open, toggle] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const label = modelLabel(bot.model) || runtimeNames[bot.runtime] || bot.runtime
  useEffect(() => {
    if (!open) return
    function dismiss(e: PointerEvent) {
      if (!container.current?.contains(e.target as Node)) toggle(false)
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [open])
  return (
    <div
      ref={container}
      className="bt-picker"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) toggle(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          toggle(false)
          trigger.current?.focus()
        }
      }}
    >
      <button
        ref={trigger}
        className="bt-model"
        aria-label="选择模型"
        title={label + ' · ' + (runtimeNames[bot.runtime] || bot.runtime)}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        {bot.runtime === 'codex' ? (
          <OpenAIIcon size={13} />
        ) : bot.runtime === 'claude' ? (
          <ClaudeIcon size={13} />
        ) : null}
        <span className="bt-truncate">{label}</span>
        {!!bot.reasoning && <small>{effortLabels[bot.reasoning] || bot.reasoning}</small>}
        <ChevronDown size={14} />
      </button>
      {open && (
        <ModelMenu
          bot={bot}
          refresh={refresh}
          settings={settings}
          close={() => {
            toggle(false)
            trigger.current?.focus()
          }}
        />
      )}
    </div>
  )
}

function ModelMenu({ bot, settings, refresh, close }: Props & { close: () => void }) {
  const catalog = useRuntimeModels(bot.runtime, root)
  const { busy, error, run } = useBotAction(refresh)
  const [query, search] = useState('')
  const [index, move] = useState(0)
  const list = useId()
  const models = [{ id: '', label: '默认' }, ...catalog.models]
  if (bot.model && !models.some((m) => m.id === bot.model))
    models.splice(1, 0, { id: bot.model, label: modelLabel(bot.model) })
  const choices = models.filter((m) => (m.label + ' ' + m.id).toLowerCase().includes(query.trim().toLowerCase()))
  const selected = Math.min(index, choices.length - 1)
  const capabilities = modelCapabilities(catalog, bot.model || '')
  async function update(model: string, reasoning?: string) {
    if (busy || catalog.loading) return
    const caps = modelCapabilities(catalog, model)
    const effort = reasoning ?? (caps.efforts.includes(bot.reasoning || '') ? bot.reasoning : '')
    const result = await run(
      memberPath(bot.id),
      { model, reasoning: effort, ...(!caps.fastMode && bot.fastMode ? { fastMode: false } : {}) },
      'PUT'
    )
    if (result) close()
  }
  useEffect(() => {
    if (selected >= 0) document.getElementById(list + '-' + selected)?.scrollIntoView({ block: 'nearest' })
  }, [selected, list])
  return (
    <div className="bt-model-menu" role="dialog" aria-label="模型和推理强度">
      <label className="bt-search">
        <Search size={14} />
        <input
          autoFocus
          aria-label="搜索模型"
          placeholder="搜索模型…"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            move(0)
          }}
          role="combobox"
          aria-controls={list}
          aria-expanded="true"
          aria-activedescendant={selected >= 0 ? list + '-' + selected : undefined}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !choices.length) return
            if (e.key === 'Enter') {
              e.preventDefault()
              void update(choices[selected].id)
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              move((selected + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length)
            }
          }}
        />
      </label>
      <div className="bt-scroll" id={list} role="listbox" aria-label="可用模型">
        {choices.map((m, i) => (
          <button
            id={list + '-' + i}
            role="option"
            key={m.id}
            aria-selected={m.id === (bot.model || '')}
            className={i === selected ? 'highlight' : ''}
            onMouseMove={() => move(i)}
            onClick={() => void update(m.id)}
            disabled={busy || catalog.loading}
          >
            <span className="bt-truncate">{modelLabel(m.label || m.id)}</span>
            {m.id === (bot.model || '') && <Check size={14} />}
          </button>
        ))}
        {!choices.length && !catalog.loading && <small>没有匹配的模型</small>}
      </div>
      {!!capabilities.efforts.length && (
        <label className="bt-effort">
          推理强度
          <select
            className="bt-inline"
            aria-label="推理强度"
            disabled={busy || catalog.loading}
            value={bot.reasoning || ''}
            onChange={(e) => void update(bot.model || '', e.target.value)}
          >
            {['', ...capabilities.efforts].map((e) => (
              <option key={e} value={e}>
                {e ? effortLabels[e] || e : '默认'}
              </option>
            ))}
          </select>
        </label>
      )}
      {settings && (
        <button
          onClick={() => {
            close()
            settings()
          }}
        >
          <Settings size={14} />
          Bot 设置
        </button>
      )}
      {(error || catalog.error) && <small role="alert">{error || catalog.error}</small>}
    </div>
  )
}

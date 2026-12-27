// Adapted from upstream native-chat/viewport/rail (MIT, docs/BOTS-LICENSES.md).
import React, { useLayoutEffect, useState } from 'react'
import type { AgentMessage as NativeChatRailItem } from '../agentWorkspaceApi'
const NATIVE_CHAT_RAIL_MAX_TICKS = 20
const NATIVE_CHAT_RAIL_TICK_PITCH_PX = 11

/** Sample evenly while keeping both ends, the active tick and every focused/previewed tick. */
export function selectNativeChatRailTicks({
  items,
  keepIds = [],
  maxTicks = NATIVE_CHAT_RAIL_MAX_TICKS,
}: {
  items: readonly NativeChatRailItem[]
  keepIds?: readonly (string | null)[]
  maxTicks?: number
}): readonly NativeChatRailItem[] {
  if (items.length <= maxTicks) {
    return items
  }

  const maxIndex = items.length - 1
  const sampled = new Set<number>()
  for (let slot = 0; slot < maxTicks; slot += 1) {
    sampled.add(Math.round((slot * maxIndex) / (maxTicks - 1)))
  }

  const kept = new Set<number>([0, maxIndex])
  for (const id of keepIds) {
    const index = id === null ? -1 : items.findIndex((item) => item.id === id)
    if (index >= 0) {
      kept.add(index)
    }
  }
  for (const keep of kept) {
    if (sampled.has(keep)) {
      continue
    }
    sampled.add(keep)
    // Evict only unkept interior neighbors so sampling cannot imply a false thread start/end.
    let evict: number | null = null
    let evictDistance = Number.POSITIVE_INFINITY
    for (const index of sampled) {
      const distance = Math.abs(index - keep)
      if (!kept.has(index) && distance < evictDistance) {
        evict = index
        evictDistance = distance
      }
    }
    if (evict !== null) {
      sampled.delete(evict)
    }
  }

  const ordered: NativeChatRailItem[] = []
  for (const index of Array.from(sampled).sort((left, right) => left - right)) {
    const item = items[index]
    if (item) {
      ordered.push(item)
    }
  }
  return ordered
}

export function MessageRail({
  messages,
  list,
}: {
  messages: NativeChatRailItem[]
  list: React.RefObject<HTMLDivElement | null>
}) {
  const [active, setActive] = useState('')
  const [maxTicks, setMax] = useState(NATIVE_CHAT_RAIL_MAX_TICKS)
  const [preview, show] = useState('')
  const items = messages.filter((m) => m.author === 'user' && m.kind === 'message' && !m.recalled)
  const lit = preview || active || items.at(-1)?.id
  const ticks = selectNativeChatRailTicks({ items, maxTicks, keepIds: [lit ?? null] })
  useLayoutEffect(() => {
    const feed = list.current
    if (!feed) return
    const rows = Array.from(feed.querySelectorAll<HTMLElement>('.bt-user[data-message]'))
    const scroll = () => {
      const last = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 2
      const top = feed.getBoundingClientRect().top
      const current = last
        ? rows.at(-1)
        : [...rows].reverse().find((el) => el.getBoundingClientRect().top <= top + feed.clientHeight / 2) || rows[0]
      setActive(current?.dataset.message || '')
    }
    const resize = new ResizeObserver(() => {
      setMax(
        Math.min(
          NATIVE_CHAT_RAIL_MAX_TICKS,
          Math.max(3, Math.floor((feed.clientHeight * 0.7) / NATIVE_CHAT_RAIL_TICK_PITCH_PX))
        )
      )
      scroll()
    })
    resize.observe(feed)
    feed.addEventListener('scroll', scroll, { passive: true })
    scroll()
    return () => {
      resize.disconnect()
      feed.removeEventListener('scroll', scroll)
    }
  }, [messages, list])
  function jump(id: string) {
    const el = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-message]') || []).find(
      (el) => el.dataset.message === id
    )
    el?.scrollIntoView({ block: 'center' })
    show('')
  }
  if (!items.length) return null
  return (
    <nav aria-label="你的消息" className="bt-rail" onPointerLeave={() => show('')} onBlur={() => show('')}>
      {ticks.map((m, i) => {
        const title = m.content || m.attachments?.[0]?.name || '附件'
        const position = items.indexOf(m)
        return (
          <button
            key={m.id}
            data-native-chat-rail-tick={m.id}
            tabIndex={m.id === lit ? 0 : -1}
            aria-label={'第 ' + (position + 1) + ' 条消息，共 ' + items.length + ' 条：' + title.slice(0, 120)}
            className={lit === m.id ? 'is-active' : ''}
            onFocus={() => show(m.id)}
            onPointerEnter={() => show(m.id)}
            onClick={() => jump(m.id)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                show('')
                return
              }
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
              e.preventDefault()
              const next =
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? ticks.length - 1
                    : Math.min(ticks.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))
              e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
            }}
          >
            {preview === m.id && <span aria-hidden="true">{title.slice(0, 240)}</span>}
          </button>
        )
      })}
    </nav>
  )
}

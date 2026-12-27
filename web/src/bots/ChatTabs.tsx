import {WorkbenchButton} from '../Workbench'
import React, { useEffect, useRef, useState } from 'react'
import {
  GitBranch,
  House,
  Menu,
  MessageCircle,
  MessagesSquare,
  PanelRight,
  PanelRightOpen,
  Plug,
  Plus,
  Users,
  Files,
  X,
} from 'lucide-react'
import { type BotContext, chatName, home, type Tab } from './api'
import { BotIcon, WorkingMark } from './agec'
import { Options, type ChatEdit } from './BotSidebar'

export function ChatTabs({
  bot,
  ws,
  chat,
  profile,
  go,
  edit,
  openList,
  openInfo,
}: BotContext & {
  edit: (change: ChatEdit) => void
  openList?: () => void
  openInfo?: () => void
}) {
  const [tabs, remember] = useState<string[]>([home(bot.id)])
  const list = useRef<HTMLDivElement>(null)
  const direct = ws.channels.filter((c) => c.dmAgent === bot.id || (!c.isDm && c.members.includes(bot.id)))
  const displayed = [...new Set([...tabs, chat.id])].flatMap(
    (id) => direct.find((c) => c.id === id && (!c.archived || c.id === chat.id)) || []
  )
  useEffect(() => {
    remember((prev) => (prev.includes(chat.id) ? prev : prev.concat(chat.id)))
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [chat.id])
  function remove(id: string) {
    const next = displayed.filter((c) => c.id !== id)
    remember(next.map((c) => c.id))
    if (id === chat.id) go({ bot: bot.id, chat: next.at(-1)?.id || home(bot.id) })
  }
  return (
    <header className="bt-top">
      {openList && <WorkbenchButton />}
      {openList && (
        <button className="bt-icon" onClick={openList} aria-label="展开 Bots 侧栏">
          <Menu size={15} />
        </button>
      )}
      <div
        className="bt-open-chats"
        role="tablist"
        aria-label="已打开的聊天"
        ref={list}
        onWheel={(e) => {
          if (e.deltaY && !e.deltaX) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {displayed.map((c) => {
          const active = chat.id === c.id
          const working = ws.pendingJobs?.some((j) => j.channel === c.id && j.started)
          const main = c.id === home(bot.id)
          return (
            <div key={c.id} className={'bt-chat-tab' + (active ? ' is-active' : '')}>
              <button
                role="tab"
                aria-selected={active}
                title={chatName(c)}
                aria-label={chatName(c)}
                onClick={() => go({ bot: bot.id, chat: c.id })}
                onKeyDown={(e) => {
                  const idx = displayed.indexOf(c)
                  if (e.key === 'Delete' && !main) remove(c.id)
                  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
                  e.preventDefault()
                  const i = (idx + (e.key === 'ArrowLeft' ? -1 : 1) + displayed.length) % displayed.length
                  list.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[i]?.focus()
                  go({ bot: bot.id, chat: displayed[i].id })
                }}
              >
                {working && <WorkingMark />}
                {c.isDm ? <BotIcon value={profile.icon} /> : <Users size={13} />}
                <span className="bt-truncate">{chatName(c)}</span>
              </button>
              {!main && (
                <button aria-label={'关闭标签页 ' + chatName(c)} className="bt-icon" onClick={() => remove(c.id)}>
                  <X size={12} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {!bot.archived && (
        <Options
          label="新建聊天"
          icon={<Plus size={14} />}
          align="start"
          className="bt-tab-add"
          actions={[
            ['新建对话', () => edit({ action: 'new_chat', bot: bot.id }), false, <MessageCircle size={15} />],
            ...(bot.runtime === 'codex' && !bot.runtimeCommand && !Object.keys(bot.env || {}).length
              ? [
                  [
                    '新建代码工作区',
                    () => edit({ action: 'new_worker', bot: bot.id, channel: home(bot.id) }),
                    false,
                    <GitBranch size={15} />,
                  ] as [string, () => void, boolean, React.ReactNode],
                ]
              : []),
          ]}
        />
      )}
      {!chat.isDm && (
        <select
          className="bt-inline"
          aria-label="查看群内 Bot"
          value={bot.id}
          title="切换此群的 Bot 主页、自动化与文件"
          onChange={(e) => go({ bot: e.target.value, chat: chat.id })}
        >
          {ws.agents
            .filter((a) => chat.members.includes(a.id) && (!a.archived || a.id === bot.id))
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      )}
      {chat.archived && <small>已关闭</small>}
      {openInfo && (
        <button className="bt-icon bt-show-info" onClick={openInfo} aria-label="Bot 信息面板" title="显示右侧栏">
          <PanelRightOpen size={16} />
        </button>
      )}
    </header>
  )
}

const panels = [
  ['home', '主页', House],
  ['connectors', '连接器', Plug],
  ['chats', '聊天', MessagesSquare],
  ['people', '成员', Users],
  ['files', '文件', Files],
] as const
export function PanelTabs({ tab, select, close }: { tab: Tab; select: (value: Tab) => void; close: () => void }) {
  return (
    <div className="bt-tabs" role="tablist" aria-label="Bot 信息分类">
      {panels.map(([id, title, Icon], i) => {
        const active = tab === id || (id === 'home' && tab === 'rules')
        return (
          <button
            key={id}
            role="tab"
            title={title}
            aria-label={title}
            aria-selected={active}
            onClick={() => select(id)}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
              e.preventDefault()
              const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + panels.length) % panels.length
              e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus()
              select(panels[next][0])
            }}
          >
            <Icon size={14} />
            {active && <span>{title}</span>}
          </button>
        )
      })}
      <button className="bt-icon" title="收起右侧栏" aria-label="关闭信息面板" onClick={close}>
        <PanelRight size={16} />
      </button>
    </div>
  )
}

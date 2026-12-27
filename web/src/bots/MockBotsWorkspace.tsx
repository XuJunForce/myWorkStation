import {WorkbenchButton} from '../Workbench'
import React, { useEffect, useState } from 'react'
import { Menu } from 'lucide-react'
import { useAgentSync } from '../useAgentSync'
import { BotGallery, ImportBotDialog, BotSetup, BotError } from './BotSetup'
import { type BotPackage } from './catalog'
import { BotSidebar, ChatDialog, type ChatEdit, MessageSearch } from './BotSidebar'
import { ChatTabs, PanelTabs } from './ChatTabs'
import { recentChats } from './agec'
import { BotConversation, SplitChat } from './BotConversation'
import { BotPanel, BotOverview } from './BotPanel'
import { botApi, home, owner, root, type Bots, type Navigation, type Navigate, type Tab } from './api'
import './bots.css'

const lastBotKey = 'mws-bots-active'
function readNavigation(): Navigation {
  const url = new URL(location.href)
  const q = url.searchParams
  const page = q.get('page')
  if (page === 'gallery' || page === 'needs' || page === 'automations' || page === 'archive') return { page }
  const tab = q.get('tab')
  let bot = ''
  try {
    bot = decodeURIComponent(url.pathname.split('/')[2] || '')
  } catch {}
  if (!bot) return {}
  return {
    bot,
    chat: q.get('chat') || home(bot),
    tab:
      tab === 'rules' || tab === 'connectors' || tab === 'files' || tab === 'chats' || tab === 'people' ? tab : 'home',
    item: q.get('item') || '',
    focus: q.get('msg') || '',
  }
}
function href(nav: Navigation) {
  const q = new URLSearchParams()
  if (nav.bot && nav.chat && nav.chat !== home(nav.bot)) q.set('chat', nav.chat)
  if (nav.tab && nav.tab !== 'home') q.set('tab', nav.tab)
  if (nav.item) q.set('item', nav.item)
  if (nav.focus) q.set('msg', nav.focus)
  if (nav.page) q.set('page', nav.page)
  return '/bots' + (nav.bot ? '/' + encodeURIComponent(nav.bot) : '') + (q.size ? '?' + q : '')
}
function useCompact(width: number) {
  const [match, set] = useState(() => matchMedia('(max-width:' + width + 'px)').matches)
  useEffect(() => {
    const m = matchMedia('(max-width:' + width + 'px)')
    const update = () => set(m.matches)
    m.addEventListener('change', update)
    return () => m.removeEventListener('change', update)
  }, [width])
  return match
}

export function BotsWorkspace() {
  const [nav, setNav] = useState<Navigation>(readNavigation)
  const [setup, setSetup] = useState<{ seed?: BotPackage; folder?: string; edit?: boolean }>()
  const [organize, showChat] = useState<ChatEdit>()
  const [search, showSearch] = useState(false)
  const narrow = useCompact(760),
    floating = useCompact(1100)
  const [showList, toggleList] = useState(false)
  const [showInfo, toggleInfo] = useState(() => !floating || !!nav.item || (!!nav.tab && nav.tab !== 'home'))
  const [before, setBefore] = useState('')
  const [olderDiscussion, previousDiscussion] = useState('')
  const [err, fail] = useState('')
  const [picker, showPicker] = useState<'templates' | 'import'>()
  const [listHidden, hideList] = useState(false)
  const [split, setSplit] = useState<{ bot: string; channel: string }>()
  const q = new URLSearchParams()
  q.set('mode', 'activity')
  if (nav.chat) {
    q.set('channel', nav.chat)
    q.set('traces', '1')
  }
  if (nav.focus) q.set('focus', nav.focus)
  if (before) q.set('before', before)
  if (nav.item) q.set('discussion', nav.item)
  if (olderDiscussion) q.set('discussionBefore', olderDiscussion)
  if (nav.bot) q.set('agent', nav.bot)
  if (nav.tab === 'files') q.set('files', '1')
  const { view, refresh, synced, syncError } = useAgentSync(q.toString(), nav.chat || '', '', root)
  const activity = React.useMemo(() => recentChats(view.activity), [view.activity])
  const ws = view.workspace as Bots | undefined
  const bot = ws?.agents.find((a) => a.id === nav.bot)
  const profile = bot && ws?.bots.profiles[bot.id]
  const chat = ws?.channels.find((c) => c.id === nav.chat && !!bot && c.members?.includes(bot.id))
  const go: Navigate = (next, replace = false) => {
    const url = href(next)
    if (location.pathname + location.search !== url)
      history[replace ? 'replaceState' : 'pushState']({ mode: 'bots' }, '', url)
    setNav(next)
    setBefore('')
    previousDiscussion('')
    showSearch(false)
    showPicker(undefined)
    toggleList(false)
    fail('')
    if (next.bot) {
      try {
        localStorage.setItem(lastBotKey, next.bot)
        localStorage.setItem(lastBotKey + '-chat', next.chat || '')
      } catch {}
    }
    if (next.item || (next.tab && next.tab !== 'home')) toggleInfo(true)
    else if (floating) toggleInfo(false)
  }
  useEffect(() => {
    if (!ws || !synced || nav.page) return
    if (!bot || !profile) {
      let previous = '',
        lastChat = ''
      try {
        previous = localStorage.getItem(lastBotKey) || ''
        lastChat = localStorage.getItem(lastBotKey + '-chat') || ''
      } catch {}
      const current = ws.agents.find((a) => a.id === previous && !a.archived) || ws.agents.find((a) => !a.archived)
      const saved =
        current && ws.channels.find((c) => c.id === lastChat && !c.archived && c.members?.includes(current.id))
      if (current) go({ bot: current.id, chat: saved?.id || home(current.id) }, true)
      else if (nav.bot) go({}, true)
    } else if (!chat && nav.chat !== home(bot.id)) go({ bot: bot.id, chat: home(bot.id) }, true)
  }, [ws, nav, synced, chat, bot, profile])
  useEffect(() => {
    const pop = () => {
      if (!/^\/bots(?:\/|$)/.test(location.pathname)) return
      const state = readNavigation()
      setNav(state)
      setBefore('')
      previousDiscussion('')
      setSetup(undefined)
      showPicker(undefined)
      showChat(undefined)
      showSearch(false)
      toggleList(false)
      toggleInfo(!floating || !!state.item || (!!state.tab && state.tab !== 'home'))
    }
    const key = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        showSearch(true)
      }
      if (event.key === 'Escape') {
        if (showList) toggleList(false)
        else if (floating) toggleInfo(false)
      }
    }
    window.addEventListener('popstate', pop)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('popstate', pop)
      window.removeEventListener('keydown', key)
    }
  }, [floating, showList])
  useEffect(() => {
    toggleInfo(!floating || !!nav.item || (!!nav.tab && nav.tab !== 'home'))
  }, [floating])
  if (!ws?.bots)
    return (
      <div className="bt-loading" role="status">
        <WorkbenchButton />
        {syncError || '正在载入 Bots…'}
        {syncError && <button onClick={refresh}>重试</button>}
      </div>
    )
  const selected = bot && profile && chat ? { ws, bot, profile, chat, go, refresh } : undefined
  const openGallery = (folder: string, action: 'new' | 'templates' | 'import') => {
    if (narrow) toggleList(false)
    if (action === 'new') setSetup({ folder })
    else showPicker(action)
  }
  const startFrom = (seed?: BotPackage) => {
    showPicker(undefined)
    setSetup({ seed })
  }
  const selectTab = (tab: Tab) => {
    go({ bot: nav.bot, chat: nav.chat, tab })
    toggleInfo(true)
  }
  const openItem = (id: string) => {
    const item = ws.tasks.find((t) => t.id === id)
    if (!item) return
    const ch = ws.channels.find((c) => c.id === item.channel)
    go({ bot: owner(ws, ch, item.approval?.requester || item.assignee || nav.bot), chat: item.channel, item: id })
  }
  const closeInfo = () => {
    if (nav.item || (nav.tab && nav.tab !== 'home')) go({ bot: nav.bot, chat: nav.chat }, true)
    toggleInfo(false)
  }
  const visibleList = narrow ? showList : !listHidden
  const openList = visibleList ? undefined : () => (narrow ? toggleList(true) : hideList(false))
  const rightChat =
    selected &&
    !narrow &&
    split?.bot === selected.bot.id &&
    split.channel !== selected.chat.id &&
    ws.channels.find((c) => c.id === split.channel && c.dmAgent === selected.bot.id && !c.archived)
  const visibleInfo = showInfo && !!selected && !showList
  return (
    <div className="bots-shell raft-shell" data-testid="bots-workspace">
      {visibleList && (
        <BotSidebar
          ws={ws}
          nav={nav}
          go={go}
          refresh={refresh}
          create={openGallery}
          activity={activity}
          collapse={() => hideList(true)}
          edit={showChat}
          search={() => showSearch(true)}
          close={narrow ? () => toggleList(false) : undefined}
        />
      )}
      {narrow && showList && (
        <button className="bt-scrim" aria-label="收起 Bots 侧栏" onClick={() => toggleList(false)} />
      )}
      <section className="bt-main" aria-label="Bots 工作区">
        {selected ? (
          <ChatTabs
            key={selected.bot.id}
            {...selected}
            edit={showChat}
            openList={openList}
            openInfo={visibleInfo ? undefined : () => toggleInfo(true)}
          />
        ) : (
          openList && (
            <header className="bt-top">
              <WorkbenchButton />
              <button className="bt-icon" onClick={openList} aria-label="展开 Bots 侧栏">
                <Menu size={16} />
              </button>
              <b>Bots</b>
            </header>
          )
        )}
        <BotError error={err || syncError} />
        {view.status?.savePending && (
          <div className="bt-error">
            后台结果暂时未保存{' '}
            <button
              onClick={() =>
                botApi('/retry-save', {})
                  .then(refresh)
                  .catch((e) => fail(e.message))
              }
            >
              重试保存
            </button>
          </div>
        )}
        {ws.bots.disabled && <p className="bt-banner">Bots 已暂停。恢复后可继续对话和自动化。</p>}
        {selected ? (
          <div className="bt-chat-panes">
            <BotConversation
              split={narrow || !!rightChat ? undefined : (id) => setSplit({ bot: selected.bot.id, channel: id })}
              key={chat!.id}
              {...selected}
              view={view}
              synced={synced}
              before={before}
              focus={nav.focus}
              draftText={nav.draft}
              consumed={() => setNav((n) => ({ ...n, draft: undefined }))}
              older={setBefore}
              latest={() => go({ bot: bot!.id, chat: chat!.id }, true)}
              item={openItem}
              tab={selectTab}
              edit={showChat}
              search={() => showSearch(true)}
              settings={() => setSetup({ edit: true })}
            />
            {rightChat && (
              <SplitChat
                key={rightChat.id}
                {...selected}
                chat={rightChat}
                close={() => setSplit(undefined)}
                item={openItem}
                tab={selectTab}
                edit={showChat}
                search={() => showSearch(true)}
                settings={() => setSetup({ edit: true })}
              />
            )}
          </div>
        ) : nav.page && nav.page !== 'gallery' ? (
          <BotOverview page={nav.page} ws={ws} item={openItem} go={go} refresh={refresh} />
        ) : (
          <BotGallery create={startFrom} importBot={() => showPicker('import')} />
        )}
      </section>
      {visibleInfo && floating && <button className="bt-scrim" aria-label="收起信息面板" onClick={closeInfo} />}
      {visibleInfo && selected && (
        <aside className="bt-info" aria-label="Bot 信息">
          <PanelTabs tab={nav.tab || 'home'} select={selectTab} close={closeInfo} />
          <BotPanel
            key={[bot!.id, chat!.id, nav.tab, nav.item].join('/')}
            {...selected}
            item={openItem}
            activity={activity}
            itemId={nav.item}
            tab={nav.tab || 'home'}
            select={selectTab}
            view={view}
            older={previousDiscussion}
            previous={!!olderDiscussion}
            settings={() => setSetup({ edit: true })}
            edit={showChat}
          />
        </aside>
      )}
      {picker === 'templates' && (
        <BotGallery create={startFrom} importBot={() => showPicker('import')} close={() => showPicker(undefined)} />
      )}
      {picker === 'import' && <ImportBotDialog create={startFrom} close={() => showPicker(undefined)} />}
      {setup && (
        <BotSetup
          ws={ws}
          seed={setup.seed}
          browse={() => {
            setSetup(undefined)
            showPicker('templates')
          }}
          folder={setup.folder}
          bot={setup.edit ? bot : undefined}
          computer={view.computer}
          refresh={refresh}
          go={go}
          close={() => setSetup(undefined)}
        />
      )}
      {organize && (
        <ChatDialog ws={ws} input={organize} nav={nav} go={go} refresh={refresh} close={() => showChat(undefined)} />
      )}
      {search && <MessageSearch ws={ws} go={go} item={openItem} close={() => showSearch(false)} />}
    </div>
  )
}

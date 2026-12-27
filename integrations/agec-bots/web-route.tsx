import { useEffect, useRef, useState } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { openBotWorkspace } from '@/lib/bot-home-open'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { readBotGroupsForOpen } from '@/lib/bot-group-list'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { findBotGroupRoom } from '../../shared/bots/groups/bot-group'
import { useBotForWorkspace } from '@/lib/bots/workspaces/bot-workspace'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useBotHostOrcaAccount } from '@/lib/bot-host-orca-account'
import { publishWorkstationSharing } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { reportError } from './web/workstation-session'
import { useCloseShortcut } from './web/workstation-close-shortcut'

// Only the outer URL, navigation and theme belong to the enclosing workstation.
// Chat selection, tabs, files, dialogs and RPC all remain owned by Orca.
export function WorkstationBots() {
  const closeShortcut = useCloseShortcut()
  const ready = useAppStoreKey('persistedUIReady')
  const restored = useAppStoreKey('workspaceSessionReady')
  const bots = useBots(ready, 'roster')
  const current = useBotForWorkspace(useAppStoreKey('activeWorktreeId'))
  const room = useAppStore(selectActiveBotGroupRoomId)
  const [route, setRoute] = useState<{ bot: string; room: string; tab: string } | null>(() => {
    const search = new URLSearchParams(location.search)
    return { bot: search.get('bot') ?? '', room: search.get('room') ?? '', tab: search.get('tab') ?? '' }
  })
  const [opening, setOpening] = useState(false)
  const pending = useRef(false)
  const account = useBotHostOrcaAccount(current?.hostId ?? bots[0]?.hostId ?? LOCAL_EXECUTION_HOST_ID, bots.length > 0)

  useEffect(() => {
    publishWorkstationSharing(
      account?.state === 'signed-in' &&
        'workstationSharingOffered' in account &&
        account.workstationSharingOffered === true
    )
  }, [account])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.altKey && event.key === 'Home') {
        event.preventDefault()
        window.parent.postMessage({ type: 'bots:home' }, location.origin)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== window.parent) return
      const data = event.data
      if (data?.type === 'bots:open' && typeof data.bot === 'string' && typeof data.room === 'string') {
        setRoute({ bot: data.bot, room: data.room, tab: data.tab })
      }
      if (data?.type === 'bots:theme' && (data.theme === 'dark' || data.theme === 'light')) {
        const { settings } = useAppStore.getState()
        if (settings && settings.theme !== data.theme) {
          useAppStore.setState({ settings: { ...settings, theme: data.theme } })
        }
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [])

  useEffect(() => {
    if (!ready || !restored) return
    window.parent.postMessage({ type: 'bots:ready' }, location.origin)
  }, [ready, restored])

  useEffect(() => {
    if (!ready || !restored || route === null || opening || pending.current || !bots.length) return
    const target = bots.find((bot) => bot.id === route.bot || bot.name === route.bot) ?? current ?? bots[0]
    if (!target) return
    pending.current = true
    setOpening(true)
    // Use the same entries as Orca's sidebar so a restored file or chat is
    // not replaced by Home, and a group reopens its own room on refresh.
    const open = async () => {
      if (route.room) {
        let match = findBotGroupRoom(readBotGroups(), route.room)
        if (!match) {
          const groups = await readBotGroupsForOpen(target.hostId)
          match = findBotGroupRoom(groups ?? [], route.room)
        }
        if (match) return Boolean(await openBotGroup(match.group, route.room))
      }
      if (!route.bot && !route.room && room) return true
      return openBotWorkspace(target)
    }
    void open()
      .then((opened) => {
        if (opened) {
          const state = useAppStore.getState()
          switch (route.tab) {
            case 'connectors':
              state.setRightSidebarTab('bot-connectors')
              break
            case 'files':
              state.setRightSidebarTab('explorer')
              break
            case 'people':
              state.setRightSidebarTab('bot-people')
              break
            case 'chats':
              state.setRightSidebarTab('bot-chats')
              break
            default:
              state.setRightSidebarTab('bot-activity')
          }
        }
      })
      .catch(reportError)
      .finally(() => {
        pending.current = false
        setOpening(false)
        setRoute((value) => (value === route ? null : value))
      })
  }, [bots, current, room, route, ready, restored, opening])

  useEffect(() => {
    if (route === null && (room || current)) {
      window.parent.postMessage({ type: 'bots:active', bot: current?.name ?? '', room: room ?? '' }, location.origin)
    }
  }, [route, current?.name, room])
  return closeShortcut ? (
    <style>{'.titlebar-app-name::after { content: "⌘W"; font-size: 11px; font-weight: 500; opacity: .8; margin-left: 2px }'}</style>
  ) : null
}

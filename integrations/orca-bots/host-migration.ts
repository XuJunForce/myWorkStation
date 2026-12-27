// Copied into src/main/backend by install.mjs. Import an existing workstation conversation
// as historical journal items. Nothing below sends a turn, provisions a connector, or replays a job.
import { randomUUID } from 'node:crypto'
import { readFile, rename, writeFile, mkdir, rm, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { Store } from '../persistence/loading-store/store'
import { BotCreate } from '../../shared/rpc-contract/bots-params'
import type { Bot } from '../../shared/bot-types'
import { isSettableBotAvatar } from '../../shared/bot-avatar'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { runtimeLookAroundRunner } from '../bots/look-around/bot-look-around-runtime'
import { runtimeBotChats } from '../bots/chats/bot-chat-session'
import { botHomeFolder } from '../bots/workspaces/bot-home'
import { linkBotOwnSkills } from '../bots/skills/bot-own-skills'
import { requireStructuredHost } from '../bots/hosts/bot-structured-host'
import { structuredAgentSessionConversationFence } from '../native-chat/agent-session-wire/host/structured-agent-session-provider-child'

type Message = {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  at: number
  duration?: number
}

type Profile = {
  id: string
  name: string
  runtime: string
  model?: string
  reasoning?: string
  paused?: boolean
  avatar: string
  soul?: string
  memory?: string
  skills?: Record<string, string>
  messages?: Message[]
}

type Progress = Record<string, { botId: string; complete: boolean; messages: number; beforeCreate?: string[] }>

async function read<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function replace(file: string, text: string) {
  const staging = file + '.mws-' + randomUUID()
  try {
    await writeFile(staging, text, { mode: 0o600, flag: 'wx', flush: true })
    await rename(staging, file)
  } finally {
    await rm(staging, { force: true })
  }
}

async function seedFiles(bot: Bot, old: Profile) {
  const home = botHomeFolder(bot)
  if (old.soul) await replace(join(home, 'SOUL.md'), old.soul)
  if (old.memory) await replace(join(home, 'MEMORY.md'), old.memory)
  const root = join(home, 'skills')
  await mkdir(root, { recursive: true })
  if (!(await lstat(root)).isDirectory()) throw new Error('Not a bot skills directory')
  for (const [key, contents] of Object.entries(old.skills ?? {})) {
    if (!key || key.startsWith('.') || /[/\\\0]/.test(key)) throw new Error('Invalid workstation skill name')
    const dir = join(root, key)
    await mkdir(dir, { recursive: true })
    if (!(await lstat(dir)).isDirectory()) throw new Error('Not a skill directory')
    await replace(join(dir, 'SKILL.md'), contents)
  }
  // Use the same skill links that are reconciled on an ordinary first turn.
  await linkBotOwnSkills(home, { agent: bot.agent })
}

async function seedHistory(runtime: OrcaRuntimeService, bot: Bot, messages: Message[]) {
  const sessionId = await runtimeBotChats(runtime).ensure(bot.id, 'owner')
  const host = await requireStructuredHost(runtime)
  const { journal } = await host.conversation(sessionId)
  const fence = structuredAgentSessionConversationFence(host.deps.store, sessionId)
  const thread = { kind: 'thread' as const }
  const identity = (recordId: string) => ({
    provider: 'legacy' as const,
    agent: bot.agent,
    sessionId,
    recordId: 'workstation-' + recordId,
  })
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    const response = message.role === 'user' && messages[i + 1]?.role === 'assistant' ? messages[i + 1] : null
    const turn = response ? identity('turn-' + message.id) : null
    const turnScope = turn ? { kind: 'turn' as const, turnItemId: agentJournalItemKey(turn) } : thread
    const append = (entry: Message) =>
      journal.appendItem(
        identity(entry.id),
        {
          kind: 'message',
          role: entry.role,
          blocks: [{ type: 'text', text: entry.text }],
        },
        { fence, turnScope, observedAt: entry.at }
      )
    const input = await append(message)
    if (turn && response) {
      await journal.appendItem(
        turn,
        {
          kind: 'turn',
          turnId: 'workstation-' + message.id,
          userItemId: input.itemId,
          state: 'completed',
          outcome: 'success',
          requestedAt: message.at,
          startedAt: message.at,
          completedAt: response.at,
          durationMs: response.duration ?? Math.max(0, response.at - message.at),
        },
        { fence, turnScope: thread, observedAt: message.at }
      )
      await append(response)
      i++
    }
  }
}

export async function importWorkstationBots(runtime: OrcaRuntimeService, store: Store, data: string) {
  if (process.env.MWS_BOTS_EMBEDDED !== '1') return
  const file = join(data, 'workstation-import-v1.json')
  const done = join(data, 'workstation-imported-v1.json')
  const progressFile = join(data, 'workstation-progress-v1.json')
  if (await read<Progress>(done)) {
    await rm(file, { force: true })
    return
  }
  const incoming = await read<Profile[]>(file)
  if (!incoming) return
  const progress: Progress = Object.assign(Object.create(null), await read<Progress>(progressFile))
  for (const old of incoming) {
    if (progress[old.id]?.complete) continue
    const previous = progress[old.id]
    const existing = runtime.bots.list()
    let bot = existing.find((item) => item.id === previous?.botId)
    // Orca may have persisted the new bot just before the host was interrupted.
    // Clients cannot connect during import. Only adopt a record created in this
    // step, never an owner's pre-existing bot with a matching display name.
    if (!bot && previous?.beforeCreate) {
      const before = new Set(previous.beforeCreate)
      const candidates = existing.filter((item) => !before.has(item.id))
      if (candidates.length > 1 || (candidates.length && candidates[0].agent !== old.runtime)) {
        throw new Error('Ambiguous interrupted workstation bot import')
      }
      bot = candidates[0]
    }
    if (!bot) {
      const avatar = old.avatar && isSettableBotAvatar(old.avatar) ? old.avatar : undefined
      const launch =
        old.model || old.reasoning
          ? {
              model: old.model,
              options: old.reasoning ? { effort: old.reasoning } : undefined,
            }
          : undefined
      const params = BotCreate.parse({ name: old.name, agent: old.runtime, avatar, launch })
      progress[old.id] = { botId: '', complete: false, messages: 0, beforeCreate: existing.map((item) => item.id) }
      await replace(progressFile, JSON.stringify(progress))
      // Direct creation keeps the normal folder allocation and index updates without the new-bot greeting.
      bot = await runtime.bots.create(params)
    }
    if (!previous?.botId || previous.botId !== bot.id) {
      progress[old.id] = { botId: bot.id, complete: false, messages: 0 }
      await replace(progressFile, JSON.stringify(progress))
    }
    await seedFiles(bot, old)
    if (old.messages?.length) await seedHistory(runtime, bot, old.messages)
    await runtime.bots.endFirstRun(bot.id)
    if (old.paused) await runtime.bots.update(bot.id, { paused: true })
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
    progress[old.id] = { botId: bot.id, complete: true, messages: old.messages?.length ?? 0 }
    await replace(progressFile, JSON.stringify(progress))
  }
  // A first tick on a new host only arms bots with a real conversation. Let
  // Orca decide whether to arm and when the first slot is, before clients read
  // the home panel. Never trigger an existing profile's pending work on import.
  if (incoming.length && runtime.bots.list().every((bot) => runtime.lookAround.get(bot.id).armedAt === undefined)) {
    await runtimeLookAroundRunner(runtime).tick()
  }
  await store.flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
  await replace(done, JSON.stringify(progress))
  await rm(progressFile, { force: true })
  await rm(file)
}

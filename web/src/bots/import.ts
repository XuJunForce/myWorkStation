import { botApi, type BotProfile, type BotRule } from './api'
import type { BotPackage } from './catalog'
import type { Agent } from '../agentWorkspaceApi'

function clean(value: unknown) {
  if (typeof value !== 'string') return ''
  const lines = value
    .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/gi, '')
    .split('\n')
  return lines
    .filter(
      (line) =>
        !/(?:\b(?:[a-z0-9]+[_-])*(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|authorization|password|client[_ -]?secret|private[_ -]?key|token|secret)\b["']?\s*[:=]|bearer\s+\S+|(?:gh[pousr]_|xox[baprs]-|sk-)[a-z0-9_-]{10,})/i.test(
          line
        )
    )
    .join('\n')
    .trim()
}
function selectSchedule(rule: Partial<BotRule> & { rrule?: string }) {
  return {
    name: clean(rule.name),
    kind: 'schedule' as const,
    schedule: clean(rule.schedule || rule.rrule),
    timezone: clean(rule.timezone),
    prompt: clean(rule.prompt),
    enabled: false,
  }
}
export function botPackage(bot: Agent, profile: BotProfile, includeMemory: boolean) {
  const skills: Record<string, string> = Object.create(null)
  for (const [path, content] of Object.entries(bot.notes || {})) {
    const name = path.match(/^skills\/([^/]+)\/SKILL\.md$/)?.[1]
    if (name) skills[name] = clean(content)
  }
  return {
    version: 1,
    name: bot.name,
    icon: profile.icon,
    purpose: clean(bot.specialty),
    soul: clean(bot.persona),
    skills,
    memory: includeMemory ? clean(bot.memoryMd) : undefined,
    rules: profile.rules?.filter((r) => r.kind === 'schedule' && !r.routine).map(selectSchedule),
  }
}
export async function readBotFiles(files: File[]) {
  if (!files.length) throw new Error('请选择模板或工作区文件')
  if (files.length === 1 && /\.(tar\.gz|tgz)$/i.test(files[0].name)) {
    if (files[0].size > 12 * 1024 * 1024) throw new Error('分享包不能超过 12 MB')
    return botApi<BotPackage>('/import', files[0])
  }
  const out: BotPackage = { name: '', purpose: '', soul: '', memory: '', skills: Object.create(null), rules: [], skipped: 0 }
  let total = 0
  for (const file of files.slice().sort((a, b) => Number(/\.json$/i.test(b.name)) - Number(/\.json$/i.test(a.name)))) {
    const path = file.webkitRelativePath?.split('/').slice(1).join('/') || file.name
    const skill = path.match(/^skills\/([^/]+)\/SKILL\.md$/i)
    const memory = /^(?:(?:MEMORY|USER)\.md|memory\/[^/]+\.md)$/i.test(path)
    const soul = /^(SOUL|IDENTITY|AGENTS)\.md$/i.test(path)
    const spec =
      /^(?:dev\.orca\.bot-sharing\/)?bot\.json$/i.test(path) ||
      (files.length === 1 &&
        /\.json$/i.test(file.name) &&
        !/auth|token|credential|config|session|secret|login/i.test(file.name))
    if (
      (!skill && !memory && !soul && !spec) ||
      /(?:^|[/_.-])(?:secrets?|keys?|logins?|tokens?|auth|credentials?|sessions?|private|passwords?)(?:[/_.-]|$)/i.test(path)
    ) {
      out.skipped!++
      continue
    }
    total += file.size
    if (file.size > 1024 * 1024 || total > 3 * 1024 * 1024) throw new Error('导入文本过大，请仅选择需要的设定、记忆与技能')
    const text = await file.text()
    if (spec) {
      const data = JSON.parse(text)
      if (!data || typeof data !== 'object' || !data.name) throw new Error('请选择 Bot 导出文件或 agec 分享包')
      out.name = clean(data.name)
      out.purpose = clean(data.purpose)
      out.icon = clean(data.icon).slice(0, 8)
      if (typeof data.soul === 'string') out.soul = clean(data.soul)
      if (typeof data.memory === 'string') out.memory = clean(data.memory)
      if (data.skills && !Array.isArray(data.skills))
        for (const [name, body] of Object.entries(data.skills)) {
          if (
            !/[/\\]/.test(name) &&
            !/^(?:secret|login|auth|token|credential|session|password)/i.test(name) &&
            typeof body === 'string'
          )
            out.skills![name] = clean(body)
        }
      const schedules = data.schedules || data.rules
      if (Array.isArray(schedules))
        out.rules = schedules.filter((r) => r && (!r.kind || r.kind === 'schedule')).map(selectSchedule)
      continue
    }
    if (skill) out.skills![skill[1]] = clean(text)
    if (memory) out.memory = [out.memory, clean(text)].filter(Boolean).join('\n\n')
    if (soul) out.soul = [out.soul, clean(text)].filter(Boolean).join('\n\n')
  }
  if (!out.name && !out.soul && !out.memory && !Object.keys(out.skills!).length)
    throw new Error('没有找到 SOUL.md、MEMORY.md、技能或 Bot 配置')
  if (!out.name) out.name = files[0].webkitRelativePath?.split('/')[0] || ''
  return out
}

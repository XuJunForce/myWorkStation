// Upstream bot-template-catalog, zh.json and bot-template-skills (MIT, see docs/BOTS-LICENSES.md).
import source from './templates.json'
import { currentTimeZone, type BotRule } from './api'

export type BotPackage = {
  name: string
  purpose: string
  icon?: string
  template?: string
  soul: string
  memory?: string
  skills?: Record<string, string>
  rules?: Partial<BotRule>[]
  skipped?: number
}

export const templates = source.catalog
type Template = (typeof templates)[number]
const skills: Record<string, string> = source.skills

export function fromTemplate(t: Template): BotPackage {
  return {
    template: t.id,
    name: t.name,
    icon: t.icon,
    purpose: t.purpose,
    soul: ['# ' + t.name, t.purpose, t.watches, t.does, t.reports, t.first].join('\n\n'),
    skills: Object.fromEntries(t.skills.map((k) => [k, skills[k]])),
    rules: t.schedules.map(({ schedule, what, prompt }) => ({
      kind: 'schedule',
      name: t.name + ' · ' + what,
      schedule,
      timezone: currentTimeZone(),
      prompt,
      enabled: false,
    })),
  }
}

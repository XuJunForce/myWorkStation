// Apply presentation changes only to the disposable checkout. Never rewrite a
// rendered DOM, persisted chat, permission request, RPC argument or user file.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const renderer = 'src/renderer/src/'
const name = /(?<![\w./@])(?:Orca|ORCA)(?![\w/]|\.[a-zA-Z])/g
const command = /(?<![\w./@-])orca(?:-ide)?(?=[\s\x60'’"”」】<>]|$)/g
const skill = /(?<![\w./@-])orca-(?=cli\b|computer-use\b|emulator\b|jira\b|linear\b|per-workspace-env\b|plugin-authoring\b)/g
const comparison = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
])

export function brandCopy(value) {
  return value
    .replace(name, 'agec')
    .replace(command, 'work-cli agec')
    .replace(skill, 'agec-')
}

// Transform localized values before i18n inserts caller-provided names and
// paths. Dotted resource keys, variable names and protocol strings stay stable.
export function brandLocale(source) {
  return JSON.stringify(JSON.parse(source, (_, value) =>
    typeof value === 'string' ? brandCopy(value) : value
  ), null, 2) + '\n'
}

// Untranslated labels, English fallbacks, errors and JSX text also ship in the
// web bundle. Change the contents of literal tokens, never imports, selectors,
// object keys, CLI binaries, or template expressions.
export function brandLabels(source, relative, copy = brandCopy) {
  const hasCopy = copy === brandCopy
    ? /(?:\b(?:Orca|ORCA)\b|\borca(?:-ide)?\s)/
    : /\b(?:Orca|ORCA|orca)(?:\b|_context)|\b(?:orchestration|terminal) [a-z]/
  if (!hasCopy.test(source)) return source
  const tree = ts.createSourceFile(relative, source, ts.ScriptTarget.Latest, true)
  const parts = []
  let offset = 0
  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      const parent = node.parent
      // Some English error reasons double as lookup keys. The display copy
      // lives in the translation call, not the target selection logic.
      if (ts.isBinaryExpression(parent) && comparison.has(parent.operatorToken.kind)) return
      if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) &&
          ['includes', 'startsWith', 'endsWith', 'indexOf', 'replace', 'replaceAll', 'split'].includes(parent.expression.name.text) &&
          node === parent.arguments[0]) return
      if (ts.isReturnStatement(parent) && node.text === 'Update Orca on this host to send to this agent') return
      if (parent.name === node || ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) ||
          ts.isLiteralTypeNode(parent) || ts.isElementAccessExpression(parent) || ts.isCaseClause(parent) ||
          (ts.isJsxAttribute(parent) && !['aria-label', 'title', 'alt', 'placeholder'].includes(parent.name.getText()))) return
      const start = node.getStart(tree)
      const token = source.slice(start, node.end)
      if (!hasCopy.test(token)) return
      const replacement = copy(token)
      if (replacement !== token) {
        parts.push(source.slice(offset, start), replacement)
        offset = node.end
      }
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return parts.length ? parts.join('') + source.slice(offset) : source
}

function removeMarks(edit) {
  const ui = (file, ...changes) => edit(renderer + file, ...changes)
  const logoImport = [/^import logo from '[^']+\/resources\/logo\.svg'\n/gm, '']
  const logoImage = [/^ +<img\s+src=\{logo\}[^>]*\/>\n/gm, '']
  edit('src/renderer/web-index.html',
    [/^ +<link rel="icon"[^\n]+\n/gm, ''],
    ['<title>Orca Web</title>', '<title>agec</title>'])
  ui('app-shell/chrome/TitlebarLeftControls.tsx', logoImport,
    [/^ +\/\/ Same rule for the Windows\/Linux logo[^\n]*\n +const showLogo = savedSidebarOpen\n/gm, ''],
    [/^ +\{hasCustomTitleBar && showLogo && \(\s*<img src=\{logo\}[^>]*\/>\s*\)\}\n/gm, ''])
  ui('components/onboarding/OnboardingFlow.tsx', logoImport, logoImage)
  ui('components/sidebar/chrome/HelpMenuItems.tsx', logoImport, logoImage)
  ui('components/onboarding/landing/landing-layout.tsx', logoImport,
    [/^ +<div\n +className="flex items-center justify-center size-20 [\s\S]*?<\/div>\n/gm, ''])
  ui('components/mobile/slides/HomeSlide.tsx',
    ['          <OrcaLogo />\n', ''],
    [/^function OrcaLogo\(\)[\s\S]*?^}\n/gm, ''])
  ui('components/stats/ShareUsageCard.tsx',
    ['  OrcaLogo,\n', ''],
    [/^ +<div style=\{\{ display: 'inline-block', verticalAlign: 'middle' \}\}>\s*<OrcaLogo \/>\s*<\/div>\n/gm, ''],
    ["verticalAlign: 'middle', marginLeft: 10", "verticalAlign: 'middle'"])
  ui('components/stats/share-card-utils.tsx',
    [/^export function OrcaLogo\(\)[\s\S]*?^}\n/gm, ''],
    ["import { GitHubIcon } from '@/components/icons/GitHubIcon'\n", ''],
    [/^ +<span style=\{\{ display: 'inline-block', verticalAlign: 'middle' \}\}>\s*<GitHubIcon[\s\S]*?<\/span>\n/gm, ''],
    ["{t('auto.components.stats.share.card.utils.19f4b4dc75', 'github.com/stablyai/orca')}", 'agec'])
  // Keep the setup checklist accessible with a functional icon.
  ui('components/settings/navigation/settings-navigation-capability-sections.ts',
    ["import { OrcaLogoSettingsIcon } from '@/components/settings/page/orca-logo-settings-icon'", "import { ListChecks } from 'lucide-react'"],
    ['icon: OrcaLogoSettingsIcon,', 'icon: ListChecks,'])
  const searchImport = ["import { getAppIconEntries } from './appearance-app-icon-search'\n", '']
  ui('components/settings/appearance/appearance-search.ts', searchImport, ['    ...getAppIconEntries(),\n', ''])
  ui('components/settings/appearance/AppearancePane.tsx', searchImport,
    [/^import \{ SearchableSetting \} from '[^']+'\n/gm, ''],
    [/^import \{ AppIconSelector \} from '[^']+'\nimport \{ normalizeAppIconId \} from '[^']+'\n/gm, ''],
    ['  const appIconMatches = matchesSettingsSearch(searchQuery, getAppIconEntries())\n', ''],
    [/^ +\{\/\* Keep the App Icon easter egg[\s\S]*?<\/SettingsGroup>\s*\) : null\}\n/gm, ''])
  ui('components/settings/updates/GeneralUpdateSettingsSection.tsx',
    ["import { getBuiltInAppIconUrl } from '../appearance/app-icon-urls'\n", ''],
    [/^ +const appIcon = useAppStoreKey[^\n]+\n/gm, ''],
    ['          iconUrl={getBuiltInAppIconUrl(appIcon)}\n', ''])
  ui('components/settings/updates/UpdateStatusRow.tsx',
    ['  iconUrl: string\n', ''], ['  iconUrl,\n', ''],
    [/^ +<img\s+src=\{iconUrl\}[^>]*\/>\n/gm, ''],
    ['grid-cols-[auto_minmax(0,1fr)_auto]', 'grid-cols-[0_minmax(0,1fr)_auto]'])
}

export function installBranding(root, edit) {
  removeMarks(edit)
  edit(renderer + 'web/preload-api/host-capabilities/web-cli-api.ts',
    ["commandName: getBrowserPlatform() === 'linux' ? 'orca-ide' : 'orca'", "commandName: 'work-cli agec'"])
  edit('src/shared/remote-runtime/pairing/web-origin-security.ts',
    ["WEB_CLIENT_UPGRADE_PARAM = 'orca-client'", "WEB_CLIENT_UPGRADE_PARAM = 'agec-client'"])
  // Preview only. Keep the original launcher's path in permission prompts and
  // leave the command parser, agent policies and the actual command untouched.
  edit('src/shared/cli/orca-cli-display-command.ts',
    ["  const mayRunLauncher =", [
      "  if (shortensPath && isCommandToolName(toolName ?? '')) {",
      "    return input.replace(AGEC_PREVIEW, (match, prefix) =>",
      "      prefix === undefined ? match : prefix + 'work-cli agec'",
      "    ).replace(/^(work-cli agec skills get )orca-cli(?=\\s|$)/, '$1agec-cli')",
      "  }",
      '  const mayRunLauncher ='
    ].join('\n')],
    ['function plainLauncher(', "const AGEC_PREVIEW = atRunPosition(SHELL_LAUNCHER + '|' + ORCA_CLI_PATH + '|orca(?:-ide)?')\n\nfunction plainLauncher("])
  edit('src/cli/orchestration/recovery/runtime-compatibility.ts',
    ['export function resolveInvokedCliCommand(): string {', [
      'export function resolveInvokedCliCommand(): string {',
      "  if (process.env.WORK_CLI_AGEC_INVOKED === '1') return 'work-cli agec'"
    ].join('\n')])
  // Only static usage text is branded. Names, descriptions and messages in
  // the same response are left to the normal serializer/formatter.
  for (const path of [
    'src/shared/bot-roster.ts',
    'src/cli/bots/bot-chats-format.ts',
    'src/cli/bots/bot-items-format.ts',
    'src/cli/bots/bot-reply-format.ts',
    'src/cli/bots/bot-asks-format.ts',
    'src/cli/bots/bot-tools.ts',
    'src/cli/bots/bot.ts',
  ]) edit(path, brandLabels)
  edit('src/shared/bot-roster.ts',
    ['AGENT_STATUS_RULE} Yours:', "AGENT_STATUS_RULE.replaceAll('orca ', 'work-cli agec ')} Yours:"])
  edit('src/cli/discovery/help.ts',
    ['console.log(formatHelp(specs, commandPath))', 'console.log(workstationHelp(formatHelp(specs, commandPath)))'])
  // The discovery schema exposes the same help to agents. Only wrap the
  // prose formatter; leave dispatch paths, aliases and flag lists intact.
  edit('src/cli/discovery/agent-context.ts',
    ["import { withInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'", [
      "import { withInvokedCliCommand as invoked } from '../orchestration/recovery/runtime-compatibility'",
      "import { workstationHelp } from '../workstation-help'",
      "const withInvokedCliCommand = (value: string) => workstationHelp(invoked(value))"
    ].join('\n')])
  edit('src/cli/skills/bundled-skill-guide-table.ts',
    ['  return canonicalGuides(BUNDLED_SKILL_GUIDES)', [
      '  const guides = canonicalGuides(BUNDLED_SKILL_GUIDES)',
      "  if (process.env.WORK_CLI_AGEC_INVOKED !== '1') return guides",
      '  return guides.map((guide) => ({',
      '    ...guide,',
      "    name: guide.name.replace(/^orca-/, 'agec-'),",
      '    aliases: [guide.name, ...guide.aliases],',
      '    description: workstationHelp(guide.description),',
      '    markdown: workstationHelp(guide.markdown),',
      '    references: guide.references.map((ref) => ({ ...ref, markdown: workstationHelp(ref.markdown) }))',
      '  }))'
    ].join('\n')])
  for (const path of ['src/cli/skills/bundled-skill-guide-table.ts', 'src/cli/discovery/help.ts']) {
    edit(path, (text) => "import { workstationHelp } from '../workstation-help'\n" + text)
  }
  for (const path of ['en-runtime-required.json', ...readdirSync(join(root, renderer, 'i18n/locales'))
    .filter((file) => file.endsWith('.json')).map((file) => 'locales/' + file)]) {
    edit(renderer + 'i18n/' + path, brandLocale)
  }
  for (const dir of [renderer, 'src/shared/bots/bot-template-catalog/']) {
    for (const file of readdirSync(join(root, dir), { recursive: true })) {
      if (!/\.tsx?$/.test(file) || /\.(test|spec|stories|d)\./.test(file) || file.startsWith('node_modules/')) continue
      edit(dir + file, brandLabels)
    }
  }
}

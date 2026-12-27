import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { installBranding } from './host-branding.mjs'
import { installBotInstructions } from './host-bot-instructions.mjs'

// These are host and application-shell seams only. The Bots components, catalog, RPC handlers,
// scheduling, permissions, and chat providers all come from the same upstream commit.
export function installIntegration(root, revision) {
  // Several overlays can touch the same source. Always start each build from
  // the pristine pinned file, then compose this build's edits in order.
  const touched = new Set()
  function edit(relative, ...edits) {
    const original = join(root, '.workstation-original', relative)
    const file = join(root, relative)
    const saved = existsSync(original)
    const input = readFileSync(saved && !touched.has(relative) ? original : file, 'utf8')
    let text = input
    for (const change of edits) {
      if (typeof change === 'function') {
        text = change(text, relative)
        continue
      }
      const [before, after] = change
      const count = typeof before === 'string' ? text.split(before).length - 1 : [...text.matchAll(before)].length
      if (count !== 1) throw new Error('agec upstream mismatch in ' + relative + ' at ' + before)
      text = text.replace(before, () => after)
    }
    if (text === input && !saved) return
    if (!saved) {
      mkdirSync(dirname(original), { recursive: true })
      copyFileSync(file, original)
    }
    touched.add(relative)
    writeFileSync(file, text)
  }
  const install = (local, target) => copyFileSync(join(import.meta.dirname, local), join(root, target))
  // An archive has no .git. Never pin bundled skills to the *parent workstation's* HEAD.
  writeFileSync(
    join(root, 'config/scripts/build-identity/build-source-commit.mjs'),
    'export function resolveBuildSourceCommit() { return ' + JSON.stringify(revision) + ' }\n'
  )

  install('host-sharing.ts', 'src/main/backend/workstation-sharing.ts')
  edit('src/main/runtime/rpc/methods/orca-account.ts', [
    'handler: async () => (await server()).status()',
    [
      'handler: async (_, context) => {',
      "      const { workstationAccountStatus } = await import('../../../backend/workstation-sharing')",
      '      return workstationAccountStatus(await server(), context.runtime)',
      '    }',
    ].join('\n'),
  ])
  install('host-migration.ts', 'src/main/backend/workstation-bots.ts')
  edit('src/main/backend/core-runtime-activation.ts', [
    '  const { automations } = startOrcadSchedulers(',
    [
      "  const { importWorkstationBots } = await import('./workstation-bots')",
      '  await importWorkstationBots(runtime, profileStore, runtimeUserDataPath)',
      '  const { automations } = startOrcadSchedulers(',
    ].join('\n'),
  ])
  // Running alongside desktop Orca must not replace global Claude/Codex status hooks, keybindings
  // or agent MCP settings. Native chat and the per-host hook listener are installed independently.
  edit('src/main/orcad/host-runtime/orcad-managed-agent-hooks.ts', [
    '  const published = Promise.withResolvers<void>()',
    [
      "  if (process.env.MWS_BOTS_EMBEDDED === '1') return { readinessPublished() {} }",
      '  const published = Promise.withResolvers<void>()',
    ].join('\n'),
  ])
  edit('src/main/credentials/orca-user-directory.ts', [
    "  return join(homedir(), '.orca')",
    [
      "  if (process.env.MWS_BOTS_EMBEDDED === '1' && process.env.ORCA_USER_DATA) {",
      "    return join(process.env.ORCA_USER_DATA, 'credentials')",
      '  }',
      "  return join(homedir(), '.orca')",
    ].join('\n'),
  ])

  edit('src/main/claude/agent-view/agent-view-service.ts', [
    '  reconcile(settings: NavigationSettings): Promise<void> {',
    [
      '  reconcile(settings: NavigationSettings): Promise<void> {',
      "    if (process.env.MWS_BOTS_EMBEDDED === '1') return this.tail",
    ].join('\n'),
  ])
  // Leave the decision to trust a project to the user in their CLI. In particular, simply
  // importing an old chat must never add a directory to the machine's list of trusted paths.
  edit('src/main/agent-launch/trust/execution-host-workspace-trust.ts', [
    '  describeHost: () => WorkspaceTrustHost\n): Promise<void> {',
    [
      '  describeHost: () => WorkspaceTrustHost',
      '): Promise<void> {',
      "  if (process.env.MWS_BOTS_EMBEDDED === '1') return",
    ].join('\n'),
  ])
  // Installed Orca.app may be launched as a headless browser provider. Its own hooks must
  // stay in its disposable profile, including when orcad uses the real CLI login directory.
  edit('src/main/orcad/browser-providers/electron/electron-serve-browser-environment.ts', [
    '  return environment',
    [
      "  if (process.env.MWS_BOTS_EMBEDDED === '1') {",
      "    for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'HERMES_HOME', 'CODEBUDDY_CONFIG_DIR', 'XDG_CONFIG_HOME']) delete environment[key]",
      '    environment.HOME = userDataPath',
      '    environment.CFFIXED_USER_HOME = userDataPath',
      '  }',
      '  return environment',
    ].join('\n'),
  ])
  // The workstation watchdog owns the PTY process group, including on abrupt parent death.
  edit('src/main/daemon/launch/daemon-launched-child-spawn.ts', [
    '    detached: true,',
    "    detached: process.env.MWS_BOTS_EMBEDDED !== '1',",
  ])

  const renderer = 'src/renderer/src/'
  install('web-session.ts', renderer + 'web/workstation-session.ts')
  install('web-google-setup.ts', renderer + 'web/workstation-google-setup.ts')
  edit(
    renderer + 'web/web-preload-api.ts',
    [
      "import { withFallback } from './preload-api/web-fallback-api'",
      "import { withFallback } from './preload-api/web-fallback-api'\nimport { webGoogleSetup } from './workstation-google-setup'",
    ],
    ['    runtime: createWebRuntimeApi(),', '    googleSetup: webGoogleSetup,\n    runtime: createWebRuntimeApi(),']
  )
  // Keep the owner's click on the stack when the card has no remote file to look for.
  edit(renderer + 'components/bots/google/use-google-client-file.ts', [
    'if (askHost && (await options?.tryHost?.()))',
    'if (askHost && options?.tryHost && (await options.tryHost()))',
  ])
  install('web-close-shortcut.ts', renderer + 'web/workstation-close-shortcut.ts')
  install('web-route.tsx', renderer + 'WorkstationBots.tsx')
  // In the web shell the desktop account IPC bridge is absent. The host reports
  // sharing availability, never access credentials. An unsigned owner sees only
  // the stock People empty state, without any teammate data, actions or grants.
  edit(renderer + 'runtime/hosts/shared-bot-hosts/shared-bot-host-catalog.ts', [
    'export function readTeamSharingOffered(): boolean {',
    [
      'export function publishWorkstationSharing(available: boolean): void {',
      '  if (sharing !== available) setState({ sharing: available, hosts: [] })',
      '}',
      '',
      'export function readTeamSharingOffered(): boolean {',
    ].join('\n'),
  ])
  edit(renderer + 'components/right-sidebar/activity-bar/use-right-sidebar-activity-items.ts', [
    'const showsPeopleTab = useCanViewTeammates(bot)',
    'const showsPeopleTab = useCanViewTeammates(bot) || (isBot && !bot.shareViewer)',
  ])
  edit(renderer + 'components/bots/people/BotPeoplePanel.tsx', [
    '  if (!bot || !canView) {',
    [
      '  if (bot && !bot.shareViewer && !canView) {',
      '    return <div className="@container/connectors-panel bg-sidebar px-2 py-3 text-sidebar-foreground">',
      '      <NoPeople bot={bot} onShare={null} />',
      '    </div>',
      '  }',
      '  if (!bot || !canView) {',
    ].join('\n'),
  ])
  edit(
    renderer + 'app-shell/chrome/TitlebarLeftControls.tsx',
    [
      `<div className="titlebar-app-name" aria-label={t('auto.App.5096cbbc86', 'Orca')}>`,
      `<button type="button" className="titlebar-app-name" aria-label="返回工作台" title="返回工作台" style={{ WebkitAppRegion: 'no-drag', cursor: 'pointer' } as React.CSSProperties} onClick={() => window.parent.postMessage({ type: 'bots:home' }, location.origin)}>`,
    ],
    [
      '</span>\n              </div>\n            </ContextMenuTrigger>',
      '</span>\n              </button>\n            </ContextMenuTrigger>',
    ]
  )
  edit(renderer + 'web/preload-api/preferences/web-ui-state.ts', [
    '    ...pinned,',
    '    ...pinned,\n    setupGuideSidebarDismissed: true,',
  ])
  edit(
    renderer + 'web/main.tsx',
    [
      "import '../assets/renderer.css'",
      "import '../assets/renderer.css'\nimport { prepareBrowser, reportError } from './workstation-session'",
    ],
    ['  readPairingInputFromLocation\n', ''],
    [
      'const initialPairingInput = useMemo(() => readPairingInputFromLocation(window.location), [])',
      'const initialPairingInput = null',
    ],
    ['  .then((keylessPairingRevision) => {', '  .then(prepareBrowser)\n  .then((keylessPairingRevision) => {'],
    ['</I18nProvider>\n    )\n  })', '</I18nProvider>\n    )\n  })\n  .catch(reportError)']
  )
  edit(
    renderer + 'App.tsx',
    [
      'import { AppWorkspaceShell }',
      "import { WorkstationBots } from './WorkstationBots'\nimport { AppWorkspaceShell }",
    ],
    ['<AppWorkspaceShell layout={layout}', '<WorkstationBots />\n                  <AppWorkspaceShell layout={layout}']
  )
  edit(renderer + 'app-shell/startup/use-onboarding-and-feature-tips.ts', [
    'promptedThisSession: promptedThisSessionRef.current,',
    'promptedThisSession: true,',
  ])
  edit(renderer + 'web/preload-api/preferences/web-preferences-store.ts', [
    '  settings.floatingTerminalEnabled = false // A browser tab cannot host it, whatever was stored (#40268).',
    '  // The embedded workstation uses the in-page terminal panel.',
  ])
  install('host-help.ts', 'src/cli/workstation-help.ts')
  installBranding(root, edit)
  installBotInstructions(edit)
}

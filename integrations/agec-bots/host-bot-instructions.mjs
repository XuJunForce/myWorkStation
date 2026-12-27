// Only rewrite host-authored text in the pinned engine. Do this before the model
// sees a name, a message, a shell argument, a memory entry or a worker's task.
// Never run a replacement over a composed prompt or an existing transcript.
import { brandCopy, brandLabels } from './host-branding.mjs'

const cli = 'work-cli agec'
export function instructionLiteral(token) {
  // A bare lower-case identifier may be an actor, provider, or protocol name.
  if (/^(['"\x60])orca\1$/.test(token)) return token
  return brandCopy(token)
    // Recovery messages can be read without the initial dispatch. Give each
    // example a full prefix, including standalone retry and approval commands.
    .replace(/(?:your|its) agec CLI's (?=\\?\x60|\$\{)/g, '')
    .replace('use the same agec CLI executable with orchestration reply', 'use work-cli agec orchestration reply')
    .replace('Using this same agec CLI executable, run: skills get', 'Run: work-cli agec skills get')
    .replace(/(\x60|Full output: )(?=orchestration [a-z]|terminal (?:read|send)\b)/g, '$1work-cli agec ')
    .replace(/(?<![\w./@-])orca(?=\\\x60)/g, cli)
    .replaceAll('orca-first-run>', 'agec-first-run>')
    .replaceAll('orca_context>', 'agec_context>')
}

function instructions(source, file) {
  return brandLabels(source, file, instructionLiteral)
}

// The stock rules also abbreviate e.g. `bot item show` to `show` after
// the first example. Keep those examples usable in a separate shell.
function completeExamples(source) {
  return source
    .replace(/(\x60)(?=(?:bot|google|webhooks|worktree|slack) [a-z])/g, '$1work-cli agec ')
    .replace(/(\x60)(?=show <n>|list\|show <n>|comment <n>|done\|cancel |set <n>)/g, '$1work-cli agec bot item ')
    .replace(/(\x60)(?=reply --id )/g, '$1work-cli agec orchestration ')
    .replace(/(\x60)(?=search\|read\|draft\|send)/g, '$1work-cli agec gmail ')
    .replace(/(\x60)create(?=\\?\x60)/g, '$1work-cli agec automations create')
}

// These files contain the static parts of the context sent on chat start,
// on later turns and on event delivery, not the records they interpolate.
const promptFiles = [
  'main/antigravity/acp/antigravity-orca-host-prompt',
  'main/automations/automation-event-prompt',
  'main/automations/automation-rerun',
  'main/automations/dispatch/automation-dispatch-request',
  'main/automations/observation/automation-run-owner-notice',
  'main/automations/observation/run-completion-watcher',
  'main/bots/access/bot-of-caller',
  'main/bots/access/bot-owner-writes',
  'main/bots/automations/bot-automation-agent-sync',
  'main/bots/bot-template-skills/workspace-hygiene',
  'main/bots/chats/bot-active-work',
  'main/bots/chats/bot-chat-close-request',
  'main/bots/chats/bot-recent-chats',
  'main/bots/connectors/bot-google-access',
  'main/bots/groups/bot-group-automation-run',
  'main/bots/groups/bot-group-post-label',
  'main/bots/items/bot-idle-items-note',
  'main/bots/items/bot-item-ask-press',
  'main/bots/items/bot-item-slack-drain-step',
  'main/bots/items/bot-items-edits',
  'main/bots/items/bot-items-mail-text',
  'main/bots/items/bot-items-view-rows',
  'main/bots/look-around/bot-look-around-prompt',
  'main/bots/requests/bot-replaced-home-requests',
  'main/bots/requests/bot-request-origin',
  'main/bots/requests/bot-request-pending-view',
  'main/bots/requests/bot-request-policy',
  'main/bots/requests/bot-request-view',
  'main/bots/runs/bot-run-message-body',
  'main/bots/runs/bot-run-result-note',
  'main/bots/runs/bot-run-turn-watch',
  'main/bots/runs/bot-side-chat-handover',
  'main/bots/settings/bot-agent-setup-catalog-rules',
  'main/bots/soul-memory/bot-memory-ops',
  'main/bots/soul-memory/bot-memory-tidy-up',
  'main/bots/soul-memory/bot-memory-tidy-up-format',
  'main/bots/soul-memory/bot-memory-tidy-up-ops-prompt',
  'main/bots/tool-oauth/bot-tool-lost-login',
  'main/bots/turns/bot-preamble',
  'main/bots/turns/bot-turn-audience',
  'main/bots/turns/bot-turn-lists',
  'main/bots/turns/bot-unanswered-question-note',
  'main/bots/work/bot-work-turn-note',
  'main/bots/workspaces/bot-home',
  'main/bots/workspaces/bot-project-session-context',
  'main/claude/transcripts/claude-copied-schedules',
  'main/composio/composio-setup',
  'main/connector-cloud/connector-delivery-notes',
  'main/connector-cloud/connector-ref-resolution',
  'main/google/gmail-mime-message',
  'main/google/google-api-client',
  'main/google/google-calendar-attendees',
  'main/google/google-calendar-event-target',
  'main/google/google-calendar-read',
  'main/google/google-docs',
  'main/google/google-drive-files',
  'main/google/google-drive-read',
  'main/google/google-gmail-read',
  'main/google/google-gmail-ref',
  'main/google/google-gmail-write',
  'main/google/google-setup-runs',
  'main/google/google-sign-in-return',
  'main/google/google-sign-in-run',
  'main/imessage/imessage-prompt',
  'main/lark/lark-action-read-download',
  'main/lark/lark-action-refs',
  'main/lark/lark-action-target',
  'main/lark/lark-actions',
  'main/lark/lark-mentions',
  'main/lark/lark-prompt-delivery',
  'main/local-connectors/chat-actions',
  'main/muse/muse-bot-instructions',
  'main/native-chat/agent-session-wire/structured-agent-session-ride-along',
  'main/runtime/agent-conversations/agent-conversation-send',
  'main/runtime/integrations/automations/runtime-automation-target',
  'main/runtime/orchestration/db/runs/run-binding-plan',
  'main/runtime/orchestration/db/runs/worker-run-binding',
  'main/runtime/orchestration/db/tasks/task-start-claim',
  'main/runtime/orchestration/db/worker-dispatch/worker-terminal-claim',
  'main/runtime/orchestration/db/worker-terminal/worker-terminal-transfer',
  'main/runtime/orchestration/federation/client-asks/client-reply-conversation',
  'main/runtime/orchestration/federation/remote-owned/remote-owned-item-mail',
  'main/runtime/orchestration/legacy-remote-home/federated-worker-release',
  'main/runtime/orchestration/legacy-remote-home/federated-worker-start-receipts',
  'main/runtime/orchestration/legacy-remote/federated-worker-brief',
  'main/runtime/orchestration/mailbox/delivery-hold/mailbox-delivery-hold',
  'main/runtime/orchestration/mailbox/structured-mail/structured-mail-batch',
  'main/runtime/orchestration/mailbox/structured-mail/structured-mail-source',
  'main/runtime/orchestration/paired-server-follow-up-refusal',
  'main/runtime/orchestration/terminal-authority/structured-sessions/structured-worker-terminal-refusal',
  'main/runtime/orchestration/workers/approvals/chat-worker-approval-prompt',
  'main/runtime/orchestration/workers/launch/worker-dispatch-preamble',
  'main/runtime/orchestration/workers/lifecycle/worker-done-resend',
  'main/runtime/orchestration/workers/reports/unread-worker-mail-bounce',
  'main/runtime/orchestration/workers/turn-stops/awaiting-worker-start-report',
  'main/runtime/orchestration/workers/turn-stops/restart-worker-stop-report',
  'main/runtime/orchestration/workers/turn-stops/worker-approval-text',
  'main/runtime/orchestration/workers/turn-stops/worker-model-wait-report',
  'main/runtime/orchestration/workers/turn-stops/worker-turn-stop-wording',
  'main/runtime/rpc/methods/bots-chats',
  'main/runtime/rpc/methods/bots/composio/composio-events',
  'main/runtime/rpc/methods/bots/connectors/bots-connectors',
  'main/runtime/rpc/methods/bots/google-setup/google-setup',
  'main/runtime/rpc/methods/bots/google-setup/saved-key',
  'main/runtime/rpc/methods/bots/google-setup/write-checks',
  'main/runtime/rpc/methods/bots/items/items-caller',
  'main/runtime/rpc/methods/bots/items/items-mail',
  'main/runtime/rpc/methods/bots/items/maker-comment',
  'main/runtime/rpc/methods/bots/items/worker-origin',
  'main/runtime/rpc/methods/bots/items/write-support',
  'main/runtime/rpc/methods/bots/roster/bots-create',
  'main/runtime/rpc/methods/connectors/connector-act',
  'main/runtime/rpc/methods/connectors/connector-act-capabilities',
  'main/runtime/rpc/methods/connectors/connector-act-error',
  'main/runtime/rpc/methods/connectors/connector-react',
  'main/runtime/rpc/methods/orchestration/chat-assignee-admission',
  'main/runtime/rpc/methods/orchestration/messaging/bot-chat-address',
  'main/runtime/rpc/methods/orchestration/messaging/bot-status-note',
  'main/runtime/rpc/methods/orchestration/messaging/bot-status-waiting-ask',
  'main/runtime/rpc/methods/orchestration/messaging/finished-worker-mail',
  'main/runtime/rpc/methods/orchestration/messaging/mailbox-message-receipt',
  'main/runtime/rpc/methods/orchestration/messaging/send-params',
  'main/runtime/rpc/methods/orchestration/messaging/send-point-to-point',
  'main/runtime/rpc/methods/orchestration/messaging/worker-follow-up-item',
  'main/runtime/rpc/methods/orchestration/messaging/worker-status-note',
  'main/runtime/rpc/methods/orchestration/runs/run-scope',
  'main/runtime/rpc/methods/orchestration/worker/release/worker-release-unknown-recovery',
  'main/runtime/rpc/methods/orchestration/worker/start/placement/explicit-worker-terminal-validation',
  'main/runtime/rpc/methods/orchestration/worker/start/readiness/awaiting-worker-start-receipt',
  'main/runtime/rpc/methods/orchestration/worker/start/readiness/worker-start-readiness-settlement',
  'main/runtime/rpc/methods/orchestration/worker/start/readiness/worker-start-turn-observation',
  'main/runtime/rpc/methods/orchestration/worker/start/replacement-worker-command',
  'main/runtime/rpc/methods/orchestration/worker/start/worker-question-link',
  'main/runtime/rpc/methods/orchestration/worker/start/worker-start-receipt',
  'main/runtime/rpc/methods/orchestration/worker/worker-abandon-warning',
  'main/runtime/rpc/orchestration/mutations/orchestration-mutation-admission',
  'main/runtime/rpc/orchestration/mutations/orchestration-mutation-executor',
  'main/skills/sharing/agent-skill-selection',
  'main/telegram/telegram-actions',
  'main/telegram/telegram-prompt-format',
  'shared/agent-session/lifecycle/stopping/agent-session-restart-continuation',
  'shared/bot-created-kickoff',
  'shared/bot-event-sources',
  'shared/bots/connectors/bot-connector-offer',
  'shared/bots/connectors/bot-connector-offer-thread-note',
  'shared/bots/connectors/bot-connectors-chat',
  'shared/bots/connectors/bot-connectors-view',
  'shared/bots/create/bot-import',
  'shared/bots/hosts/host-orca-sign-in',
  'shared/bots/items/bot-item-report-hint',
  'shared/bots/items/bot-item-terminal-ref',
  'shared/bots/look-around/bot-first-look-words',
  'shared/bots/turns/bot-mention-context',
  'shared/bots/turns/bot-rules-update-text',
  'shared/bots/work/bot-take-over',
  'shared/bots/workspaces/bot-made-for-workspaces',
  'shared/cli/windows-sandbox-cli-escalation',
  'shared/connector-asker-prompt',
  'shared/connectors/chat-app-registry',
  'shared/google/google-bot-connect-state',
  'shared/native-chat/took-over-notice',
  'shared/native-chat/transcript/agent-session-handoff-context',
  'shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers',
  'shared/orchestration/mailbox/agent-status-rule',
  'shared/orchestration/mailbox/orchestration-agent-reference',
  'shared/orchestration/mailbox/orchestration-check-output',
  'shared/orchestration/orchestration-dispatch-refusal-contract',
  'shared/orchestration/orchestration-rpc-contract',
  'shared/orchestration/workers/dispatch-brief-pointer',
  'shared/orchestration/workers/orca-dispatch-status-prompt',
  'shared/quoted-text-fence',
  'shared/terminal/pty/lifecycle/terminal-host-cap-refusal',
  'shared/workspace-setup/environment-doctor/environment-setup-agent-prompt',
]

export function installBotInstructions(edit) {
  for (const file of promptFiles) edit('src/' + file + '.ts', instructions)

  // Resumed sessions can hold the old launcher. The live rules explicitly
  // supersede it; the host's existing receipt mechanism delivers the change.
  edit('src/main/bots/turns/bot-preamble.ts',
    completeExamples,
    [/^const botCliAlias = .*?\n  cli === .+$/gm,
      "const botCliAlias = (_cli: string): string =>\n  'Use `work-cli agec` for every agec CLI command, including in older chats. Keep both words before the subcommand.'"])
  edit('src/main/bots/connectors/bot-preamble-chat-apps.ts',
    ["buildNonSlackChatAppLines('orca', chatApps)", "buildNonSlackChatAppLines('work-cli agec', chatApps)"],
    ['.map((verb, i) => `\\`\${i === 0 ? `\${cli} \${app.command} \${verb}` : verb}\\``)',
      '.map((verb) => `\\`\${cli} \${app.command} \${verb}\\``)'])
  edit('src/main/bots/requests/bot-request-view.ts',
    ["slackThreadPostCommand(link, 'orca')", "slackThreadPostCommand(link, 'work-cli agec')"])
  edit('src/main/bots/turns/bot-orca-cli-command.ts',
    [/^import \{ ORCA_CLI_SHELL_LAUNCHER \} from .+\n/gm, ''],
    [/^import \{ LOCAL_EXECUTION_HOST_ID \} from .+\n/gm, ''],
    [/^export const BOT_ORCA_CLI = .+$/gm, "export const BOT_ORCA_CLI: string = 'work-cli agec'"],
    [/^\/\*\* [^\n]*Codex's command rules[\s\S]*?^}/gm, [
      '/** The workstation CLI keeps the session identity and selects this host via WORK_CLI_AGEC_DATA. */',
      'export function botOrcaCliCommand(',
      '  _agent: string | undefined,',
      '  _place: BotSessionPlace | undefined',
      '): string {',
      '  return BOT_ORCA_CLI',
      '}'
    ].join('\n')])
  // Explicitly seal the selected profile even when a command runs under
  // a clean shell. Leave the actual native launcher and caller proof alone.
  edit('src/main/runtime/agent-session/environment/structured-session-child-env.ts',
    ['{ ORCA_USER_DATA_PATH: userDataPath }',
      '{ ORCA_USER_DATA_PATH: userDataPath, WORK_CLI_AGEC_DATA: userDataPath }'])

  // Canonicalize only the exact two-word command head. The regular parser
  // still checks every subcommand, flag, redirect and part of a chain.
  edit('src/main/bots/bot-look-around-policy.ts',
    ["  const inner = shell === 'bash' ? withBareOrcaName(read) : read",
      ["  const inner = read.startsWith('work-cli agec ')",
       "    ? 'orca ' + read.slice('work-cli agec '.length)",
       "    : shell === 'bash' ? withBareOrcaName(read) : read"].join('\n')],
    ['"orca bot chats open" or "close"', '"work-cli agec bot chats open" or "close"'],
    ['more than a read of this Orca', 'more than a read of this agec instance'])
  installWorkerInstructions(edit)
  installPromptReaders(edit)
}

// The upstream workers also support desktop, dev and Linux launchers. Preserve
// their internal types and wire IDs; only the prompt uses our multi-word prefix.
function installWorkerInstructions(edit) {
  const workers = 'src/main/runtime/orchestration/workers/launch/'
  const mail = 'src/main/runtime/orchestration/mailbox/'
  edit(mail + 'delivery-hold/mailbox-delivery-hold.ts',
    ['  receiverCli: OrchestrationCliCommand', '  _receiverCli: OrchestrationCliCommand'],
    ['`${receiverCli} orchestration check', '`work-cli agec orchestration check'])
  edit(workers + 'worker-dispatch-preamble.ts',
    ["  // Dev agents must reach the dev socket through orca-dev.\n  const cli = params.devMode ? 'orca-dev' : (params.cliCommand ?? 'orca')",
      "  const cli = 'work-cli agec'"])
  edit(mail + 'formatting/message-formatting.ts',
    (text) => text.replaceAll("options.cliCommand ?? 'orca'", "'work-cli agec'"),
    ["  cliCommand: OrchestrationCliCommand = 'orca',", "  _cliCommand: OrchestrationCliCommand = 'orca',"],
    ['`\${cliCommand} orchestration check', '`work-cli agec orchestration check'])
  edit(mail + 'structured-mail/structured-mail-source.ts',
    ['    cliCommand,\n    conversationPlace', '    conversationPlace'],
    ['  const bound = conversationPlace?.(from)', "  const cliCommand = 'work-cli agec'\n  const bound = conversationPlace?.(from)"])
  edit('src/shared/orchestration/mailbox/orchestration-report-follow-up.ts',
    (text) => text.replaceAll("cli = 'orca'", "cli = 'work-cli agec'"))
  edit('src/shared/bots/items/bot-item-report-hint.ts',
    ["cli = 'orca'", "cli = 'work-cli agec'"])
  edit('src/shared/orchestration/workers/dispatch-brief-pointer.ts',
    ["  cli: 'orca' | 'orca-dev' | 'orca-ide'", "  _cli: 'orca' | 'orca-dev' | 'orca-ide'"],
    ['\${cli} orchestration brief', 'work-cli agec orchestration brief'],
    ['worker started by Orca,', 'worker started by (?:Orca|agec),'],
    ['Get your task from Orca by running', 'Get your task from (?:Orca|agec) by running'],
    ['(?:orca(?:-dev|-ide)?)', '(?:orca(?:-dev|-ide)?|work-cli agec)'])
  edit('src/shared/orchestration/workers/orca-dispatch-status-prompt.ts',
    ['if (value.startsWith(ORCA_DISPATCH_PROMPT_LEAD_LINE, start))',
      "if (value.startsWith(ORCA_DISPATCH_PROMPT_LEAD_LINE, start) || value.startsWith(ORCA_DISPATCH_PROMPT_LEAD_LINE.replace('agec', 'Orca'), start))"],
    ['value.startsWith(ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX, start)',
      "(value.startsWith(ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX, start) || value.startsWith(ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX.replace('agec', 'Orca'), start))"])
}

// Match both generations of host labels. Legacy history stays byte-for-byte
// intact, including fenced chat text that resembles one of these labels.
function installPromptReaders(edit) {
  edit('src/shared/agent-session/lifecycle/stopping/agent-session-restart-continuation.ts',
    ['.some((message) => prompt.startsWith(message.slice(0, 30)))', [
      '.some((message) => {',
      '    const prefix = message.slice(0, 30)',
      "    return prompt.startsWith(prefix) || prompt.startsWith(prefix.replace(/^agec/, 'Orca'))",
      '  })'
    ].join('\n')])
  edit('src/shared/connector-asker-prompt.ts',
    ['const LABEL = /^\\[Orca:', 'const LABEL = /^\\[agec:'],
    ["  if (!LABEL.test(lines[0] ?? '') || lines[1] !== NOTE) {", [
      "  const legacy = lines[1] === NOTE.replaceAll('agec', 'Orca')",
      "  const marker = legacy ? /^\\[Orca: [^\\n]*\\]$/ : LABEL",
      "  const messageLabel = legacy ? MESSAGE_LABEL.replace('agec', 'Orca') : MESSAGE_LABEL",
      "  if (!marker.test(lines[0] ?? '') || (!legacy && lines[1] !== NOTE)) {"
    ].join('\n')],
    ['if (!LABEL.test(label))', 'if (!marker.test(label))'],
    ['if (label === MESSAGE_LABEL)', 'if (label === messageLabel)'])
  edit('src/shared/bot-created-kickoff.ts',
    ['return prompt.trim().startsWith(BOT_CREATED_KICKOFF)',
     "return prompt.trim().startsWith(BOT_CREATED_KICKOFF) || prompt.trim().startsWith(BOT_CREATED_KICKOFF.replace('agec:', 'Orca:'))"])
  edit('src/shared/native-chat/took-over-notice.ts',
    ['if (!text.startsWith(TOOK_OVER_TURN_PREFIX))',
     "if (!text.startsWith(TOOK_OVER_TURN_PREFIX) && !text.startsWith(TOOK_OVER_TURN_PREFIX.replace('agec:', 'Orca:')))"])
  edit('src/main/native-chat/conversation-naming/orca-context-title.ts',
    ['const ORCA_CONTEXT_OPENINGS = [', [
      'const ORCA_CONTEXT_OPENINGS = [',
      "  '[agec: ', '[agec rules update: ', '[agec sent this ', '<agec_context>', '<agec-first-run>',"
    ].join('\n')])
  const messages = 'src/shared/agent-session/view/messages/'
  edit(messages + 'antigravity-orca-context-prefix.ts',
    ['const TAGGED_BLOCKS = [', [
      'const TAGGED_BLOCKS = [',
      "  { open: '<agec_context>', close: '</agec_context>' },",
      "  { open: '<agec-first-run>', close: '</agec-first-run>' },"
    ].join('\n')])
  edit(messages + 'antigravity-orca-context-blocks.ts',
    ['pos + prefix.length <= end && text.startsWith(prefix, pos)',
      "pos + prefix.length <= end && (text.startsWith(prefix, pos) || (prefix.includes('[Orca:') && text.startsWith(prefix.replaceAll('Orca', 'agec'), pos)))"])
  edit(messages + 'antigravity-mail-echo-display-text.ts',
    ["isNote(line, '[Orca: ')", "isNote(line, '[Orca: ') || isNote(line, '[agec: ')"])
}

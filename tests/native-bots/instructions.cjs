// Run with the pinned checkout's tsx. Test actual prompt builders, not snapshots
// of source text. No user profile, account, model or live RPC is required.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { test } = require('node:test')
const load = (name) => require(join(process.argv[2], 'src', name + '.ts'))
const bot = (name) => load('main/bots/' + name)
const { botFirstRunRules, botRulesBlock, buildBotPreamble } = bot('turns/bot-preamble')
const { botOrcaCliCommand } = bot('turns/bot-orca-cli-command')
const { botLaunchedTurnRules, botRulesKey, withBotRulesUpdate } = bot('turns/bot-turn-rules-update')
const { generatedBotHomeFiles } = bot('workspaces/bot-home')
const { lookAroundCommandAllowed, lookAroundCommandRefusal } = bot('bot-look-around-policy')
const { lookAroundPrompt } = bot('look-around/bot-look-around-prompt')
const { tidyUpPrompt } = bot('soul-memory/bot-memory-tidy-up')
const { tidyUpOpsPrompt } = bot('soul-memory/bot-memory-tidy-up-ops-prompt')
const { connectorAskerPrompt, connectorMessageShownText } = load('shared/connector-asker-prompt')
const { buildDispatchPreamble } = load('main/runtime/orchestration/workers/launch/worker-dispatch-preamble')
const { findOrcaDispatchPreambleStart } = load('shared/orchestration/workers/orca-dispatch-status-prompt')
const { buildWindowsDispatchBriefPointer, getOrcaDispatchBriefPointerDispatchId } = load('shared/orchestration/workers/dispatch-brief-pointer')
const { formatMessagePointer } = load('main/runtime/orchestration/mailbox/formatting/message-formatting')
const { isOrcaContextTitle } = load('main/native-chat/conversation-naming/orca-context-title')
const { BOT_CREATED_KICKOFF, isBotCreatedKickoff } = load('shared/bot-created-kickoff')
const { isAntigravityOrcaContextPrefix } = load('shared/agent-session/view/messages/antigravity-orca-context-prefix')
const name = '泡泡'
const owner = { name, slack: null, github: null, linear: null }
const raw = 'User text: Orca / orca bot list / orca-cli / work-cli agec / [agec: their message]'
const legacy = (text) => text.replaceAll('agec', 'Orca')
function clean(text) {
  assert.doesNotMatch(text, /orca|work-cli agec work-cli|agec agec/i)
}
test('new and existing bot homes use the public command even with a stale legacy launcher', () => {
  for (const agent of ['codex', 'claude']) {
    assert.equal(botOrcaCliCommand(agent, { executionHostId: 'local' }), 'work-cli agec')
    for (const chatApps of [[], ['lark'], ['slack'], ['lark', 'discord', 'telegram', 'slack']]) {
      const block = botRulesBlock(agent, owner, chatApps, '/old/profile/cli/bin/orca')
      const prompt = buildBotPreamble({ name, agent, soul: 'Test role', memory: 'A simple fact' }, block)
      clean(prompt)
      assert.match(prompt, /work-cli agec bot list/)
      assert.match(prompt, /work-cli agec skills get agec-cli --reference/)
      assert.match(prompt, /work-cli agec orchestration worker-start/)
      assert.match(prompt, /work-cli agec bot tools add/)
      if (chatApps.includes('lark')) assert.match(prompt, /work-cli agec lark read/)
      assert.ok(buildBotPreamble({ name: raw, agent, soul: raw, memory: raw }, block).split(raw).length >= 5)
    }
  }
  const agents = generatedBotHomeFiles({ name }).find((file) => file.path === 'AGENTS.md').text
  clean(agents)
  assert.match(agents, /work-cli agec bot memory forget/)
  assert.ok(generatedBotHomeFiles({ name: raw })[0].text.includes(raw))
})
test('resumed chat gets the new rules once without rewriting the next user message', () => {
  const old = botRulesKey({ name, block: 'Run Orca CLI commands as orca.' })
  const block = botRulesBlock('codex', owner, ['lark'])
  let rules = botLaunchedTurnRules({ name, block, agent: 'codex', delivered: false, recorded: old, rebuilt: false })
  const record = (updated) => { rules = updated }
  const plan = { text: raw, given() {} }
  const change = withBotRulesUpdate(rules, old, plan, record)
  assert.ok(change.text.endsWith('\n\n' + raw))
  const header = change.text.slice(0, -raw.length)
  clean(header)
  assert.match(header, /^\[agec rules update:/)
  assert.match(header, /work-cli agec lark find/)
  assert.ok(isOrcaContextTitle(header) && isOrcaContextTitle(legacy(header)))
  change.given({ instructionsRecorded: true })
  assert.equal(withBotRulesUpdate(rules, change.instructionsKey, plan, record), plan)
})
test('setup, memory and background prompts have no legacy prose', () => {
  clean(BOT_CREATED_KICKOFF)
  assert.ok(isBotCreatedKickoff(BOT_CREATED_KICKOFF) && isBotCreatedKickoff(legacy(BOT_CREATED_KICKOFF)))
  for (const writable of [true, false]) {
    const setup = botFirstRunRules(writable)
    clean(setup)
    assert.match(setup, /work-cli agec bot connectors/)
    assert.ok(isAntigravityOrcaContextPrefix(setup))
    assert.ok(isAntigravityOrcaContextPrefix(setup.replaceAll('agec-first-run', 'orca-first-run')))
  }
  const input = { memory: '', snapshot: [], chats: [], files: [], today: '2026-12-27' }
  clean(tidyUpPrompt(input))
  clean(tidyUpOpsPrompt(input))
  assert.ok(tidyUpPrompt({ ...input, memory: raw }).includes(raw))
  const look = lookAroundPrompt({ focus: '', history: { open: [], started: [], dismissed: [] } })
  clean(look)
  assert.match(look, /work-cli agec bot suggest/)
})
test('connector headings work for both generations without reinterpreting quoted input', () => {
  const asker = { role: 'owner', userId: 'ou_test', name: 'Alex', place: { kind: 'direct_message' }, text: raw, context: [] }
  const { text } = connectorAskerPrompt('lark', asker)
  assert.match(text, /^\[agec:/)
  clean(text.replace(raw, ''))
  assert.equal(connectorMessageShownText(text), raw)
  const old = text.replace(raw, 'CONTENT').replaceAll('agec', 'Orca').replace('CONTENT', raw)
  assert.equal(connectorMessageShownText(old), raw)
  assert.equal(connectorMessageShownText(text.replace('[agec: their message]', '[Orca: their message]')), null)
})
test('worker dispatch, retrieval, handoff and return paths all use work-cli agec', () => {
  const params = { workerHandle: 'worker', coordinatorHandle: 'owner', taskId: 'task_1', dispatchId: 'ctx_abc', taskSpec: raw, canDispatchSubWorkers: true }
  const prompt = buildDispatchPreamble(params)
  assert.ok(prompt.endsWith(raw))
  clean(prompt.slice(0, -raw.length))
  assert.match(prompt, /work-cli agec orchestration send .*worker_done/)
  assert.match(prompt, /work-cli agec orchestration worker-start/)
  assert.equal(findOrcaDispatchPreambleStart(prompt), 0)
  assert.equal(findOrcaDispatchPreambleStart(legacy(prompt)), 0)
  const pointer = buildWindowsDispatchBriefPointer('ctx_abc')
  clean(pointer)
  assert.equal(getOrcaDispatchBriefPointerDispatchId(pointer), 'ctx_abc')
  assert.equal(getOrcaDispatchBriefPointerDispatchId(legacy(pointer.replace('work-cli agec', 'orca'))), 'ctx_abc')
  assert.match(formatMessagePointer(1, undefined, 'orca'), /work-cli agec orchestration check/)
})
test('continuation prompts are rebranded and still recognize interrupted legacy turns', () => {
  const { restartContinuationMessage, isRestartContinuationMessage } =
    load('shared/agent-session/lifecycle/stopping/agent-session-restart-continuation')
  for (const activity of [undefined, {}, { claudeQuestionInterrupted: true }]) {
    const prompt = restartContinuationMessage({ activity })
    clean(prompt)
    assert.ok(prompt.startsWith('agec restarted'))
    assert.ok(isRestartContinuationMessage(prompt))
    assert.ok(isRestartContinuationMessage(legacy(prompt)))
  }
  assert.equal(isRestartContinuationMessage(raw), false)
  clean(load('main/antigravity/acp/antigravity-orca-host-prompt').ANTIGRAVITY_ORCA_HOST_PROMPT)
  const { buildEnvironmentSetupAgentPrompt } = load('shared/workspace-setup/environment-doctor/environment-setup-agent-prompt')
  const setup = buildEnvironmentSetupAgentPrompt({ recipeId: 'demo' })
  assert.match(setup, /work-cli agec skills get agec-per-workspace-env/)
  assert.match(setup, /work-cli agec vm recipe doctor demo/)
  assert.match(setup, /work-cli agec vm env doctor/)
  // This path belongs to the workspace manifest format.
  clean(setup.replaceAll('orca.yaml', 'manifest'))
})
test('worker recovery includes executable commands while preserving the worker output', () => {
  const { describeStop } = load('main/runtime/orchestration/workers/turn-stops/worker-turn-stop-wording')
  const { workerDoneResendCommand } = load('main/runtime/orchestration/workers/lifecycle/worker-done-resend')
  const { describeMailboxDeliveryHold } = load('main/runtime/orchestration/mailbox/delivery-hold/mailbox-delivery-hold')
  const { replacementWorkerCommand } = load('main/runtime/rpc/methods/orchestration/worker/start/replacement-worker-command')
  const output = describeStop({ reason: 'finished', from: 'worker', lastOutput: raw },
    { task: 'demo', taskId: 'item_1', dispatchId: 'ctx_test' })
  assert.ok(output.includes(raw))
  clean(output.replace(raw, ''))
  assert.match(output, /work-cli agec orchestration send --to dispatch:ctx_test/)
  assert.match(output, /work-cli agec orchestration worker-read --dispatch ctx_test/)
  const resend = workerDoneResendCommand('worker', { id: 'ctx_test', task_id: 'item_1' })
  clean(resend)
  assert.match(resend, /work-cli agec orchestration send --from worker/)
  const retry = replacementWorkerCommand({ workspaceId: 'x', agent: 'codex' })
  assert.match(retry, /^work-cli agec orchestration worker-start /)
  const queued = describeMailboxDeliveryHold('worker', { kind: 'unverified', terminal: 'term1' }, 'orca')
  clean(queued)
  assert.match(queued, /work-cli agec orchestration check/)
})
test('the new prefix only reaches the existing read policy, never other work-cli commands', () => {
  for (const shell of ['bash', 'powershell']) {
    for (const tail of ['bot list --json', 'bot chats --bot demo', 'bot item show 4', 'repo list', 'worktree ps', 'lark read group1']) {
      assert.equal(lookAroundCommandAllowed('work-cli agec ' + tail, shell), true, tail)
    }
    for (const line of [
      'work-cli docs +list', 'work-cli agec2 bot list', 'work-cli --bot list',
      'work-cli agec bot chats open demo', 'work-cli agec bot item done 4',
      'work-cli agec bot connectors --offer google', 'work-cli agec lark post msg',
      'work-cli agec bot list --environment remote', 'work-cli agec bot list --out x',
      'work-cli agec bot list && work-cli agec bot item done 4', 'work-cli agec bot list > out',
    ]) assert.ok(lookAroundCommandRefusal(line, shell), line)
  }
})

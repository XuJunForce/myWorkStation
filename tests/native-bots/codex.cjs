#!/usr/bin/env node
// Isolated test provider. Real orcad still performs model selection, workspace
// setup, tool injection, persistence, RPC, streaming and cancellation.
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { appendFileSync, existsSync, readFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { createInterface } = require('node:readline')

const args = process.argv.slice(2)
if (args.includes('--version') || args.includes('-V')) {
  console.log('codex-cli 0.155.1')
  process.exit(0)
}
if (args.includes('--help')) {
  console.log('codex app-server')
  process.exit(0)
}
if (!args.includes('app-server')) {
  if (args.includes('status')) console.error('Logged in using ChatGPT')
  process.exit(0)
}

const model = 'gpt-6.2-sol'
const profiles = [
  {
    id: model,
    model,
    displayName: 'GPT-6.2-Sol',
    hidden: false,
    supportedReasoningEfforts: ['low', 'medium', 'high'].map((reasoningEffort) => ({
      reasoningEffort,
      description: reasoningEffort,
    })),
    defaultReasoningEffort: 'high',
    inputModalities: ['text'],
    isDefault: true,
    supportsPersonality: false,
  },
]
const threads = new Map()
const send = (data) => process.stdout.write(JSON.stringify(data) + '\n')
const notify = (method, params) => send({ method, params })
// Exercise only our adjacent fixture, never run a command supplied by the UI.
const tool = join(__dirname, 'mcp.cjs')
const statuses = new Map()
function inspectTools(config = {}) {
  for (const [key, command] of Object.entries(config)) {
    const match = /^mcp_servers\.(.+)\.command$/.exec(key)
    if (!match || command !== 'node') continue
    const argv = config['mcp_servers.' + match[1] + '.args']
    if (argv?.length !== 1 || argv[0] !== tool) continue
    const name = match[1]
    const input = ['initialize', 'tools/list']
      .map((method, index) => JSON.stringify({ jsonrpc: '2.0', id: index + 1, method, params: {} }) + '\n')
      .join('')
    const output = execFileSync(process.execPath, [tool], { input, encoding: 'utf8', timeout: 4000 })
    const tools = JSON.parse(output.trim().split('\n')[1]).result.tools
    statuses.set(name, { name, runtimeStatus: tools[0]?.name === 'sample_status' ? 'connected' : 'failed' })
  }
}
let active
// Exercise the same executable and thread-scoped routing an agent tool
// receives. Only run fixed reads against this test's isolated host.
const botConfigs = new Map()
function checkInstructions(threadId, params) {
  const text = params.developerInstructions
  if (!text?.includes('## SOUL.md')) return
  const profile = join(__dirname, '../data/bots/agec')
  const config = params.config ?? {}
  const setup = Object.fromEntries(Object.entries(config)
    .filter(([k]) => k.startsWith('shell_environment_policy.set.'))
    .map(([k, v]) => [k.slice('shell_environment_policy.set.'.length), v]))
  assert.equal(setup.WORK_CLI_AGEC_DATA, profile)
  assert.ok(setup.ORCA_AGENT_SESSION_ID)
  assert.ok(params.cwd.startsWith(profile + '/bots/'))
  assert.match(text, /a bot that runs in agec\./)
  assert.match(text, /work-cli agec bot list/)
  assert.match(text, /work-cli agec skills get agec-cli --reference/)
  assert.doesNotMatch(text, /orca|work-cli agec work-cli/i)
  const home = readFileSync(join(params.cwd, 'AGENTS.md'), 'utf8')
  assert.match(home, /work-cli agec bot memory forget/)
  assert.doesNotMatch(home, /orca/i)
  botConfigs.set(threadId, { setup, cwd: params.cwd })
  appendFileSync(join(__dirname, 'calls.log'), 'agec/instructions\n')
}
function checkBotCommands(threadId) {
  const config = botConfigs.get(threadId)
  if (!config || !existsSync(join(__dirname, 'work-cli'))) return
  botConfigs.delete(threadId)
  const run = (...args) => JSON.parse(execFileSync('work-cli', ['agec', ...args, '--json'], {
    cwd: config.cwd, env: { ...process.env, ...config.setup },
    timeout: 8000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }))
  const bots = run('bot', 'list')
  assert.ok(bots.ok && bots.result.bots.some((b) => b.name === '泡泡'))
  assert.equal(run('skills', 'get', 'agec-cli', '--reference', 'bots').name, 'agec-cli')
  assert.equal(run('bot', 'connectors').ok, true)
  appendFileSync(join(__dirname, 'calls.log'), 'agec/commands\n')
}
function handle({ method, params = {}, id }) {
  if (typeof method !== 'string' || id === undefined) return
  appendFileSync(join(__dirname, 'calls.log'), method + '\n')
  const respond = (result) => send({ id, result })
  switch (method) {
    case 'initialize':
      return respond({ userAgent: 'codex-cli/0.155.1', platformFamily: 'unix', platformOs: 'macos' })
    case 'account/read':
      return respond({
        account: { type: 'chatgpt', email: 'local@example.invalid', planType: 'plus' },
        requiresOpenaiAuth: false,
      })
    case 'model/list':
      return respond({ data: profiles, nextCursor: null })
    case 'config/read':
      return respond({ config: { model, mcp_servers: {} }, origins: {}, layers: [] })
    case 'mcpServerStatus/list':
      return respond({ data: [...statuses.values()], nextCursor: null })
    case 'thread/turns/list':
    case 'thread/list':
    case 'skills/list':
    case 'collaborationMode/list':
    case 'experimentalFeature/list':
      return respond({ data: [], nextCursor: null })
    case 'thread/start':
    case 'thread/fork':
    case 'thread/read':
    case 'thread/resume': {
      inspectTools(params.config)
      const key = (method === 'thread/fork' ? null : params.threadId) || randomUUID()
      const thread = threads.get(key) || {
        id: key,
        turns: [],
        preview: '',
        createdAt: Math.floor(Date.now() / 1000),
        cwd: params.cwd || process.cwd(),
        modelProvider: 'openai',
        status: { type: 'idle' },
      }
      threads.set(key, thread)
      if (method === 'thread/start') checkInstructions(key, params)
      respond({ thread, model, cwd: thread.cwd, serviceTier: null, reasoningEffort: 'high', modelProvider: 'openai' })
      if (method === 'thread/start') notify('thread/started', { thread })
      return
    }
    case 'turn/start': {
      const threadId = params.threadId
      const turn = { id: randomUUID(), items: [], status: 'inProgress', error: null }
      respond({ turn })
      notify('turn/started', { threadId, turn })
      checkBotCommands(threadId)
      active = {
        turn,
        threadId,
        timer: setTimeout(() => {
          const text = '收到测试消息。'
          const item = { id: randomUUID(), type: 'agentMessage', text: '', phase: 'final_answer' }
          notify('item/started', { threadId, turnId: turn.id, item })
          notify('item/agentMessage/delta', { threadId, turnId: turn.id, itemId: item.id, delta: text })
          item.text = text
          notify('item/completed', { threadId, turnId: turn.id, item })
          turn.status = 'completed'
          turn.items.push(item)
          threads.get(threadId)?.turns.push(turn)
          notify('turn/completed', { threadId, turn })
          active = null
        }, 3500),
      }
      return
    }
    case 'turn/interrupt': {
      respond({})
      if (active) {
        clearTimeout(active.timer)
        active.turn.status = 'interrupted'
        notify('turn/completed', { threadId: active.threadId, turn: active.turn })
        active = null
      }
      return
    }
    default:
      respond({})
  }
}
createInterface({ input: process.stdin }).on('line', (line) => handle(JSON.parse(line)))

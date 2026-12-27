// Real workstation + real orcad. The only fixtures are an old-format local
// owner conversation, a CLI with no account, and a tiny stdio tool.
import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  closeSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { strict as assert } from 'node:assert'

const project = resolve(import.meta.dirname, '../..')
const work = join(project, 'work')
const go = existsSync(join(project, '.tools/go/bin/go')) ? join(project, '.tools/go/bin/go') : 'go'

function seed() {
  const base = Date.now() - 36e6
  function message(id, author, content, seconds, fields = {}) {
    return {
      id,
      author,
      channel: 'dm:泡泡',
      content,
      created: new Date(base + seconds * 1000).toISOString(),
      kind: 'message',
      ...fields,
    }
  }
  return JSON.stringify({
    version: 1,
    bots: { profiles: { 泡泡: { icon: '🐱' } } },
    agents: [
      {
        id: '泡泡',
        name: '泡泡',
        handle: '泡泡',
        enabled: true,
        model: 'gpt-6.2-sol',
        runtime: 'codex',
        reasoning: 'high',
        specialty: '测试角色',
        memoryMD: '这是一次隔离测试。',
      },
    ],
    channels: [{ id: 'dm:泡泡', dmAgent: '泡泡', name: '泡泡' }],
    messages: [
      message('question', 'user', '你能干些什么？', 0),
      message(
        'reply',
        '泡泡',
        '我可以帮你整理文档和表格、查项目进度、设提醒，也可以安排代码修复并跟进结果。你手头有哪件事想先交给我？',
        6
      ),
      message('later', 'user', '提醒我吃午饭', 60),
      message('ack', '泡泡', '好的，到点提醒你。', 64),
      message('fired', '泡泡', '到点啦，记得点外卖 🍱', 120, { thread: 'later' }),
      message('external', 'user', '外部事件不应出现在私人聊天中', 125, { botExternal: true }),
    ],
    traces: [{ id: 'spent', action: 'run', actor: '泡泡', messageId: 'reply', durationMs: 6000 }],
    reminders: [
      { id: 'once', agentId: '泡泡', channel: 'dm:泡泡', note: '提醒我吃午饭', status: 'fired', schedule: 'once' },
    ],
  })
}

export async function until(check, description, timeout = 20000) {
  const end = Date.now() + timeout
  do {
    if (await check()) return
    await delay(140)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + description)
}

export async function makeHost() {
  mkdirSync(work, { recursive: true })
  const lab = mkdtempSync(join(work, 'agec-test-'))
  const data = join(lab, 'data')
  const profile = join(data, 'bots/agec')
  const tools = join(lab, 'bin')
  const home = join(lab, 'home')
  const server = join(lab, 'workstation')
  const dist = join(lab, 'dist')
  const log = join(lab, 'test.log')
  const mcp = join(tools, 'mcp.cjs')
  const shim = join(tools, 'codex')
  const seedFile = join(data, 'bots/bots.json')
  const saved = seed()
  let worker
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const addr = '127.0.0.1:' + probe.address().port
  probe.close()
  await once(probe, 'close')
  const base = 'http://' + addr
  const args = ['-isolated-test', '-agents', 'mock', '-native-bots', '-data', data, '-dist', dist, '-addr', addr]
  const env = {
    HOME: home,
    CODEX_HOME: join(home, '.codex'),
    LANG: 'zh_CN.UTF-8',
    TMPDIR: process.env.TMPDIR || '/tmp',
    PATH: [tools, dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
  }
  const read = (file) => readFileSync(file, 'utf8')
  const metadata = () => JSON.parse(read(join(profile, 'orca-runtime.json')))
  const lines = (file) => (existsSync(join(tools, file)) ? read(join(tools, file)).trim().split('\n') : [])
  const calls = () => lines('calls.log')
  const runtimeId = () => metadata().runtimeId
  const alive = async () => {
    try {
      const engine = await (await fetch(base + '/api/bots/engine', { signal: AbortSignal.timeout(1400) })).json()
      return engine.state === 'ready' && engine.mode === 'agec'
    } catch {
      return false
    }
  }
  function build() {
    for (const target of [home, tools, dirname(seedFile)]) mkdirSync(target, { recursive: true, mode: 0o700 })
    copyFileSync(join(import.meta.dirname, 'codex.cjs'), shim)
    copyFileSync(join(import.meta.dirname, 'mcp.cjs'), mcp)
    if (process.env.WORK_CLI_BINARY) {
      copyFileSync(process.env.WORK_CLI_BINARY, join(tools, 'work-cli'))
      chmodSync(join(tools, 'work-cli'), 0o700)
    }
    chmodSync(shim, 0o755)
    writeFileSync(join(tools, 'package.json'), JSON.stringify({ private: true, type: 'commonjs' }))
    writeFileSync(seedFile, saved, { mode: 0o600 })
    function run(command, args) {
      const fd = openSync(log, 'a', 0o600)
      try {
        execFileSync(command, args, { cwd: project, stdio: ['ignore', fd, fd] })
      } finally {
        closeSync(fd)
      }
    }
    run('npm', ['run', 'build:bots'])
    const source = resolve(process.env.MWS_AGEC_BUILD_CACHE || process.env.MWS_ORCA_BUILD_CACHE ||
      join(project, '.tools'), 'orca-bots-2d453896')
    run(join(source, 'node_modules/.bin/tsx'), [join(import.meta.dirname, 'instructions.cjs'), source])
    run('npm', ['run', 'build', '--', '--outDir', dist])
    run(go, ['build', '-o', server, './server'])
  }
  async function start() {
    const fd = openSync(log, 'a', 0o600)
    try {
      worker = spawn(server, args, { cwd: project, env, stdio: ['ignore', fd, fd] })
    } finally {
      closeSync(fd)
    }
    await until(
      async () => {
        if (worker.exitCode !== null) throw new Error('workstation exited')
        return alive()
      },
      'native host',
      90000
    )
    assert.equal(JSON.parse(read(join(profile, 'workstation-imported-v1.json')))['泡泡'].messages, 5)
    assert.equal(existsSync(join(profile, 'workstation-import-v1.json')), false)
    assert.equal(existsSync(join(home, '.claude/settings.json')), false)
    assert.equal(existsSync(join(home, '.codex/config.toml')), false)
  }
  function duplicate() {
    const before = runtimeId()
    const result = execFileSync(server, args, { cwd: project, env, timeout: 5000, stdio: 'pipe' })
    assert.equal(result.length, 0)
    assert.equal(runtimeId(), before)
  }
  async function crashAndRecover() {
    const { pid, runtimeId: old } = metadata()
    const parent = (processId) =>
      Number(execFileSync('ps', ['-p', String(processId), '-o', 'ppid='], { encoding: 'utf8' }).trim())
    // Only the isolated host may be stopped. The middle PID belongs to its watchdog.
    assert.equal(parent(parent(pid)), worker.pid)
    process.kill(pid, 'SIGKILL')
    await until(async () => (await alive()) && runtimeId() !== old, 'supervisor replacement', 45000)
  }
  async function stop(signal = 'SIGTERM') {
    if (!worker || worker.exitCode !== null || worker.signalCode !== null) return
    let endpoint
    try {
      endpoint = metadata().transports.find((t) => t.kind === 'websocket')?.endpoint
    } catch {}
    const stopped = once(worker, 'exit')
    worker.kill(signal)
    const deadline = setTimeout(() => worker.kill('SIGKILL'), 20000)
    try {
      await stopped
    } finally {
      clearTimeout(deadline)
    }
    worker = undefined
    if (endpoint)
      await until(async () => {
        try {
          await fetch(endpoint.replace(/^ws:/, 'http:'), { signal: AbortSignal.timeout(1000) })
          return false
        } catch {
          return true
        }
      }, 'owned host to stop')
  }
  function clean() {
    if (process.env.MWS_KEEP_BOTS_TEST) console.log('Isolated test directory', lab)
    else rmSync(lab, { recursive: true, force: true, maxRetries: 3 })
  }
  return {
    base,
    build,
    start,
    stop,
    duplicate,
    crashAndRecover,
    profile,
    lab,
    mcp,
    home,
    read,
    calls,
    lines,
    runtimeId,
    alive,
    clean,
    log,
    bot: join(profile, 'bots/bot'),
    cliBots() {
      const run = (binary, args) => execFileSync(binary, args, {
        cwd: lab,
        env: { ...env, ORCA_USER_DATA: profile, WORK_CLI_AGEC_DATA: profile },
        timeout: 15000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const list = (binary, args) => {
        const response = JSON.parse(run(binary, [...args, 'list', '--json']))
        assert.equal(response.ok, true)
        return response.result.bots.map(({ id, name }) => ({ id, name }))
      }
      const expected = list(join(profile, 'cli/bin/orca'), ['bot'])
      const cli = process.env.WORK_CLI_BINARY
      if (cli) {
        for (const path of [['agec', 'bot'], ['bot'], ['agec', '--bot'], ['--bot']]) {
          assert.deepEqual(list(cli, path), expected)
        }
        assert.match(run(cli, ['bot', '--help']), /Usage: work-cli agec bot /)
        const roster = run(cli, ['bot', 'list'])
        assert.match(roster, /work-cli agec orchestration send/)
        assert.doesNotMatch(roster, /\borca (bot|orchestration) /)
        assert.doesNotMatch(run(cli, ['agec', '--help']), /\borca\b/i)
        const schema = JSON.parse(run(cli, ['agec', 'agent-context', '--json']))
        assert.equal(schema.commands.length, schema.commandCount)
        const listCommand = schema.commands.find(({ command }) => command === 'bot list')
        assert.deepEqual(listCommand.path, ['bot', 'list'])
        assert.match(listCommand.usage, /^work-cli agec bot list/)
        assert.ok(listCommand.flags.includes('json'))
        assert.doesNotMatch(JSON.stringify(schema), /\bOrca\b(?!\.app|\.yaml)/)
        const skills = JSON.parse(run(cli, ['agec', 'skills', 'list', '--json']))
        assert.ok(skills.topics.some(({ name }) => name === 'agec-cli'))
        const guide = JSON.parse(run(cli, ['agec', 'skills', 'get', 'agec-cli', '--reference', 'bots', '--json']))
        assert.equal(guide.name, 'agec-cli')
        assert.match(guide.markdown, /work-cli agec bot/)
        assert.doesNotMatch(guide.markdown, /\bORCA\b/)
      }
      return expected
    },
    verifyLog() {
      assert.doesNotMatch(read(log), /pathspec .* did not match|Error: invalid-page|orca:\/\/pair\?|authToken":/)
      assert.equal(JSON.parse(read(seedFile)).messages.length, 6)
    },
  }
}

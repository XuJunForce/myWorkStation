// Build Orca's browser and headless host together. Only the disposable copy in .tools is patched.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installIntegration } from '../integrations/orca-bots/install.mjs'

const project = resolve(import.meta.dirname, '..')
const revision = '2d453896686ed0827213756f6a9d89f286877d68'
const overlays = join(project, 'integrations', 'orca-bots')
const cache = resolve(process.env.MWS_ORCA_BUILD_CACHE || join(project, '.tools'))
const source = join(cache, 'orca-bots-' + revision.slice(0, 8))
const target = join(cache, 'bots')
const origin = resolve(process.env.MWS_ORCA_SOURCE || join(project, '..', 'orca'))
const buildEnv = { ...process.env, CI: '1', HUSKY: '0', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }

function digest(files) {
  const hash = createHash('sha256').update(revision).update(process.platform).update(process.arch)
  for (const file of files) hash.update('\0').update(readFileSync(file))
  return hash.digest('hex').slice(0, 20)
}

function run(command, args, cwd = source) {
  execFileSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: buildEnv })
}

function hasRevision(repository) {
  try {
    execFileSync('git', ['-C', repository, 'cat-file', '-e', revision + '^{commit}'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function extract() {
  // Using the commit keeps builds independent from local uncommitted edits or branch switches.
  let git = origin
  if (!hasRevision(git)) {
    if (process.env.MWS_ORCA_SOURCE) throw new Error('指定的 Orca 仓库缺少源码版本 ' + revision)
    git = join(cache, 'orca-bots.git')
    if (!existsSync(git)) run('git', ['init', '--bare', git], cache)
    if (!hasRevision(git)) {
      run('git', ['-C', git, 'fetch', '--depth=1', 'https://github.com/stablyai/orca.git', revision], cache)
    }
  }
  const archive = join(cache, 'orca-bots-' + process.pid + '.tar')
  mkdirSync(source, { recursive: true })
  try {
    run('git', ['-C', git, 'archive', '--output', archive, revision], cache)
    run('tar', ['-xf', archive], source)
  } finally {
    rmSync(archive, { force: true })
  }
}

const names = readdirSync(overlays)
  .filter((name) => /\.(?:mjs|tsx?|css)$/.test(name))
  .sort()
const version = digest([fileURLToPath(import.meta.url), ...names.map((name) => join(overlays, name))])
const release = join(target, version)
function exists(root) {
  try {
    const node = readFileSync(join(root, 'orcad/.runtime-node'), 'utf8').trim()
    if (!/^[a-f0-9]{64}$/.test(node)) return false
    const index = readFileSync(join(root, 'web/web-index.html'), 'utf8')
    const assets = [...index.matchAll(/(?:href|src)="\.\/(assets\/[^"]+)"/g)].map((m) => 'web/' + m[1])
    return (
      assets.length > 0 &&
      ['orcad/orcad.js', 'orcad/orcad-server.js', 'runtimes/node-' + node + '/bin/node', ...assets].every((file) =>
        existsSync(join(root, file))
      )
    )
  } catch {
    return false
  }
}

function build() {
  if (exists(release)) return
  console.log('正在构建 Orca Bots ' + revision.slice(0, 8))
  mkdirSync(cache, { recursive: true })
  const environment = join(source, '.mws-installed')
  const install =
    !existsSync(environment) ||
    !existsSync(join(source, 'node_modules/.bin/vite')) ||
    !existsSync(join(source, 'out/mobile-web/index.html'))
  if (install) extract()
  installIntegration(source, revision)
  if (install) {
    const args = ['install', '--frozen-lockfile', '--ignore-scripts', '--prefer-offline']
    run('pnpm', args)
    run('pnpm', ['run', 'build:packages'])
    run('pnpm', args, join(source, 'mobile'))
    run('pnpm', ['run', 'postinstall'], join(source, 'mobile'))
    run('pnpm', ['run', 'build:mobile-web'])
    writeFileSync(environment, revision)
  }
  const hostKey = digest([
    fileURLToPath(import.meta.url),
    ...names.filter((name) => name === 'install.mjs' || name.startsWith('host-')).map((name) => join(overlays, name)),
  ])
  const hostStamp = join(source, '.mws-host')
  if (
    install ||
    !existsSync(hostStamp) ||
    readFileSync(hostStamp, 'utf8') !== hostKey ||
    !existsSync(join(source, 'out/orcad/orcad.js')) ||
    !existsSync(join(source, 'out/runtimes'))
  ) {
    run('pnpm', ['run', 'build:orcad'])
    writeFileSync(hostStamp, hostKey)
  }
  run('pnpm', ['run', 'build:web'])
  const out = join(source, 'out')
  if (!exists(out)) throw new Error('Orca Bots 构建输出不完整')
  // Never replace assets or workers serving a running application.
  const stage = join(target, '.stage-' + process.pid)
  mkdirSync(stage, { recursive: true })
  try {
    for (const dir of ['web', 'orcad', 'runtimes']) {
      cpSync(join(out, dir), join(stage, dir), { recursive: true, verbatimSymlinks: true })
    }
    // orcad's workers and launcher are CommonJS, even inside our ESM package.
    writeFileSync(join(stage, 'package.json'), JSON.stringify({ private: true, type: 'commonjs' }))
    cpSync(join(source, 'LICENSE'), join(stage, 'Orca-LICENSE.txt'))
    writeFileSync(join(stage, 'source.json'), JSON.stringify({ revision, version }) + '\n')
    if (existsSync(release) && !exists(release)) renameSync(release, release + '.incomplete-' + Date.now())
    renameSync(stage, release)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
if (!exists(release)) {
  mkdirSync(target, { recursive: true })
  // Serialize writers to the disposable source tree. The OS releases the lock on a crash.
  const { DatabaseSync } = await import('node:sqlite')
  const lock = new DatabaseSync(join(target, '.build.sqlite'), { timeout: 30 * 60 * 1000 })
  try {
    lock.exec('BEGIN IMMEDIATE')
    build()
  } finally {
    lock.close()
  }
}
const current = join(target, 'current')
if (!existsSync(current) || readFileSync(current, 'utf8').trim() !== version) {
  const marker = join(target, '.current-' + process.pid)
  writeFileSync(marker, version + '\n')
  renameSync(marker, current)
}
console.log('Orca Bots ' + version + ' 已就绪')

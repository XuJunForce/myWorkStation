import React, { useRef, useState } from 'react'
import {
  ArrowLeft,
  BadgeCheck,
  Plus,
  Plug,
  Info,
  LayoutTemplate,
  Monitor,
  Pencil,
  ChevronRight,
  Clock3,
  FileUp,
  FolderOpen,
  Search,
  X,
} from 'lucide-react'
import { ManagementDialog } from '../ManagementDialog'
import {
  RuntimeConfigurationFields,
  emptyRuntimeConfiguration,
  runtimeConfigurationBody,
} from '../RuntimeConfigurationFields'
import { modelLabel } from '../agentWorkspaceLabels'
import { normalizedModel } from '../runtimeModels'
import type { Agent, ComputerInfo } from '../agentWorkspaceApi'
import { home, memberPath, root, runtimeNames, useBotAction, type Bots, type Navigate } from './api'
import { fromTemplate, templates, type BotPackage } from './catalog'
import { readBotFiles } from './import'

import { BotIcon, mascotChoices, mascotId } from './agec'
export { BotIcon } from './agec'

export function BotError({ error }: { error?: string }) {
  return error ? (
    <p role="alert" className="bt-error">
      {error}
    </p>
  ) : null
}
type GalleryProps = { create: (seed?: BotPackage) => void; close: () => void }
export function ImportBotDialog({ create, close }: GalleryProps) {
  const [error, fail] = useState('')
  const [busy, loading] = useState(false)
  const files = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null)
  async function read(input: HTMLInputElement) {
    if (!input.files?.length || busy) return
    loading(true)
    fail('')
    try {
      create(await readBotFiles(Array.from(input.files)))
    } catch (e) {
      fail(e instanceof SyntaxError ? '配置不是有效的 JSON 文件' : (e as Error).message)
    } finally {
      loading(false)
      input.value = ''
    }
  }
  return (
    <ManagementDialog title="从其他应用导入" close={close} busy={busy}>
      <div className="bt-fields">
        <button className="bt-btn" onClick={() => files.current?.click()} disabled={busy}>
          <FileUp size={15} />
          导入 Bot 文件
        </button>
        <button className="bt-btn" onClick={() => folder.current?.click()} disabled={busy}>
          <FolderOpen size={15} />
          选择文件夹
        </button>
        <input
          hidden
          ref={files}
          type="file"
          multiple
          accept=".json,.md,.tgz,.gz"
          onChange={(e) => void read(e.currentTarget)}
          aria-label="导入 Bot 文件"
        />
        <input
          hidden
          ref={folder}
          type="file"
          multiple
          {...{ webkitdirectory: '' }}
          onChange={(e) => void read(e.currentTarget)}
          aria-label="导入 Bot 文件夹"
        />
        <BotError error={error} />
      </div>
    </ManagementDialog>
  )
}

export function BotGallery({
  create,
  importBot,
  close,
}: Omit<GalleryProps, 'close'> & { close?: () => void; importBot: () => void }) {
  const [category, choose] = useState('全部')
  const [query, search] = useState('')
  const [selected, pick] = useState('')
  const [detail, expand] = useState(false)
  const categories = [...new Set(templates.map((t) => t.category))]
  const list = templates.filter(
    (t) =>
      (category === '全部' || category === t.category) &&
      [t.name, t.purpose, t.id, t.category, ...t.connectors, ...t.skills]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  )
  const current = list.find((t) => t.id === selected) || list[0]
  const results = useRef<HTMLDivElement>(null)
  function navigate(e: React.KeyboardEvent) {
    if (!list.length) return
    if (e.key === 'Enter') {
      e.preventDefault()
      create(fromTemplate(current))
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const next = list[(list.indexOf(current) + (e.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length]
    pick(next.id)
    results.current?.querySelector('[data-template="' + next.id + '"]')?.scrollIntoView({ block: 'nearest' })
  }
  const gallery = (
    <div className={'bt-gallery' + (detail ? ' is-detail' : '')}>
      <header className="bt-gallery-heading">
        {detail && (
          <button className="bt-gallery-back bt-tag" onClick={() => expand(false)}>
            <ArrowLeft size={14} />
            所有模板
          </button>
        )}
        <h2>Bot 模板</h2>
        <div className="bt-line">
          <button className="bt-btn" onClick={importBot}>
            <FileUp size={15} />
            导入 Bot
          </button>
          <button className="bt-btn" onClick={() => create()}>
            <Plus size={16} />
            空白 bot
          </button>
        </div>
        {close && (
          <button className="bt-icon" aria-label="关闭" title="关闭 · Esc" onClick={close}>
            <X size={16} />
          </button>
        )}
      </header>
      <div className="bt-gallery-body">
        <section>
          <div className="bt-gallery-tools">
            <label className="bt-search">
              <Search size={15} />
              <input
                type="search"
                aria-label="搜索模板"
                placeholder="搜索模板"
                value={query}
                onChange={(e) => search(e.target.value)}
                onKeyDown={navigate}
                autoFocus={!!close}
              />
            </label>
            <select
              className="bt-inline"
              aria-label="按类别筛选"
              value={category}
              onChange={(e) => choose(e.target.value)}
            >
              {['全部', ...categories].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div ref={results} className="bt-template-rows bt-scroll" onKeyDown={navigate}>
            {categories.map((c) => {
              const rows = list.filter((t) => t.category === c)
              return rows.length ? (
                <section key={c}>
                  <h3>{c}</h3>
                  {rows.map((t) => (
                    <div
                      key={t.id}
                      className={'bt-template-row' + (t === current ? ' current' : '')}
                      data-template={t.id}
                    >
                      <button
                        aria-label={t.name}
                        aria-pressed={t === current}
                        onClick={() => {
                          pick(t.id)
                          expand(true)
                        }}
                        onDoubleClick={() => create(fromTemplate(t))}
                      >
                        <BotIcon value={t.icon} />
                        <span>
                          <b>{t.name}</b>
                          {t.setup && <small>需要设置</small>}
                          <span>{t.purpose}</span>
                          {t.schedules[0] && (
                            <span>
                              <Clock3 size={12} />
                              {t.schedules[0].when} · {t.schedules[0].what}
                            </span>
                          )}
                        </span>
                        <ChevronRight size={16} />
                      </button>
                      <button className="bt-tag" aria-label={'使用 ' + t.name} onClick={() => create(fromTemplate(t))}>
                        使用
                      </button>
                    </div>
                  ))}
                </section>
              ) : null
            })}
            {!list.length && <p className="bt-hint">没有与“{query}”匹配的模板</p>}
          </div>
        </section>
        {current && (
          <aside key={current.id}>
            <div className="bt-template-detail bt-scroll" role="region" aria-label={'关于 ' + current.name}>
              <div className="bt-line">
                <BotIcon large value={current.icon} />
                <div>
                  <h2>{current.name}</h2>
                  <small>
                    {current.category} · 由 agec 提供 <BadgeCheck size={14} aria-label="agec 官方模板" />
                  </small>
                </div>
              </div>
              <p>{current.purpose}</p>
              {current.setup && (
                <section>
                  <h3>
                    <Info size={16} />
                    需要设置
                  </h3>
                  <p>{current.setup}</p>
                </section>
              )}
              <div className="bt-card">
                <small>
                  <b>{current.name}</b> 在它的聊天中
                </small>
                {current.example.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
              <section>
                <h3>它首先会做什么</h3>
                <p>{current.first}</p>
              </section>
              <section>
                <h3>包含内容</h3>
                {current.schedules.map((rule) => (
                  <p key={rule.schedule}>
                    <Clock3 size={13} />
                    {rule.when} · {rule.what} <small>关闭</small>
                  </p>
                ))}
                {current.connectors.map((kind) => (
                  <p key={kind}>
                    <Plug size={13} />
                    {kind} <small>未连接</small>
                  </p>
                ))}
                {current.events.map((event, i) => (
                  <p key={i}>
                    {event.trigger} · {event.action} <small>首次聊天</small>
                  </p>
                ))}
                {current.skills.map((k) => (
                  <p key={k}>{k}</p>
                ))}
              </section>
            </div>
            <footer>
              <button className="bt-primary" onClick={() => create(fromTemplate(current))}>
                使用模板…
              </button>
            </footer>
          </aside>
        )}
      </div>
    </div>
  )
  return close ? (
    <ManagementDialog title="Bot 模板" close={close} wide>
      {gallery}
    </ManagementDialog>
  ) : (
    gallery
  )
}

// Mirrors the upstream NewBotPictureButton. Only use local mascot IDs from the catalog.
function NewBotPicture({ icon, choose }: { icon: string; choose: (next: string) => void }) {
  const [open, toggle] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  function close() {
    toggle(false)
    trigger.current?.focus()
  }
  return (
    <div
      className="bt-change-picture"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) toggle(false)
      }}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
    >
      <button
        type="button"
        aria-label="更换头像"
        title="更换头像"
        aria-expanded={open}
        ref={trigger}
        onClick={() => toggle(!open)}
      >
        <BotIcon value={icon} large />
        <span className="bt-edit-badge">
          <Pencil size={12} />
        </span>
      </button>
      {open && (
        <div className="bt-icons bt-picture-picker" role="group" aria-label="Bot 头像">
          {(mascotChoices.includes(icon) ? mascotChoices : [icon, ...mascotChoices]).map((i) => (
            <button
              key={i}
              type="button"
              aria-label={'选择头像 ' + i}
              aria-pressed={icon === i}
              onClick={() => {
                choose(i)
                close()
              }}
            >
              <BotIcon value={i} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function BotSetup({
  ws,
  seed,
  browse,
  folder,
  bot,
  computer,
  go,
  close,
  refresh,
}: {
  ws: Bots
  seed?: BotPackage
  browse: () => void
  folder?: string
  bot?: Agent
  computer?: ComputerInfo
  go: Navigate
  close: () => void
  refresh: () => void
}) {
  const [name, setName] = useState(bot?.name || seed?.name || '')
  const [handle, setHandle] = useState('')
  const [purpose, describe] = useState(bot?.specialty || seed?.purpose || '')
  const [soul, write] = useState(bot?.persona || seed?.soul || '')
  const savedIcon = (bot && ws.bots.profiles[bot.id]?.icon) || seed?.icon || 'H2'
  const [icon, choose] = useState(savedIcon)
  const [runtime, setRuntime] = useState(bot?.runtime || 'codex')
  const [config, setConfig] = useState(() =>
    bot
      ? {
          model: normalizedModel(bot.runtime, bot.model || ''),
          reasoning: bot.reasoning || '',
          env: Object.entries(bot.env || {}),
          runtimeCommand: bot.runtimeCommand || '',
          fastMode: !!bot.fastMode,
        }
      : emptyRuntimeConfiguration()
  )
  const [destination, move] = useState(folder || '')
  const [path, bind] = useState('')
  const [memory, setMemory] = useState(seed?.memory || '')
  const [skills, changeSkills] = useState(seed?.skills || {})
  const [rules, changeRules] = useState(seed?.rules || [])
  const { run, busy, error, setError } = useBotAction(refresh)
  const submit = async () => {
    try {
      const fields = {
        name: name.trim(),
        specialty: purpose.trim(),
        runtime,
        persona: soul,
        ...runtimeConfigurationBody(config),
      }
      if (bot) {
        const result = await run(memberPath(bot.id), { ...fields, botIcon: icon }, 'PUT')
        if (result) close()
      } else {
        const result = await run('', {
          ...fields,
          handle: handle.trim(),
          bot: { icon, path, folder: destination, template: seed?.template, memory, skills, rules },
        })
        if (result?.agent) {
          close()
          go({ bot: result.agent.id, chat: home(result.agent.id) })
        }
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const probe = computer?.detectedRuntimes?.find((r) => r.id === runtime)
  const imported = seed && !seed.template
  return (
    <ManagementDialog title={bot ? 'Bot 设置' : imported ? '确认导入 Bot' : '新建 bot'} close={close} busy={busy}>
      <form
        className={'bt-dialog bt-setup' + (seed?.template ? ' bt-template-setup' : '')}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="bt-fields bt-scroll">
          <fieldset disabled={busy}>
            <div className="bt-line bt-identity">
              <NewBotPicture icon={mascotId(icon) || icon} choose={choose} />
              <input
                autoFocus
                aria-label="Bot 名称"
                autoComplete="off"
                spellCheck={false}
                required
                maxLength={40}
                placeholder="名称"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <textarea
              aria-label="身份"
              placeholder="它是谁，负责做什么"
              value={purpose}
              rows={2}
              maxLength={3000}
              onChange={(e) => describe(e.target.value)}
            />
            <div className="bt-runs-on">
              <div className="bt-setting">
                <span>电脑</span>
                <div className="bt-line">
                  <Monitor size={15} />
                  <span className="bt-truncate">{computer?.name || '本机'}</span>
                </div>
              </div>
              <div className="bt-setting">
                <span>智能体</span>{' '}
                <select
                  aria-label="运行时"
                  value={runtime}
                  onChange={(e) => {
                    setRuntime(e.target.value)
                    setConfig(emptyRuntimeConfiguration())
                  }}
                >
                  {Object.entries(runtimeNames).map(([value, title]) => (
                    <option key={value} value={value}>
                      {title}
                    </option>
                  ))}
                </select>
              </div>
              {probe && !probe.installed && <small>尚未检测到该运行时，执行前请先安装并登录</small>}
              <details>
                <summary>
                  模型 <span>{modelLabel(config.model) || '聊天默认'}</span>
                </summary>
                <RuntimeConfigurationFields
                  apiRoot={root}
                  runtime={runtime}
                  value={config}
                  onChange={setConfig}
                  initializeDefaults={!bot}
                />
              </details>
              {!bot && (
                <div className="bt-setting">
                  <span>关联到项目</span>
                  <input
                    aria-label="项目路径"
                    title="本机文件或文件夹绝对路径"
                    value={path}
                    placeholder="无（独立）"
                    onChange={(e) => bind(e.target.value)}
                  />
                </div>
              )}
            </div>
            <details open={!!imported || undefined}>
              <summary>角色与工作方式 · SOUL.md</summary>
              <textarea
                aria-label="角色与工作方式"
                placeholder="写下沟通风格、工作步骤或边界"
                maxLength={32000}
                rows={5}
                value={soul}
                onChange={(e) => write(e.target.value)}
              />
            </details>
            {!bot && (
              <details>
                <summary>提及标识{ws.bots.folders?.length ? '与文件夹' : ''}</summary>
                <div className="bt-line">
                  <label>
                    提及标识
                    <input
                      aria-label="提及标识"
                      maxLength={48}
                      placeholder="默认使用名称"
                      value={handle}
                      onChange={(e) => setHandle(e.target.value)}
                    />
                  </label>
                  {!!ws.bots.folders?.length && (
                    <label>
                      文件夹
                      <select value={destination} onChange={(e) => move(e.target.value)}>
                        <option value="">未分组</option>
                        {ws.bots.folders.map((f) => (
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </details>
            )}
            {seed && (
              <section className="bt-preview">
                <b>{imported ? '导入预览' : '模板内容'}</b>
                {imported && (
                  <small>
                    请核对文字中的隐私信息。导入会跳过登录配置和运行时，外部服务需要重新连接。
                    {seed.skipped ? '已忽略 ' + seed.skipped + ' 项。' : ''}
                  </small>
                )}
                {!!memory && (
                  <details>
                    <summary>长期记忆 · MEMORY.md</summary>
                    <textarea
                      rows={5}
                      aria-label="导入记忆"
                      value={memory}
                      onChange={(e) => setMemory(e.target.value)}
                    />
                  </details>
                )}
                {Object.entries(skills).map(([skill, text]) => (
                  <div key={skill} className="bt-line">
                    <details>
                      <summary>技能 · {skill}</summary>
                      <pre>{text}</pre>
                    </details>
                    <button
                      type="button"
                      className="bt-icon"
                      aria-label={'不导入技能 ' + skill}
                      onClick={() => {
                        const next = { ...skills }
                        delete next[skill]
                        changeSkills(next)
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
                {rules.map((rule, i) => (
                  <div className="bt-line" key={i}>
                    <details>
                      <summary>计划 · {rule.name} · 已暂停</summary>
                      <small>
                        {rule.schedule} · {rule.timezone}
                      </small>
                      <p>{rule.prompt}</p>
                    </details>
                    <button
                      type="button"
                      className="bt-icon"
                      aria-label={'不导入计划 ' + rule.name}
                      onClick={() => changeRules(rules.filter((_, j) => j !== i))}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
                {!Object.keys(skills).length && !rules.length && !memory && <small>仅使用上方的角色设定与职责</small>}
              </section>
            )}
          </fieldset>
        </div>
        <BotError error={error} />
        <footer>
          {!bot && !imported && (seed?.template || (!name && !purpose && !soul && !handle && !path)) && (
            <button type="button" disabled={busy} className="bt-template-link" onClick={browse}>
              {seed?.template ? (
                '返回'
              ) : (
                <>
                  <LayoutTemplate size={15} />
                  模板
                </>
              )}
            </button>
          )}
          <button className="bt-primary" disabled={busy || !name.trim()}>
            {bot ? '保存更改' : imported ? '确认导入' : '创建'}
          </button>
        </footer>
      </form>
    </ManagementDialog>
  )
}

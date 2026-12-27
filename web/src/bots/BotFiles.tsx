import { useState } from 'react'
import { Brain, ChevronRight, Download, FileText, Paperclip, Plus, Puzzle, Undo2 } from 'lucide-react'
import { ManagementDialog } from '../ManagementDialog'
import type { AgentView } from '../agentWorkspaceApi'
import { BotError } from './BotSetup'
import { attachmentURL, downloadText, useBotAction, type BotContext } from './api'
import { botPackage } from './import'

type BotFile = { type: 'memory' | 'soul' | 'skill'; name: string; text: string; newFile?: boolean; draftId?: string }
const limits = { memory: 64000, soul: 32000, skill: 16000 }
export function BotFiles({ bot, profile, refresh, view }: BotContext & { view: Partial<AgentView> }) {
  const { busy, error, run, setError } = useBotAction(refresh)
  const [file, show] = useState<BotFile>()
  const [name, rename] = useState('')
  const [text, write] = useState('')
  const [confirm, ask] = useState<'delete_skill' | 'undo_memory'>()
  const [exporting, options] = useState(false)
  const [memory, include] = useState(false)
  const draft = profile.memoryDraft
  function open(f: BotFile) {
    setError('')
    ask(undefined)
    show(f)
    rename(f.name)
    write(f.draftId && draft ? draft.content : f.text)
  }
  async function save() {
    if (!file) return
    const result = await run('/actions', {
      bot: bot.id,
      action: confirm || file.type,
      name: name.trim(),
      previous: file.text,
      id: file.draftId,
      value: text,
      create: file.newFile,
    })
    if (result) show(undefined)
  }
  const skills = Object.entries(bot.notes || {}).flatMap(([path, text]) => {
    const skill = path.match(/^skills\/([^/]+)\/SKILL\.md$/)
    return skill ? [{ type: 'skill' as const, name: skill[1], text }] : []
  })
  const files: BotFile[] = [
    { name: 'SOUL.md', text: bot.persona || '', type: 'soul' },
    { name: 'MEMORY.md', text: bot.memoryMd || '', type: 'memory' },
  ]
  function row(f: BotFile) {
    const Icon = f.type === 'soul' ? FileText : f.type === 'memory' ? Brain : Puzzle
    const title = f.type === 'soul' ? '角色与工作方式' : f.type === 'memory' ? '长期记忆' : 'SKILL.md'
    return (
      <button className="bt-file" key={f.name} onClick={() => open(f)}>
        <Icon size={18} />
        <div>
          <b>{f.name}</b>
          <small>
            {title} · {Array.from(f.text).length} 字
          </small>
        </div>
        <ChevronRight size={15} />
      </button>
    )
  }
  const attachments = view.files?.flatMap((m) => m.attachments?.map((f) => ({ f, m })) || []) || []
  const actions: Record<string, string> = {
    undo_memory: '将记忆恢复到上一个版本，当前内容会被替换。',
    delete_skill: '将永久移除此技能。',
  }
  return (
    <div className="bt-pane bt-scroll">
      <div className="bt-line bt-heading">
        <h3>工作区文件</h3>
        <button
          className="bt-tag"
          onClick={() => {
            options(true)
            include(false)
          }}
        >
          <Download size={14} />
          导出 Bot
        </button>
      </div>
      <small>这里的角色、长期记忆和技能由该 Bot 的所有本地会话共享。保存后会在下一次运行时使用。</small>
      {draft && !bot.archived && (
        <section className="bt-card">
          <b>有一份待核对的记忆草稿</b>
          <small>新内容还未生效。手动更新记忆也会清除此草稿。</small>
          <div className="bt-wrap">
            <button className="bt-btn" onClick={() => open({ ...files[1], draftId: draft.id })}>
              对照草稿
            </button>
            <button
              className="bt-tag"
              disabled={busy}
              onClick={() => void run('/actions', { bot: bot.id, action: 'dismiss_memory', id: draft.id })}
            >
              忽略
            </button>
          </div>
          {!file && <BotError error={error} />}
        </section>
      )}
      {files.map(row)}
      <div className="bt-line bt-heading">
        <h3>
          技能 <small>{skills.length}</small>
        </h3>
        {!bot.archived && (
          <button
            className="bt-icon"
            aria-label="新建技能"
            onClick={() => open({ name: '', text: '', type: 'skill', newFile: true })}
          >
            <Plus size={17} />
          </button>
        )}
      </div>
      {skills.map(row)}
      {!skills.length && <small>用 Markdown 记录可复用的工作步骤。</small>}
      <h3>当前会话附件</h3>
      {attachments.map(({ m, f }) => (
        <a className="bt-file" key={f.id} download={f.name} href={attachmentURL(m.id, f.id)}>
          <Paperclip size={15} />
          <span>{f.name}</span>
          <Download size={14} />
        </a>
      ))}
      {!attachments.length && <small>暂无附件</small>}
      {file && (
        <ManagementDialog
          title={
            file.draftId
              ? '核对记忆草稿'
              : file.newFile
                ? '新建技能'
                : file.type === 'skill'
                  ? '技能 · ' + file.name
                  : file.name
          }
          busy={busy}
          close={() => show(undefined)}
          wide
        >
          <form
            className="bt-dialog"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <div className="bt-fields bt-scroll">
              {file.newFile && (
                <label>
                  技能名称
                  <input
                    autoFocus
                    required
                    maxLength={60}
                    placeholder="例如，weekly-report"
                    value={name}
                    onChange={(e) => rename(e.target.value)}
                  />
                </label>
              )}
              {file.draftId && (
                <>
                  <label>
                    当前记忆
                    <textarea className="bt-editor" rows={6} readOnly value={file.text} placeholder="暂无记忆" />
                  </label>
                  <b>记忆草稿，可在采用前编辑</b>
                </>
              )}
              <textarea
                className="bt-editor"
                aria-label="文件内容"
                rows={file.draftId ? 9 : 16}
                readOnly={bot.archived || !!confirm}
                spellCheck={false}
                maxLength={limits[file.type]}
                value={text}
                placeholder={file.type === 'memory' ? '写下希望它跨对话记住的偏好和事实。' : '使用 Markdown 编辑内容'}
                onChange={(e) => write(e.target.value)}
              />
              <div className="bt-line">
                <small>
                  {Array.from(text).length} / {limits[file.type]}
                </small>
                <button
                  type="button"
                  className="bt-tag"
                  disabled={!text}
                  onClick={() => downloadText(text, file.type === 'skill' ? (name || 'SKILL') + '.md' : name)}
                >
                  <Download size={14} />
                  下载
                </button>
                {!bot.archived && !confirm && !file.draftId && file.type === 'memory' && profile.canUndo && (
                  <button type="button" className="bt-tag" onClick={() => ask('undo_memory')}>
                    <Undo2 size={14} />
                    恢复上一版
                  </button>
                )}
                {!bot.archived && !confirm && file.type === 'skill' && !file.newFile && (
                  <button type="button" className="bt-tag bt-danger" onClick={() => ask('delete_skill')}>
                    删除技能
                  </button>
                )}
              </div>
              {confirm && <p>{actions[confirm]}</p>}
            </div>
            <BotError error={error} />
            <footer>
              <button type="button" disabled={busy} onClick={() => (confirm ? ask(undefined) : show(undefined))}>
                {bot.archived ? '关闭' : '取消'}
              </button>
              {!bot.archived && (
                <button
                  className={confirm ? 'bt-danger' : 'bt-primary'}
                  disabled={
                    busy || (!confirm && (!name.trim() || (file.type === 'skill' && !text.trim()) || text === file.text))
                  }
                >
                  {confirm ? '确认操作' : file.draftId ? '采用草稿' : '保存文件'}
                </button>
              )}
            </footer>
          </form>
        </ManagementDialog>
      )}
      {exporting && (
        <ManagementDialog title="导出 Bot" close={() => options(false)}>
          <div className="bt-fields">
            <p>导出工作站 JSON 配置，包含职责、角色、技能和暂停的计划。请在分享前检查文本中的隐私信息。</p>
            <label className="bt-check">
              <input type="checkbox" checked={memory} onChange={(e) => include(e.target.checked)} />
              包含长期记忆
            </label>
            <small>聊天记录、项目路径、运行时凭据和连接器均不包含在内。</small>
          </div>
          <footer>
            <button onClick={() => options(false)}>取消</button>
            <button
              className="bt-primary"
              onClick={() => {
                downloadText(JSON.stringify(botPackage(bot, profile, memory), null, 2), bot.name + '.bot.json')
                options(false)
              }}
            >
              下载配置
            </button>
          </footer>
        </ManagementDialog>
      )}
    </div>
  )
}

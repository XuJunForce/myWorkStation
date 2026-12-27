import { useEffect, useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import type { AgentChannel } from '../agentWorkspaceApi'
import { ManagementDialog } from '../ManagementDialog'
import { CopyButton } from './CopyButton'
import { BotError } from './BotSetup'
import { botApi, downloadText, useBotAction } from './api'

type Diff = { head: string; diff: string; status: string; truncated: boolean }

export function WorkerReview({ chat, refresh, close }: { chat: AgentChannel; refresh: () => void; close: () => void }) {
  const { busy, run, error, setError } = useBotAction(refresh)
  const [confirm, ask] = useState(false)
  const [version, bump] = useState(0)
  const [result, set] = useState<Diff>()
  const target = '/workers/' + chat.id
  const worker = chat.botWorker!
  useEffect(() => {
    set(undefined)
    setError('')
    const ctrl = new AbortController()
    void botApi<Diff>(target, undefined, 'GET', ctrl.signal)
      .then(set)
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message)
      })
    return () => ctrl.abort()
  }, [target, version, setError])
  async function remove() {
    if (await run(target, undefined, 'DELETE')) close()
  }
  const dirty = result && (!!result.diff || !!result.status || result.head !== worker.base)
  return (
    <ManagementDialog title="独立代码工作区" close={close} busy={busy} wide>
      <div className="bt-fields bt-scroll">
        <b>{chat.name}</b>
        <small>
          原项目 · {worker.source} · {worker.base.slice(0, 10)}
        </small>
        <div className="bt-line bt-code">
          <code>{chat.workspacePath}</code>
          <CopyButton value={chat.workspacePath!} title="复制工作区路径" />
        </div>
        <div className="bt-line bt-heading">
          <b>相对创建时的改动</b>
          <button className="bt-tag" disabled={busy || confirm} onClick={() => bump((v) => v + 1)}>
            <RefreshCw size={14} />
            刷新
          </button>
          <button
            className="bt-btn"
            disabled={busy || !result?.diff || result.truncated}
            onClick={() => downloadText(result!.diff, 'bot-' + chat.id.slice(0, 10) + '.patch')}
          >
            <Download size={14} />
            下载补丁
          </button>
        </div>
        {result?.status && <pre>{result.status}</pre>}
        {result?.diff ? (
          <pre className="bt-patch">{result.diff}</pre>
        ) : (
          !error && <small>{result ? '暂无文件差异' : '正在检查本地 Git 工作区…'}</small>
        )}
        {result?.truncated && <small>差异超过 1 MB，仅显示部分内容，请在上方目录中查看完整变更。</small>}
        {dirty ? <small>包含本地改动或新提交，工作目录将保留。请先检查变更和新增文件，再决定如何合入。</small> : null}
        {confirm && <p>仅移除没有新提交、未提交改动及忽略文件的工作目录。会话将关闭并保留历史，移除后无法重新打开。</p>}
        <BotError error={error} />
      </div>
      <footer>
        {!confirm ? (
          <>
            <button className="bt-danger" disabled={busy || !!dirty || !result} onClick={() => ask(true)}>
              移除干净工作区
            </button>
            <button className="bt-primary" onClick={close}>
              完成
            </button>
          </>
        ) : (
          <>
            <button disabled={busy} onClick={() => ask(false)}>
              取消
            </button>
            <button className="bt-danger" disabled={busy} onClick={() => void remove()}>
              确认移除
            </button>
          </>
        )}
      </footer>
    </ManagementDialog>
  )
}

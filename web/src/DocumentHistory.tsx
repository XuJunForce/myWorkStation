import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import type {Schema} from '@tiptap/pm/model'
import {ArrowLeft, ChevronDown, ChevronUp, History, Minus, Pencil, Plus, RotateCcw} from 'lucide-react'
import {coverObjectPosition} from './DocumentCover'
import {documentVersionDiff, type DocumentChange, type DocumentSnapshot} from './documentVersionDiff'
import './documentHistory.css'

type Version = {version: number; time: string; changes?: string[]; restoredFrom?: number}
type VersionList = {entries: Version[]; hasMore: boolean; revision: number}
type VersionDetail = {snapshot: DocumentSnapshot; previous: DocumentSnapshot | null}
type Props = {
  schema: Schema
  names?: Record<number,string>
  width: number
  loadList: (signal: AbortSignal, before?: number) => Promise<VersionList>
  loadVersion: (version: number, signal: AbortSignal) => Promise<VersionDetail>
  onRestore: (version: number, revision: number) => Promise<void>
  onClose: () => void
}

const dayKey = (date: Date) => date.toLocaleDateString('zh-CN')
const dayLabel = new Intl.DateTimeFormat('zh-CN', {year: 'numeric', month: 'long', day: 'numeric'})
const timeLabel = new Intl.DateTimeFormat('zh-CN', {hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false})
const changeLabels = {added: '新增', updated: '修改', removed: '删除'}
const changeIcons = {added: Plus, updated: Pencil, removed: Minus}

function ChangeLabel({change}: {change: DocumentChange}) {
  const Icon = changeIcons[change]
  return <span className="version-history-change-label"><Icon size={12} aria-hidden="true"/>{changeLabels[change]}</span>
}

function versionGroups(entries: Version[]) {
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const groups = new Map<string, {label: string; entries: Version[]}>()
  for (const entry of entries) {
    const date = new Date(entry.time)
    const valid = Number.isFinite(date.getTime())
    const key = dayKey(date)
    const label = !valid ? '日期未知' : key === dayKey(today) ? '今天' : key === dayKey(yesterday) ? '昨天' : dayLabel.format(date)
    const group = groups.get(key)
    if (group) group.entries.push(entry)
    else groups.set(key, {label, entries: [entry]})
  }
  return [...groups.entries()]
}

export function DocumentHistory({schema, names, width, loadList, loadVersion, onRestore, onClose}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const confirmation = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLElement>(null)
  const loaders = useRef({loadList, loadVersion})
  loaders.current = {loadList, loadVersion}
  const moreRequest = useRef<AbortController | null>(null)
  const [list, setList] = useState<VersionList | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<{version: number; data: VersionDetail} | null>(null)
  const [listError, setListError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [restoreError, setRestoreError] = useState('')
  const [listRetry, setListRetry] = useState(0)
  const [detailRetry, setDetailRetry] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [showChanges, setShowChanges] = useState(true)
  const [changeIndex, setChangeIndex] = useState(0)
  const head = list?.entries[0]?.version
  const entry = list?.entries.find(item => item.version === selected)
  const version = detail?.version === selected ? detail?.data : undefined

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    const request = new AbortController()
    loaders.current.loadList(request.signal).then(result => {
      if (request.signal.aborted) return
      setList(result)
      setSelected(result.entries[0]?.version ?? null)
    }).catch(error => { if (!request.signal.aborted) setListError(error.message) })
    return () => { request.abort(); moreRequest.current?.abort() }
  }, [listRetry])
  useEffect(() => {
    if (selected === null) return
    const request = new AbortController()
    loaders.current.loadVersion(selected, request.signal).then(data => {
      if (!request.signal.aborted) setDetail({version: selected, data})
    }).catch(error => { if (!request.signal.aborted) setDetailError(error.message) })
    return () => request.abort()
  }, [selected, detailRetry])
  const comparison = useMemo(() => {
    if (!version) return null
    try { return documentVersionDiff(schema, version.snapshot, version.previous) }
    catch { return null }
  }, [schema, version])
  const coverChange = comparison?.coverChange
  const cover = version?.snapshot.cover ?? (showChanges && coverChange === 'removed' ? version?.previous?.cover : undefined)
  const changeCount = comparison ? Number(comparison.titleChanged) + Number(!!coverChange) + comparison.rows.filter(row => row.change).length : 0
  useLayoutEffect(() => {
    const pane = preview.current
    if (!pane) return
    pane.scrollTop = 0
    if (showChanges) pane.querySelector('[data-version-change]')?.scrollIntoView({block: 'center', behavior: 'instant'})
  }, [version, showChanges])

  const select = (id: number) => {
    if (id === selected) return
    setSelected(id)
    setDetailError('')
    setChangeIndex(0)
  }
  const loadMore = async () => {
    const before = list?.entries.at(-1)?.version
    if (!before || loadingMore) return
    const request = new AbortController()
    moreRequest.current = request
    setLoadingMore(true)
    setListError('')
    try {
      const result = await loaders.current.loadList(request.signal, before)
      if (!request.signal.aborted) setList(current => current && {...current, entries: [...current.entries, ...result.entries], hasMore: result.hasMore})
    } catch (error) {
      if (!request.signal.aborted) setListError((error as Error).message)
    } finally {
      if (!request.signal.aborted) setLoadingMore(false)
    }
  }
  const jump = (index: number) => {
    setChangeIndex(index)
    preview.current?.querySelectorAll('[data-version-change]')[index]?.scrollIntoView({block: 'center', behavior: 'instant'})
  }
  const restore = async () => {
    if (!list || !entry || restoring) return
    setRestoring(true)
    setRestoreError('')
    try { await onRestore(entry.version, list.revision) }
    catch (error) { setRestoreError((error as Error).message) }
    finally { setRestoring(false) }
  }
  const groups = versionGroups(list?.entries ?? [])
  let marker = 0
  const highlight = (change?: DocumentChange) => change && showChanges
    ? {'data-version-change': change, 'data-active-change': marker++ === changeIndex}
    : {}

  return createPortal(<dialog ref={dialog} className="version-history" aria-labelledby="version-history-title" onCancel={event => {event.preventDefault(); onClose()}}>
    <header className="version-history-toolbar">
      <button type="button" onClick={onClose} autoFocus><ArrowLeft size={17}/>返回文档</button>
      <h2 id="version-history-title"><History size={18}/>历史记录</h2>
      <button type="button" className="version-history-primary" disabled={!version || selected === head} onClick={() => {setRestoreError(''); confirmation.current?.showModal()}}><RotateCcw size={16}/>恢复此版本</button>
    </header>
    <div className="version-history-body">
      <section className="version-history-reader" aria-label="版本预览">
        <div className="version-history-reader-bar">
          <span>{entry ? (entry.version === head ? '当前版本' : `版本 ${entry.version}`) : '版本预览'}</span>
          {version && showChanges && <div className="version-history-navigation">
            <span aria-live="polite">{changeCount ? `更改 ${changeIndex + 1} / ${changeCount}` : '无更改可定位'}</span>
            <button type="button" title="上一项更改" aria-label="上一项更改" disabled={changeIndex === 0} onClick={() => jump(changeIndex - 1)}><ChevronUp size={18}/></button>
            <button type="button" title="下一项更改" aria-label="下一项更改" disabled={changeIndex >= changeCount - 1} onClick={() => jump(changeIndex + 1)}><ChevronDown size={18}/></button>
          </div>}
        </div>
        <section className="version-history-scroll" ref={preview} aria-label="历史版本正文" tabIndex={0}>
          {version ? <article className="version-history-paper source-document" style={{maxWidth: width}}>
            {cover && <div className="version-history-cover" {...highlight(coverChange)}>
              {showChanges && coverChange && <ChangeLabel change={coverChange}/>}
              <img src={cover.src} alt={coverChange === 'removed' ? '已删除的文档封面' : '文档封面'} style={{objectPosition: coverObjectPosition(cover.x, cover.y)}}/>
            </div>}
            <div className="version-history-title" {...highlight(comparison?.titleChanged ? 'updated' : undefined)}>
              {showChanges && comparison?.titleChanged && <ChangeLabel change="updated"/>}
              <h1>{version.snapshot.icon && <span className="version-history-icon">{version.snapshot.icon}</span>}{version.snapshot.title.trim() || '未命名文档'}</h1>
            </div>
            <div className="writing-area ProseMirror version-history-content" onClick={event => {
              if (event.target instanceof Element && event.target.closest('a')) event.preventDefault()
            }}>
              {comparison ? comparison.rows.map((row, index) => {
                if (row.change === 'removed' && !showChanges) return null
                return <div key={index} className="version-history-block" {...highlight(row.change)}>
                  {showChanges && row.change && <ChangeLabel change={row.change}/>}
                  <div className="version-history-block-content" dangerouslySetInnerHTML={{__html: row.html}}/>
                  {showChanges && row.before !== undefined && <details className="version-history-before"><summary>查看修改前内容</summary><div className="version-history-block-content" dangerouslySetInnerHTML={{__html: row.before}}/></details>}
                </div>
              }) : <><p className="version-history-message">此版本的部分格式无法预览。</p><p className="version-history-plain">{version.snapshot.text}</p></>}
            </div>
          </article> : detailError ? <div className="version-history-message" role="alert">{detailError} <button type="button" onClick={() => {setDetailError('');setDetailRetry(value => value + 1)}}>重试</button></div>
            : !listError && <p className="version-history-message" role="status">正在加载{list ? '版本' : '历史记录'}…</p>}
        </section>
      </section>
      <aside className="version-history-sidebar" aria-label="版本列表">
        <div className="version-history-entries">
          {groups.map(([key, group], index) => <details key={key} className="version-history-group" open={index < 2}>
            <summary><ChevronDown size={15}/>{group.label}</summary>
            {group.entries.map(item => <button type="button" key={item.version} className="version-history-entry" aria-current={item.version === selected ? 'true' : undefined} onClick={() => select(item.version)}>
              <span>{Number.isFinite(Date.parse(item.time)) ? <time dateTime={item.time}>{timeLabel.format(new Date(item.time))}</time> : `版本 ${item.version}`}{item.version === head && <small>当前</small>}</span>
              {names?.[item.version] && <strong className="writing-version-name" title={names[item.version]}>{names[item.version]}</strong>}
              <small>{item.restoredFrom ? `恢复自版本 ${item.restoredFrom}` : item.changes?.join(' · ')}</small>
            </button>)}
          </details>)}
          {listError && <p className="version-history-message" role="alert">{listError}{!list && <button type="button" onClick={() => {setListError('');setListRetry(value => value + 1)}}>重试</button>}</p>}
          {list?.hasMore && <button type="button" className="version-history-more" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? '正在加载…' : '加载更多历史记录'}</button>}
        </div>
        <label className="version-history-switch"><span>显示更改</span><input role="switch" type="checkbox" checked={showChanges} onChange={event => {setShowChanges(event.target.checked);setChangeIndex(0)}}/></label>
      </aside>
    </div>
    <dialog ref={confirmation} className="version-history-confirm" aria-labelledby="version-history-confirm-title" onCancel={event => {
      event.stopPropagation()
      if (restoring) event.preventDefault()
    }}>
      <h3 id="version-history-confirm-title">恢复此版本？</h3>
      <p>恢复后会生成一个新版本。当前内容仍可在历史记录中找回。</p>
      {restoreError && <p role="alert">{restoreError}</p>}
      <div className="version-history-confirm-actions">
        <button type="button" autoFocus disabled={restoring} onClick={() => confirmation.current?.close()}>取消</button>
        <button type="button" className="version-history-primary" disabled={restoring} onClick={() => void restore()}>{restoring ? '正在恢复…' : '恢复'}</button>
      </div>
    </dialog>
  </dialog>, document.body)
}

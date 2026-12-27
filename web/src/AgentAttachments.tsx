import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, FileText, FileVideo, Paperclip, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { AgentAttachment, AgentMessage } from './agentWorkspaceApi'
import { FileButton } from './FileReview'
import { dayTime } from './agentWorkspaceLabels'

function sizeLabel(size: number) {
  if (size < 1024) return size + ' B'
  if (size < 1024 * 1024) return Math.ceil(size / 1024) + ' KB'
  return (size / 1024 / 1024).toFixed(1) + ' MB'
}

function fileUrl(message: AgentMessage, file: AgentAttachment) {
  return `/api/agents/messages/${encodeURIComponent(message.id)}/attachments/${encodeURIComponent(file.id)}`
}

function DraftFile({ file, remove }: { file: File; remove: () => void }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!file.type.startsWith('image/')) return
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return (
    <div className="raft-draft-file" title={file.name}>
      {src ? (
        <img src={src} alt={file.name} loading="lazy" />
      ) : file.type.startsWith('video/') ? (
        <FileVideo />
      ) : (
        <FileText />
      )}
      <span>
        <strong>{file.name}</strong>
        <small>{sizeLabel(file.size)}</small>
      </span>
      <button type="button" aria-label={`移除 ${file.name}`} onClick={remove}>
        <X size={14} />
      </button>
    </div>
  )
}

export function DraftAttachments({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  if (!files.length) return null
  return (
    <div className="raft-draft-attachments" role="group" aria-label={`待发送附件，共 ${files.length} 个`}>
      {files.map((file, i) => (
        <DraftFile
          key={`${file.name}-${file.lastModified}-${i}`}
          file={file}
          remove={() => onChange(files.filter((_, index) => i !== index))}
        />
      ))}
    </div>
  )
}

function ImageViewer({
  message,
  images,
  initial,
  onClose
}: {
  message: AgentMessage
  images: AgentAttachment[]
  initial: number
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState(initial)
  const [zoom, setZoom] = useState(false)
  const [broken, setBroken] = useState(false)
  const current = images[index]
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const step = (delta: number) => {
    setZoom(false)
    setBroken(false)
    setIndex((i) => (i + delta + images.length) % images.length)
  }
  return (
    <dialog
      className="raft-image-viewer"
      ref={dialog}
      aria-label="查看图片"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') step(-1)
        if (e.key === 'ArrowRight') step(1)
      }}
    >
      <header>
        <strong>{current.name}</strong>
        <small>
          {index + 1} / {images.length}
        </small>
        <button type="button" aria-label={zoom ? '适应窗口' : '查看原尺寸'} onClick={() => setZoom(!zoom)}>
          {zoom ? <ZoomOut /> : <ZoomIn />}
        </button>
        <a href={fileUrl(message, current) + '?download=1'} aria-label="下载原图" download={current.name}>
          <Download />
        </a>
        <button type="button" aria-label="关闭图片预览" onClick={onClose}>
          <X />
        </button>
      </header>
      <div
        className={`raft-image-stage${zoom ? ' zoom' : ''}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
      >
        {broken ? (
          <span>无法预览这张图片，请下载原图查看。</span>
        ) : (
          <img
            key={current.id}
            src={fileUrl(message, current)}
            alt={current.name}
            onClick={() => setZoom(!zoom)}
            onError={() => setBroken(true)}
          />
        )}
      </div>
      {images.length > 1 && (
        <>
          <button className="raft-image-prev" aria-label="上一张" onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          <button className="raft-image-next" aria-label="下一张" onClick={() => step(1)}>
            <ChevronRight />
          </button>
        </>
      )}
    </dialog>
  )
}

export function MessageAttachments({ message }: { message: AgentMessage }) {
  const [index, setIndex] = useState<number | null>(null)
  const images = useMemo(
    () => message.attachments?.filter((file) => file.type.startsWith('image/')) || [],
    [message.attachments]
  )
  if (message.recalled) return null
  if (!message.attachments?.length) return message.reference?<FileButton message={message}/>:null
  return (
    <div className="raft-attachments" onClick={(e) => e.stopPropagation()}>
      {message.reference&&<FileButton message={message}/>}
      {!!images.length && (
        <div className={`raft-attachment-grid${images.length === 1 ? ' single' : ''}`}>
          {images.map((file, i) => (
            <button
              key={file.id}
              type="button"
              title={file.name}
              aria-label={`查看图片 ${file.name}`}
              onClick={() => setIndex(i)}
            >
              <img src={fileUrl(message, file)} alt={file.name} loading="lazy" decoding="async" />
            </button>
          ))}
        </div>
      )}
      {images.map((f,i)=><span key={f.id} className="rc-image-reference">
        {images.length>1&&<small>图 {i+1}</small>}<FileButton message={message} file={f}/>
      </span>)}
      {message.attachments
        .filter((file) => !file.type.startsWith('image/'))
        .map((file) => {
          const url = fileUrl(message, file)
          return (
            <div key={file.id} className="raft-message-file">
              {file.type.startsWith('video/') && <video controls preload="metadata" src={url} aria-label={file.name} />}
              {file.type.startsWith('audio/') && <audio controls preload="none" src={url} aria-label={file.name} />}
              <a href={url + '?download=1'} download={file.name} title={file.name} aria-label={`下载 ${file.name}`}>
                <FileText size={20} />
                <span>
                  <strong>{file.name}</strong>
                  <small>{sizeLabel(file.size)}</small>
                </span>
                <Download size={16} />
              </a>
              <FileButton message={message} file={file}/>
            </div>
          )
        })}
      {index !== null && images[index] && (
        <ImageViewer message={message} images={images} initial={index} onClose={() => setIndex(null)} />
      )}
    </div>
  )
}

export function ConversationFiles({
  messages,
  author,
  onJump
}: {
  messages: AgentMessage[]
  author: (id: string) => { name: string }
  onJump: (message: AgentMessage) => void
}) {
  const [query, setQuery] = useState('')
  const fileCount = messages.reduce((count, message) => count + (message.attachments?.length || 0), 0)
  if (!fileCount) return null
  const filter = query.trim().toLowerCase()
  const visible = !filter
    ? messages
    : messages
        .map((m) => ({
          ...m,
          attachments: m.attachments?.filter((file) => file.name.toLowerCase().includes(filter))
        }))
        .filter((m) => m.attachments?.length)
  return (
    <section className="raft-conversation-files" aria-label="消息附件">
      <div className="raft-files-bar">
        <strong>
          <Paperclip size={15} /> 消息附件 ({fileCount})
        </strong>
        <input
          type="search"
          aria-label="搜索附件"
          placeholder="按文件名查找"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {!visible.length && <p>没有匹配的附件</p>}
      {visible.map((message) => (
        <article key={message.id} className="raft-attachment-record">
          <header>
            <strong>{author(message.author).name}</strong>
            <time>{dayTime(message.created)}</time>
            <button type="button" onClick={() => onJump(message)}>
              查看原消息
            </button>
          </header>
          <MessageAttachments message={message} />
        </article>
      ))}
    </section>
  )
}

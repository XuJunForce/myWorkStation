import { useId, useRef, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { FolderPickerModal } from './FolderPickerModal'

export function ChannelWorkspaceField({ path, onChange }: { path: string; onChange: (path: string) => void }) {
  const inputId = useId()
  const [picking, setPicking] = useState(false)
  const browse = useRef<HTMLButtonElement>(null)
  const close = () => {
    setPicking(false)
    browse.current?.focus()
  }
  return (
    <div className="aw-field">
      <label htmlFor={inputId}><span>本机工作区 <small>可选</small></span></label>
      <div className="channel-workspace-controls">
        <input id={inputId} aria-label="本机工作区" placeholder="文件或文件夹的绝对路径" value={path} onChange={e => onChange(e.target.value)} />
        <button type="button" ref={browse} onClick={() => setPicking(true)}><FolderOpen size={15} />浏览</button>
      </div>
      {picking && <FolderPickerModal workspace busy={false} onClose={close} onSelect={async selected => {
        onChange(selected)
        close()
      }} />}
    </div>
  )
}

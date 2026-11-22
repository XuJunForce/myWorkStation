import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  HardDrive,
  Folder,
  FolderPlus,
  Home,
  FileText,
  LayoutGrid,
  Download,
  Briefcase,
  ChevronRight,
  ArrowUp,
  Search,
  Check,
  X,
  ExternalLink,
  Disc,
  AlertCircle
} from 'lucide-react'
import './folderPickerModal.css'

export type BrowseDisk = {
  id: string
  name: string
  path: string
  kind: 'system' | 'external'
}

export type BrowseShortcut = {
  id: string
  name: string
  path: string
  icon: string
}

export type BrowseEntry = {
  name: string
  path: string
  isLibrary: boolean
  hasChildren: boolean
  modTime: number
}

export type BrowseResponse = {
  current: string
  parent: string
  home: string
  disks: BrowseDisk[]
  shortcuts: BrowseShortcut[]
  breadcrumbs: BrowseShortcut[]
  folders: BrowseEntry[]
  files?: BrowseEntry[]
  canCreate: boolean
  error?: string
}

type Props = {
  existingLocations?: Array<{ id: string; path: string }>
  workspace?: boolean
  onClose: () => void
  onSelect: (path: string) => Promise<void>
  busy: boolean
}

export function FolderPickerModal({ existingLocations = [], workspace = false, onClose, onSelect, busy }: Props) {
  const [data, setData] = useState<BrowseResponse | null>(null)
  const [selectedPath, setSelectedPath] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [createBusy, setCreateBusy] = useState(false)
  const [systemPicking, setSystemPicking] = useState(false)
  const pathInput = useRef<HTMLInputElement>(null)

  const loadDirectory = async (path?: string, forceSelect = false) => {
    setLoading(true)
    setFetchError('')
    try {
      const query = new URLSearchParams()
      if (path) query.set('path', path)
      if (workspace) query.set('includeFiles', 'true')
      const res = await fetch(`/api/libraries/browse?${query}`)
      if (!res.ok) {
        throw new Error('无法读取目录')
      }
      const json: BrowseResponse = await res.json()
      setData(json)
      if (json.current) {
        if (forceSelect) {
          setSelectedPath(json.current)
        } else {
          setSelectedPath((prev) => (prev ? prev : json.current))
        }
      }
    } catch (e) {
      setFetchError(e instanceof Error ? e.message : '无法读取目录')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadDirectory()
    if (workspace) pathInput.current?.focus()
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (creatingFolder) {
          setCreatingFolder(false)
          setNewFolderName('')
        } else if (!busy) {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, busy, creatingFolder])

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault()
    const targetParent = selectedPath || data?.current
    if (!newFolderName.trim() || !targetParent) return
    setCreateBusy(true)
    try {
      const res = await fetch('/api/libraries/mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parent: targetParent, name: newFolderName.trim() }),
      })
      const result = await res.json()
      if (!res.ok) {
        alert(result.error || '创建文件夹失败')
        return
      }
      setCreatingFolder(false)
      setNewFolderName('')
      await loadDirectory(targetParent, false)
      if (result.path) {
        setSelectedPath(result.path)
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : '创建文件夹失败')
    } finally {
      setCreateBusy(false)
    }
  }

  const handleSystemPicker = async () => {
    setSystemPicking(true)
    try {
      const res = await fetch('/api/libraries/system-pick', { method: 'POST' })
      const json = await res.json()
      if (json.path) {
        setSelectedPath(json.path)
        await loadDirectory(json.path)
      }
    } catch {
      // Ignore cancel or error
    } finally {
      setSystemPicking(false)
    }
  }

  const isPathAlreadyLibrary = (checkPath: string) => {
    return !workspace && existingLocations.some(
      (loc) => loc.path.replace(/\/+$/, '') === checkPath.replace(/\/+$/, '')
    )
  }

  const filteredFolders = data?.folders.filter((f) =>
    search ? f.name.toLowerCase().includes(search.toLowerCase()) : true
  ) || []
  const filteredFiles = data?.files?.filter(file => file.name.toLowerCase().includes(search.toLowerCase())) || []

  const getShortcutIcon = (icon: string) => {
    switch (icon) {
      case 'home':
        return <Home size={15} />
      case 'documents':
        return <FileText size={15} />
      case 'desktop':
        return <LayoutGrid size={15} />
      case 'downloads':
        return <Download size={15} />
      case 'workspace':
        return <Briefcase size={15} />
      default:
        return <Folder size={15} />
    }
  }

  const modalContent = (
    <div
      className={`folder-picker-mask ${workspace ? 'workspace-picker' : ''}`}
      onClick={e => e.stopPropagation()}
      onSubmit={e => e.stopPropagation()}
      onKeyDown={e => {
        if (workspace && e.key === 'Escape') {
          e.stopPropagation()
          if (!busy) onClose()
        }
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        className="folder-picker-modal"
        role="dialog"
        aria-modal="true"
        aria-label={workspace ? '选择本机工作区' : '选择文档库文件夹或磁盘'}
      >
        {/* Header */}
        <header className="folder-picker-header">
          <div className="folder-picker-title-area">
            <div className="folder-picker-title-icon">
              <HardDrive size={18} />
            </div>
            <div className="folder-picker-title-text">
              <h3>{workspace ? '选择本机工作区' : '选择文档库位置'}</h3>
              {!workspace && <p>选择磁盘或文件夹，每个文档库独立保存文档、图片和附件</p>}
            </div>
          </div>
          <div className="folder-picker-header-actions">
            <button
              type="button"
              className="folder-picker-system-btn"
              onClick={handleSystemPicker}
              disabled={systemPicking || busy}
              title="调用 macOS 访达原生选择窗口"
            >
              <ExternalLink size={13} />
              {systemPicking ? '正在选择…' : '从系统访达选择'}
            </button>
            <button
              type="button"
              className="folder-picker-close-btn"
              onClick={onClose}
              disabled={busy}
              aria-label="关闭窗口"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="folder-picker-body">
          {/* Left Sidebar */}
          <aside className="folder-picker-sidebar" aria-label="磁盘与常用位置">
            {/* Disks */}
            <div className="folder-picker-sidebar-group">
              <div className="folder-picker-sidebar-title">磁盘与卷宗</div>
              {data?.disks.map((disk) => {
                const isActive = data.current === disk.path
                return (
                  <button
                    key={disk.id}
                    type="button"
                    className={`folder-picker-sidebar-item ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedPath(disk.path)
                      void loadDirectory(disk.path, true)
                    }}
                  >
                    {disk.kind === 'external' ? <Disc size={15} /> : <HardDrive size={15} />}
                    <span className="truncate">{disk.name}</span>
                    {disk.kind === 'external' && <span className="folder-picker-disk-badge">外接</span>}
                  </button>
                )
              })}
            </div>

            {/* Shortcuts */}
            <div className="folder-picker-sidebar-group">
              <div className="folder-picker-sidebar-title">常用位置</div>
              {data?.shortcuts.map((sc) => {
                const isActive = data.current === sc.path
                return (
                  <button
                    key={sc.id}
                    type="button"
                    className={`folder-picker-sidebar-item ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedPath(sc.path)
                      void loadDirectory(sc.path, true)
                    }}
                  >
                    {getShortcutIcon(sc.icon)}
                    <span className="truncate">{sc.name}</span>
                  </button>
                )
              })}
            </div>
          </aside>

          {/* Main Browser */}
          <main className="folder-picker-main">
            {/* Toolbar */}
            <div className="folder-picker-toolbar">
              <div className="folder-picker-breadcrumbs" aria-label="路径层级">
                {data?.breadcrumbs.map((crumb, idx) => (
                  <span key={crumb.id} style={{ display: 'inline-flex', alignItems: 'center' }}>
                    {idx > 0 && <span className="folder-picker-crumb-separator">/</span>}
                    <button
                      type="button"
                      className={`folder-picker-crumb-btn ${idx === data.breadcrumbs.length - 1 ? 'current' : ''}`}
                      onClick={() => {
                        setSelectedPath(crumb.path)
                        void loadDirectory(crumb.path, true)
                      }}
                    >
                      {crumb.name}
                    </button>
                  </span>
                ))}
              </div>

              <div className="folder-picker-actions">
                <button
                  type="button"
                  className="folder-picker-icon-btn"
                  disabled={!data?.parent}
                  onClick={() => data?.parent && void loadDirectory(data.parent, true)}
                  title="返回上一级"
                  aria-label="返回上一级"
                >
                  <ArrowUp size={15} />
                </button>
                {!workspace && <button
                  type="button"
                  className="folder-picker-icon-btn"
                  onClick={() => setCreatingFolder((v) => !v)}
                  title="在此目录下新建文件夹"
                  aria-label="新建文件夹"
                >
                  <FolderPlus size={15} />
                </button>}
                <div className="folder-picker-search">
                  <Search size={13} />
                  <input
                    type="search"
                    placeholder={workspace ? '筛选文件和文件夹…' : '筛选文件夹…'}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Inline New Folder Input */}
            {creatingFolder && (
              <form className="folder-picker-create-bar" onSubmit={handleCreateFolder}>
                <input
                  type="text"
                  autoFocus
                  placeholder="文件夹名称"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  disabled={createBusy}
                />
                <button
                  type="submit"
                  className="folder-picker-create-confirm"
                  disabled={createBusy || !newFolderName.trim()}
                >
                  创建
                </button>
                <button
                  type="button"
                  className="folder-picker-create-cancel"
                  disabled={createBusy}
                  onClick={() => {
                    setCreatingFolder(false)
                    setNewFolderName('')
                  }}
                >
                  取消
                </button>
              </form>
            )}

            {/* Content List */}
            <div className="folder-picker-content">
              {loading && <div className="folder-picker-loading">正在读取文件夹内容…</div>}

              {fetchError && (
                <div className="folder-picker-error">
                  <AlertCircle size={20} />
                  <span>{fetchError}</span>
                </div>
              )}

              {!loading && !fetchError && data && (
                <>
                  {/* Option to use Current Folder as target */}
                  <div
                    className={`folder-picker-current-target ${
                      selectedPath === data.current ? 'selected' : ''
                    }`}
                    onClick={() => setSelectedPath(data.current)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedPath(data.current)
                      }
                    }}
                  >
                    <div className="folder-picker-current-target-info">
                      <Folder size={18} />
                      <div className="folder-picker-current-target-text">
                        <strong>当前目录：{data.current.split('/').filter(Boolean).pop() || data.current}</strong>
                        <small>{data.current}</small>
                      </div>
                    </div>
                    {selectedPath === data.current && (
                      <span className="folder-picker-current-target-btn">
                        <Check size={12} style={{ display: 'inline', marginRight: 4 }} />
                        已选定为目标
                      </span>
                    )}
                  </div>

                  {filteredFolders.length === 0 && filteredFiles.length === 0 ? (
                    <div className="folder-picker-empty">
                      {workspace ? (search ? '未找到匹配的文件或文件夹' : '此目录为空') : (search ? '未找到匹配的子文件夹' : '此目录下没有其他子文件夹')}
                    </div>
                  ) : (
                    <div className="folder-picker-list">
                      {filteredFolders.map((folder) => {
                        const isSelected = selectedPath === folder.path
                        const isLib = !workspace && (folder.isLibrary || isPathAlreadyLibrary(folder.path))
                        return (
                          <div
                            key={folder.path}
                            className={`folder-picker-item ${isSelected ? 'selected' : ''} ${
                              isLib ? 'is-library' : ''
                            }`}
                            onClick={() => !isLib && setSelectedPath(folder.path)}
                            onDoubleClick={() => {
                              setSelectedPath(folder.path)
                              void loadDirectory(folder.path, true)
                            }}
                          >
                            <div className="folder-picker-item-main" role={workspace ? 'button' : undefined} tabIndex={workspace ? 0 : undefined} onKeyDown={e => {
                              if (workspace && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault()
                                setSelectedPath(folder.path)
                              }
                            }}>
                              <span className="folder-picker-item-icon">
                                <Folder size={16} />
                              </span>
                              <span className="folder-picker-item-name">{folder.name}</span>
                              {isLib && (
                                <span className="folder-picker-item-badge">已添加为文档库</span>
                              )}
                              {isSelected && !isLib && (
                                <Check size={14} style={{ color: '#0071e3', flexShrink: 0 }} />
                              )}
                            </div>
                            <button
                              type="button"
                              className="folder-picker-item-nav-btn"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedPath(folder.path)
                                void loadDirectory(folder.path, true)
                              }}
                              title="进入该文件夹"
                            >
                              打开
                              <ChevronRight size={13} />
                            </button>
                          </div>
                        )
                      })}
                      {filteredFiles.map(file => (
                        <button type="button" key={file.path} className={`folder-picker-item ${selectedPath === file.path ? 'selected' : ''}`} aria-pressed={selectedPath === file.path} onClick={() => setSelectedPath(file.path)}>
                          <span className="folder-picker-item-main">
                            <span className="folder-picker-item-icon"><FileText size={16}/></span>
                            <span className="folder-picker-item-name">{file.name}</span>
                            {selectedPath === file.path && <Check size={14}/>}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </main>
        </div>

        {/* Footer */}
        <footer className="folder-picker-footer">
          <div className="folder-picker-footer-left">
            <div className="folder-picker-path-box">
              <Folder size={15} />
              <label htmlFor="library-path">{workspace ? '本机路径' : '文件夹路径'}</label>
              <input
                id="library-path"
                ref={pathInput}
                className="folder-picker-path-input"
                value={selectedPath}
                onChange={(e) => setSelectedPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (selectedPath.trim() && !isPathAlreadyLibrary(selectedPath) && !busy) {
                      void onSelect(selectedPath.trim())
                    }
                  }
                }}
                placeholder={workspace ? '/Users/用户名/项目' : '/Users/用户名/Documents/文档库'}
                disabled={busy}
              />
            </div>
          </div>
          <div className="folder-picker-footer-actions">
            <button
              type="button"
              className="folder-picker-btn folder-picker-btn-cancel"
              onClick={onClose}
              disabled={busy}
            >
              取消
            </button>
            <button
              type="button"
              className="folder-picker-btn folder-picker-btn-confirm"
              onClick={() => {
                if (selectedPath.trim()) {
                  void onSelect(selectedPath.trim())
                }
              }}
              disabled={busy || !selectedPath.trim() || isPathAlreadyLibrary(selectedPath)}
            >
              {workspace ? '选择' : '添加'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )

  return createPortal(modalContent, document.body)
}

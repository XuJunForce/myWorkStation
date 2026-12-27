import {WorkbenchTools} from './Workbench'
import React from 'react'
import {
  Home,
  Star,
  Trash2,
  Folder,
  FileText,
  Pin,
  ChevronDown,
  MoreHorizontal,
  FolderPlus,
  Plus,
  Upload,
  Search,
} from 'lucide-react'
import { SidebarTree, type TreeRename } from './SidebarTree'
import { shortcutHint } from './shortcuts'
import type { MenuAnchor } from './MoreMenu'

type Item = {
  topPinned?: boolean
  width?: any
  reading?: boolean
  catalogueOpen?: boolean
  refsHidden?: boolean
  icon?: string
  cover?: any
  id: string
  kind: 'note' | 'folder'
  parent: string
  title: string
  content?: any
  text: string
  revision: number
  updated: string
  created?: string
  order?: number
  deleted: boolean
  deletedAt?: number
  deletedRoot?: string
  pinned: boolean
  original?: string
  warning?: string
}

type View = 'home' | 'folder' | 'note' | 'starred' | 'trash' | 'search'

const displayTitle = (item?: Pick<Item, 'title'>) => item?.title.trim() || '未命名文档'

export type WritingSidebarProps = {
  view: View
  active: string
  folder: string
  items: Item[]
  notesCount: number
  pinsClosed: boolean
  onTogglePins: () => void
  busy: boolean
  menu: MenuAnchor | null
  treeReveal: { id: string; token: number } | null
  renaming: TreeRename | null
  dark: boolean
  onOpenSearch: () => void
  onNavigate: (next: View, key?: string) => Promise<boolean>
  onOpenMore: (e: React.MouseEvent<HTMLButtonElement>, target: string) => void
  onAskCreate: (kind: 'note' | 'folder', destination?: string) => void
  onMoveInTree: (id: string, parent: string, before?: string) => Promise<void>
  onRename: (id: string, title: string) => Promise<void>
  onRenameChange: (draft: TreeRename | null) => void
  onError: (msg: string) => void
  onImportClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  onOpenSettings: () => void
  onToggleTheme: () => void
}

export function WritingSidebar({
  view,
  active,
  folder,
  items,
  notesCount,
  pinsClosed,
  onTogglePins,
  busy,
  menu,
  treeReveal,
  renaming,
  dark,
  onOpenSearch,
  onNavigate,
  onOpenMore,
  onAskCreate,
  onMoveInTree,
  onRename,
  onRenameChange,
  onError,
  onImportClick,
  onOpenSettings,
  onToggleTheme
}: WritingSidebarProps) {
  const live = items.filter(x => !x.deleted)

  return (
    <div className="writing-sidebar-content">
      {/* 主导航行：我的文档 / 收藏 / 回收站 */}
      <nav aria-label="主要导航">
        {[
          [Home, '我的文档', 'home'],
          [Star, '收藏', 'starred'],
          [Trash2, '回收站', 'trash']
        ].map(([Icon, label, target]) => (
          <button
            key={String(target)}
            className={`nav-row ${view === target ? 'selected' : ''}`}
            onClick={() => void onNavigate(target as View)}
          >
            {React.createElement(Icon as typeof Home, { size: 18 })}
            <span>{String(label)}</span>
            {target === 'home' && <small>{notesCount}</small>}
          </button>
        ))}
      </nav>

      {/* 搜索文档快捷入口 */}
      <button className="search-trigger" onClick={onOpenSearch}>
        <Search size={17} />
        <span>搜索文档</span>
        <kbd>{shortcutHint('FocusSearch')}</kbd>
      </button>

      {/* 置顶快捷访问 */}
      {live.some(x => x.topPinned) && (
        <section className="sidebar-pins" aria-label="置顶">
          <button
            className="pin-section"
            aria-expanded={!pinsClosed}
            onClick={onTogglePins}
          >
            <ChevronDown
              size={12}
              style={{ transform: pinsClosed ? 'rotate(-90deg)' : undefined }}
            />
            置顶
          </button>
          {!pinsClosed &&
            live
              .filter(x => x.topPinned)
              .map(item => (
                <div
                  className={'pinned-shortcut ' + (active === item.id ? 'selected' : '')}
                  key={item.id}
                >
                  <button
                    aria-label={'打开置顶 ' + displayTitle(item)}
                    onClick={() =>
                      void onNavigate(item.kind === 'folder' ? 'folder' : 'note', item.id)
                    }
                  >
                    {item.kind === 'folder' ? (
                      <Folder size={16} />
                    ) : item.icon ? (
                      <span style={{ fontSize: 15, lineHeight: 1 }}>{item.icon}</span>
                    ) : (
                      <FileText size={16} />
                    )}
                    <span>{displayTitle(item)}</span>
                    <Pin size={12} />
                  </button>
                  <button
                    aria-label={'置顶更多 ' + displayTitle(item)}
                    data-document-menu-trigger
                    onClick={e => onOpenMore(e, item.id)}
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </div>
              ))}
        </section>
      )}

      {/* 文档库目录树 */}
      <div className="tree-label">
        <span>文档库</span>
        <div>
          <button
            title="文档库更多"
            aria-label="文档库更多"
            data-document-menu-trigger
            aria-haspopup="dialog"
            aria-expanded={menu?.target === 'library'}
            onClick={event => onOpenMore(event, 'library')}
          >
            <MoreHorizontal size={16} />
          </button>
          <button
            title="新建文件夹"
            aria-label="新建文件夹"
            onClick={() => onAskCreate('folder')}
          >
            <FolderPlus size={15} />
          </button>
          <button
            title="新建文档"
            aria-label="新建文档"
            onClick={() => onAskCreate('note')}
          >
            <Plus size={16} />
          </button>
        </div>
      </div>

      <SidebarTree
        reveal={treeReveal}
        items={items}
        active={active}
        folder={view === 'folder' ? folder : ''}
        renaming={renaming}
        onOpen={item =>
          void onNavigate(item.kind === 'folder' ? 'folder' : 'note', item.id)
        }
        onMore={onOpenMore}
        onMove={onMoveInTree}
        onRename={onRename}
        onRenameChange={onRenameChange}
        onError={onError}
      />

      {/* 导入文档 */}
      <button
        className="import-row"
        disabled={busy}
        onClick={onImportClick}
      >
        <Upload size={17} />
        {busy ? '正在导入…' : '导入文档'}
        <span>MD / XML</span>
      </button>

      {/* 底部工作空间状态 */}
      <div className="sidebar-footer">
        <div>
          <span>
            <i /> 本地工作空间
          </span>
        </div>
        <WorkbenchTools dark={dark} onToggleTheme={onToggleTheme} onOpenSettings={onOpenSettings} />
      </div>
    </div>
  )
}

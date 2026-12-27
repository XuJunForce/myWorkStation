import {WorkbenchButton} from './Workbench'
import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  FileText,
  Folder as FolderIcon,
  MoreHorizontal,
  PanelLeft,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import "./trash.css";
import type {ImportDestination,ImportFile} from './WritingImport';

export interface TrashItem {
  id: string;
  kind: "note" | "folder";
  parent: string;
  title: string;
  icon?: string;
  deleted: boolean;
  deletedAt?: number;
  deletedRoot?: string;
  updated: string;
}

export type ConfirmState =
  | { kind: "delete"; ids: string[] }
  | { kind: "restore"; id: string }
  | { kind: "purge"; id: string }
  | { kind: "empty_trash" }
  | { kind: "refs"; show: boolean }
  | { kind: "import"; files: ImportFile[]; destination: ImportDestination; label: string };

const TRASH_DAYS = 30;
const DAY_SECS = 86_400;

export function displayItemTitle(item?: { kind?: string; title?: string } | null): string {
  if (!item) return "未命名文档";
  const t = (item.title ?? "").trim();
  if (t) return t;
  return item.kind === "folder" ? "未命名文件夹" : "未命名文档";
}

/**
 * Mirrors `remaining(deleted: u64) -> String` in `quiet-md/src/trash.rs`.
 */
export function formatRemainingTime(deletedAtSec: number, nowSec = Math.floor(Date.now() / 1000)): string {
  const expireAt = deletedAtSec + TRASH_DAYS * DAY_SECS;
  const left = Math.max(0, expireAt - nowSec);
  if (left < DAY_SECS) {
    return "即将彻底删除";
  }
  const days = Math.ceil(left / DAY_SECS);
  return `${days} 天`;
}

/**
 * Mirrors `App::trash_location` in `quiet-md/src/trash.rs`:
 * If parent folder is still live in the library, show its display title; otherwise "我的文档".
 */
export function getTrashLocation(item: TrashItem, allItems: TrashItem[]): string {
  if (!item.parent) return "我的文档";
  const parent = allItems.find((x) => x.id === item.parent && !x.deleted);
  if (!parent) return "我的文档";
  return displayItemTitle(parent);
}

/**
 * Filters and sorts top-level trash entries just like `Store::list_trash` in `quiet-md/crates/core/src/store.rs`:
 * - Only items that are `deleted` and whose `deletedRoot` is empty or not in trash
 * - Sorted by `deletedAt` descending, then `id` ascending
 */
export function getTopLevelTrashEntries<T extends TrashItem>(allItems: T[]): T[] {
  const trashedIds = new Set(allItems.filter((i) => i.deleted).map((i) => i.id));
  const entries = allItems.filter(
    (i) => i.deleted && (!i.deletedRoot || !trashedIds.has(i.deletedRoot)),
  );
  return entries.sort((a, b) => {
    const da = a.deletedAt || Math.floor(Date.parse(a.updated) / 1000) || 0;
    const db = b.deletedAt || Math.floor(Date.parse(b.updated) / 1000) || 0;
    if (db !== da) return db - da;
    return a.id.localeCompare(b.id);
  });
}

interface ConfirmModalProps {
  confirm: ConfirmState | null;
  items: TrashItem[];
  noAskChecked: boolean;
  onToggleNoAsk: (checked: boolean) => void;
  onCancel: () => void;
  onConfirm: (confirm: ConfirmState) => void;
}

export function ConfirmModal({
  confirm,
  items,
  noAskChecked,
  onToggleNoAsk,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  useEffect(() => {
    if (!confirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      } else if (e.key === "Enter") {
        e.preventDefault();
        onConfirm(confirm);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirm, onCancel, onConfirm]);

  if (!confirm) return null;

  const findTitle = (id: string) => {
    const found = items.find((x) => x.id === id);
    return displayItemTitle(found);
  };

  let title = "";
  let body = "";
  let actionLabel = "";
  let danger = false;

  switch (confirm.kind) {
    case "delete": {
      title =
        confirm.ids.length === 1
          ? `是否删除： ${findTitle(confirm.ids[0])}？`
          : `是否删除所选的 ${confirm.ids.length} 项？`;
      body = "删除的内容将进入回收站，30 天后自动彻底删除";
      actionLabel = "删除";
      danger = true;
      break;
    }
    case "restore": {
      title = `是否恢复： ${findTitle(confirm.id)}？`;
      body = "确定将此内容从回收站中恢复？";
      actionLabel = "恢复";
      danger = false;
      break;
    }
    case "purge": {
      title = `是否彻底删除： ${findTitle(confirm.id)}？`;
      body = "彻底删除后将无法恢复，请谨慎操作";
      actionLabel = "彻底删除";
      danger = true;
      break;
    }
    case "empty_trash": {
      title = "是否清空回收站？";
      body = "回收站中的所有内容将被彻底删除，无法恢复";
      actionLabel = "清空回收站";
      danger = true;
      break;
    }
    case "refs": {
      if (confirm.show) {
        title = "开启页面底部引用列表";
        body = "将在页面底部显示此文档的引用关系列表。";
        actionLabel = "确定";
      } else {
        title = "隐藏页面底部引用列表";
        body = "可通过页面顶部「...」菜单重新开启。";
        actionLabel = "隐藏";
      }
      danger = false;
      break;
    }
    case "import": {
      title = "是否导入？";
      body = `将文件导入到「${confirm.label}」。`;
      actionLabel = "导入";
      break;
    }
  }

  return (
    <div id="confirm-backdrop" className="qm-confirm-backdrop" onClick={onCancel}>
      <div
        id="confirm-modal"
        className="qm-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qm-confirm-header">
          <AlertCircle size={20} className="qm-confirm-warn-icon" />
          <div className="qm-confirm-title">{title}</div>
          <button
            id="confirm-close"
            type="button"
            className="qm-confirm-close"
            aria-label="关闭"
            onClick={onCancel}
          >
            <X size={16} />
          </button>
        </div>

        <div className="qm-confirm-body">{body}</div>

        <div className="qm-confirm-footer">
          <div className="qm-confirm-footer-left">
            {confirm.kind === "refs" && !confirm.show && (
              <button
                id="confirm-no-ask"
                type="button"
                className="qm-confirm-no-ask"
                onClick={() => onToggleNoAsk(!noAskChecked)}
              >
                <span className={`qm-confirm-checkbox ${noAskChecked ? "is-checked" : ""}`}>
                  {noAskChecked && <Check size={10} strokeWidth={3} />}
                </span>
                <span>不再提示</span>
              </button>
            )}
          </div>
          <div className="qm-confirm-footer-actions">
            <button
              id="confirm-cancel"
              type="button"
              className="qm-confirm-btn qm-confirm-btn-cancel"
              onClick={onCancel}
            >
              取消
            </button>
            <button
              id="confirm-ok"
              type="button"
              className={`qm-confirm-btn ${danger ? "qm-confirm-btn-danger" : "qm-confirm-btn-primary"}`}
              onClick={() => onConfirm(confirm)}
            >
              {actionLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface TrashViewProps {
  items: TrashItem[];
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onOpenSearch: () => void;
  onRequestRestore: (id: string) => void;
  onDirectRestore?: (id: string) => void;
  onRequestPurge: (id: string) => void;
  onRequestEmptyTrash: () => void;
}

export function TrashView({
  items,
  sidebarCollapsed,
  onExpandSidebar,
  onOpenSearch,
  onRequestRestore,
  onDirectRestore,
  onRequestPurge,
  onRequestEmptyTrash,
}: TrashViewProps) {
  const [menuState, setMenuState] = useState<{ id: string; x: number; y: number } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const entries = getTopLevelTrashEntries(items);
  const empty = entries.length === 0;

  useEffect(() => {
    if (!menuState) return;
    const close = () => setMenuState(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menuState]);

  const openMenuAt = (id: string, x: number, y: number) => {
    const clampedX = Math.max(8, Math.min(x, window.innerWidth - 172));
    const clampedY = Math.max(8, Math.min(y, window.innerHeight - 96));
    setMenuState({ id, x: clampedX, y: clampedY });
  };

  return (
    <section className="qm-trash-view" aria-label="回收站">
      {/* 48px Header */}
      <header className="qm-trash-header">
        <WorkbenchButton />
        {sidebarCollapsed && (
          <button
            id="expand-sidebar"
            type="button"
            className="qm-trash-icon-btn"
            title="展开边栏"
            onClick={onExpandSidebar}
          >
            <PanelLeft size={16} />
          </button>
        )}
        <div className="qm-trash-header-title">回收站</div>
        {!empty && (
          <button
            id="empty-trash"
            type="button"
            className="qm-trash-empty-btn"
            onClick={onRequestEmptyTrash}
          >
            <Trash2 size={14} />
            <span>清空回收站</span>
          </button>
        )}
        <button
          id="trash-search"
          type="button"
          className="qm-trash-icon-btn"
          title="搜索"
          onClick={onOpenSearch}
        >
          <Search size={16} />
        </button>
      </header>

      {empty ? (
        <div className="qm-trash-empty-state">
          <img
            src="/illus/empty-trash.svg"
            alt=""
            width={120}
            height={120}
            className="qm-trash-empty-illus"
          />
          <div className="qm-trash-empty-text">回收站暂无内容</div>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0,0,0,0)" }}>
            回收站是空的
          </span>
        </div>
      ) : (
        <div id="trash-table" className="qm-trash-table-wrap">
          <div className="qm-trash-table-head">
            <div className="qm-trash-col-title">标题</div>
            <div className="qm-trash-col-loc">位置</div>
            <div className="qm-trash-col-time">剩余时间</div>
            <div className="qm-trash-col-act" />
          </div>

          <div id="trash-scroll" className="qm-trash-scroll">
            {entries.map((entry) => {
              const title = displayItemTitle(entry);
              const location = getTrashLocation(entry, items);
              const deletedSec =
                entry.deletedAt || Math.floor(Date.parse(entry.updated) / 1000) || Math.floor(Date.now() / 1000);
              const remaining = formatRemainingTime(deletedSec);
              const isMenuOpen = menuState?.id === entry.id;
              const isHovered = hoveredId === entry.id;

              return (
                <div
                  key={entry.id}
                  id={`trash-${entry.id}`}
                  className={`qm-trash-row ${isHovered || isMenuOpen ? "is-hovered" : ""}`}
                  onMouseEnter={() => setHoveredId(entry.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === entry.id ? null : prev))}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openMenuAt(entry.id, e.clientX, e.clientY);
                  }}
                >
                  <div className="qm-trash-cell-title">
                    {entry.icon ? (
                      <span className="qm-trash-entry-emoji">{entry.icon}</span>
                    ) : entry.kind === "folder" ? (
                      <FolderIcon size={16} className="qm-trash-entry-icon" />
                    ) : (
                      <FileText size={16} className="qm-trash-entry-icon" />
                    )}
                    <span className="qm-trash-entry-name">{title}</span>
                  </div>
                  <div className="qm-trash-cell-loc">{location}</div>
                  <div className="qm-trash-cell-time">{remaining}</div>
                  <div className="qm-trash-cell-act">
                    <button
                      type="button"
                      className="qm-trash-more-btn"
                      aria-label={`恢复 ${title}`}
                      title="恢复"
                      style={{ opacity: isHovered || isMenuOpen ? 1 : 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onDirectRestore) {
                          onDirectRestore(entry.id);
                        } else {
                          onRequestRestore(entry.id);
                        }
                      }}
                    >
                      <RotateCcw size={14} />
                    </button>
                    <button
                      id={`trash-more-${entry.id}`}
                      type="button"
                      className="qm-trash-more-btn"
                      aria-label="更多操作"
                      style={{ opacity: isHovered || isMenuOpen ? 1 : 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        openMenuAt(entry.id, rect.left, rect.bottom + 4);
                      }}
                    >
                      <MoreHorizontal size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {menuState && (
        <div
          id="trash-menu"
          className="qm-trash-menu"
          style={{ left: menuState.x, top: menuState.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            id="tm-restore"
            type="button"
            className="qm-trash-menu-item"
            onClick={() => {
              const id = menuState.id;
              setMenuState(null);
              onRequestRestore(id);
            }}
          >
            <RotateCcw size={16} />
            <span>恢复</span>
          </button>
          <button
            id="tm-purge"
            type="button"
            className="qm-trash-menu-item is-danger"
            onClick={() => {
              const id = menuState.id;
              setMenuState(null);
              onRequestPurge(id);
            }}
          >
            <Trash2 size={16} />
            <span>彻底删除</span>
          </button>
        </div>
      )}
    </section>
  );
}

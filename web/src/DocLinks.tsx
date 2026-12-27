import React, { useEffect, useMemo, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { ChevronDown, ChevronRight, FileText, Folder as FolderIcon, X } from "lucide-react";
import { displayItemTitle } from "./TrashView";
import {feishuReference, type DocumentReference} from "./DocumentRichText";
import "./docLinks.css";

export interface DocLinkItemMeta {
  id: string;
  kind: "note" | "folder";
  parent: string;
  title: string;
  icon?: string;
  deleted: boolean;
  updated: string;
  content?: unknown;
}

export interface DocLinkSegment {
  text: string;
  docId?: string;
}

type OutgoingRef = { id: string; item?: DocLinkItemMeta; external?: DocumentReference };

export interface ExtractedDocLink {
  external?: DocumentReference;
  target: string;
  blockIndex: number;
  segments: DocLinkSegment[];
}

export interface BacklinkGroup {
  docId: string;
  kind: "note" | "folder";
  title: string;
  icon?: string;
  updated: string;
  lines: Array<{ blockIndex: number; segments: DocLinkSegment[] }>;
}

const INIT_RENDER = 10;

// Shared live registry so inline docLink Tiptap NodeViews always render live titles/icons
let liveItemsMap = new Map<string, DocLinkItemMeta>();
let navigateDocCallback: ((docId: string, blockIndex?: number) => void) | null = null;
const listeners = new Set<() => void>();

export function updateDocLinksRegistry(
  items: DocLinkItemMeta[],
  onNavigate?: (docId: string, blockIndex?: number) => void,
) {
  const next = new Map<string, DocLinkItemMeta>();
  for (const item of items) {
    if (!item.deleted) {
      next.set(item.id, item);
    }
  }
  liveItemsMap = next;
  if (onNavigate) {
    navigateDocCallback = onNavigate;
  }
  for (const fn of listeners) {
    fn();
  }
}

/** Resolve the saved labels when a read-only snapshot is opened. */
export function resolveSnapshotLinks(root: DocumentFragment) {
  for (const cite of root.querySelectorAll<HTMLElement>('cite[data-doc-id]')) {
    const item = liveItemsMap.get(cite.dataset.docId || "");
    if (!item || item.deleted) {
      cite.textContent = "此文档已被删除";
      cite.classList.add("is-dead");
      continue;
    }
    const link = document.createElement("a");
    link.href = "/writing/" + (item.kind === "folder" ? "folders/" : "articles/") + encodeURIComponent(item.id);
    link.textContent = (item.icon ? item.icon + " " : "") + displayItemTitle(item);
    link.className = "writing-preview-link";
    cite.replaceWith(link);
  }
}

function useLiveDocItem(docId: string): DocLinkItemMeta | undefined {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return liveItemsMap.get(docId);
}

function DocLinkNodeView({ node }: NodeViewProps) {
  const docId = String(node.attrs.docId || "");
  const fallbackTitle = String(node.attrs.title || "未命名文档");
  const target = useLiveDocItem(docId);
  const alive = Boolean(target && !target.deleted);
  const label = alive ? displayItemTitle(target) : "此文档已被删除";

  return (
    <NodeViewWrapper
      as="span"
      className={`qm-inline-doc-link ${alive ? "is-alive" : "is-dead"}`}
      data-doc-id={docId}
      title={alive ? label : `原文档：${fallbackTitle}（已删除）`}
      onClick={(e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (alive && navigateDocCallback) {
          navigateDocCallback(docId);
        }
      }}
    >
      {alive && target?.icon ? (
        <span className="qm-inline-doc-emoji">{target.icon}</span>
      ) : alive && target?.kind === "folder" ? (
        <FolderIcon size={14} className="qm-inline-doc-icon" />
      ) : (
        <FileText size={14} className="qm-inline-doc-icon" />
      )}
      <span className="qm-inline-doc-title">{label}</span>
    </NodeViewWrapper>
  );
}

export const DocLinkNode = Node.create({
  name: "docLink",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      docId: {
        default: "",
        parseHTML: (el) =>
          el.getAttribute("data-doc-id") || el.getAttribute("doc-id") || el.getAttribute("href") || "",
        renderHTML: (attrs) => ({
          "data-doc-id": attrs.docId || "",
          "doc-id": attrs.docId || "",
        }),
      },
      title: {
        default: "未命名文档",
        parseHTML: (el) => el.getAttribute("data-title") || el.textContent || "未命名文档",
        renderHTML: (attrs) => ({
          "data-title": attrs.title || "未命名文档",
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'cite[type="doc"]' },
      { tag: 'cite[data-type="doc-link"]' },
      { tag: 'span[data-type="doc-link"]' },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const title = String(node.attrs.title || "未命名文档");
    return [
      "cite",
      mergeAttributes(HTMLAttributes, {
        type: "doc",
        "data-type": "doc-link",
        "file-type": "docx",
      }),
      title,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DocLinkNodeView);
  },
});

/**
 * Extracts `@文档` mentions from a Tiptap JSON document in block order,
 * mirroring `Document::doc_links()` in `quiet-md/crates/core/src/model.rs`.
 */
export function extractDocLinksFromContent(content: unknown, external = false): ExtractedDocLink[] {
  if (!content || typeof content !== "object") return [];
  const out: ExtractedDocLink[] = [];
  let blockOrd = 0;

  function collectInlineSegments(nodes: unknown[]): DocLinkSegment[] {
    const segs: DocLinkSegment[] = [];
    for (const raw of nodes) {
      if (!raw || typeof raw !== "object") continue;
      const n = raw as Record<string, unknown>;
      if (n.type === "docLink") {
        const attrs = (n.attrs as Record<string, unknown>) || {};
        const docId = String(attrs.docId || "");
        const title = String(attrs.title || "未命名文档");
        if (docId) {
          segs.push({ text: title, docId });
        }
      } else if (n.type === "text") {
        const t = String(n.text || "").replace(/\n/g, " ");
        if (!t) continue;
        const last = segs[segs.length - 1];
        if (last && !last.docId) {
          last.text += t;
        } else {
          segs.push({ text: t });
        }
      } else if (n.type === "inlineMath") {
        const attrs = (n.attrs as Record<string, unknown>) || {};
        const src = String(attrs.latex || "");
        if (src) {
          const last = segs[segs.length - 1];
          if (last && !last.docId) last.text += src;
          else segs.push({ text: src });
        }
      }
    }
    return segs;
  }

  function walkBlock(node: unknown) {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    const type = String(n.type || "");
    const children = Array.isArray(n.content) ? n.content : [];

    const hasInlineChildren = children.some(
      (c) => c && typeof c === "object" && ((c as Record<string, unknown>).type === "text" || (c as Record<string, unknown>).type === "docLink"),
    );

    if (type !== "doc" && hasInlineChildren) {
      const here = blockOrd++;
      let segments: DocLinkSegment[] | null = null;
      for (const [index,child] of children.entries()) {
        if (!child || typeof child !== "object") continue;
        const c = child as Record<string, unknown>;
        if (external && c.type === "text" && Array.isArray(c.marks) &&
            (n.attrs as {documentRole?: string})?.documentRole !== "board") {
          const mark = c.marks.find(m => m?.type === "link");
          const ref = feishuReference(mark?.attrs?.href, String(c.text || ""));
          if (ref) {
            const previous = out.at(-1);
            const before = children[index-1] as {marks?: Array<{type?: string;attrs?: {href?: string}}>} | undefined;
            if (previous?.blockIndex === here && previous.external?.href === ref.href &&
                before?.marks?.some(m => m.type === "link" && m.attrs?.href === mark.attrs.href)) {
              previous.external.label += String(c.text || "");
            } else {
              out.push({target:ref.id,external:ref,blockIndex:here,segments:[]});
            }
          }
        }
        if (c.type === "docLink") {
          const attrs = (c.attrs as Record<string, unknown>) || {};
          const target = String(attrs.docId || "");
          if (!target) continue;
          if (out.some((d) => d.blockIndex === here && d.target === target)) {
            continue;
          }
          if (!segments) {
            segments = collectInlineSegments(children);
          }
          out.push({ target, blockIndex: here, segments });
        }
      }
      return;
    }

    if (type !== "doc" && type !== "tableRow" && type !== "tableCell" && type !== "tableHeader") {
      blockOrd++;
    }

    for (const child of children) {
      walkBlock(child);
    }
  }

  walkBlock(content);
  return out;
}

export function computeDocRelations(
  currentDocId: string,
  currentContent: unknown,
  allItems: DocLinkItemMeta[],
): {
  backlinks: BacklinkGroup[];
  outgoingRefs: OutgoingRef[];
} {
  const liveById = new Map<string, DocLinkItemMeta>();
  for (const item of allItems) {
    if (!item.deleted) {
      liveById.set(item.id, item);
    }
  }

  // Outgoing references from current document (unique target IDs in order of appearance)
  const ownLinks = extractDocLinksFromContent(currentContent, true);
  const seenTargets = new Set<string>();
  const outgoingRefs: OutgoingRef[] = [];
  for (const link of ownLinks) {
    if (!seenTargets.has(link.target)) {
      seenTargets.add(link.target);
      outgoingRefs.push(link.external ? { id: link.target, external:link.external } : { id: link.target, item: liveById.get(link.target) });
    }
  }

  // Incoming backlinks from other live documents
  const backlinks: BacklinkGroup[] = [];
  for (const other of allItems) {
    if (other.deleted || other.id === currentDocId || other.kind !== "note") continue;
    const links = extractDocLinksFromContent(other.content);
    const matchingLines = links
      .filter((l) => l.target === currentDocId)
      .map((l) => ({ blockIndex: l.blockIndex, segments: l.segments }));
    if (matchingLines.length > 0) {
      backlinks.push({
        docId: other.id,
        kind: other.kind,
        title: displayItemTitle(other),
        icon: other.icon,
        updated: other.updated,
        lines: matchingLines,
      });
    }
  }

  backlinks.sort((a, b) => (b.updated > a.updated ? 1 : b.updated < a.updated ? -1 : a.docId.localeCompare(b.docId)));

  return { backlinks, outgoingRefs };
}

function formatModifiedDay(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "刚刚";
  const d = new Date(ms);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return sameYear ? `${m}月${day}日` : `${d.getFullYear()}年${m}月${day}日`;
}

function renderHighlightedTitle(title: string, query: string) {
  const q = query.trim();
  if (!q) return title;
  const idx = title.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return title;
  const before = title.slice(0, idx);
  const match = title.slice(idx, idx + q.length);
  const after = title.slice(idx + q.length);
  return (
    <>
      {before}
      <span className="qm-mention-highlight">{match}</span>
      {after}
    </>
  );
}

export interface MentionBoxState {
  x: number;
  y: number;
  query: string;
  triggerPos: number;
}

interface MentionPopupProps {
  state: MentionBoxState | null;
  currentDocId: string;
  items: DocLinkItemMeta[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  onPickItem: (item: DocLinkItemMeta) => void;
}

export function getMentionCandidates(
  items: DocLinkItemMeta[],
  currentDocId: string,
  query: string,
): DocLinkItemMeta[] {
  const q = query.trim().toLowerCase();
  const pool = items.filter((item) => !item.deleted && item.id !== currentDocId);
  const filtered = q
    ? pool.filter((item) => displayItemTitle(item).toLowerCase().includes(q))
    : pool;
  return filtered.sort((a, b) => (b.updated > a.updated ? 1 : b.updated < a.updated ? -1 : a.id.localeCompare(b.id)));
}

export function MentionPopup({
  state,
  currentDocId,
  items,
  selectedIndex,
  onSelectIndex,
  onPickItem,
}: MentionPopupProps) {
  const candidates = useMemo(
    () => (state ? getMentionCandidates(items, currentDocId, state.query) : []),
    [state, items, currentDocId],
  );

  if (!state) return null;

  const left = Math.max(8, Math.min(state.x, window.innerWidth - 296));
  const top = Math.max(8, Math.min(state.y, window.innerHeight - 400));
  const clampedIdx = Math.max(0, Math.min(selectedIndex, Math.max(0, candidates.length - 1)));

  return (
    <div id="mention-box" className="qm-mention-box" style={{ left, top }} onMouseDown={(e) => e.preventDefault()}>
      {candidates.length === 0 ? (
        <div className="qm-mention-empty">无匹配结果</div>
      ) : (
        <>
          <div className="qm-mention-header">{state.query.trim() ? "文档" : "最近"}</div>
          <div id="mention-list" className="qm-mention-list">
            {candidates.map((item, idx) => {
              const title = displayItemTitle(item);
              const isSelected = idx === clampedIdx;
              return (
                <div
                  key={item.id}
                  id={`mention-${idx}`}
                  className={`qm-mention-row ${isSelected ? "is-selected" : ""}`}
                  onMouseEnter={() => onSelectIndex(idx)}
                  onClick={() => onPickItem(item)}
                >
                  <div className="qm-mention-row-icon">
                    {item.icon ? (
                      <span className="qm-mention-emoji">{item.icon}</span>
                    ) : item.kind === "folder" ? (
                      <FolderIcon size={20} />
                    ) : (
                      <FileText size={20} />
                    )}
                  </div>
                  <div className="qm-mention-row-main">
                    <div className="qm-mention-row-title">{renderHighlightedTitle(title, state.query)}</div>
                    <div className="qm-mention-row-sub">最近修改：{formatModifiedDay(item.updated)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

interface DocumentReferencesBoxProps {
  currentDocId: string;
  currentContent: unknown;
  refsHidden?: boolean;
  items: DocLinkItemMeta[];
  onNavigateDoc: (docId: string) => void;
  onRequestHideRefs: () => void;
}

export function DocumentReferencesBox({
  currentDocId,
  currentContent,
  refsHidden,
  items,
  onNavigateDoc,
  onRequestHideRefs,
}: DocumentReferencesBoxProps) {
  const [tab, setTab] = useState<"backlinks" | "refs">("backlinks");
  const [shown, setShown] = useState(INIT_RENDER);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const { backlinks, outgoingRefs } = useMemo(
    () => computeDocRelations(currentDocId, currentContent, items),
    [currentDocId, currentContent, items],
  );

  useEffect(() => {
    if (backlinks.length === 0 && outgoingRefs.length > 0) {
      setTab("refs");
    } else if (backlinks.length > 0 && outgoingRefs.length === 0) {
      setTab("backlinks");
    }
  }, [currentDocId, backlinks.length, outgoingRefs.length]);

  if (refsHidden || (backlinks.length === 0 && outgoingRefs.length === 0)) {
    return null;
  }

  const liveById = new Map<string, DocLinkItemMeta>();
  for (const item of items) {
    if (!item.deleted) liveById.set(item.id, item);
  }

  const totalInTab = tab === "backlinks" ? backlinks.length : outgoingRefs.length;

  return (
    <section id="refs" className="qm-refs-box" aria-label="文档引用关系">
      <div className="qm-refs-header">
        <div className="qm-refs-tabs">
          <button
            id="refs-tab-back"
            type="button"
            className={`qm-refs-tab ${tab === "backlinks" ? "is-active" : ""}`}
            onClick={() => {
              setTab("backlinks");
              setShown(INIT_RENDER);
            }}
          >
            <span>反向引用 ({backlinks.length})</span>
            {tab === "backlinks" && <span className="qm-refs-tab-bar" />}
          </button>
          <button
            id="refs-tab-out"
            type="button"
            className={`qm-refs-tab ${tab === "refs" ? "is-active" : ""}`}
            onClick={() => {
              setTab("refs");
              setShown(INIT_RENDER);
            }}
          >
            <span>本文引用 ({outgoingRefs.length})</span>
            {tab === "refs" && <span className="qm-refs-tab-bar" />}
          </button>
        </div>

        <button
          id="refs-hide"
          type="button"
          className="qm-refs-hide-btn"
          title="隐藏引用列表"
          aria-label="隐藏引用列表"
          onClick={onRequestHideRefs}
        >
          <X size={16} />
        </button>
      </div>

      <div className="qm-refs-body">
        {tab === "backlinks" ? (
          backlinks.length === 0 ? (
            <div className="qm-refs-empty">暂无其他文档引用本文档</div>
          ) : (
            backlinks.slice(0, shown).map((group, i) => {
              const isCollapsed = collapsed.has(group.docId);
              return (
                <div key={group.docId} className="qm-bl-group">
                  <div className="qm-bl-group-head">
                    <button
                      id={`bl-fold-${i}`}
                      type="button"
                      className="qm-bl-fold-btn"
                      onClick={() => {
                        setCollapsed((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.docId)) next.delete(group.docId);
                          else next.add(group.docId);
                          return next;
                        });
                      }}
                    >
                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </button>
                    <button
                      id={`bl-doc-${i}`}
                      type="button"
                      className="qm-bl-doc-btn"
                      onClick={() => onNavigateDoc(group.docId)}
                    >
                      {group.icon ? (
                        <span className="qm-bl-doc-emoji">{group.icon}</span>
                      ) : group.kind === "folder" ? (
                        <FolderIcon size={16} className="qm-bl-doc-icon" />
                      ) : (
                        <FileText size={16} className="qm-bl-doc-icon" />
                      )}
                      <span className="qm-bl-doc-title">{group.title}</span>
                    </button>
                  </div>

                  {!isCollapsed && (
                    <div className="qm-bl-lines">
                      {group.lines.map((line, j) => (
                        <button
                          key={`${group.docId}-${line.blockIndex}-${j}`}
                          id={`bl-line-${i}-${j}`}
                          type="button"
                          className="qm-bl-line"
                          onClick={() => onNavigateDoc(group.docId)}
                        >
                          {line.segments.map((seg, k) => {
                            if (!seg.docId) {
                              return <span key={k}>{seg.text}</span>;
                            }
                            if (seg.docId === currentDocId) {
                              const me = liveById.get(currentDocId);
                              return (
                                <strong key={k} className="qm-bl-seg-self">
                                  {displayItemTitle(me)}
                                </strong>
                              );
                            }
                            const target = liveById.get(seg.docId);
                            if (target) {
                              return (
                                <span key={k} className="qm-bl-seg-link">
                                  {displayItemTitle(target)}
                                </span>
                              );
                            }
                            return (
                              <span key={k} className="qm-bl-seg-dead">
                                此文档已被删除
                              </span>
                            );
                          })}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )
        ) : outgoingRefs.length === 0 ? (
          <div className="qm-refs-empty">暂未引用其他文档</div>
        ) : (
          outgoingRefs.slice(0, shown).map((ref, i) => {
            if (ref.external) return (
              <div key={ref.id} className="qm-ref-out-row">
                <a className="qm-ref-out-btn is-alive" href={ref.external.href} target="_blank" rel="noopener noreferrer" title={ref.external.label}>
                  <FileText size={16} className="qm-bl-doc-icon" />
                  <span className="qm-ref-out-title">{ref.external.label}</span>
                </a>
              </div>
            );
            const alive = Boolean(ref.item && !ref.item.deleted);
            const label = alive ? displayItemTitle(ref.item) : "此文档已被删除";
            return (
              <div key={ref.id} className="qm-ref-out-row">
                <button
                  id={`ref-out-${i}`}
                  type="button"
                  className={`qm-ref-out-btn ${alive ? "is-alive" : "is-dead"}`}
                  disabled={!alive}
                  onClick={() => {
                    if (alive) onNavigateDoc(ref.id);
                  }}
                >
                  {alive && ref.item?.icon ? (
                    <span className="qm-bl-doc-emoji">{ref.item.icon}</span>
                  ) : alive && ref.item?.kind === "folder" ? (
                    <FolderIcon size={16} className="qm-bl-doc-icon" />
                  ) : (
                    <FileText size={16} className="qm-bl-doc-icon" />
                  )}
                  <span className="qm-ref-out-title">{label}</span>
                </button>
              </div>
            );
          })
        )}

        {totalInTab > shown && (
          <button
            id="refs-more"
            type="button"
            className="qm-refs-more-btn"
            onClick={() => setShown((s) => s + INIT_RENDER)}
          >
            查看更多
          </button>
        )}
      </div>
    </section>
  );
}

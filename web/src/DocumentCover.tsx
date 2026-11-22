import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Image as ImageIcon, Move, Shuffle, SmilePlus, Trash2, Upload } from "lucide-react";
import "./documentCover.css";

export interface CoverData {
  src: string;
  x: number;
  y: number;
}

export const COVER_GALLERY: Array<{ series: string; files: string[] }> = [
  {
    series: "渐变",
    files: [
      "gradient-1.jpg",
      "gradient-2.jpg",
      "gradient-3.jpg",
      "gradient-4.jpg",
      "gradient-5.jpg",
      "gradient-6.jpg",
      "gradient-7.jpg",
      "gradient-8.jpg",
    ],
  },
  {
    series: "极光",
    files: [
      "aurora-1.jpg",
      "aurora-2.jpg",
      "aurora-3.jpg",
      "aurora-4.jpg",
      "aurora-5.jpg",
      "aurora-6.jpg",
    ],
  },
  {
    series: "山峦",
    files: [
      "landscape-1.jpg",
      "landscape-2.jpg",
      "landscape-3.jpg",
      "landscape-4.jpg",
      "landscape-5.jpg",
      "landscape-6.jpg",
    ],
  },
  {
    series: "几何",
    files: [
      "geometry-1.jpg",
      "geometry-2.jpg",
      "geometry-3.jpg",
      "geometry-4.jpg",
      "geometry-5.jpg",
      "geometry-6.jpg",
    ],
  },
];

export const ALL_GALLERY_COVERS: string[] = COVER_GALLERY.flatMap((g) =>
  g.files.map((f) => `/covers/${f}`),
);

/**
 * 1:1 port of `geometry`, `ratio`, and `clamp_margin` from `quiet-md/src/editor/cover.rs`.
 */
export function computeCoverGeometry(
  boxW: number,
  boxH: number,
  naturalW: number,
  naturalH: number,
  rx: number,
  ry: number,
): { renderedW: number; renderedH: number; marginL: number; marginT: number } {
  const safeBoxW = Math.max(1, boxW);
  const safeBoxH = Math.max(1, boxH);
  const safeNatW = Math.max(1, naturalW);
  const safeNatH = Math.max(1, naturalH);
  const scale = Math.max(safeBoxW / safeNatW, safeBoxH / safeNatH);
  const renderedW = safeNatW * scale;
  const renderedH = safeNatH * scale;
  const marginL = clampCoverMargin((safeBoxW - renderedW) * 0.5 - rx * renderedW, safeBoxW - renderedW);
  const marginT = clampCoverMargin((safeBoxH - renderedH) * 0.5 - ry * renderedH, safeBoxH - renderedH);
  return { renderedW, renderedH, marginL, marginT };
}

export function clampCoverMargin(margin: number, minMargin: number): number {
  const lo = Math.min(0, minMargin);
  return Math.max(lo, Math.min(0, margin));
}

export function computeCoverRatio(
  boxW: number,
  boxH: number,
  renderedW: number,
  renderedH: number,
  marginL: number,
  marginT: number,
): { x: number; y: number } {
  const rx = renderedW > boxW ? ((boxW - renderedW) * 0.5 - marginL) / renderedW : 0;
  const ry = renderedH > boxH ? ((boxH - renderedH) * 0.5 - marginT) / renderedH : 0;
  return {
    x: Math.max(-0.5, Math.min(0.5, rx)),
    y: Math.max(-0.5, Math.min(0.5, ry)),
  };
}

export function pickRandomGalleryCover(currentSrc?: string): string {
  const pool = ALL_GALLERY_COVERS.filter((s) => s !== currentSrc);
  if (pool.length === 0) return "/covers/gradient-1.jpg";
  return pool[Math.floor(Math.random() * pool.length)];
}

export function coverObjectPosition(x = 0, y = 0): string {
  const percent = (offset: number) => Math.max(0, Math.min(100, (0.5 + offset) * 100));
  return `${percent(x)}% ${percent(y)}%`;
}

interface DocumentCoverProps {
  cover?: CoverData | null;
  reading?: boolean;
  onChangeCover: (cover: CoverData | null) => void;
  onUploadCoverFile: (file: File) => Promise<string | null>;
}

export function DocumentCover({
  cover,
  reading,
  onChangeCover,
  onUploadCoverFile,
}: DocumentCoverProps) {
  const [popup, setPopup] = useState<"menu" | "gallery" | null>(null);
  const [panelTab, setPanelTab] = useState<"gallery" | "upload">("gallery");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [repositioning, setRepositioning] = useState(false);
  const [draftOffset, setDraftOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    startX: number;
    startY: number;
    overflowX: number;
    overflowY: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const coverBoxRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const focusCoverControl = useRef(false);

  const closePopup = (restoreFocus = false) => {
    setPopup(null);
    if (restoreFocus) editButtonRef.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const panel = popupRef.current;
    const trigger = editButtonRef.current;
    if (!popup || !panel || !trigger) return;

    const position = () => {
      const anchor = trigger.getBoundingClientRect();
      const gap = 8;
      const edge = 12;
      const below = window.innerHeight - anchor.bottom - gap - edge;
      const above = anchor.top - gap - edge;
      panel.style.maxHeight = "";
      const openAbove = below < panel.scrollHeight && above > below;
      panel.style.right = `${Math.max(edge, Math.min(window.innerWidth - anchor.right, window.innerWidth - panel.offsetWidth - edge))}px`;
      panel.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
      panel.style.top = openAbove ? "" : `${anchor.bottom + gap}px`;
      panel.style.bottom = openAbove ? `${window.innerHeight - anchor.top + gap}px` : "";
    };
    position();
    panel.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panel.contains(target) && !trigger.contains(target)) closePopup();
    };
    const scroll = trigger.closest(".document-scroll");
    const onScroll = () => {
      if (!scroll) return;
      const { top, bottom } = trigger.getBoundingClientRect();
      const viewport = scroll.getBoundingClientRect();
      if (top < viewport.top || bottom > viewport.bottom) closePopup();
      else position();
    };
    const observer = new ResizeObserver(position);
    if (coverBoxRef.current) observer.observe(coverBoxRef.current);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", position);
    scroll?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", position);
      scroll?.removeEventListener("scroll", onScroll);
    };
  }, [popup]);

  useLayoutEffect(() => {
    if (!focusCoverControl.current) return;
    (repositioning ? coverBoxRef.current : editButtonRef.current)?.focus({ preventScroll: true });
    focusCoverControl.current = false;
  }, [repositioning]);

  if (!cover?.src) return null;

  const finishRepositioning = () => {
    dragStartRef.current = null;
    focusCoverControl.current = true;
    setRepositioning(false);
  };
  const clampOffset = (offset: number) => Number(Math.max(-0.5, Math.min(0.5, offset)).toFixed(4));
  const activeX = repositioning ? draftOffset.x : cover.x || 0;
  const activeY = repositioning ? draftOffset.y : cover.y || 0;

  return (
    <div
      ref={coverBoxRef}
      id="doc-cover"
      className={`qm-doc-cover ${repositioning ? "is-repositioning" : ""}`}
      tabIndex={repositioning ? 0 : undefined}
      role={repositioning ? "group" : undefined}
      aria-label={repositioning ? "调整封面位置" : undefined}
      aria-describedby={repositioning ? "cover-reposition-tip" : undefined}
      onKeyDown={(e) => {
        if (!repositioning) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          finishRepositioning();
        }
        if (e.target !== e.currentTarget || !e.key.startsWith("Arrow")) return;
        e.preventDefault();
        setDraftOffset(({ x, y }) => ({
          x: clampOffset(x + (e.key === "ArrowLeft" ? 0.05 : e.key === "ArrowRight" ? -0.05 : 0)),
          y: clampOffset(y + (e.key === "ArrowUp" ? 0.05 : e.key === "ArrowDown" ? -0.05 : 0)),
        }));
      }}
      onPointerDown={(e) => {
        if (!repositioning || !e.isPrimary || e.button !== 0 || (e.target as Element).closest("button")) return;
        const img = imageRef.current;
        if (!img?.naturalWidth || !img.naturalHeight) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        const { width, height } = e.currentTarget.getBoundingClientRect();
        const { renderedW, renderedH } = computeCoverGeometry(width, height, img.naturalWidth, img.naturalHeight, 0, 0);
        dragStartRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          startX: draftOffset.x,
          startY: draftOffset.y,
          overflowX: Math.max(0, renderedW - width),
          overflowY: Math.max(0, renderedH - height),
        };
      }}
      onPointerMove={(e) => {
        const drag = dragStartRef.current;
        if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        setDraftOffset({
          x: drag.overflowX > 1 ? clampOffset(drag.startX - (e.clientX - drag.clientX) / drag.overflowX) : drag.startX,
          y: drag.overflowY > 1 ? clampOffset(drag.startY - (e.clientY - drag.clientY) / drag.overflowY) : drag.startY,
        });
      }}
      onLostPointerCapture={() => { dragStartRef.current = null; }}
    >
      <img
        ref={imageRef}
        src={cover.src}
        alt="文档封面"
        className="qm-doc-cover-img"
        draggable={false}
        style={{ objectPosition: coverObjectPosition(activeX, activeY) }}
      />

      {repositioning ? (
        <>
          <div className="qm-cover-reposition-bar">
            <button
              id="cover-reposition-cancel"
              type="button"
              className="qm-cover-rep-btn is-cancel"
              onClick={finishRepositioning}
            >
              取消
            </button>
            <button
              id="cover-reposition-save"
              type="button"
              className="qm-cover-rep-btn is-save"
              onClick={() => {
                finishRepositioning();
                onChangeCover({ src: cover.src, x: draftOffset.x, y: draftOffset.y });
              }}
            >
              确认
            </button>
          </div>
          <div id="cover-reposition-tip" className="qm-cover-reposition-tip">拖动图片或按方向键调整位置</div>
        </>
      ) : (
        !reading && (
          <div className="qm-cover-actions-wrap">
            <button
              id="edit-cover"
              type="button"
              ref={editButtonRef}
              className="qm-edit-cover-btn"
              aria-haspopup="dialog"
              aria-expanded={popup !== null}
              aria-controls={popup === "menu" ? "cover-menu" : popup === "gallery" ? "cover-panel" : undefined}
              onClick={() => setPopup((open) => open ? null : "menu")}
            >
              <ImageIcon size={14} />
              <span>编辑封面</span>
            </button>

            {popup && createPortal(
              <div
                key={popup}
                ref={popupRef}
                id={popup === "menu" ? "cover-menu" : "cover-panel"}
                className={popup === "menu" ? "qm-cover-menu" : "qm-cover-panel"}
                role="dialog"
                aria-label={popup === "menu" ? "编辑封面" : "选择封面图片"}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  e.stopPropagation();
                  closePopup(true);
                }}
              >
              {popup === "menu" ? (
                <>
                  <button
                    id="cm-choose"
                    type="button"
                    className="qm-cover-menu-item"
                    onClick={() => {
                      setPanelTab("gallery");
                      setUploadError("");
                      setPopup("gallery");
                    }}
                  >
                    <ImageIcon size={16} />
                    <span>选择图片</span>
                  </button>
                  <button
                    id="cm-reposition"
                    type="button"
                    className="qm-cover-menu-item"
                    disabled={uploading}
                    onClick={() => {
                      closePopup();
                      setDraftOffset({ x: cover.x || 0, y: cover.y || 0 });
                      focusCoverControl.current = true;
                      setRepositioning(true);
                    }}
                  >
                    <Move size={16} />
                    <span>调整图片位置</span>
                  </button>
                  <button
                    id="cm-remove"
                    type="button"
                    className="qm-cover-menu-item"
                    disabled={uploading}
                    onClick={() => {
                      closePopup();
                      onChangeCover(null);
                    }}
                  >
                    <Trash2 size={16} />
                    <span>移除封面</span>
                  </button>
                </>
              ) : (
                <>
                  <div className="qm-cp-header">
                    <div className="qm-cp-tabs">
                      <button
                        id="cp-tab-gallery"
                        type="button"
                        className="qm-cp-tab"
                        aria-pressed={panelTab === "gallery"}
                        onClick={() => setPanelTab("gallery")}
                      >
                        图库
                      </button>
                      <button
                        id="cp-tab-upload"
                        type="button"
                        className="qm-cp-tab"
                        aria-pressed={panelTab === "upload"}
                        onClick={() => setPanelTab("upload")}
                      >
                        本地上传
                      </button>
                    </div>
                    <div className="qm-cp-head-actions">
                      <button
                        id="cp-random"
                        type="button"
                        className="qm-cp-icon-btn"
                        title="随机"
                        aria-label="随机"
                        disabled={uploading}
                        onClick={() => {
                          const nextSrc = pickRandomGalleryCover(cover.src);
                          onChangeCover({ src: nextSrc, x: 0, y: 0 });
                        }}
                      >
                        <Shuffle size={15} />
                      </button>
                      <button
                        id="cp-remove"
                        type="button"
                        className="qm-cp-remove-btn"
                        disabled={uploading}
                        onClick={() => {
                          closePopup();
                          onChangeCover(null);
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>

                  {panelTab === "gallery" ? (
                    <div id="cp-gallery" className="qm-cp-gallery">
                      {COVER_GALLERY.map((group, sIdx) => (
                        <div key={group.series} className="qm-cp-series">
                          <div className="qm-cp-series-title">{group.series}</div>
                          <div className="qm-cp-grid">
                            {group.files.map((file, fIdx) => {
                              const fullSrc = `/covers/${file}`;
                              const thumbSrc = `/covers/thumb/${file}`;
                              const isSelected = cover.src === fullSrc;
                              return (
                                <button
                                  key={file}
                                  id={`cp-preset-${sIdx}-${fIdx}`}
                                  type="button"
                                  className="qm-cp-preset"
                                  aria-label={`${group.series} ${fIdx + 1}`}
                                  aria-pressed={isSelected}
                                  disabled={uploading}
                                  onClick={() => {
                                    if (!isSelected) onChangeCover({ src: fullSrc, x: 0, y: 0 });
                                  }}
                                >
                                  <img src={thumbSrc} alt="" loading="lazy" />
                                  {isSelected && <span className="qm-cp-preset-check"><Check size={13} /></span>}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="qm-cp-upload-wrap">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        style={{ display: "none" }}
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f || uploading) return;
                          setUploading(true);
                          setUploadError("");
                          try {
                            const url = await onUploadCoverFile(f);
                            if (!url) throw new Error("图片上传失败，请重试");
                            closePopup(popupRef.current?.contains(document.activeElement));
                            onChangeCover({ src: url, x: 0, y: 0 });
                          } catch (error) {
                            setUploadError(error instanceof Error ? error.message : "图片上传失败，请重试");
                          } finally {
                            setUploading(false);
                          }
                        }}
                      />
                      <button
                        id="cp-upload-area"
                        type="button"
                        className="qm-cp-upload-area"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={28} />
                        <span className="qm-cp-upload-title">{uploading ? "正在上传…" : "上传本地图片"}</span>
                        <span className="qm-cp-upload-sub">支持 JPG、PNG、WebP、GIF 等常见格式</span>
                      </button>
                      {uploadError && <p className="qm-cp-upload-error" role="alert">{uploadError}</p>}
                    </div>
                  )}
                </>
              )}
              </div>,
              document.body,
            )}
          </div>
        )
      )}
    </div>
  );
}

interface DocumentHeaderEntriesProps {
  hasIcon: boolean;
  hasCover: boolean;
  reading?: boolean;
  onAddIcon: (anchorEl: HTMLElement) => void;
  onAddCover: () => void;
}

export function DocumentHeaderEntries({
  hasIcon,
  hasCover,
  reading,
  onAddIcon,
  onAddCover,
}: DocumentHeaderEntriesProps) {
  if (reading || (hasIcon && hasCover)) return null;

  return (
    <div className="qm-header-entries">
      {!hasIcon && (
        <button
          id="add-icon"
          type="button"
          className="qm-header-entry-btn"
          onClick={(e) => onAddIcon(e.currentTarget)}
        >
          <SmilePlus size={14} />
          <span>添加图标</span>
        </button>
      )}
      {!hasCover && (
        <button
          id="add-cover"
          type="button"
          className="qm-header-entry-btn"
          onClick={onAddCover}
        >
          <ImageIcon size={14} />
          <span>添加封面</span>
        </button>
      )}
    </div>
  );
}

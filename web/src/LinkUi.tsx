import React, { useEffect, useRef, useState } from "react";
import { Copy, Edit3, Globe, MoreHorizontal, Unlink } from "lucide-react";
import { isLinkInput, normalizeLinkUrl } from "./linkRules";
import "./linkUi.css";

export interface LinkPanelState {
  x: number;
  y: number;
  text: string;
  url: string;
  onlyLink: boolean;
  from: number;
  to: number;
}

export interface LinkHoverState {
  x: number;
  y: number;
  text: string;
  url: string;
  from: number;
  to: number;
}

interface LinkPanelProps {
  state: LinkPanelState | null;
  onClose: () => void;
  onConfirm: (payload: { text: string; url: string; onlyLink: boolean; from: number; to: number }) => void;
}

export function LinkPanel({ state, onClose, onConfirm }: LinkPanelProps) {
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  const openKey = state ? `${state.from}:${state.to}:${state.url}:${state.text}` : "";
  const lastKey = useRef("");
  useEffect(() => {
    if (!state || lastKey.current === openKey) return;
    lastKey.current = openKey;
    setText(state.text);
    setUrl(state.url);
    const input = !state.onlyLink && (!state.text || state.text === state.url) ? textInputRef.current : urlInputRef.current;
    input?.focus();
    input?.select();
  }, [openKey, state]);

  if (!state) return null;

  const valid = isLinkInput(url);
  const left = Math.max(12, Math.min(state.x, window.innerWidth - 360));
  const top = Math.max(12, Math.min(state.y, window.innerHeight - 180));

  const submit = () => {
    if (!valid) return;
    const normalized = normalizeLinkUrl(url);
    const finalText = text.trim() || url.trim();
    onConfirm({
      text: finalText,
      url: normalized,
      onlyLink: state.onlyLink,
      from: state.from,
      to: state.to,
    });
  };

  return (
    <div className="qm-link-backdrop" onClick={onClose}>
      <div
        id="link-panel"
        className="qm-link-panel"
        style={{ left, top }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
      >
        {!state.onlyLink && (
          <div className="qm-link-row">
            <label className="qm-link-label" htmlFor="link-text">
              文本
            </label>
            <input
              ref={textInputRef}
              id="link-text"
              type="text"
              className="qm-link-input"
              placeholder="添加描述"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
        )}
        <div className="qm-link-row">
          <label className="qm-link-label" htmlFor="link-url">
            链接
          </label>
          <input
            ref={urlInputRef}
            id="link-url"
            type="text"
            className="qm-link-input"
            placeholder="粘贴或输入链接"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </div>
        <div className="qm-link-actions">
          <button
            id="link-confirm"
            type="button"
            className="qm-link-confirm-btn"
            disabled={!valid}
            onClick={submit}
          >
            确认
          </button>
        </div>
      </div>
    </div>
  );
}

interface LinkHoverCardProps {
  hover: LinkHoverState | null;
  readOnly?: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onEdit: (hover: LinkHoverState) => void;
  onRemove: (hover: LinkHoverState) => void;
  onCopyUrl: (url: string) => void;
}

export function LinkHoverCard({
  hover,
  readOnly = false,
  onMouseEnter,
  onMouseLeave,
  onEdit,
  onRemove,
  onCopyUrl,
}: LinkHoverCardProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    setMoreOpen(false);
  }, [hover?.url, hover?.from]);

  if (!hover) return null;

  const left = Math.max(8, Math.min(hover.x, window.innerWidth - 325));
  const top = Math.max(8, Math.min(hover.y, window.innerHeight - 96));

  return (
    <div
      id="link-card"
      className="qm-link-card"
      style={{ left, top }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={() => {
        setMoreOpen(false);
        onMouseLeave();
      }}
    >
      <Globe size={16} className="qm-lc-globe" />
      <a
        id="lc-open"
        href={hover.url}
        target="_blank"
        rel="noopener noreferrer"
        className="qm-lc-url"
        title={hover.url}
      >
        {hover.url}
      </a>
      {!readOnly && <><button
        id="lc-edit"
        type="button"
        className="qm-lc-btn"
        title="编辑链接"
        aria-label="编辑链接"
        onClick={() => onEdit(hover)}
      >
        <Edit3 size={15} />
      </button>
      <button
        id="lc-remove"
        type="button"
        className="qm-lc-btn"
        title="移除链接"
        aria-label="移除链接"
        onClick={() => onRemove(hover)}
      >
        <Unlink size={15} />
      </button>
      <div className="qm-lc-sep" /></>}
      <div className="qm-lc-more-wrap">
        <button
          id="lc-more"
          type="button"
          className={`qm-lc-btn ${moreOpen ? "is-active" : ""}`}
          title="更多"
          aria-label="更多"
          onClick={() => setMoreOpen((v) => !v)}
        >
          <MoreHorizontal size={15} />
        </button>
        {moreOpen && (
          <div id="link-card-more" className="qm-link-card-more">
            <button
              id="lc-copy"
              type="button"
              className="qm-lc-more-item"
              onClick={() => {
                setMoreOpen(false);
                onCopyUrl(hover.url);
              }}
            >
              <Copy size={15} />
              <span>复制原始网页链接</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

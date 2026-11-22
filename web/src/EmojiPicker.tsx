import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Flag,
  Lightbulb,
  PawPrint,
  Plane,
  Search,
  Shuffle,
  Smile,
  Trophy,
  Utensils,
  X,
} from "lucide-react";
import {
  EMOJI_CATEGORIES,
  EMOJI_PER_LINE,
  getEmojisByCategory,
  loadFrequentEmojis,
  pickRandomEmoji,
  recordFrequentEmoji,
  searchEmojis,
} from "./emoji";
import "./emojiPicker.css";

export interface EmojiPickerState {
  target: "doc_icon" | "callout";
  x: number;
  y: number;
  currentEmoji?: string;
  onSelect: (emoji: string) => void;
  onRemove?: () => void;
}

interface EmojiPickerProps {
  state: EmojiPickerState | null;
  onClose: () => void;
}

const NAV_ICONS = [Clock, Smile, PawPrint, Utensils, Trophy, Plane, Lightbulb, Flag];

export function EmojiPicker({ state, onClose }: EmojiPickerProps) {
  const [query, setQuery] = useState("");
  const [activeCat, setActiveCat] = useState(0);
  const [frequent, setFrequent] = useState<string[]>(() => loadFrequentEmojis());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const byCategory = useMemo(() => getEmojisByCategory(), []);
  const searchResults = useMemo(() => (query.trim() ? searchEmojis(query) : []), [query]);

  useEffect(() => {
    if (!state) return;
    setQuery("");
    setActiveCat(0);
    setFrequent(loadFrequentEmojis());
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state, onClose]);

  if (!state) return null;

  const isDocIcon = state.target === "doc_icon";
  const pickerHeight = isDocIcon ? 434 : 390;
  const left = Math.max(10, Math.min(state.x, window.innerWidth - 468));
  const top = Math.max(10, Math.min(state.y, window.innerHeight - pickerHeight - 12));

  const chooseEmoji = (ch: string) => {
    setFrequent(recordFrequentEmoji(ch));
    state.onSelect(ch);
    onClose();
  };

  const handleRandom = () => {
    const ch = pickRandomEmoji(state.currentEmoji);
    setFrequent(recordFrequentEmoji(ch));
    state.onSelect(ch);
  };

  const scrollToCategory = (catIdx: number) => {
    setActiveCat(catIdx);
    const el = sectionRefs.current[catIdx];
    if (el && scrollRef.current) {
      scrollRef.current.scrollTo({ top: el.offsetTop, behavior: "smooth" });
    }
  };

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container) return;
    const y = container.scrollTop + 12;
    let found = 0;
    for (let i = 0; i < sectionRefs.current.length; i++) {
      const sec = sectionRefs.current[i];
      if (sec && sec.offsetTop <= y) {
        found = i;
      }
    }
    if (found !== activeCat) {
      setActiveCat(found);
    }
  };

  const activeCategoryLabel = activeCat === 0 ? "最近" : EMOJI_CATEGORIES[activeCat - 1];

  return (
    <div className="qm-emoji-backdrop" onClick={onClose}>
      <div
        id="emoji-picker"
        className={`qm-emoji-picker ${isDocIcon ? "is-doc-icon" : "is-callout"}`}
        style={{ left, top }}
        onClick={(e) => e.stopPropagation()}
      >
        {isDocIcon && (
          <div className="qm-emoji-top-bar">
            <div className="qm-emoji-top-tab">
              <span>表情</span>
              <span className="qm-emoji-top-tab-bar" />
            </div>
            {state.onRemove && (
              <button
                id="emoji-remove"
                type="button"
                className="qm-emoji-remove-btn"
                onClick={() => {
                  state.onRemove?.();
                  onClose();
                }}
              >
                移除
              </button>
            )}
          </div>
        )}

        {/* Search + Random Bar */}
        <div className="qm-emoji-search-row">
          <div className="qm-emoji-search-box" onClick={() => inputRef.current?.focus()}>
            <Search size={16} className="qm-emoji-search-icon" />
            <input
              ref={inputRef}
              id="emoji-search"
              type="text"
              className="qm-emoji-search-input"
              placeholder="搜索"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query.length > 0 && (
              <button
                id="emoji-search-clear"
                type="button"
                className="qm-emoji-search-clear"
                onClick={() => setQuery("")}
              >
                <X size={14} />
              </button>
            )}
          </div>
          <button
            id="emoji-random"
            type="button"
            className="qm-emoji-random-btn"
            title="随机"
            aria-label="随机"
            onClick={handleRandom}
          >
            <Shuffle size={16} />
          </button>
        </div>

        {/* Body */}
        {query.trim() ? (
          <div className="qm-emoji-body">
            {searchResults.length === 0 ? (
              <div className="qm-emoji-empty">未找到相关表情</div>
            ) : (
              <>
                <div className="qm-emoji-sticky-cat">搜索结果</div>
                <div id="emoji-search-scroll" className="qm-emoji-scroll">
                  <div className="qm-emoji-grid">
                    {searchResults.map((entry, idx) => {
                      const r = Math.floor(idx / EMOJI_PER_LINE);
                      const c = idx % EMOJI_PER_LINE;
                      return (
                        <button
                          key={entry.ch}
                          id={`emoji-res-${r}-${c}`}
                          type="button"
                          className="qm-emoji-cell"
                          title={entry.zhName}
                          onClick={() => chooseEmoji(entry.ch)}
                        >
                          {entry.ch}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="qm-emoji-body">
            <div className="qm-emoji-sticky-cat">{activeCategoryLabel}</div>
            <div
              ref={scrollRef}
              id="emoji-scroll"
              className="qm-emoji-scroll"
              onScroll={handleScroll}
            >
              {/* Section 0: 最近 */}
              <div
                ref={(el) => {
                  sectionRefs.current[0] = el;
                }}
                className="qm-emoji-section"
              >
                <div className="qm-emoji-grid">
                  {frequent.slice(0, EMOJI_PER_LINE).map((ch, idx) => (
                    <button
                      key={`freq-${ch}-${idx}`}
                      id={`emoji-freq-${idx}`}
                      type="button"
                      className="qm-emoji-cell"
                      onClick={() => chooseEmoji(ch)}
                    >
                      {ch}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sections 1..7 */}
              {EMOJI_CATEGORIES.map((catName, catIdx) => {
                const list = byCategory[catIdx] || [];
                return (
                  <div
                    key={catName}
                    ref={(el) => {
                      sectionRefs.current[catIdx + 1] = el;
                    }}
                    className="qm-emoji-section"
                  >
                    <div className="qm-emoji-cat-title">{catName}</div>
                    <div className="qm-emoji-grid">
                      {list.map((entry, idx) => (
                        <button
                          key={entry.ch}
                          id={`emoji-cell-${catIdx}-${idx}`}
                          type="button"
                          className="qm-emoji-cell"
                          title={entry.zhName}
                          onClick={() => chooseEmoji(entry.ch)}
                        >
                          {entry.ch}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Bottom Category Navigation Bar */}
        <div className="qm-emoji-nav-bar">
          {NAV_ICONS.map((Icon, i) => {
            const label = i === 0 ? "最近" : EMOJI_CATEGORIES[i - 1];
            const isSelected = !query.trim() && activeCat === i;
            return (
              <button
                key={label}
                id={`emoji-nav-${i}`}
                type="button"
                className={`qm-emoji-nav-btn ${isSelected ? "is-active" : ""}`}
                title={label}
                aria-label={label}
                onClick={() => {
                  if (query.trim()) setQuery("");
                  requestAnimationFrame(() => scrollToCategory(i));
                }}
              >
                <Icon size={16} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

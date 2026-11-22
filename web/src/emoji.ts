import { EMOJI_TSV_RAW } from "./emojiData";

export const EMOJI_CATEGORIES = ["表情符号", "动物", "食物", "活动", "地点", "物件", "符号"] as const;

export const EMOJI_PER_LINE = 11;

export const DEFAULT_FREQUENT_EMOJIS: string[] = ["👍", "😀", "😘", "😍", "😆", "😜", "😅", "😂", "😱", "😞", "😒", "😩", "😭", "😎", "❤️"];

export const RANDOM_BLOCKLIST = new Set<string>(["😵", "😡", "😠", "🤬", "😷", "🤢", "🤮", "😈", "👿", "👹", "👺", "☠️", "🖕", "💢", "💣", "🔪", "⚔️", "🔫", "⚰️", "⚱️", "🗯️", "🤕", "🤒", "😣", "😥", "😫", "😒", "😓", "😔", "😕", "☹️", "🙁", "😞", "😟", "😤", "😢", "😭", "😩", "😿", "👎", "💔", "🖤", "🆘"]);

export interface EmojiEntry {
  index: number;
  ch: string;
  category: number; // 0..6 into EMOJI_CATEGORIES
  zhName: string;
  enId: string;
  keywords: string[];
  pinyinFull: string;
  pinyinFirst: string;
  searchText: string;
}

let cachedEntries: EmojiEntry[] | null = null;
let cachedByCategory: EmojiEntry[][] | null = null;

export function getAllEmojis(): EmojiEntry[] {
  if (cachedEntries) return cachedEntries;
  const lines = EMOJI_TSV_RAW.split(/\r?\n/);
  const list: EmojiEntry[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 7) continue;
    const [catStr, enId, ch, zhName, _enName, kwStr, emoticons] = parts;
    const category = Math.max(0, Math.min(6, Number(catStr) || 0));
    const keywords = kwStr
      ? kwStr
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      : [];
    list.push({
      index: list.length,
      ch,
      category,
      zhName: zhName.toLowerCase(),
      enId: enId.toLowerCase(),
      keywords,
      pinyinFull: "",
      pinyinFirst: "",
      searchText: "," + [enId.toLowerCase(), ...zhName.toLowerCase().split(/[-|_ ]/), ...keywords, ...emoticons.toLowerCase().split(",")].filter(x=>x.trim()).join(","),
    });
  }
  cachedEntries = list;
  return list;
}

export function getEmojisByCategory(): EmojiEntry[][] {
  if (cachedByCategory) return cachedByCategory;
  const groups: EmojiEntry[][] = Array.from({ length: EMOJI_CATEGORIES.length }, () => []);
  for (const e of getAllEmojis()) {
    groups[e.category]?.push(e);
  }
  cachedByCategory = groups;
  return groups;
}

// editor/emoji.rs::search: every unique term must prefix a search word.
// String offsets count UTF-16 units, matching the source scoring rule.
export function searchEmojis(query: string): EmojiEntry[] {
 const terms=[...new Set(query.toLowerCase().split(/[\s|,]+/).filter(Boolean))];if(!terms.length)return [];
 const compareId=(a:string,b:string)=>{const key=(c:string)=>/[0-9]/.test(c)?1:/[a-z]/i.test(c)?2:0;for(let i=0;i<Math.min(a.length,b.length);i++){const d=key(a[i])-key(b[i])||a.charCodeAt(i)-b.charCodeAt(i);if(d)return d}return a.length-b.length};
 return getAllEmojis().map(entry=>{let score=0;for(const term of terms){const at=entry.searchText.indexOf(','+term);if(at<0)return null;score+=entry.enId===term?0:at+1}return {entry,score}}).filter((x):x is {entry:EmojiEntry;score:number}=>!!x).sort((a,b)=>a.score-b.score||compareId(a.entry.enId,b.entry.enId)).slice(0,90).map(x=>x.entry);
}

/**
 * 1:1 port of `random()` in `quiet-md/src/editor/emoji.rs`.
 */
export function pickRandomEmoji(exclude?: string): string {
  const candidates = getAllEmojis().filter(
    (e) => !RANDOM_BLOCKLIST.has(e.ch) && (!exclude || e.ch !== exclude),
  );
  if (candidates.length === 0) return "📄";
  const idx = Math.floor(Math.random() * candidates.length);
  return candidates[idx].ch;
}

const FREQUENT_STORAGE_KEY = "qm_frequent_emojis_v1";

export function loadFrequentEmojis(): string[] {
  try {
    const raw = window.localStorage.getItem(FREQUENT_STORAGE_KEY);
    if (!raw) return [...DEFAULT_FREQUENT_EMOJIS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((x): x is string => typeof x === "string").slice(0, EMOJI_PER_LINE);
    }
  } catch {
    // ignore storage errors
  }
  return [...DEFAULT_FREQUENT_EMOJIS];
}

export function recordFrequentEmoji(ch: string): string[] {
  const prev = loadFrequentEmojis().filter((x) => x !== ch);
  const next = [ch, ...prev].slice(0, EMOJI_PER_LINE);
  try {
    window.localStorage.setItem(FREQUENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

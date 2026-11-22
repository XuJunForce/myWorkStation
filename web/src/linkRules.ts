/**
 * 1:1 port of URL validation and normalization from `quiet-md/src/editor/link.rs`.
 */

const SCHEME_OR_HOST_RE =
  /^(?:(?:https?|ftp):\/\/(?:localhost|(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:[/?#]\S*)?|mailto:[^\s@]+@[^\s@]+\.[^\s@.]{2,}|(?:www\.)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?|[^\s@/:]+@[^\s@]+\.[^\s@.]{2,})$/i;

const CONTAINS_URL_RE =
  /(?:https?|ftp):\/\/(?:localhost|(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:[/?#]\S*)?|(?:www\.)(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?:[/?#]\S*)?/i;

const HAS_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const EMAIL_ONLY_RE = /^[^\s@/:]+@[^\s@]+\.[^\s@.]{2,}$/;

export function isLinkInput(s: string): boolean {
  const trimmed = s.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return SCHEME_OR_HOST_RE.test(trimmed);
}

export function containsUrl(s: string): boolean {
  return CONTAINS_URL_RE.test(s);
}

export function normalizeLinkUrl(s: string): string {
  const trimmed = s.trim();
  if (!trimmed) return "";
  if (HAS_SCHEME_RE.test(trimmed)) return trimmed;
  if (EMAIL_ONLY_RE.test(trimmed)) return `mailto:${trimmed}`;
  return `http://${trimmed}`;
}

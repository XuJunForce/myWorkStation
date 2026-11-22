import { useMemo } from 'react'
import DOMPurify from 'dompurify'
import { Marked } from 'marked'

const markdown = new Marked({ breaks: true, gfm: true })
markdown.use({
  renderer: {
    html({ text }) {
      return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    },
  },
})

const mentionPattern = /([@#][\p{L}\p{N}_-]+)/gu

function renderMarkdown(content: string) {
  const fragment = DOMPurify.sanitize(markdown.parse(content, { async: false }), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'pre', 'code', 'blockquote',
      'ul', 'ol', 'li', 'input', 'em', 'strong', 'del', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
    ],
    ALLOWED_ATTR: ['href', 'title', 'src', 'alt', 'class', 'start', 'align', 'type', 'checked', 'disabled'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })

  // Apply mentions to rendered prose so code and links keep their original text.
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT)
  const textNodes: Text[] = []
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text)
  for (const node of textNodes) {
    if (node.parentElement?.closest('a, code')) continue
    const parts = node.data.split(mentionPattern)
    if (parts.length === 1) continue
    node.replaceWith(...parts.map((part, index) => {
      if (index % 2 === 0) return part
      const pill = document.createElement('span')
      pill.className = part.startsWith('@') ? 'raft-mention-pill' : 'raft-channel-pill'
      pill.textContent = part
      return pill
    }))
  }

  const template = document.createElement('template')
  template.content.append(fragment)
  return template.innerHTML
}

export function AgentMessageMarkdown({ content, inline = false }: { content: string; inline?: boolean }) {
  const html = useMemo(() => renderMarkdown(content), [content])
  return (
    <div
      data-slot={inline ? undefined : 'message-item-body'}
      className={`aw-msg-text${inline ? ' raft-inline-text' : ''}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

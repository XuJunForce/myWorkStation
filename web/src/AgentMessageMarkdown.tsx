import { useMemo } from 'react'
import DOMPurify from 'dompurify'
import { Marked } from 'marked'

const markdown = new Marked({ breaks: true, gfm: true })
markdown.use({
  extensions: [
    {
      name: 'strong',
      level: 'inline',
      start(src) {
        return src.indexOf('**')
      },
      tokenizer(src) {
        const match = /^\*\*([^\*\n]+?)\*\*/.exec(src)
        if (match) {
          return {
            type: 'strong',
            raw: match[0],
            text: match[1],
            tokens: (this as any).lexer.inlineTokens(match[1]),
          }
        }
      },
    },
  ],
  renderer: {
    html({ text }) {
      return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    },
    table(token: any) {
      let header = ''
      let cell = ''
      for (let j = 0; j < token.header.length; j++) {
        cell += (this as any).tablecell(token.header[j])
      }
      header += (this as any).tablerow({ text: cell })
      let body = ''
      for (let j = 0; j < token.rows.length; j++) {
        const row = token.rows[j]
        cell = ''
        for (let k = 0; k < row.length; k++) {
          cell += (this as any).tablecell(row[k])
        }
        body += (this as any).tablerow({ text: cell })
      }
      if (body) body = `<tbody>${body}</tbody>`
      return `<div data-slot="table-scroll" data-md-table class="raft-table-wrap"><table>\n<thead>\n${header}</thead>\n${body}</table>\n</div>`
    },
    link({ href, title, tokens }: any) {
      const text = (this as any).parser.parseInline(tokens)
      const titleAttr = title ? ` title="${title}"` : ''
      const target = href?.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"'
      return `<a data-slot="markdown-link" href="${href || '#'}"${target}${titleAttr}>${text}</a>`
    },
  },
})

const mentionPattern = /([@#][\p{L}\p{N}_-]+)/gu

function renderMarkdown(content: string, readers = '', interactive = false) {
  const read = new Set(readers.toLowerCase().split(' ').filter(Boolean))
  const fragment = DOMPurify.sanitize(markdown.parse(content, { async: false }), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'pre', 'code', 'blockquote',
      'ul', 'ol', 'li', 'input', 'em', 'strong', 'del', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
    ],
    ALLOWED_ATTR: ['href', 'title', 'src', 'alt', 'class', 'start', 'align', 'type', 'checked', 'disabled', 'target', 'rel', 'data-slot', 'data-md-table'],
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
      if (part.startsWith('@')) {
        const handle = part.slice(1)
        if (interactive) {
          pill.dataset.mention = handle
          pill.setAttribute('role','button')
          pill.tabIndex = 0
        }
        if (read.has(handle.toLowerCase())) {
          const receipt = document.createElement('small')
          receipt.className = 'rc-mention-receipt'
          receipt.setAttribute('aria-label', handle+' 已读')
          pill.append(receipt)
        }
      }
      return pill
    }))
  }

  const template = document.createElement('template')
  template.content.append(fragment)
  return template.innerHTML
}

export function AgentMessageMarkdown({ content, inline = false, readers, onMention }: {
  content: string; inline?: boolean; readers?: string; onMention?: (handle: string) => void
}) {
  const interactive = !!onMention
  const html = useMemo(() => renderMarkdown(content, readers, interactive), [content,readers,interactive])
  const activate = (target: EventTarget) => {
    const handle = target instanceof Element && target.closest<HTMLElement>('[data-mention]')?.dataset.mention
    if (handle) onMention?.(handle)
  }
  return (
    <div
      data-slot={inline ? undefined : 'message-item-body'}
      className={`aw-msg-text${inline ? ' raft-inline-text' : ''}`}
      onClick={e => activate(e.target)}
      onKeyDown={e => { if ((e.key==='Enter' || e.key===' ') && e.target instanceof HTMLElement && e.target.dataset.mention) { e.preventDefault(); activate(e.target) } }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

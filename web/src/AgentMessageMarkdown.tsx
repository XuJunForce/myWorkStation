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
      return `<a data-slot="markdown-link" href="${href || '#'}" target="_blank" rel="noopener noreferrer"${titleAttr}>${text}</a>`
    },
  },
})

const mentionPattern = /([@#][\p{L}\p{N}_-]+)/gu

function renderMarkdown(content: string) {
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

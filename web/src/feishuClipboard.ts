import {safeHTML} from './formats'
import {feishuEmoji,restoreFeishuFormatting,restoreImageSize} from './feishuFormatting'
import {restoreFeishuColumns} from './feishuColumns'
import {importCalloutColor} from './calloutStyle'
import type {EditorView} from '@tiptap/pm/view'

const rootSelector = '[data-lark-html-role="root"]'
const blockTags = 'address, article, aside, blockquote, div, figure, h1, h2, h3, h4, h5, h6, hr, img, ol, p, pre, section, table, ul'
const calloutSelector = '.zoneType-calloutBlock .callout-block, .callout-container > .callout-block, .callout-block[data-emoji-id]'
const imageMark = 'feishuImageImport'
export type FeishuImageSource = {url?: string; token?: string}
type FeishuImage = {id: string; source: FeishuImageSource; alt: string; width: number | null; height: number | null}
type FeishuImageResult = {image: FeishuImage; url: string | null}

export const feishuImageImportAttribute = {
  default: null,
  parseHTML: (el: HTMLElement) => el.getAttribute('data-feishu-image-import'),
  rendered: false,
}

function mayContainFeishuContent(html: string) {
  return /\b(?:data-lark-html-role|data-lark-record-format|data-lark-image-uri|data-emoji-id|zoneType-calloutBlock|callout-container)\b|(?:feishu\.cn|larksuite\.com)(?=[:/])/i.test(html)
}

function restoreTableWidths(table: HTMLTableElement) {
  const widths = (table.getAttribute('data-ace-table-col-widths') || '').split(';').map(Number)
  const columns = table.querySelectorAll(':scope > colgroup > col')
  columns.forEach((col, index) => {
    if (!widths[index]) widths[index] = Number(col.getAttribute('width'))
  })
  if (!widths.some(width => Number.isFinite(width) && width > 0)) return

  const occupiedUntil: number[] = []
  Array.from(table.rows).forEach((row, rowIndex) => {
    let column = 0
    for (const cell of row.cells) {
      while (occupiedUntil[column] > rowIndex) column++
      const cellWidths = Array.from({length: cell.colSpan}, (_, offset) => {
        const index = column + offset
        occupiedUntil[index] = rowIndex + cell.rowSpan
        const width = widths[index]
        return Number.isFinite(width) && width > 0 ? Math.max(50, Math.round(width)) : 0
      })
      cell.setAttribute('colwidth', cellWidths.join(','))
      column += cell.colSpan
    }
  })
}

function feishuURL(value: string | null) {
  try {
    const url = new URL(value || '')
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && /(?:^|\.)(?:feishu\.cn|larksuite\.com)$/i.test(url.hostname)) return url
  } catch {
    return null
  }
  return null
}

function feishuImageSource(image: HTMLImageElement): FeishuImageSource {
  const src = feishuURL(image.getAttribute('src'))
  const dataSrc = feishuURL(image.getAttribute('data-src'))
  const token = /^drivetoken:\/\/([A-Za-z0-9]{8,80})$/.exec(image.getAttribute('data-lark-image-uri') || '')?.[1]
    || /^\/space\/api\/box\/stream\/download\/all\/([A-Za-z0-9]{8,80})$/.exec((dataSrc || src)?.pathname || '')?.[1]
  return {url: (src || dataSrc)?.href, token}
}

export function normalizeFeishuClipboardHTML(html: string, text: string) {
  if (!mayContainFeishuContent(html)) return null
  const template = document.createElement('template')
  template.innerHTML = html
  const page = template.content.querySelector(rootSelector)
  const root = page || template.content
  if (!page && !root.querySelector(`${calloutSelector}, [data-lark-record-format="docx/record"]`) &&
      !Array.from(root.querySelectorAll<HTMLImageElement>('img')).some(image => { const source = feishuImageSource(image); return source.url || source.token })) return null

  restoreFeishuColumns(template.content, root)
  for (const metadata of root.querySelectorAll('.lark-record-clipboard, [data-lark-record-data]')) metadata.remove()

  restoreFeishuFormatting(root)
  const pictures = Array.from(root.querySelectorAll<HTMLImageElement>('img'))

  // Feishu puts the local index in HTML and the complete section number in plain text.
  const headingNumbers = new Map<string, string[]>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^(\d+(?:\.\d+)*\.?)\s+(.+)$/.exec(line.trim())
    if (!match) continue
    const [, number, title] = match
    const numbers = headingNumbers.get(title)
    if (numbers) numbers.push(number)
    else headingNumbers.set(title, [number])
  }
  for (const list of root.querySelectorAll<HTMLOListElement>('ol.ace-line')) {
    const item = list.firstElementChild
    if (list.children.length !== 1 || !item?.matches('li[data-list="number"]')) continue
    const heading = item.firstElementChild
    if (!heading?.matches('h1,h2,h3,h4,h5,h6')) continue
    const numbers = headingNumbers.get(heading.textContent?.trim() || '')
    const index = numbers?.findIndex(number => Number(number.replace(/\.$/, '').split('.').at(-1)) === list.start) ?? -1
    // Keep the list marker distinct when flattening Feishu's numbered heading.
    const marker = document.createElement('span')
    marker.dataset.textColor = 'blue'
    marker.textContent = numbers && index >= 0 ? numbers.splice(index, 1)[0] : `${list.start}.`
    heading.prepend(marker, ' ')
    list.replaceWith(...item.childNodes)
  }

  for (const line of root.querySelectorAll('div.ace-line, li[data-list] > div')) {
    if (line.querySelector(`:scope > :is(${blockTags})`)) continue
    const paragraph = document.createElement('p')
    const emptyLine = !line.textContent?.trim() && line.children.length === 1 && line.firstElementChild?.matches('br')
    for (const attr of ['data-block-color','data-block-bg','data-document-role']) {
      if (line.hasAttribute(attr)) paragraph.setAttribute(attr, line.getAttribute(attr)!)
    }
    paragraph.style.textAlign = (line as HTMLElement).style.textAlign
    if (!emptyLine) paragraph.append(...line.childNodes)
    line.replaceWith(paragraph)
  }

  for (const source of root.querySelectorAll<HTMLElement>(calloutSelector)) {
    const container = source.closest<HTMLElement>('.callout-container') || source.closest<HTMLElement>('.zoneType-calloutBlock') || source
    const emoji = source.getAttribute('data-emoji-id') || container.getAttribute('data-emoji-id') || ''
    const callout = document.createElement('aside')
    callout.dataset.type = 'callout'
    callout.dataset.emoji = feishuEmoji(emoji)
    const borderStyle = source.style.borderTopStyle || container.style.borderTopStyle
    const borderWidth = source.style.borderTopWidth || container.style.borderTopWidth
    const borderColor = borderStyle === 'none' || borderWidth === '0px' ? null : source.style.borderTopColor || container.style.borderTopColor
    callout.dataset.calloutFill = importCalloutColor('fill', source.style.backgroundColor || container.style.backgroundColor, 'light-gray')
    callout.dataset.calloutBorder = importCalloutColor('border', borderColor)
    callout.dataset.calloutText = importCalloutColor('text', source.style.color || container.style.color)
    const body = document.createElement('div')
    body.className = 'callout-body'
    body.append(...source.childNodes)
    callout.append(body)
    source.replaceWith(callout)
  }

  for (const table of root.querySelectorAll<HTMLTableElement>('table.ace-table')) restoreTableWidths(table)

  const images: FeishuImage[] = []
  const pageId = page?.getAttribute('data-page-id') || ''
  for (const image of pictures) {
    const size = restoreImageSize(image)
    if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(image.getAttribute('src') || '')) continue
    const gallery = image.closest('.gallery')
    const source = feishuImageSource(image)
    const url = feishuURL(source.url || null)
    const blockId = (gallery || image).className.match(/\bold-record-id-([a-z0-9]+)\b/i)?.[1]
    const href = url && /^[a-z0-9]+$/i.test(pageId) ? `${url.origin}/docx/${pageId}${blockId ? `#${blockId}` : ''}` : ''
    const paragraph = document.createElement('p')
    if (source.url || source.token) {
      const id = crypto.randomUUID()
      images.push({id, source, alt: image.alt, ...size})
      const link = document.createElement('a')
      link.setAttribute('href', href || '#')
      link.dataset.feishuImageImport = id
      link.textContent = href ? (image.alt ? `在飞书查看图片（${image.alt}）` : '在飞书查看图片') : image.alt || '飞书图片'
      paragraph.append(link)
    } else {
      paragraph.textContent = image.alt || '飞书图片'
    }
    if (gallery?.children.length === 1) gallery.replaceWith(paragraph)
    else if (image.parentElement?.matches('p')) image.replaceWith(...paragraph.childNodes)
    else image.replaceWith(paragraph)
  }

  const sanitized = safeHTML(page ? page.innerHTML : template.innerHTML)
  return sanitized ? {html: sanitized, images} : null
}

function applyFeishuImageResults(view: EditorView, ready: Map<string, FeishuImageResult>) {
  if (!ready.size || view.isDestroyed) return
  const {doc, schema, tr} = view.state
  const linkType = schema.marks.link
  const replacements: {from: number; to: number; id: string; attrs: Record<string, unknown>}[] = []
  doc.descendants((node, pos, parent, index) => {
    if (!node.isText) return
    const link = linkType.isInSet(node.marks)
    const id = link?.attrs[imageMark]
    if (!link || !ready.has(id)) return
    const standalone = parent?.type === schema.nodes.paragraph && index === 0 && parent.childCount === 1
    replacements.push({from: standalone ? pos - 1 : pos, to: pos + node.nodeSize + (standalone ? 1 : 0), id, attrs: link.attrs})
  })

  for (const {from, to, id, attrs} of replacements.reverse()) {
    const {image, url} = ready.get(id)!
    if (url) {
      tr.replaceRangeWith(from, to, schema.nodes.image.create({src: url, alt: image.alt, width: image.width, height: image.height}))
    } else {
      const start = doc.resolve(from).parent.isTextblock ? from : from + 1
      const end = doc.resolve(to).parent.isTextblock ? to : to - 1
      tr.removeMark(start, end, linkType)
      if (attrs.href !== '#') tr.addMark(start, end, linkType.create({...attrs, [imageMark]: null}))
    }
  }
  for (const {id} of replacements) ready.delete(id)
  if (tr.docChanged) view.dispatch(tr.setMeta('addToHistory', false))
}

export function createFeishuImageImporter(
  download: (source: FeishuImageSource) => Promise<string>,
  notify: (message: string) => void,
  canApply: () => boolean,
) {
  const ready = new Map<string, FeishuImageResult>()
  const apply = (view: EditorView) => {
    if (canApply()) applyFeishuImageResults(view, ready)
  }
  return {
    apply,
    async import(view: EditorView, images: FeishuImage[]) {
      const downloads = new Map<string, Promise<string | null>>()
      const results = await Promise.all(images.map(async image => {
        const key = image.source.token || image.source.url || ''
        if (!downloads.has(key)) downloads.set(key, download(image.source).catch(() => null))
        return {image, url: await downloads.get(key) ?? null}
      }))
      if (view.isDestroyed) return
      for (const result of results) ready.set(result.image.id, result)
      apply(view)
      if (results.some(result => !result.url)) notify('部分飞书图片下载失败，请检查飞书访问权限。')
    },
  }
}

type Snapshot = {type: string; children: string[]; width_ratio?: number}
type Records = Record<string, {snapshot?: Snapshot}>

function recordId(element: Element) {
  return Array.from(element.classList).find(name => name.startsWith('old-record-id-'))?.slice('old-record-id-'.length)
}

function readRecords(fragment: DocumentFragment): Records | undefined {
  const data = fragment.querySelector('[data-lark-record-data]')?.getAttribute('data-lark-record-data')
  if (!data) return
  try {
    return JSON.parse(data)?.recordMap
  } catch {
    // Incomplete clipboard metadata must not prevent the ordinary HTML paste.
    return
  }
}

// Feishu flattens each grid into siblings followed by an empty grid marker.
// Only use the record map to group existing HTML, never as a source of content.
export function restoreFeishuColumns(fragment: DocumentFragment, root: ParentNode) {
  const grids = root.querySelectorAll<HTMLElement>('div[data-type="grid"]')
  if (!grids.length) return
  const records = readRecords(fragment)
  if (!records) return
  const blocks = new Map<string, HTMLElement>()
  for (const block of root.querySelectorAll<HTMLElement>('[class*="old-record-id-"]')) {
    const id = recordId(block)
    if (id) blocks.set(id, block)
  }

  for (const grid of grids) {
    const id = recordId(grid)
    const layout = id && records[id]?.snapshot
    if (!layout || layout.type !== 'grid' || !Array.isArray(layout.children) ||
        layout.children.length < 2 || layout.children.length > 10 || grid.children.length || grid.textContent?.trim()) continue

    // Validate the entire group before moving anything. Partial selections stay flat.
    const seen = new Set<HTMLElement>()
    const columns = []
    for (const key of layout.children) {
      const column = records[key]?.snapshot
      if (column?.type !== 'grid_column' || !Array.isArray(column.children)) break
      const items: HTMLElement[] = []
      for (const child of column.children) {
        const block = blocks.get(child)
        if (!block || block === grid || seen.has(block)) break
        const wrapper = block.parentElement
        const grouped = block.matches('ul > li, ol > li, .gallery > img')
        if ((grouped ? wrapper : block)?.parentNode !== grid.parentNode) break
        seen.add(block)
        items.push(block)
      }
      if (items.length !== column.children.length) break
      columns.push({items, ratio: column.width_ratio})
    }
    if (columns.length !== layout.children.length || !seen.size) continue

    grid.dataset.type = 'columns'
    for (const {items, ratio} of columns) {
      const column = document.createElement('div')
      column.dataset.type = 'column'
      if (typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0) column.dataset.columnRatio = String(ratio)
      let list: HTMLElement | null = null
      for (const block of items) {
        const parent = block.parentElement
        // A single list or gallery can contain children from different columns.
        if (block.matches('li') && parent?.matches('ul,ol')) {
          if (list !== parent) {
            list = parent
            column.append(list.cloneNode(false))
          }
          column.lastElementChild!.append(block)
          if (!parent.children.length) parent.remove()
        } else {
          list = null
          column.append(block)
          if (block.matches('img') && parent?.matches('.gallery') && !parent.children.length) parent.remove()
        }
      }
      if (!items.length) column.append(document.createElement('p'))
      grid.append(column)
    }
  }
}

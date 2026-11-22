let markerCanvas: CanvasRenderingContext2D | null | undefined

function markerOverflow(list: HTMLOListElement) {
  const first = list.firstElementChild
  const last = list.start + (list.children.length - 1) * (list.reversed ? -1 : 1)
  if (!first || Math.max(Math.abs(list.start), Math.abs(last)) < 100) return 0
  const marker = getComputedStyle(first, '::marker')
  markerCanvas ??= document.createElement('canvas').getContext('2d')
  if (!markerCanvas) return 0
  markerCanvas.font = `${marker.fontStyle} ${marker.fontWeight} ${marker.fontSize} ${marker.fontFamily}`
  const width = Math.max(markerCanvas.measureText(`${list.start}. `).width, markerCanvas.measureText(`${last}. `).width)
  return Math.max(0, Math.ceil(width) + 3 - parseFloat(getComputedStyle(list).paddingLeft))
}

// List markers sit outside the list item rectangle. Anchor both controls to
// the outer list edge so nested rows use the same gutter as the first level.
export function blockGutterLeft(element: HTMLElement, editor: HTMLElement) {
  let left = element.getBoundingClientRect().left
  const quote = element.closest('blockquote')
  if (quote && editor.contains(quote)) left = Math.min(left, quote.getBoundingClientRect().left)
  for (let list = element.closest('ol, ul'); list && editor.contains(list); list = list.parentElement?.closest('ol, ul') ?? null) {
    const overflow = list instanceof HTMLOListElement ? markerOverflow(list) : 0
    left = Math.min(left, list.getBoundingClientRect().left - overflow)
  }
  return left
}

export function blockFoldSlot(gutter: number, parentKind?: string) {
  return {
    left: gutter - 20,
    width: parentKind === 'column' ? 16 : 18,
  }
}

import {DOMSerializer, type Node, type Schema} from '@tiptap/pm/model'
import type {JSONContent} from '@tiptap/core'
import type {CoverData} from './DocumentCover'
import {safeHTML} from './formats'

export type DocumentSnapshot = {title: string; text: string; icon?: string; cover?: CoverData; content?: JSONContent}
type Block = {node: Node; key: string}
export type DocumentChange = 'added' | 'updated' | 'removed'

// Preserve unchanged blocks so an insertion doesn't highlight all the blocks after it.
export function matchingBlocks(before: string[], after: string[]): [number, number][] {
  const pairs: [number, number][] = []
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) {
    pairs.push([start, start])
    start++
  }
  let endBefore = before.length, endAfter = after.length
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--
    endAfter--
  }
  const stride = endAfter - start + 1
  const height = endBefore - start + 1
  if (stride * height <= 250_000) {
    const scores = new Uint32Array(stride * height)
    for (let a = height - 2; a >= 0; a--) {
      for (let b = stride - 2; b >= 0; b--) {
        const i = a * stride + b
        scores[i] = before[a + start] === after[b + start]
          ? scores[i + stride + 1] + 1
          : Math.max(scores[i + stride], scores[i + 1])
      }
    }
    let a = 0, b = 0
    while (a < height - 1 && b < stride - 1) {
      if (before[a + start] === after[b + start]) {
        pairs.push([a + start, b + start])
        a++
        b++
      } else if (scores[(a + 1) * stride + b] >= scores[a * stride + b + 1]) a++
      else b++
    }
  } else {
    // Large documents use ordered matches to keep the comparison bounded.
    const positions = new Map<string, number[]>()
    for (let b = endAfter - 1; b >= start; b--) {
      const key = after[b]
      const indices = positions.get(key)
      if (indices) indices.push(b)
      else positions.set(key, [b])
    }
    let next = start
    for (let a = start; a < endBefore; a++) {
      const indices = positions.get(before[a])
      while (indices?.length && indices[indices.length - 1] < next) indices.pop()
      const b = indices?.pop()
      if (b !== undefined) {
        pairs.push([a, b])
        next = b + 1
      }
    }
  }
  for (let a = endBefore, b = endAfter; a < before.length; a++, b++) pairs.push([a, b])
  return pairs
}

export type BlockDifference = {index: number; change?: DocumentChange; before?: Node; after?: Node}

// A regenerated node id or a folded section doesn't change the text or format.
// ProseMirror shares unchanged nodes, so reuse their keys as the author types.
const blockKeys = new WeakMap<Node, string>()
function blockKey(node: Node) {
  let key = blockKeys.get(node)
  if (key === undefined) {
    key = JSON.stringify(node.toJSON(), (prop, value) =>
      prop === 'blockUid' || prop === 'folded' ? undefined : value)
    blockKeys.set(node, key)
  }
  return key
}

// Keep the editor and history reader paired on the same block boundaries.
export function compareDocumentBlocks(previous: Node, current: Node): BlockDifference[] {
  const collect = (doc: Node) => {
    const result: Block[] = []
    doc.forEach(node => result.push({node, key: blockKey(node)}))
    return result
  }
  const before = collect(previous), after = collect(current)
  const rows: BlockDifference[] = []
  const anchors = matchingBlocks(before.map(block => block.key), after.map(block => block.key))
  let a = 0, b = 0
  const addUpdate = () => rows.push({before: before[a++].node, after: after[b].node, index: b++, change: 'updated'})
  for (const [endA, endB] of [...anchors, [before.length, after.length]]) {
    const startA = a, startB = b
    // Pair edited blocks by type so an inserted paragraph cannot take the place of an edited table.
    const edits = matchingBlocks(before.slice(a, endA).map(block => block.node.type.name), after.slice(b, endB).map(block => block.node.type.name))
    for (const [offsetA, offsetB] of [...edits, [endA - startA, endB - startB]]) {
      const nextA = startA + offsetA, nextB = startB + offsetB
      // Keep a block converted to another type marked as an edit when its text is unchanged.
      while (a < nextA && b < nextB && before[a].node.textContent && before[a].node.textContent === after[b].node.textContent) addUpdate()
      while (a < nextA) rows.push({before: before[a++].node, index: b, change: 'removed'})
      while (b < nextB) rows.push({after: after[b].node, index: b++, change: 'added'})
      if (a < endA) addUpdate()
    }
    if (b < after.length) {
      rows.push({after: after[b].node, index: b++})
      a++
    }
  }
  return rows
}

export function documentVersionDiff(schema: Schema, snapshot: DocumentSnapshot, previous: DocumentSnapshot | null) {
  const serializer = DOMSerializer.fromSchema(schema)
  const render = (node: Node) => {
    const container = document.createElement('div')
    container.append(serializer.serializeNode(node))
    for (const input of container.querySelectorAll('input')) input.disabled = true
    return safeHTML(container.innerHTML)
  }
  const doc = (value?: JSONContent) => value ? schema.nodeFromJSON(value) : schema.topNodeType.create()
  const current = doc(snapshot.content)
  const rows: {html: string; change?: DocumentChange; before?: string}[] = []
  if (!previous) {
    current.forEach(node => rows.push({html: render(node)}))
  } else {
    for (const {before, after, change} of compareDocumentBlocks(doc(previous.content), current)) {
      rows.push({html: render((after || before)!), change, before: before && after ? render(before) : undefined})
    }
  }
  const titleChanged = !!previous && (snapshot.title !== previous.title || snapshot.icon !== previous.icon)
  let coverChange: DocumentChange | undefined
  if (previous && (snapshot.cover?.src !== previous.cover?.src || snapshot.cover?.x !== previous.cover?.x || snapshot.cover?.y !== previous.cover?.y)) {
    coverChange = !snapshot.cover ? 'removed' : !previous.cover ? 'added' : 'updated'
  }
  return {rows, titleChanged, coverChange}
}

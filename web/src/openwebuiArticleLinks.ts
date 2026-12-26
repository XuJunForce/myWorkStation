import type {Node as ProseMirrorNode} from '@tiptap/pm/model'
import {Plugin, PluginKey} from '@tiptap/pm/state'
import {Decoration, DecorationSet} from '@tiptap/pm/view'
import type {Editor} from '@tiptap/core'

type Reference = {id:string; href:string; from:number; to:number}
type Title = {found:boolean; title:string}

const absoluteUrl = String.raw`https?://[^\s<>"()[\]{}，。！？；、]+`
const relativeUrl = String.raw`/writing/articles/[\w-]+/?(?:[?#][^\s<>"()[\]{}，。！？；、]*)?`
const links = new RegExp(String.raw`\[(?:\\.|[^\[\]\n])+\]\((${absoluteUrl}|${relativeUrl})\)|(${absoluteUrl})|(^|[\s<(（\[：，。；、])(${relativeUrl})(?![\w/-])`, 'gi')
const key = new PluginKey('mwsArticleLinks')

// The iframe's editor has its own ProseMirror bundle. Its decoration group
// flattens sources from other bundles through their members list.
Object.defineProperty(DecorationSet.prototype, 'members', {get() {return [this]}})

function findReferences(doc:ProseMirrorNode, workstation:URL):Reference[] {
 const results:Reference[] = []
 doc.descendants((node, pos) => {
  if (node.type.spec.code) return false
  if (!node.isText || !node.text || node.marks.some(mark => mark.type.spec.code)) return
  for (const match of node.text.matchAll(links)) {
   const raw = match[1] ?? (match[2] ?? match[4]).replace(/[.,!?;:]+$/, '')
   let url:URL
   try {url = new URL(raw, workstation)} catch {continue}
   const localAlias = url.protocol === workstation.protocol && url.port === workstation.port &&
    [url.hostname, workstation.hostname].every(host => ['localhost', '127.0.0.1', '[::1]'].includes(host))
   if ((url.origin !== workstation.origin && !localAlias) || url.username || url.password) continue
   const id = /^\/writing\/articles\/([\w-]+)\/?$/.exec(url.pathname)?.[1]
   if (!id) continue
   const from = pos + match.index + (match[3]?.length ?? 0)
   const href = new URL(`/writing/articles/${id}${url.search}${url.hash}`, workstation).href
   results.push({id, href, from, to:from + (match[1] ? match[0].length : raw.length)})
  }
 })
 return results
}

function attach(editor:Editor, workstation:URL) {
 const titles = new Map<string, Title | null>()
 const requestTitles = (doc:ProseMirrorNode) => {
  const ids = new Set(findReferences(doc, workstation).map(reference => reference.id))
  for (const id of titles.keys()) if (!ids.has(id)) titles.delete(id)
  for (const id of ids) {
   if (titles.has(id)) continue
   titles.set(id, null)
   parent.postMessage({type:'mws-openwebui-source-request', articleId:id}, workstation.origin)
  }
 }
 const findLink = (event:Event) => event.target instanceof Element &&
  event.target.closest<HTMLAnchorElement>('a.mws-composer-article')
 const openLink = (event:MouseEvent | KeyboardEvent) => {
  const link = findLink(event)
  if (!link) return false
  event.preventDefault()
  window.open(link.href, '_blank', 'noopener,noreferrer')
  return true
 }

 editor.registerPlugin(new Plugin({
  key,
  props:{
   decorations(state) {
    const decorations = findReferences(state.doc, workstation).flatMap(({id, href, from, to}) => {
     const title = titles.get(id)
     const editing = state.selection.empty && state.selection.from > from && state.selection.from < to
     if (!title?.found || editing) return []
     return [Decoration.inline(from, to, {
      nodeName:'a', href, target:'_blank', rel:'noopener noreferrer', tabindex:'0',
      class:'mws-composer-article', title:title.title, 'aria-label':title.title, 'data-title':title.title,
     })]
    })
    return decorations.length ? DecorationSet.create(state.doc, decorations) : null
   },
   handleDOMEvents:{
    mousedown(_view, event) {
     if (event.button !== 0 || !findLink(event)) return false
     event.preventDefault()
     return true
    },
    click(_view, event) {return openLink(event)},
   },
  },
  view(view) {
   const activateLink = (event:KeyboardEvent) => {
    if (event.key === 'Enter' && openLink(event)) event.stopPropagation()
   }
   const receive = (event:MessageEvent) => {
    if (event.source !== parent || event.origin !== workstation.origin || event.data?.type !== 'mws-openwebui-source') return
    const {articleId, title, found} = event.data
    if (!titles.has(articleId) || typeof title !== 'string' || typeof found !== 'boolean') return
    titles.set(articleId, {found, title})
    view.dispatch(view.state.tr.setMeta('addToHistory', false))
   }
   // The native composer handles Enter on the editor itself to submit the draft.
   view.dom.addEventListener('keydown', activateLink, true)
   addEventListener('message', receive)
   requestTitles(view.state.doc)
   return {
    update(current, previous) {if (current.state.doc !== previous.doc) requestTitles(current.state.doc)},
    destroy() {
     view.dom.removeEventListener('keydown', activateLink, true)
     removeEventListener('message', receive)
    },
   }
  },
 }))
}

const script = document.currentScript as HTMLScriptElement | null
if (script?.src && parent !== window) {
 const workstation = new URL(script.src)
 const attached = new WeakSet<Editor>()
 const connect = () => {
  const composer = document.querySelector<HTMLElement & {editor?:Editor}>('#chat-input.ProseMirror')
  const editor = composer?.editor
  if (!editor || editor.isDestroyed || attached.has(editor)) return
  attached.add(editor)
  attach(editor, workstation)
 }
 new MutationObserver(connect).observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:['id']})
 connect()
}

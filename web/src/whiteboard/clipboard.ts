import {boardSVG} from './drawing'
import {blankScene, boardText, MAX_FILE, readScene, type Item, type Scene} from './model'

// Preserve an editable selection between canvases and documents. Plain text
// destinations receive the visible labels instead of serialized internal IDs.
export const boardMime='application/x-mws-board'
const prefix='mws-whiteboard/v1:'
export function selectionData(items:Item[],source:Scene,whole?:{source:string}){
  const scene=whole?source:{...blankScene(source.title),items,theme:source.theme}
  const json=JSON.stringify(scene)
  const card=document.createElement('div')
  card.dataset.type='whiteboard'
  card.dataset.boardScene=json
  if(whole?.source)card.dataset.source=whole.source
  card.append(boardSVG(scene))
  const labels=boardText({...scene,title:''}).trim()
  return {html:card.outerHTML,text:labels||source.title,custom:prefix+json}
}
type Clip=ReturnType<typeof selectionData>
export function setClipboard(data:DataTransfer,value:Clip){
  data.setData('text/plain',value.text)
  data.setData('text/html',value.html)
  data.setData(boardMime,value.custom)
}
export async function writeClipboard(value:Clip){
  if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw Error('不支持剪贴板')
  await navigator.clipboard.write([new ClipboardItem({
    'text/plain':new Blob([value.text],{type:'text/plain'}),
    'text/html':new Blob([value.html],{type:'text/html'}),
  })])
}
export function clipboardScene(custom:string,html:string,plain:string){
  const encoded=custom||plain
  if(encoded.startsWith(prefix))return readScene(encoded.slice(prefix.length))
  if(!html||html.length>MAX_FILE*4||!html.includes('data-board-scene'))return
  // Parse into an inert template. Only take our schema, never the supplied SVG/HTML.
  const template=document.createElement('template')
  template.innerHTML=html
  const node=template.content.querySelector('[data-type=whiteboard][data-board-scene]')
  if(node)return readScene(node.getAttribute('data-board-scene'))
}

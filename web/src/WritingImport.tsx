import {useEffect,useRef,type DragEvent} from 'react'
import {createPortal} from 'react-dom'
import {FileCode,FileText,Folder} from 'lucide-react'
import {markdownFileBody,readMarkdown} from './formats'

export type ImportFile={file:File;path:string}
export type ImportNode={name:string;children:ImportNode[]}|ImportFile
export type ImportDestination={parent:string;before?:string;append?:boolean}
export type DropDestination=ImportDestination&{kind:'page'|'folder'|'slot';sidebar:boolean;rect:DOMRect}

const supported=/\.(md|markdown|xml)$/i
const picture=/\.(png|jpe?g|gif|webp)$/i
const ignored=(part:string)=>part.startsWith('.')||part==='node_modules'||part==='target'

export function importTree(files:ImportFile[]):ImportNode[]{
 const root={name:'',children:[] as ImportNode[]}
 const folders=new Map<string,typeof root>([['',root]])
 const paths=new Set<string>()
 const documents=files.filter(entry=>supported.test(entry.file.name)).sort((a,b)=>a.path.localeCompare(b.path,undefined,{sensitivity:'base'}))
 for(const entry of documents){
  const parts=entry.path.split('/'),names=parts.slice(0,-1)
  if(parts.some(part=>!part||ignored(part))||names.length>33||paths.has(entry.path))continue
  paths.add(entry.path)
  if(paths.size>2000)throw new Error('一次最多导入 2000 篇文档。')
  let path='',parent=root
  for(const name of names){
   path+=(path?'/':'')+name
   let folder=folders.get(path)
   if(!folder){folder={name,children:[]};folders.set(path,folder);parent.children.push(folder)}
   parent=folder
  }
  parent.children.push(entry)
 }
 const sortFoldersFirst=(nodes:ImportNode[])=>{
  nodes.sort((a,b)=>Number('file' in a)-Number('file' in b))
  nodes.forEach(node=>{if('children' in node)sortFoldersFirst(node.children)})
 }
 sortFoldersFirst(root.children)
 return root.children
}

export function selectedFiles(files:FileList):ImportFile[]{
 return Array.from(files,file=>({file,path:file.webkitRelativePath||file.name}))
}

// Drag data is readable only during the drop event. Capture entries before awaiting.
export function droppedFiles(data:DataTransfer):Promise<ImportFile[]>{
 const fallback=selectedFiles(data.files)
 const entries=Array.from(data.items).filter(item=>item.kind==='file').map(item=>({entry:item.webkitGetAsEntry?.(),file:item.getAsFile()}))
 if(!entries.some(({entry})=>entry?.isDirectory))return Promise.resolve(fallback)
 return (async()=>{
  const files:ImportFile[]=[]
  let count=0
  const add=(file:File,path:string)=>{
   if(supported.test(file.name)&&++count>2000)throw new Error('一次最多导入 2000 篇文档。')
   files.push({file,path})
  }
  const read=async(entry:FileSystemEntry,parent='',depth=0)=>{
   if(depth>33)return
   if(entry.isDirectory&&entry.name==='.obsidian'){
    try{
     const config=await new Promise<FileSystemEntry>((resolve,reject)=>(entry as FileSystemDirectoryEntry).getFile('app.json',{},resolve,reject))
     const file=await new Promise<File>((resolve,reject)=>(config as FileSystemFileEntry).file(resolve,reject))
     files.push({file,path:parent+'.obsidian/app.json'})
    }catch{}
    return
   }
   if(ignored(entry.name))return
   const path=parent+entry.name
   if(entry.isFile){
    if(supported.test(entry.name)||picture.test(entry.name)){
     const file=await new Promise<File>((resolve,reject)=>(entry as FileSystemFileEntry).file(resolve,reject))
     add(file,path)
    }
   }else if(entry.isDirectory){
    const reader=(entry as FileSystemDirectoryEntry).createReader()
    for(;;){
     const batch=await new Promise<FileSystemEntry[]>((resolve,reject)=>reader.readEntries(resolve,reject))
     if(batch.length===0)break
     for(const child of batch)await read(child,path+'/',depth+1)
    }
   }
  }
  for(const {entry,file} of entries){if(entry)await read(entry);else if(file)add(file,file.name)}
  return files
 })()
}

function pathInSelection(path:string,source:string){
 const location=new URL(path.split('/').map(encodeURIComponent).join('/'),'https://import.invalid/')
 try{const url=new URL(source,location);return url.origin===location.origin?decodeURIComponent(url.pathname.slice(1)):''}catch{return ''}
}

const documentBytes=10*1024*1024
const portableMarkdownBytes=64*1024*1024

export async function readImportText(file:File){
 const xml=/\.xml$/i.test(file.name)
 if(xml&&file.size>documentBytes)throw new Error('文档不能超过 10MB')
 if(file.size>portableMarkdownBytes)throw new Error('含内嵌图片的 Markdown 文件不能超过 64MB')
 const title=file.name.replace(/\.(md|markdown|xml)$/i,'')
 const text=(await file.text()).replace(/^\uFEFF/,'')
 return xml?{title,text}:markdownFileBody(title,text)
}

// Keep binary payloads out of the Markdown parser. Only URLs that actually
// become image sources are attachments. Fenced examples remain literal text.
function markdownWithImages(text:string){
 const prefix='data:image/png;base64,'+crypto.randomUUID().replaceAll('-','')
 const images=new Map<string,string>()
 const compact=text.replace(/data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/]+={0,2}/gi,src=>{
  const key=prefix+images.size+'='
  images.set(key,src)
  return key
 })
 const tooLarge=()=>new Error('Markdown 正文不能超过 10MB')
 let bytes=new Blob([compact]).size
 if(bytes>documentBytes)throw tooLarge()
 const template=document.createElement('template')
 template.innerHTML=readMarkdown(compact)
 const sources=new Set(Array.from(template.content.querySelectorAll('img[src]'),img=>img.getAttribute('src')))
 for(const [key,src] of images){
  if(!sources.has(key))bytes+=src.length-key.length
 }
 if(bytes>documentBytes)throw tooLarge()
 const restore=(html:string)=>images.size?html.replace(new RegExp(prefix+'\\d+=','g'),key=>images.get(key)??key):html
 return {template,images,restore}
}

function embeddedImage(src:string){
 const comma=src.indexOf(',')
 const mime=src.slice(5,src.indexOf(';')).toLowerCase().replace('image/jpg','image/jpeg')
 const base64=src.slice(comma+1)
 if(base64.length>Math.ceil(20*1024*1024/3)*4)throw new Error('内嵌图片不能超过 20MB')
 let binary:string
 try{binary=atob(base64)}catch{throw new Error('内嵌图片编码无效')}
 const bytes=new Uint8Array(binary.length)
 for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i)
 return new File([bytes],'image.'+mime.slice(6),{type:mime})
}

// Quiet.md resolves standalone Obsidian embeds relative to the note, then the vault.
export function importImageResolver(files:ImportFile[],upload:(file:File)=>Promise<string>){
 const resources=new Map(files.map(entry=>[entry.path,entry.file]))
 const uploaded=new Map<string,string>(),byName=new Map<string,string[]>(),configPaths=new Map<string,Promise<string>>()
 for(const path of resources.keys()){
  const name=path.split('/').at(-1)!.toLowerCase()
  if(picture.test(name))byName.set(name,[...(byName.get(name)??[]),path])
 }
 const asset=async(key:string)=>{
  const file=resources.get(key)
  if(!file)return ''
  const cached=uploaded.get(key)
  if(cached)return cached
  try{const url=await upload(file);uploaded.set(key,url);return url}catch{return ''}
 }
 const attachmentFolder=(vault:string)=>{
  const known=configPaths.get(vault)
  if(known)return known
  const config=resources.get(vault+'.obsidian/app.json')
  const result=config?config.text().then(text=>{
   const folder=(JSON.parse(text) as {attachmentFolderPath?:unknown}).attachmentFolderPath
   return typeof folder==='string'?folder:''
  }).catch(()=>''):Promise.resolve('')
  configPaths.set(vault,result)
  return result
 }
 return async(text:string,path:string)=>{
  const {template,images,restore}=markdownWithImages(text)
  const localized=new Map<string,string>()
  let missing=false
  for(const image of template.content.querySelectorAll('img[src]')){
   const src=image.getAttribute('src')||''
   const embedded=images.get(src)
   if(embedded){
    const url=localized.get(embedded)??await upload(embeddedImage(embedded))
    localized.set(embedded,url)
    image.setAttribute('src',url)
    continue
   }
   if(/^(?:https?:|data:|\/\/)/i.test(src))continue
   const url=await asset(pathInSelection(path,src))
   if(url)image.setAttribute('src',url);else missing=true
  }
  const directories=path.split('/').slice(0,-1)
  const ancestors=directories.map((_,i)=>directories.slice(0,i+1).join('/')+'/')
 const vault=ancestors.slice().reverse().find(dir=>resources.has(dir+'.obsidian/app.json'))??ancestors[0]
  for(const paragraph of template.content.querySelectorAll('p')){
   const match=/^!\[\[([^\[\]]+)\]\]$/.exec(paragraph.textContent?.trim()||'')
   if(!match)continue
   const [name,size]=match[1].split('|').map(value=>value.trim())
   if(!name||/[#^]/.test(name)||!picture.test(name))continue
   const candidates=[pathInSelection(path,name)]
   if(vault){
    const attachment=await attachmentFolder(vault)
    if(attachment){
     const base=attachment==='.'||attachment.startsWith('./')?path:vault
     const folder=attachment.replace(/^\//,'').replace(/\/$/,'')
     candidates.push(pathInSelection(base,folder+'/'+name))
    }
    candidates.push(pathInSelection(vault,name))
    const matches=byName.get(name.split('/').at(-1)!.toLowerCase())?.filter(path=>path.startsWith(vault))??[]
    if(matches.length===1)candidates.push(matches[0])
   }
   const key=candidates.find(candidate=>resources.has(candidate))
   if(!key)continue
   const url=await asset(key)
   if(!url){missing=true;continue}
   const image=document.createElement('img')
   image.src=url;image.alt=''
   const width=Number(size?.split('x')[0])
   if(Number.isFinite(width)&&width>0)image.setAttribute('width',String(width))
   paragraph.replaceWith(image)
  }
  return {html:restore(template.innerHTML),missing}
 }
}

export function importDropAt(event:DragEvent,folder:string,sidebarOpen:boolean,libraryView:boolean,items:readonly {id:string;kind:string;parent:string;deleted:boolean}[]):DropDestination|null{
 if(!event.dataTransfer.types.includes('Files'))return null
 const el=event.target as Element
 const sidebar=sidebarOpen?el.closest('#workspace-sidebar'):null
 if(sidebar){
  const tree=sidebar.querySelector('.sidebar-tree'),row=el.closest<HTMLElement>('[data-tree-id]')
  const item=items.find(item=>item.id===row?.dataset.treeId&&!item.deleted)
  if(row&&item){
   const rect=row.getBoundingClientRect(),offset=event.clientY-rect.top
   if(item.kind==='folder'&&(row.classList.contains('sidebar-sticky-row')||offset>5&&offset<26))return {parent:item.id,kind:'folder',sidebar:true,append:true,rect}
  }
  if(tree&&el.closest('.sidebar-tree')){
   const bounds=tree.getBoundingClientRect()
   const rows=Array.from(tree.querySelectorAll<HTMLElement>('.sidebar-drag-row')).map(row=>({row,rect:row.getBoundingClientRect()})).filter(({rect})=>rect.bottom>bounds.top&&rect.top<bounds.bottom)
   const next=rows.find(({rect})=>event.clientY<rect.top+15)
   const before=items.find(item=>item.id===next?.row.dataset.treeId&&!item.deleted)
   if(next&&before)return {parent:before.parent,before:before.id,kind:'slot',sidebar:true,rect:next.rect}
   if(rows.length){
    const last=rows.at(-1)!.rect
    return {parent:'',append:true,kind:'slot',sidebar:true,rect:new DOMRect(bounds.left,Math.min(last.bottom,bounds.bottom),bounds.width,0)}
   }
  }
  return {parent:'',kind:'page',sidebar:true,rect:sidebar.getBoundingClientRect()}
 }
 const home=libraryView?el.closest('.native-home'):null
 if(!home)return null
 const card=el.closest<HTMLElement>('[data-folder-id]')
 if(card?.dataset.folderId&&!card.classList.contains('batch-disabled'))return {parent:card.dataset.folderId,kind:'folder',sidebar:false,rect:card.getBoundingClientRect()}
 return {parent:folder,kind:'page',sidebar:false,rect:home.getBoundingClientRect()}
}

export function ImportDropHint({target}:{target:DropDestination}){
 const {kind,rect,sidebar}=target
 return createPortal(<div aria-hidden="true" data-import-drop={kind} className={`writing-import-drop ${kind}`} style={{left:rect.left,top:rect.top,width:rect.width,height:kind==='slot'?2:rect.height}}>{kind==='page'&&!sidebar&&<span>松开以导入</span>}</div>,document.body)
}

export type ImportKind='markdown'|'folder'|'xml'
export function ImportMenu({anchor,onPick,onClose}:{anchor:HTMLButtonElement;onPick:(kind:ImportKind)=>void;onClose:()=>void}){
 const ref=useRef<HTMLDivElement>(null)
 const rect=anchor.getBoundingClientRect()
 useEffect(()=>{
  const items=()=>Array.from(ref.current?.querySelectorAll('button')||[])
  items()[0]?.focus()
  const outside=(event:PointerEvent)=>{if(!ref.current?.contains(event.target as Node)&&!anchor.contains(event.target as Node))onClose()}
  const key=(event:KeyboardEvent)=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();anchor.focus()}
   if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    event.preventDefault()
    const rows=items(),index=rows.indexOf(document.activeElement as HTMLButtonElement)
    rows[(index+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus()
   }
  }
  window.addEventListener('pointerdown',outside)
  window.addEventListener('keydown',key,true)
  window.addEventListener('resize',onClose)
  return()=>{window.removeEventListener('pointerdown',outside);window.removeEventListener('keydown',key,true);window.removeEventListener('resize',onClose)}
 },[anchor,onClose])
 return createPortal(<div ref={ref} className="writing-import-menu" role="menu" aria-label="导入文档" style={{left:Math.max(8,Math.min(rect.right-210,innerWidth-218)),top:rect.bottom+114<=innerHeight?rect.bottom+4:rect.top-110}}>
  <button role="menuitem" onClick={()=>onPick('markdown')}><FileText size={16}/>导入 Markdown 文件…</button>
  <button role="menuitem" onClick={()=>onPick('folder')}><Folder size={16}/>导入文件夹…</button>
  <button role="menuitem" onClick={()=>onPick('xml')}><FileCode size={16}/>导入 DocxXML…</button>
 </div>,document.body)
}

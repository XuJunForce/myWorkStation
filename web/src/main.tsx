import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorContent, useEditor, useEditorState, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {DOMSerializer} from '@tiptap/pm/model'
import { generateJSON, generateHTML } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import {SourceTables} from './SourceTable'
import {TableControls} from './TableControls'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'
import { Home, Search, Plus, FolderPlus, FileText, ChevronRight, ChevronDown, Folder, Star, Trash2, Upload, Download, PanelLeftClose, PanelLeftOpen, MoreHorizontal, ArrowLeft, Bold, Italic, Strikethrough, List, ListOrdered, ListTodo, Quote, Code, ImagePlus, Table2, Undo2, Redo2, Link, Check, X, Sun, Moon, ArrowUpRight, RotateCcw, HardDrive, FolderInput, Heading1, Heading2, Eye, Pencil, Pin, PinOff, Copy, Printer, Settings, Activity, Bot, MessageSquareText } from 'lucide-react'
import { readMarkdown, readXML, markdownFromHTML, download } from './formats'
import { SlashMenu } from './SlashMenu'
import { MoreMenu, type MenuAnchor } from './MoreMenu'
import { SearchDialog } from './SearchDialog'
import { HomeView } from './HomeView'
import { SidebarTree } from './SidebarTree'
import { MoveDialog } from './MoveDialog'
import { Callout, Column, Columns, Attachment, Video } from './blocks'
import {DocumentInfo,charCount} from './DocumentInfo'
import {FindPanel,FindHighlight} from './FindPanel'
import {DocumentLayout,ReadingGuard,type PageWidth} from './DocumentLayout'
import {PageWidthControl} from './PageWidthControl'
import {DocumentSubmenu} from './DocumentSubmenu'
import {printDocument} from './printDocument'
import {SettingsView} from './SettingsView'
import {usePreferences,themeWidths} from './preferences'
import {useShortcutDispatcher,shortcutHint} from './shortcuts'
import {ShortcutHelp} from './ShortcutHelp'
import {SourceCodeBlock} from './CodeBlock'
import {SourceFocus} from './SourceFocus'
import {SourceNest} from './SourceNesting'
import {BlockControls} from './BlockControls'
import {SourceBlockSelection} from './BlockSelection'
import {BlockDrag} from './BlockDrag'
import {SourceFolding} from './SourceFolding'
import {SourceTextDrag} from './SourceTextDrag'
import {SourceHistory} from './SourceHistory'
import {Equation} from './Equation'
import {EquationClipboard} from './EquationClipboard'
import {EquationEditor} from './EquationEditor'
import {convertSourceSelection} from './SourceConversion'
import {BlockFolds} from './BlockFolds'
import {MonitorView,LiveTelemetryPill,type MonitorBoard,type MonitorWidget} from './MonitorView'
import {CompanionDrawer,AgentHubView,type DocComment} from './CompanionDrawer'
import './style.css'
import './nativeThemes.css'
import './stickyTable.css'

type WorkspaceMode='writing'|'monitor'|'agents'

type Item={topPinned?:boolean;width?:PageWidth;reading?:boolean;catalogueOpen?:boolean;id:string;kind:'note'|'folder';parent:string;title:string;content?:JSONContent;text:string;revision:number;updated:string;created?:string;order?:number;deleted:boolean;pinned:boolean;original?:string;warning?:string}
type View='home'|'folder'|'note'|'starred'|'trash'|'search'
const empty={type:'doc',content:[{type:'paragraph'}]}
async function api<T>(path:string, options?:RequestInit):Promise<T>{const r=await fetch('/api/'+path,options);const data=await r.json();if(!r.ok)throw new Error(data.error||'请求失败');return data}
const json=(body:unknown,method='POST')=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
const relativeDate=(s:string)=>new Date(s).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
const recoveryKey=(id:string)=>'mws-draft-'+id
const displayTitle=(item?:Pick<Item,'title'>)=>item?.title.trim()||'未命名文档'
function App(){
 const {prefs,dark,change:changePreferences}=usePreferences()
 const [shortcutHelp,setShortcutHelp]=useState(false)
 const [settingsOpen,setSettingsOpen]=useState(false)
 const settingsScroll=useRef(0)
 const [items,setItems]=useState<Item[]>([]),itemsRef=useRef<Item[]>([])
 const [view,setView]=useState<View>('home'),[active,setActive]=useState(''),[folder,setFolder]=useState(''),[query,setQuery]=useState('')
 const [ready,setReady]=useState(false),[status,setStatus]=useState('已保存到本机'),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [sidebar,setSidebar]=useState(true),[menu,setMenu]=useState<MenuAnchor|null>(null),[searchOpen,setSearchOpen]=useState(false),[busy,setBusy]=useState(false)
 const [pinsClosed,setPinsClosed]=useState(localStorage.getItem('mws-pins-closed')==='true')
 const [modeBusy,setModeBusy]=useState(false)
 const [infoId,setInfoId]=useState<string|null>(null)
 const [find,setFind]=useState<{replace:boolean;token:number}|null>(null)
 const openFind=(replace=false)=>{setMenu(null);setFind({replace:replace&&!itemsRef.current.find(x=>x.id===activeRef.current)?.reading,token:Date.now()})}
 const [treeReveal,setTreeReveal]=useState<{id:string;token:number}|null>(null)
 const [moveRequest,setMoveRequest]=useState<{ids:string[];onMoved?:()=>void}|null>(null)
 const [renamingFolder,setRenamingFolder]=useState<string|null>(null)
 const [dialog,setDialog]=useState<{title:string;value:string;submit:(value:string)=>Promise<void>}|null>(null)
 const [workspaceMode,setWorkspaceMode]=useState<WorkspaceMode>('writing')
 const [monitorBoard,setMonitorBoard]=useState<MonitorBoard|null>(null)
 const [monitorGroup,setMonitorGroup]=useState<string>('all')
 const [companionOpen,setCompanionOpen]=useState(false)
 const [companionTab,setCompanionTab]=useState<'comments'|'agent'|'monitor'>('comments')
 const [agentPrompt,setAgentPrompt]=useState('')
 const [comments,setComments]=useState<DocComment[]>(()=>{try{return JSON.parse(localStorage.getItem('mws-doc-comments')||'[]')}catch{return []}})
 const addComment=(c:Omit<DocComment,'id'|'created'>)=>{
  const next:DocComment={...c,id:'cmt-'+Date.now(),created:new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}
  setComments(prev=>{const updated=[next,...prev];try{localStorage.setItem('mws-doc-comments',JSON.stringify(updated))}catch{};return updated})
 }
 const refreshMonitor=async(force=false)=>{try{const b=await api<MonitorBoard>('monitor'+(force?'?force=1':''));setMonitorBoard(b)}catch{}}
 useEffect(()=>{void refreshMonitor(false);const iv=setInterval(()=>void refreshMonitor(false),10000);return()=>clearInterval(iv)},[])
 const activeRef=useRef(''), timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined), pending=useRef<Record<string,Partial<Item>>>({}), queue=useRef(Promise.resolve()), inputFile=useRef<HTMLInputElement>(null),imageFile=useRef<HTMLInputElement>(null),searchRef=useRef<HTMLInputElement>(null)
 const slashKey=useRef<((event:KeyboardEvent)=>boolean)|null>(null),creating=useRef(false),attachmentFile=useRef<HTMLInputElement>(null),focusNewNote=useRef('')
 const updateItems=(xs:Item[])=>{itemsRef.current=xs;setItems(xs)}
 const putLocal=(x:Item)=>updateItems([...itemsRef.current.filter(v=>v.id!==x.id),x])
 const persistDraft=(key:string,patch:Partial<Item>)=>{
  pending.current[key]={...pending.current[key],...patch}
  const current=itemsRef.current.find(x=>x.id===key)
  try{localStorage.setItem(recoveryKey(key),JSON.stringify({revision:current?.revision,patch:pending.current[key]}))}catch{setError('浏览器草稿空间不足，请立即保存或导出。')}
  setStatus('尚未保存');clearTimeout(timer.current);timer.current=setTimeout(()=>void flush().catch(()=>{}),600)
 }
 const flush=():Promise<void>=>{
  clearTimeout(timer.current)
  const task=queue.current.catch(()=>{}).then(async()=>{
   for(const key of Object.keys(pending.current)){
    const patch=pending.current[key],current=itemsRef.current.find(x=>x.id===key);if(!current)continue
    delete pending.current[key];setStatus('正在保存…')
    try{
     const saved=await api<Item>('items/'+key,json({...current,...patch},'PUT'))
     const newer=pending.current[key]
     putLocal({...saved,...newer})
     if(!newer)localStorage.removeItem(recoveryKey(key));else localStorage.setItem(recoveryKey(key),JSON.stringify({revision:saved.revision,patch:newer}))
     setStatus(Object.keys(pending.current).length?'尚未保存':'已保存到本机');setError('')
    }catch(e){pending.current[key]={...patch,...pending.current[key]};setStatus('保存失败 · 草稿已保留');setError(String((e as Error).message));throw e}
   }
  });queue.current=task;return task
 }
 const editor=useEditor({extensions:[EquationClipboard.configure({onError:message=>setNotice(message)}),Equation,SourceHistory,SourceFolding,SourceTextDrag,SourceBlockSelection,SourceNest,SourceFocus,SourceCodeBlock,ReadingGuard,FindHighlight,Callout,Column,Columns,Attachment,Video,StarterKit.configure({undoRedo:false,codeBlock:false,trailingNode:{notAfter:['heading','sourceNest']},heading:{levels:[1,2,3,4,5]},link:{openOnClick:false}}),Image.configure({allowBase64:true}),SourceTables,TaskList,TaskItem.configure({nested:true,HTMLAttributes:{'data-type':'taskItem'}}),Placeholder.configure({placeholder:'从这里开始书写，输入 / 插入内容…'})],content:empty,onUpdate:({editor})=>{const key=activeRef.current;if(!key)return;const patch={content:editor.getJSON(),text:editor.getText()};const current=itemsRef.current.find(x=>x.id===key);if(current)putLocal({...current,...patch});persistDraft(key,patch)},editorProps:{handleKeyDown:(_view,event)=>{if(editor&&!editor.isEditable){if(event.key==='e'&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();void setReading(false);return true}if(event.key.length===1&&!event.metaKey&&!event.ctrlKey||['Backspace','Delete','Enter','Tab'].includes(event.key)){event.preventDefault();setNotice('当前为阅读模式，请切换为编辑模式后重试');return true}return false}return slashKey.current?.(event)||false},attributes:{class:'writing-area','aria-label':'文档正文',tabindex:'0'},handlePaste:(_view,event)=>{if(editor&&!editor.isEditable)return true;const file=Array.from(event.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));if(file){event.preventDefault();void addImage(file);return true}return false},handleDrop:(_view,event)=>{if(editor&&!editor.isEditable)return true;const files=Array.from(event.dataTransfer?.files||[]);if(files.length){event.preventDefault();for(const f of files)if(f.type.startsWith('image/'))void addImage(f);return true}return false}}})
 useLayoutEffect(()=>{if(view==='note'&&active&&focusNewNote.current===active&&editor){focusNewNote.current='';editor.view.focus()}},[view,active,editor])
 const selection=useEditorState({editor,selector:({editor})=>({canUndo:editor?.can().undo(),canRedo:editor?.can().redo(),bold:editor?.isActive('bold'),italic:editor?.isActive('italic'),strike:editor?.isActive('strike'),bullet:editor?.isActive('bulletList'),task:editor?.isActive('taskList'),table:editor?.isActive('table')})})
 useEffect(()=>{api<Item[]>('items').then(xs=>{
  for(const x of xs){const raw=localStorage.getItem(recoveryKey(x.id));if(!raw)continue;try{const draft=JSON.parse(raw);if(draft.revision===x.revision){Object.assign(x,draft.patch);pending.current[x.id]=draft.patch;setNotice('已恢复上次未保存的草稿，请检查后点击保存。');setStatus('尚未保存')}else {localStorage.setItem('mws-draft-conflict-'+x.id+'-'+Date.now(),raw);localStorage.removeItem(recoveryKey(x.id));setNotice('发现与当前版本冲突的本地草稿，已单独归档。请下载草稿备份后处理。')}}catch{setNotice('发现无法解析的草稿，请先下载草稿备份。')}}
  updateItems(xs);setReady(true)
 }).catch(e=>setError(e.message))},[])
 useLayoutEffect(()=>{if(!settingsOpen){const el=document.querySelector('.document-scroll');if(el)el.scrollTop=settingsScroll.current;if(activeRef.current)editor?.view.focus()}},[settingsOpen])
 const openSettings=async()=>{try{await flush();settingsScroll.current=document.querySelector('.document-scroll')?.scrollTop||0;setMenu(null);setSettingsOpen(true)}catch{}}
 useEffect(()=>{const handler=(e:BeforeUnloadEvent)=>{if(Object.keys(pending.current).length){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler)},[])

 const navigate=async(next:View,key='')=>{try{await flush();setFind(null);setMenu(null);if(next==='note'){const x=itemsRef.current.find(i=>i.id===key);if(!x||x.deleted)return false;activeRef.current='';editor?.commands.setContent(x.content||empty,{emitUpdate:false});editor?.setEditable(!x.reading,false);activeRef.current=key;setActive(key);setFolder(x.parent)}else{activeRef.current='';setActive('');if(next==='folder')setFolder(key);if(next==='home')setFolder('')}setView(next);setWorkspaceMode('writing');return true}catch{return false}}
 const openSearch=()=>{setMenu(null);setSearchOpen(true)}
 const create=async(kind:'note'|'folder',title:string,parent=folder)=>{
  if(creating.current)return
  creating.current=true
  try{await flush();const x=await api<Item>('items',json({kind,title:title.trim(),parent,text:'',content:kind==='note'?empty:undefined}));putLocal(x);if(kind==='note'){focusNewNote.current=x.id;await navigate('note',x.id)}else{await navigate('folder',x.id);setSidebar(true);setRenamingFolder(x.id)}}finally{creating.current=false}
 }
 const askCreate=(kind:'note'|'folder',destination?:string)=>{
  const parent=destination??((view==='folder'||view==='note')?folder:'')
  if(kind==='note'){void create('note','',parent).catch(e=>setError(e.message));return}
  void create('folder','未命名文件夹',parent).catch(e=>setError(e.message))
 }
 const openLink=()=>editor?.isEditable&&setDialog({title:'网页链接（https://…，留空移除）',value:editor?.getAttributes('link').href||'',submit:async value=>{if(!value){editor?.chain().focus().extendMarkRange('link').unsetLink().run();return}if(!/^https?:\/\//.test(value))throw new Error('请输入 http:// 或 https:// 网页链接');editor?.chain().focus().extendMarkRange('link').setLink({href:value}).run()}})
 async function addAttachment(file:File){
  const target=activeRef.current;if(!target||!editor?.isEditable)return
  try{const form=new FormData();form.append('file',file);const saved=await api<{url:string;type:string}>('upload?kind=attachment',{method:'POST',body:form});if(target!==activeRef.current){setNotice('文档已切换，请返回后重新插入附件。');return}
   editor.chain().focus().createParagraphNear().insertContent(saved.type.startsWith('video/')?{type:'localVideo',attrs:{src:saved.url,name:file.name}}:{type:'attachment',attrs:{src:saved.url,name:file.name,size:file.size}}).run()
  }catch(e){setError((e as Error).message)}
 }
 const change=async(key:string,patch:Partial<Item>)=>{await flush();const x=itemsRef.current.find(i=>i.id===key);if(!x)return;const saved=await api<Item>('items/'+key,json({...x,...patch},'PUT'));putLocal(saved)}
 const setReading=async(reading:boolean)=>{if(modeBusy||!activeRef.current)return;setModeBusy(true);try{await change(activeRef.current,{reading});editor?.setEditable(!reading,false);setFind(null);setMenu(null);setNotice(reading?'已切换为阅读模式':'已切换为编辑模式')}catch(e){setError((e as Error).message)}finally{setModeBusy(false)}}
 const duplicateItems=async(ids:string[],open=false)=>{
  await flush();const revisions=Object.fromEntries(ids.map(id=>[id,itemsRef.current.find(x=>x.id===id)?.revision]))
  const task=queue.current.catch(()=>{}).then(async()=>{const result=await api<{items:Item[];created:string[]}>('duplicate',json({ids,revisions}));updateItems(result.items.map(x=>({...x,...pending.current[x.id]})));return result.created})
  queue.current=task.then(()=>{});const created=await task;setMenu(null)
  if(open&&created[0]){const item=itemsRef.current.find(x=>x.id===created[0])!;await navigate(item.kind==='folder'?'folder':'note',item.id)}
 }
 const printNote=async(key:string,pdf=false)=>{await flush();const item=itemsRef.current.find(x=>x.id===key);if(!item||!editor)return;setMenu(null);if(pdf)setNotice('请在打印窗口中选择“另存为 PDF”');await printDocument(item.title,generateHTML(item.content||empty,editor.options.extensions))}
 const copyMarkdown=async(key:string)=>{await flush();const item=itemsRef.current.find(x=>x.id===key);if(!item||!editor)return;const selected=key===activeRef.current&&!editor.state.selection.empty;let html=generateHTML(item.content||empty,editor.options.extensions);if(selected){const holder=document.createElement('div');holder.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.selection.content().content));html=holder.innerHTML}const body=await markdownFromHTML(html);await navigator.clipboard.writeText((!selected&&item.title.trim()?'# '+item.title+'\n\n':'')+body+'\n');setMenu(null);setNotice('已复制为 Markdown')}
 const closeMove=()=>{setMoveRequest(null);if(activeRef.current)editor?.commands.focus()}
 const openMove=(ids:string[],onMoved?:()=>void)=>{setMenu(null);setMoveRequest({ids,onMoved})}
 const moveInTree=async(id:string,parent:string,before='')=>{
  await flush()
  const task=queue.current.catch(()=>{}).then(async()=>{
   const item=itemsRef.current.find(x=>x.id===id);if(!item)throw new Error('移动的项目不存在')
   const saved=await api<Item[]>('move',json({id,parent,before,revision:item.revision}))
   updateItems(saved.map(x=>({...x,...pending.current[x.id]})))
   const opened=saved.find(x=>x.id===activeRef.current);if(opened)setFolder(opened.parent)
  })
  queue.current=task;await task
 }
 const remove=async(x:Item)=>{try{await change(x.id,{deleted:true});if(x.id===active||(x.id===folder&&view==='folder'))await navigate('home');setNotice('已移入回收站，可以随时恢复。')}catch(e){setError((e as Error).message)}}
 async function addImage(file:File){const target=activeRef.current;if(!target||!editor?.isEditable)return;try{const form=new FormData();form.append('file',file);const saved=await api<{url:string}>('upload',{method:'POST',body:form});if(target!==activeRef.current){setNotice('文档已切换，请返回后重新插入图片。');return}editor?.chain().focus().setImage({src:saved.url,alt:file.name}).run()}catch(e){setError((e as Error).message)}}
 const importFiles=async(files:FileList|null)=>{if(!files)return;setBusy(true);try{await flush();let count=0;for(const file of Array.from(files)){
  if(!/\.(md|markdown|xml)$/i.test(file.name))throw new Error('请选择 .md、.markdown 或 .xml 文件')
  if(file.size>10*1024*1024)throw new Error('文档不能超过 10MB')
  const text=await file.text();let title=file.name.replace(/\.(md|markdown|xml)$/i,''),html='',warning='',original=''
  if(/\.xml$/i.test(file.name)){const parsed=readXML(text);html=parsed.html;title=parsed.title.trim()||title;warning=parsed.warning;const form=new FormData();form.append('file',file);original=(await api<{id:string}>('upload?kind=original',{method:'POST',body:form})).id}
  else {html=await readMarkdown(text);if(/!\[[^\]]*\]\((?!https?:|data:)[^)]+\)/.test(text))warning='此 Markdown 含本地图片路径，请单独上传对应图片。'}
  // Parse through the same schema without replacing the active document.
  const content=generateJSON(html,editor!.options.extensions)
  const temp=document.createElement('div');temp.innerHTML=html
  const x=await api<Item>('items',json({kind:'note',parent:(view==='folder'||view==='note')?folder:'',title:title.slice(0,200),content,text:temp.textContent||'',warning,original}));putLocal(x);count++;await navigate('note',x.id)
 }setNotice(`已导入 ${count} 篇文档。`)}catch(e){setError((e as Error).message)}finally{setBusy(false);if(inputFile.current)inputFile.current.value=''}}
 const exportNote=async(key=active)=>{const item=itemsRef.current.find(x=>x.id===key);if(!item||!editor)return;try{const html=key===active?editor.getHTML():generateHTML(item.content||empty,editor.options.extensions);const body=await markdownFromHTML(html);download(`${item.title.trim()?'# '+item.title+'\n\n':''}${body}\n`,displayTitle(item).replace(/[\\/:*?"<>|]/g,'-')+'.md');setMenu(null)}catch(e){setError((e as Error).message)}}
 const backupDrafts=()=>{const drafts:Record<string,string>={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i)!;if(k.startsWith('mws-draft-'))drafts[k]=localStorage.getItem(k)!}download(JSON.stringify(drafts,null,2),'myWorkStation-草稿备份.json','application/json')}
 const current=items.find(x=>x.id===active),parent=items.find(x=>x.id===folder),live=items.filter(x=>!x.deleted),notes=live.filter(x=>x.kind==='note')
 const shown=items.filter(x=>view==='trash'?x.deleted:!x.deleted&&(view==='starred'?x.pinned:view==='search'?(displayTitle(x)+' '+x.text).toLocaleLowerCase().includes(query.toLocaleLowerCase()):view==='folder'?x.parent===folder:true)).sort((a,b)=>Number(b.kind==='folder')-Number(a.kind==='folder')||b.updated.localeCompare(a.updated))
 const reading=!!current?.reading
 const title=view==='home'?'我的文档':view==='starred'?'收藏':view==='trash'?'回收站':view==='search'?'搜索文档':parent?.title||'我的文档'
 const menuItem=menu?.target==='library'?(current||(view==='folder'?parent:undefined)):items.find(x=>x.id===menu?.target)
 const openMore=(event:React.MouseEvent<HTMLButtonElement>,target:string)=>{const trigger=event.currentTarget,rect=trigger.getBoundingClientRect();setMenu(menu?.target===target?null:{target,trigger,left:Math.max(8,Math.min(rect.left,window.innerWidth-248)),top:rect.bottom+5,above:rect.top})}
 const act=(fn:()=>Promise<unknown>)=>void fn().catch(e=>setError((e as Error).message))

 const convert=(kind:string,fallback:()=>unknown)=>{if(editor&&!convertSourceSelection(editor,kind))fallback()}
 const editCommand=(run:()=>unknown)=>{if(settingsOpen||!activeRef.current||!editor)return false;if(!editor.isEditable){setNotice('当前为阅读模式，请切换为编辑模式后重试');return true}run();return true}
 const docCommand=(run:()=>unknown)=>{if(settingsOpen||!activeRef.current)return false;run();return true}
 useShortcutDispatcher({
  NewDoc:()=>{setSettingsOpen(false);askCreate('note')},OpenSettings:()=>{void openSettings()},GoHome:()=>{setSettingsOpen(false);void navigate('home')},ToggleSidebar:()=>setSidebar(v=>!v),FocusSearch:()=>{if(settingsOpen)return false;openSearch()},ToggleShortcuts:()=>setShortcutHelp(v=>!v),ImportDoc:()=>inputFile.current?.click(),Save:()=>{void flush().catch(()=>{})},
  EditMode:()=>docCommand(()=>void setReading(false)),ReadMode:()=>docCommand(()=>void setReading(true)),FindInDoc:()=>docCommand(()=>openFind()),ReplaceInDoc:()=>docCommand(()=>openFind(true)),Print:()=>docCommand(()=>act(()=>printNote(activeRef.current))),
  Undo:()=>editCommand(()=>editor?.chain().focus().undo().run()),Redo:()=>editCommand(()=>editor?.chain().focus().redo().run()),CopyMarkdown:()=>docCommand(()=>act(()=>copyMarkdown(activeRef.current))),Link:()=>editCommand(openLink),
  Bold:()=>editCommand(()=>editor?.chain().focus().toggleBold().run()),Italic:()=>editCommand(()=>editor?.chain().focus().toggleItalic().run()),Underline:()=>editCommand(()=>editor?.chain().focus().toggleUnderline().run()),Strike:()=>editCommand(()=>editor?.chain().focus().toggleStrike().run()),InlineCode:()=>editCommand(()=>editor?.chain().focus().toggleCode().run()),
  TurnText:()=>editCommand(()=>convert('paragraph',()=>editor?.chain().focus().setParagraph().run())),...Object.fromEntries(([1,2,3,4,5] as const).map(level=>['TurnH'+level,()=>editCommand(()=>convert('h'+level,()=>editor?.chain().focus().setHeading({level}).run()))])),
  TurnOrdered:()=>editCommand(()=>convert('orderedList',()=>editor?.chain().focus().toggleOrderedList().run())),TurnBullet:()=>editCommand(()=>convert('bulletList',()=>editor?.chain().focus().toggleBulletList().run())),TurnTodo:()=>editCommand(()=>convert('taskList',()=>editor?.chain().focus().toggleTaskList().run())),TurnCode:()=>editCommand(()=>convert('codeBlock',()=>editor?.chain().focus().toggleCodeBlock().run())),TurnQuote:()=>editCommand(()=>convert('blockquote',()=>editor?.chain().focus().toggleBlockquote().run())),InsertDivider:()=>editCommand(()=>editor?.chain().focus().setHorizontalRule().run()),InsertTable:()=>editCommand(()=>editor?.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run()),
 })
 if(settingsOpen)return <><SettingsView prefs={prefs} onChange={changePreferences} onBack={()=>setSettingsOpen(false)} onHome={()=>{setSettingsOpen(false);void navigate('home')}} onTrash={()=>{setSettingsOpen(false);void navigate('trash')}} onImport={()=>inputFile.current?.click()} onBackup={()=>download(JSON.stringify({version:1,items:itemsRef.current},null,2),'myWorkStation-文档数据.json','application/json')} sidebar={sidebar} onSidebar={()=>setSidebar(!sidebar)}/><input ref={inputFile} type="file" accept=".md,.markdown,.xml" multiple hidden onChange={e=>void importFiles(e.target.files).then(()=>setSettingsOpen(false))}/></>
 return <div className={`app ${sidebar?'':'sidebar-hidden'}`}>
 <aside id="workspace-sidebar" className="sidebar" inert={!sidebar} aria-hidden={!sidebar}><button className="brand" onClick={()=>void navigate('home')}><span className="brand-icon">m<span>·</span></span><span>myWorkStation<small>个人写作空间</small></span></button>
 <div className="workspace-mode-bar" role="tablist" aria-label="工作台能力切换">
  <button type="button" role="tab" aria-selected={workspaceMode==='writing'} className={`workspace-mode-btn ${workspaceMode==='writing'?'active':''}`} onClick={()=>setWorkspaceMode('writing')}><FileText size={13}/><span>写作空间</span></button>
  <button type="button" role="tab" aria-selected={workspaceMode==='monitor'} className={`workspace-mode-btn ${workspaceMode==='monitor'?'active':''}`} onClick={()=>setWorkspaceMode('monitor')}><Activity size={13}/><span>数据监控</span>{monitorBoard?.widgets.some(w=>w.status!=='normal')&&<i className="workspace-mode-dot"/>}</button>
  <button type="button" role="tab" aria-selected={workspaceMode==='agents'} className={`workspace-mode-btn ${workspaceMode==='agents'?'active':''}`} onClick={()=>setWorkspaceMode('agents')}><Bot size={13}/><span>多 Agent</span></button>
 </div>
 <button className="search-trigger" onClick={openSearch}><Search size={17}/><span>搜索文档</span><kbd>{shortcutHint('FocusSearch')}</kbd></button>
 <nav>{[[Home,'我的文档','home'],[Star,'收藏','starred'],[Trash2,'回收站','trash']].map(([Icon,label,target])=><button key={String(target)} className={`nav-row ${workspaceMode==='writing'&&view===target?'selected':''}`} onClick={()=>void navigate(target as View)}>{React.createElement(Icon as typeof Home,{size:18})}<span>{String(label)}</span>{target==='home'&&<small>{notes.length}</small>}</button>)}</nav>
 {live.some(x=>x.topPinned)&&<section className="sidebar-pins" aria-label="置顶"><button className="pin-section" aria-expanded={!pinsClosed} onClick={()=>setPinsClosed(v=>{localStorage.setItem('mws-pins-closed',String(!v));return !v})}><ChevronDown size={12} style={{transform:pinsClosed?'rotate(-90deg)':undefined}}/>置顶</button>{!pinsClosed&&live.filter(x=>x.topPinned).map(item=><div className={'pinned-shortcut '+(active===item.id?'selected':'')} key={item.id}><button aria-label={'打开置顶 '+displayTitle(item)} onClick={()=>void navigate(item.kind==='folder'?'folder':'note',item.id)}>{item.kind==='folder'?<Folder size={16}/>:<FileText size={16}/>}<span>{displayTitle(item)}</span><Pin size={12}/></button><button aria-label={'置顶更多 '+displayTitle(item)} data-document-menu-trigger onClick={e=>openMore(e,item.id)}><MoreHorizontal size={16}/></button></div>)}</section>}
 <div className="tree-label"><span>文档库</span><div><button title="文档库更多" aria-label="文档库更多" data-document-menu-trigger aria-haspopup="dialog" aria-expanded={menu?.target==='library'} onClick={event=>openMore(event,'library')}><MoreHorizontal size={16}/></button><button title="新建文件夹" aria-label="新建文件夹" onClick={()=>askCreate('folder')}><FolderPlus size={15}/></button><button title="新建文档" aria-label="新建文档" onClick={()=>askCreate('note')}><Plus size={16}/></button></div></div>
 <SidebarTree reveal={treeReveal} items={items} active={active} folder={view==='folder'?folder:''} renaming={renamingFolder} onOpen={item=>void navigate(item.kind==='folder'?'folder':'note',item.id)} onMore={openMore} onMove={moveInTree} onRename={async(id,title)=>{const item=itemsRef.current.find(x=>x.id===id);if(item&&title!==item.title)await change(id,{title});setRenamingFolder(null)}} onRenameCancel={()=>setRenamingFolder(null)} onError={setError}/>
 <button className="import-row" disabled={busy} onClick={()=>inputFile.current?.click()}><Upload size={17}/>{busy?'正在导入…':'导入文档'}<span>MD / XML</span></button>
 <div className="sidebar-footer"><button className="settings-entry" aria-label="设置" onClick={()=>void openSettings()}><Settings size={16}/>设置</button><div><span><i/> 本地工作空间</span><button aria-label="切换深色模式" title="切换深色模式" onClick={()=>changePreferences({appearance:dark?'light':'dark'})}>{dark?<Sun size={16}/>:<Moon size={16}/>}</button></div></div></aside>
 <main onKeyDown={event=>{if(!reading||!(event.target as Element).closest('.document-frame')||event.nativeEvent.isComposing)return;if(!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.shiftKey&&event.key==='e'){event.preventDefault();void setReading(false)}else if(!event.metaKey&&!event.ctrlKey&&(event.key.length===1||['Backspace','Delete','Enter','Tab'].includes(event.key))){event.preventDefault();setNotice('当前为阅读模式，请切换为编辑模式后重试')}}} className={workspaceMode!=='writing'?'':(['home','folder','starred'].includes(view)?'native-library-page':reading?'editor-reading':'')}>
 {workspaceMode==='monitor'?<MonitorView board={monitorBoard} sidebar={sidebar} activeGroup={monitorGroup} onSelectGroup={setMonitorGroup} onToggleSidebar={()=>{setMenu(null);setSidebar(!sidebar)}} onRefresh={()=>refreshMonitor(true)} onUpdateWidget={async(id,patch)=>{const b=await api<MonitorBoard>('monitor/widgets/'+id,json(patch,'PUT'));setMonitorBoard(b)}} onCreateWidget={async payload=>{const b=await api<MonitorBoard>('monitor/widgets',json(payload,'POST'));setMonitorBoard(b)}} onDeleteWidget={async id=>{const b=await api<MonitorBoard>('monitor/widgets/'+id,{method:'DELETE'});setMonitorBoard(b)}} onCreateGroup={async name=>{const b=await api<MonitorBoard>('monitor/groups',json({name},'POST'));setMonitorBoard(b)}} onRenameGroup={async(id,name)=>{const b=await api<MonitorBoard>('monitor/groups/'+id,json({name},'PUT'));setMonitorBoard(b)}} onDeleteGroup={async id=>{const b=await api<MonitorBoard>('monitor/groups/'+id,{method:'DELETE'});setMonitorBoard(b);setMonitorGroup('all')}} onSaveSettings={async payload=>{const b=await api<MonitorBoard>('monitor/settings',json(payload,'POST'));setMonitorBoard(b)}} onAskAgentWithMetric={(w:MonitorWidget)=>{setAgentPrompt(`@deepseek 请诊断监控指标「${w.name}」：当前数值 ${w.value} ${w.unit}（状态：${w.status}，来源：${w.subtitle}）`);setWorkspaceMode('agents')}}/>:workspaceMode==='agents'?<AgentHubView sidebar={sidebar} onToggleSidebar={()=>{setMenu(null);setSidebar(!sidebar)}} board={monitorBoard} onOpenMonitor={grp=>{if(grp)setMonitorGroup(grp);setWorkspaceMode('monitor')}} activeDocTitle={current?displayTitle(current):''} initialPrompt={agentPrompt} onClearInitialPrompt={()=>setAgentPrompt('')}/>:<>
 {(view==='note'||view==='trash')&&<header className="topbar"><div><button aria-label="切换侧栏" title="切换侧栏" aria-expanded={sidebar} aria-controls="workspace-sidebar" onClick={()=>{setMenu(null);setSidebar(!sidebar)}}>{sidebar?<PanelLeftClose size={18}/>:<PanelLeftOpen size={18}/>}</button><span className="breadcrumb" onClick={()=>void navigate('home')}>我的文档</span>{<><ChevronRight size={13}/><span className="crumb-current">{view==='note'?displayTitle(current):title}</span></>}</div><div className="top-actions"><LiveTelemetryPill board={monitorBoard} onOpenMonitor={grp=>{if(grp)setMonitorGroup(grp);setWorkspaceMode('monitor')}}/>{view==='note'?<><button type="button" className={`companion-toggle-btn ${companionOpen?'active':''}`} aria-label="协作与联动抽屉" onClick={()=>setCompanionOpen(v=>!v)}><MessageSquareText size={14}/><span>协作与联动</span>{comments.filter(c=>c.docId===current?.id).length>0&&<span className="companion-badge">{comments.filter(c=>c.docId===current?.id).length}</span>}</button><button className="mode-trigger" aria-label="文档模式" aria-haspopup="dialog" aria-expanded={menu?.target==='mode'} disabled={modeBusy} onClick={event=>openMore(event,'mode')}>{reading?<Eye size={16}/>:<Pencil size={16}/>}<span>{reading?'阅读':'编辑'}</span><ChevronDown size={12}/></button><button className="save-status" onClick={()=>void flush().catch(()=>{})}><Check size={13}/>{status}</button></>:<span className="quiet-label"><HardDrive size={14}/> 你的文字，保存在本机</span>}</div></header>}
 {error&&<div className="banner error" role="alert"><span>{error}</span><button onClick={()=>void flush().catch(()=>{})}>重试保存</button><button onClick={backupDrafts}>备份草稿</button><button aria-label="关闭错误" onClick={()=>setError('')}><X size={16}/></button></div>}
 {notice&&<div className="banner notice" role="status"><span>{notice}</span><button onClick={backupDrafts}>备份草稿</button><button aria-label="关闭提示" onClick={()=>setNotice('')}><X size={16}/></button></div>}
 {!ready?<div className="loading">{error?'无法载入文档库，请检查本地服务。':'正在打开工作空间…'}</div>:view==='note'&&current?<><div className="editor-below-header"><section className="editor-pane">
 {!reading&&<div className="toolbar" role="toolbar" aria-label="格式工具栏">{[
  [Heading1,'一级标题',()=>convert('h1',()=>editor?.chain().focus().toggleHeading({level:1}).run()),editor?.isActive('heading',{level:1})],
  [Heading2,'二级标题',()=>convert('h2',()=>editor?.chain().focus().toggleHeading({level:2}).run()),editor?.isActive('heading',{level:2})],
  [Bold,'加粗',()=>editor?.chain().focus().toggleBold().run(),selection?.bold],[Italic,'斜体',()=>editor?.chain().focus().toggleItalic().run(),selection?.italic],
  [Strikethrough,'删除线',()=>editor?.chain().focus().toggleStrike().run(),selection?.strike],[List,'无序列表',()=>convert('bulletList',()=>editor?.chain().focus().toggleBulletList().run()),selection?.bullet],
  [ListOrdered,'有序列表',()=>convert('orderedList',()=>editor?.chain().focus().toggleOrderedList().run()),editor?.isActive('orderedList')],[ListTodo,'任务列表',()=>convert('taskList',()=>editor?.chain().focus().toggleTaskList().run()),selection?.task],
  [Quote,'引用',()=>convert('blockquote',()=>editor?.chain().focus().toggleBlockquote().run()),editor?.isActive('blockquote')],[Code,'代码块',()=>convert('codeBlock',()=>editor?.chain().focus().toggleCodeBlock().run()),editor?.isActive('codeBlock')],
  [Link,'链接',openLink,editor?.isActive('link')],
  [ImagePlus,'插入图片',()=>imageFile.current?.click(),false],[Table2,'插入表格',()=>editor?.chain().focus().createParagraphNear().insertTable({rows:3,cols:3,withHeaderRow:true}).run(),selection?.table],
  [Undo2,'撤销',()=>editor?.chain().focus().undo().run(),false],[Redo2,'重做',()=>editor?.chain().focus().redo().run(),false]
 ].map(([Icon,label,fn,on])=><button key={String(label)} aria-label={String(label)} title={String(label)} disabled={label==='撤销'?!selection?.canUndo:label==='重做'?!selection?.canRedo:false} className={on?'active':''} onClick={fn as ()=>void}>{React.createElement(Icon as typeof Bold,{size:17})}</button>)}</div>}
 {find&&editor&&<FindPanel readOnly={reading} editor={editor} title={current.title} onTitle={title=>{putLocal({...itemsRef.current.find(x=>x.id===active)!,title});persistDraft(active,{title})}} replace={find.replace} token={find.token} onClose={()=>setFind(null)}/>}
 <DocumentLayout editor={editor!} title={current.title} id={current.id} width={current.width} standardWidth={themeWidths[prefs.theme]} catalogueOpen={current.catalogueOpen} onCatalogue={open=>act(()=>change(current.id,{catalogueOpen:open}))}><div className="doc-eyebrow"><FileText size={15}/>{parent?.title||'我的文档'}</div><input className="doc-title" aria-label="文档标题" readOnly={reading} value={current.title} maxLength={200} placeholder="未命名文档" onChange={e=>{const title=e.target.value;putLocal({...current,title});persistDraft(active,{title})}}/>
 {current.warning&&<div className="import-warning">{current.warning}{current.original&&<a href={'/api/originals/'+current.original}>下载 XML 原文件 <ArrowUpRight size={13}/></a>}</div>}
 <EditorContent editor={editor}/>{editor&&<><TableControls editor={editor}/><BlockControls editor={editor}/><BlockDrag editor={editor}/><BlockFolds editor={editor}/><EquationEditor editor={editor} reading={reading}/></>}{!reading&&<SlashMenu editor={editor} onImage={()=>imageFile.current?.click()} onFile={()=>attachmentFile.current?.click()} onLink={openLink} registerKey={handler=>{slashKey.current=handler}}/>}<div className="document-end"><span>·</span></div></DocumentLayout><footer className="editor-footer"><span>{charCount(current.title+'\n'+current.text).toLocaleString()} 字符</span><span>{status} · {shortcutHint('Save')} 保存<button className="shortcut-help-toggle" aria-label="查看快捷键" title={shortcutHint('ToggleShortcuts')} onClick={()=>setShortcutHelp(v=>!v)}>?</button></span></footer></section>{companionOpen&&<CompanionDrawer activeTab={companionTab} onTabChange={setCompanionTab} onClose={()=>setCompanionOpen(false)} docId={current.id} docTitle={displayTitle(current)} selectedText={editor?editor.state.doc.textBetween(editor.state.selection.from,editor.state.selection.to,' '):''} comments={comments} onAddComment={addComment} board={monitorBoard} onOpenMonitor={grp=>{if(grp)setMonitorGroup(grp);setWorkspaceMode('monitor')}} onOpenAgentHub={prompt=>{if(prompt)setAgentPrompt(prompt);setWorkspaceMode('agents')}}/>}{shortcutHelp&&<ShortcutHelp onClose={()=>setShortcutHelp(false)}/>}</div></>:view!=='trash'?<HomeView items={items} extensions={editor?.options.extensions||[]} view={view==='folder'?'folder':view==='starred'?'starred':'home'} folder={folder} sidebar={sidebar} telemetry={<LiveTelemetryPill board={monitorBoard} onOpenMonitor={grp=>{if(grp)setMonitorGroup(grp);setWorkspaceMode('monitor')}}/>} onToggleSidebar={()=>{setMenu(null);setSidebar(!sidebar)}} onNavigate={navigate} onSearch={openSearch} onCreate={askCreate} onImport={()=>inputFile.current?.click()} onMore={openMore} onMove={async(ids,parent)=>{for(const id of ids)await moveInTree(id,parent)}} onRequestMove={openMove} onCopy={ids=>duplicateItems(ids)} onDelete={async ids=>{for(const id of ids)await change(id,{deleted:true})}}/>:<div className="library-scroll"><section className="library"><div className="page-heading"><div><h1>回收站</h1><p>保留的文字，随时可以找回来。</p></div></div>{shown.length?<div className="cards">{shown.map(x=><div className="card" key={x.id}><div className="card-title"><FileText size={16}/><strong>{displayTitle(x)}</strong></div><div className="card-meta">已删除 · {relativeDate(x.updated)}</div><button className="secondary" aria-label={'恢复 '+displayTitle(x)} onClick={()=>act(()=>change(x.id,{deleted:false}))}><RotateCcw size={15}/>恢复</button></div>)}</div>:<div className="empty-state"><Trash2 size={32}/><h3>回收站是空的</h3></div>}</section></div>}
 </>}
 </main>{menu&&<MoreMenu className={menu.target==='mode'?'mode-menu':'document-menu-source'} anchor={menu} onClose={()=>setMenu(null)}>
 {menu.target==='mode'&&<>{[false,true].map(on=><button key={String(on)} disabled={modeBusy} onClick={()=>void setReading(on)}>{on?<Eye size={16}/>:<Pencil size={16}/>}<span>{on?'阅读':'编辑'}<small>{on?'仅查看或评论文档':'可编辑文档'}</small></span>{reading===on&&<Check size={14}/>}</button>)}</>}
 {menu.target==='library'&&<><button onClick={()=>void navigate('starred')}><Star size={16}/>查看收藏</button><div className="more-divider"/></>}
 {menuItem&&<><div className="more-caption">{displayTitle(menuItem)}</div>{menuItem.kind==='note'&&<><PageWidthControl width={menuItem.width} onChange={async width=>{try{await change(menuItem.id,{width})}catch(e){setError((e as Error).message)}}}/><div className="more-divider"/></>}<button aria-label={menuItem.topPinned?'从“置顶”移除':'添加到“置顶”'} onClick={()=>act(async()=>{await change(menuItem.id,{topPinned:!menuItem.topPinned});setMenu(null)})}>{menuItem.topPinned?<PinOff size={16}/>:<Pin size={16}/>}<span>{menuItem.topPinned?'从“置顶”移除':'添加到“置顶”'}</span></button><button aria-label={menuItem.pinned?'取消收藏':'添加到收藏'} onClick={()=>act(async()=>{const item=menuItem;await change(item.id,{pinned:!item.pinned});setMenu(null);if(!item.pinned)await navigate('starred')})}><Star size={16} fill={menuItem.pinned?'currentColor':'none'}/>{menuItem.pinned?'取消收藏':'添加到收藏'}</button>
 {menuItem.kind==='note'&&<button onClick={()=>act(async()=>{if(activeRef.current!==menuItem.id&&!await navigate('note',menuItem.id))return;openFind()})}><Search size={16}/>查找和替换</button>}
 <button onClick={()=>act(()=>duplicateItems([menuItem.id],true))}><Copy size={16}/>创建副本</button>{menuItem.kind==='note'&&<DocumentSubmenu label="下载为" icon={<Download size={16}/>}><button onClick={()=>act(()=>printNote(menuItem.id,true))}>PDF</button><button aria-label="导出 Markdown" onClick={()=>void exportNote(menuItem.id)}>Markdown</button></DocumentSubmenu>}{menuItem.kind==='note'&&<button onClick={()=>act(()=>printNote(menuItem.id))}><Printer size={16}/>打印</button>}{menuItem.kind==='note'&&<DocumentSubmenu label="更多" icon={<MoreHorizontal size={16}/>} width={210}><button onClick={()=>act(()=>copyMarkdown(menuItem.id))}>复制为 Markdown</button></DocumentSubmenu>}
 <button onClick={()=>{setMenu(null);if(menuItem.kind==='folder'){setSidebar(true);setRenamingFolder(menuItem.id)}else setDialog({title:'重命名文档',value:menuItem.title,submit:async title=>{await change(menuItem.id,{title})}})}}><FileText size={16}/>重命名</button>
 {menuItem.kind==='note'&&<button onClick={()=>act(async()=>{await flush();setMenu(null);setInfoId(menuItem.id)})}><FileText size={16}/>文档信息</button>}
 <button onClick={()=>openMove([menuItem.id])}><FolderInput size={16}/>移动到</button>
 {menuItem.original&&<a href={'/api/originals/'+menuItem.original}><Download size={16}/>下载 XML 原文件</a>}
 <div className="more-divider"/><button className="danger" onClick={()=>act(async()=>{const item=menuItem;setMenu(null);await remove(item)})}><Trash2 size={16}/>移入回收站</button></>}
 </MoreMenu>}
 {infoId&&items.find(x=>x.id===infoId)&&<DocumentInfo item={items.find(x=>x.id===infoId)!} onClose={()=>setInfoId(null)}/>}
 {moveRequest&&<MoveDialog items={items} ids={moveRequest.ids} onClose={closeMove} onMove={async target=>{await flush();for(const id of moveRequest.ids){const item=itemsRef.current.find(x=>x.id===id);if(item&&!item.deleted&&item.parent!==target)await moveInTree(id,target)}if(target)setTreeReveal({id:target,token:Date.now()});moveRequest.onMoved?.();closeMove();setNotice('移动成功')}}/>}
 {searchOpen&&<SearchDialog items={items} onClose={()=>setSearchOpen(false)} onOpen={async id=>{await navigate('note',id);setSearchOpen(false)}}/>}
 <input ref={attachmentFile} type="file" aria-label="上传视频或文件" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void addAttachment(file);e.target.value=''}}/><input ref={inputFile} type="file" accept=".md,.markdown,.xml" multiple hidden onChange={e=>void importFiles(e.target.files)}/><input ref={imageFile} type="file" aria-label="上传图片" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void addImage(file);e.target.value=''}}/>
 {dialog&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setDialog(null)}}><form className="modal" onSubmit={e=>{e.preventDefault();if(busy)return;const form=e.currentTarget;const value=String(new FormData(form).get('value')||'').trim();setBusy(true);dialog.submit(value).then(()=>setDialog(null)).catch(e=>setError(e.message)).finally(()=>setBusy(false))}}><h2>{dialog.title}</h2><input name="value" aria-label={dialog.title} defaultValue={dialog.value} autoFocus maxLength={dialog.title.includes('链接')?2000:200} onFocus={e=>e.target.select()}/><div><button type="button" className="secondary" disabled={busy} onClick={()=>setDialog(null)}>取消</button><button className="primary" disabled={busy}>{busy?'正在处理…':'确定'}</button></div></form></div>}
 </div>
}
createRoot(document.getElementById('root')!).render(<App/> )

import {currentLibrary} from './DocumentLibraries'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {JoinWorkspace} from './MembersView'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {DOMSerializer} from '@tiptap/pm/model'
import { generateJSON, generateHTML, generateText, getText, getTextSerializersFromSchema } from '@tiptap/core'
import {DocumentRoles,PersonMention} from './DocumentRichText'
import {SourceImage} from './SourceImage'
import {ImageControls} from './ImageControls'
import {SourceTables} from './SourceTable'
import {TableControls} from './TableControls'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'
import { Home, Search, Plus, FolderPlus, FileText, ChevronRight, ChevronDown, Folder, Star, Trash2, Upload, Download, PanelLeftClose, PanelLeftOpen, MoreHorizontal, ArrowLeft, Link, Check, X, Sun, Moon, ArrowUpRight, RotateCcw, HardDrive, FolderInput, Eye, Pencil, Pin, PinOff, Copy, Printer, Settings, Activity, Bot, MessageSquareText, Info, Keyboard, TextSearch, History } from 'lucide-react'
import { readXML, markdownFile, markdownFromHTML, download } from './formats'
import { SlashMenu } from './SlashMenu'
import { MoreMenu, type MenuAnchor } from './MoreMenu'
import { SearchDialog } from './SearchDialog'
import {recordDocumentVisit} from './documentVisits'
import { HomeView } from './HomeView'
import type { TreeRename } from './SidebarTree'
import { MoveDialog } from './MoveDialog'
import { Callout, Column, Columns, Attachment, Video } from './blocks'
import { saveCalloutSetting } from './calloutStyle'
import {DocumentTemplates,emptyDocument} from './DocumentTemplates'
import {DocumentTitle,type TitleHistoryAction} from './DocumentTitle'
import {DocumentInfo,charCount} from './DocumentInfo'
import {DocumentHistory} from './DocumentHistory'
import {DocumentActions,MentionList,NameVersion,type DocumentTool} from './DocumentTools'
import {DocumentPresentation} from './DocumentPresentation'
import {DocumentModeItems} from './DocumentModeItems'
import {DocumentReview} from './DocumentReview'
import {hasReview,reviewing,reviewKey} from './reviewStorage'
import {writeSuggestions} from './documentSuggestions'
import {closeHistory as closeUndoGroup} from '@tiptap/pm/history'
import {useWritingOptions} from './writingOptions'
import {DocumentDraftStore,documentBase,readLegacyDocumentDraft,type DocumentDraft,type DocumentItem,type DocumentPatch} from './documentDrafts'
import {documentRevisionSession} from './documentEvents'
import {applyDocumentContent} from './documentSyncEditor'
import {FindPanel,FindHighlight} from './FindPanel'
import {DocumentLayout,ReadingGuard} from './DocumentLayout'
import {SelectionToolbar} from './SelectionToolbar'
import './writingEditor.css'
import {PageWidthControl} from './PageWidthControl'
import {DocumentSubmenu} from './DocumentSubmenu'
import {printDocument} from './printDocument'
import {SettingsView,type SettingsPage} from './SettingsView'
import {usePreferences,themeWidths} from './preferences'
import {useShortcutDispatcher,shortcutHint} from './shortcuts'
import {ShortcutHelp} from './ShortcutHelp'
import {SourceCodeBlock} from './CodeBlock'
import {SourceFocus} from './SourceFocus'
import {SourceNest} from './SourceNesting'
import {BlockControls} from './BlockControls'
import {CalloutControls} from './CalloutControls'
import {SourceBlockSelection,sourceSelectAll} from './BlockSelection'
import {SourceBlockMarquee} from './SourceBlockMarquee'
import {BlockDrag} from './BlockDrag'
import {SourceFolding,foldOnlyChange} from './SourceFolding'
import {SourceTextDrag} from './SourceTextDrag'
import {SourceHistory} from './SourceHistory'
import {Equation} from './Equation'
import {Countdown} from './CountdownBlock'
import {EquationClipboard} from './EquationClipboard'
import {Whiteboard} from './whiteboard/extension'
import {WhiteboardHost} from './whiteboard/WhiteboardHost'
import {EquationEditor} from './EquationEditor'
import {convertSourceSelection} from './SourceConversion'
import {BlockFolds} from './BlockFolds'
import {MonitorView,type MonitorBoard,type MonitorWidget} from './MonitorView'
import {MetricExplorer,explorerHref} from './MetricExplorer'
import {DocumentComments,FullCommentButton,type CommentRequest} from './DocumentComments'
import {useDocumentComments} from './useDocumentComments'
import {anchorAt,keepDiscussionPosition,selectedAnchor} from './documentCommentAnchors'
import {CompanionDrawer,AgentHubView} from './CompanionDrawer'
import {TrashView,ConfirmModal,type ConfirmState} from './TrashView'
import {LinkPanel,LinkHoverCard,type LinkPanelState,type LinkHoverState} from './LinkUi'
import {DocLinkNode,MentionPopup,DocumentReferencesBox,getMentionCandidates,updateDocLinksRegistry,type MentionBoxState} from './DocLinks'
import {EmojiPicker,type EmojiPickerState} from './EmojiPicker'
import {pickRandomEmoji} from './emoji'
import {DocumentCover,DocumentHeaderEntries,type CoverData} from './DocumentCover'
import {BotsWorkspace} from './bots/BotsWorkspace'
import {ReturnToWorkbench, Workbench, WorkbenchButton, workspaces, type WorkspaceMode} from './Workbench'
import {DpskWorkspace} from './DpskWorkspace'
import {KnowledgeWorkspace} from './KnowledgeWorkspace'
import {MonitorSidebar} from './MonitorSidebar'
import {WritingSidebar} from './WritingSidebar'
import {WorkspaceSidebar} from './WorkspaceSidebar'
import {droppedFiles,importDropAt,importImageResolver,importTree,readImportText,selectedFiles,ImportDropHint,ImportMenu,type DropDestination,type ImportDestination,type ImportFile,type ImportKind,type ImportNode} from './WritingImport'
import './style.css'
import './nativeThemes.css'
import './stickyTable.css'
import './knowledge.css'
import './whiteboard/board.css'
import './surfaces.css'


type Item=DocumentItem
type View='home'|'folder'|'note'|'starred'|'trash'|'search'
const empty={type:'doc',content:[{type:'paragraph'}]}
const pageLibrary=currentLibrary()
class APIError extends Error{
 constructor(message:string,readonly status:number,readonly documentConflict?:Item){super(message)}
}
async function api<T>(path:string, options?:RequestInit):Promise<T>{const r=await fetch('/api/'+path,{...options,headers:{...Object.fromEntries(new Headers(options?.headers).entries()),'X-Document-Library':pageLibrary}});const data=await r.json();if(!r.ok)throw new APIError(data.error||'请求失败',r.status,data.documentConflict?data.item:undefined);return data}
const json=(body:unknown,method='POST')=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
const saveEdit=({id,patch,client,sequence,editedAt,base}:DocumentDraft)=>{
 const request=json({...patch,sync:{client,sequence,editedAt,base}},'PUT')
 return api<Item>('items/'+id,{...request,headers:{...request.headers,'X-Document-Sync':'1'}})
}
function modifiedDate(value:string){
 const time=new Date(value),today=new Date()
 if(!Number.isFinite(time.getTime()))return '修改记录'
 if(time.toDateString()===today.toDateString())return '今天修改'
 today.setDate(today.getDate()-1)
 if(time.toDateString()===today.toDateString())return '昨天修改'
 return time.toLocaleDateString('zh-CN',{year:time.getFullYear()===new Date().getFullYear()?undefined:'numeric',month:'long',day:'numeric'})+'修改'
}
const relativeDate=(s:string)=>new Date(s).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
const recoveryKey=(id:string)=>'mws-draft-'+(pageLibrary==='default'?'':pageLibrary+'-')+id
const displayTitle=(item?:Pick<Item,'title'>)=>item?.title.trim()||'未命名文档'

const parseSettingsPage=(sub:string):SettingsPage=>{
 const s=sub.replace(/^\/+|\/+$/g,'')
 if(!s)return 'appearance'
 const map:Record<string,SettingsPage>={
  'appearance':'appearance',
  'general':'general',
  'shortcuts':'shortcuts',
  'library':'library',
  'about':'about',
  'monitor-general':'monitor-general',
  'monitor-access':'monitor-access',
  'agents-general':'agents-general',
  'agents-members':'agents-members',
  'knowledge-index':'knowledge-index',
  'dpsk-general':'dpsk-general',
  'dpsk-models':'dpsk-models',
  'writing/appearance':'appearance',
  'writing/general':'general',
  'writing/shortcuts':'shortcuts',
  'writing/library':'library',
  'writing/about':'about',
  'writing':'appearance',
  'monitor/general':'monitor-general',
  'monitor/access':'monitor-access',
  'monitor':'monitor-general',
  'agents/general':'agents-general',
  'agents/members':'agents-members',
  'agents':'agents-general',
  'knowledge/index':'knowledge-index',
  'knowledge':'knowledge-index',
  'dpsk/general':'dpsk-general',
  'dpsk/models':'dpsk-models',
  'dpsk':'dpsk-general',
 }
 return map[s]||'appearance'
}

type AppMode = WorkspaceMode | 'workbench'
type RouteInfo={mode:AppMode;view:View;key:string;settings:boolean;settingsPage?:SettingsPage;monitorExplore?:boolean}

const parseUrlRoute=():RouteInfo=>{
 const p=window.location.pathname
 if(p==='/'||p==='/index.html')return{mode:'workbench',view:'home',key:'',settings:false}
 if(p==='/settings'||p.startsWith('/settings/'))return{mode:'workbench',view:'home',key:'',settings:true,settingsPage:parseSettingsPage(p.slice('/settings'.length))}
 if(p==='/knowledge'||p.startsWith('/knowledge/'))return{mode:'knowledge',view:'home',key:'',settings:false}
 if(p==='/dpsk'||p.startsWith('/dpsk/'))return{mode:'dpsk',view:'home',key:'',settings:false}
 if(p==='/monitor/explore'||p.startsWith('/monitor/explore/'))return{mode:'monitor',view:'home',key:'',settings:false,monitorExplore:true}
 if(p==='/monitor'||p.startsWith('/monitor/'))return{mode:'monitor',view:'home',key:'',settings:false}
 if(p==='/bots'||p.startsWith('/bots/'))return{mode:'bots',view:'home',key:'',settings:false}
 if(p==='/agents'||p.startsWith('/agents/'))return{mode:'agents',view:'home',key:'',settings:false}
 if(p.startsWith('/writing/articles/'))return{mode:'writing',view:'note',key:p.slice('/writing/articles/'.length),settings:false}
 if(p.startsWith('/writing/folders/'))return{mode:'writing',view:'folder',key:p.slice('/writing/folders/'.length),settings:false}
 if(p==='/writing/starred')return{mode:'writing',view:'starred',key:'',settings:false}
 if(p==='/writing/trash')return{mode:'writing',view:'trash',key:'',settings:false}
 return{mode:'writing',view:'home',key:'',settings:false}
}

function writingHref(view:View, active:string, folder:string) {
 if(view==='note'&&active)return '/writing/articles/'+active
 if(view==='folder'&&folder)return '/writing/folders/'+folder
 if(view==='starred'||view==='trash')return '/writing/'+view
 return '/writing'
}
const syncBrowserUrl=(mode:AppMode,v:View,actKey='',foldKey='',replace=false,isSettings=false,settingsPage:SettingsPage='appearance')=>{
 let target='/'
 if(isSettings){
  target=settingsPage==='appearance'&&(window.location.pathname==='/settings'||!settingsPage)?'/settings':`/settings/${settingsPage}`
 }else if(mode==='writing')target=writingHref(v,actKey,foldKey)
 else if(mode!=='workbench'){
  target='/'+mode
  if((mode==='bots'||mode==='agents')&&window.location.pathname.startsWith(target+'/'))return
 }
 if(window.location.pathname!==target){
  const state={mode,view:v,actKey,foldKey,isSettings,settingsPage}
  if(replace)window.history.replaceState(state,'',target)
  else window.history.pushState(state,'',target)
 }
}
function App(){
 const {prefs,dark,change:changePreferences}=usePreferences()
 const [shortcutHelp,setShortcutHelp]=useState(false)
 const initRoute=useRef(parseUrlRoute())
 const [revisionsSession]=useState(()=>documentRevisionSession(pageLibrary))
 useEffect(revisionsSession.mount,[revisionsSession])
 const [settingsOpen,setSettingsOpen]=useState(initRoute.current.settings)
 const [settingsPage,setSettingsPage]=useState<SettingsPage>(initRoute.current.settingsPage||'appearance')
 const previousRouteRef=useRef<{mode:AppMode;view:View;active:string;folder:string}>({
  mode:initRoute.current.mode,
  view:initRoute.current.view,
  active:initRoute.current.key&&initRoute.current.view==='note'?initRoute.current.key:'',
  folder:initRoute.current.key&&initRoute.current.view==='folder'?initRoute.current.key:'',
 })
 const settingsScroll=useRef(0)
 const [items,setItems]=useState<Item[]>([]),itemsRef=useRef<Item[]>([])
 const [view,setView]=useState<View>('home'),[active,setActive]=useState(''),[folder,setFolder]=useState(''),[query,setQuery]=useState('')
 const [ready,setReady]=useState(false),[status,setStatus]=useState('已保存到本机'),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [desktopSidebar,setDesktopSidebar]=useState(true),[menu,setMenu]=useState<MenuAnchor|null>(null),[searchOpen,setSearchOpen]=useState(false),[busy,setBusy]=useState(false)
 const [pinsClosed,setPinsClosed]=useState(localStorage.getItem('mws-pins-closed')==='true')
 const [modeBusy,setModeBusy]=useState(false)
 const writingOptions=useWritingOptions(pageLibrary)
 const [writingFeedback,setWritingFeedback]=useState('')
 const [quickPreview,setQuickPreview]=useState<{id:string;trigger:HTMLElement}|null>(null)
 const [documentTool,setDocumentTool]=useState<{id:string;tool:DocumentTool;trigger:HTMLButtonElement}|null>(null)
 useEffect(()=>{
  if(!writingFeedback)return
  const timer=setTimeout(()=>setWritingFeedback(''),4200)
  return ()=>clearTimeout(timer)
 },[writingFeedback])
 const [infoId,setInfoId]=useState<string|null>(null)
 const [find,setFind]=useState<{replace:boolean;token:number}|null>(null)
 const openFind=(replace=false)=>{setMenu(null);setFind({replace:replace&&!itemsRef.current.find(x=>x.id===activeRef.current)?.reading,token:Date.now()})}
 const [treeReveal,setTreeReveal]=useState<{id:string;token:number}|null>(null)
 const [moveRequest,setMoveRequest]=useState<{ids:string[];onMoved?:()=>void}|null>(null)
 const [renaming,setRenaming]=useState<TreeRename|null>(null)
 const [dialog,setDialog]=useState<{title:string;value:string;submit:(value:string)=>Promise<void>}|null>(null)
 const [workspaceMode,setWorkspaceModeState]=useState<AppMode>(initRoute.current.mode)
 const lastWorkspace=useRef<WorkspaceMode>(undefined)
 useLayoutEffect(()=>{
  if(workspaceMode!=='workbench')lastWorkspace.current=workspaceMode
  const title=settingsOpen?'设置':workspaceMode==='workbench'?'':workspaces[workspaceMode].name
  document.title=title?'myWorkStation · '+title:'myWorkStation'
 },[workspaceMode,settingsOpen])
 const [monitorExplore,setMonitorExplore]=useState(!!initRoute.current.monitorExplore)
 const feishuWriting=prefs.theme==='feishu'
 const [narrow,setNarrow]=useState(()=>matchMedia('(max-width:840px)').matches)
 const [drawer,setDrawer]=useState(false)
 const compactSidebar=narrow&&(workspaceMode==='writing'||workspaceMode==='monitor')
 const sidebar=compactSidebar?drawer:desktopSidebar
 const setSidebar=compactSidebar?setDrawer:setDesktopSidebar
 useEffect(()=>{
  const query=matchMedia('(max-width:840px)')
  const resized=()=>setNarrow(query.matches)
  query.addEventListener('change',resized)
  return ()=>query.removeEventListener('change',resized)
 },[])
 useEffect(()=>{setDrawer(false)},[active,view,folder,compactSidebar])
 useEffect(()=>{
  if(!compactSidebar||!drawer)return
  const escape=(event:KeyboardEvent)=>{
   if(event.key==='Escape'&&!event.defaultPrevented&&!document.querySelector('dialog[open],.sidebar-more-menu,.modal-backdrop'))setDrawer(false)
  }
  window.addEventListener('keydown',escape)
  return ()=>window.removeEventListener('keydown',escape)
 },[compactSidebar,drawer])
 const setWorkspaceMode=(mode:AppMode)=>{
  setMonitorExplore(false)
  setWorkspaceModeState(mode)
  syncBrowserUrl(mode,view,active,folder)
 }
 const openMonitorExplorer=(ids?:string[])=>{
  setDrawer(false)
  const target=explorerHref(ids&&ids.length?ids:monitorBoard?.widgets[0]?[monitorBoard.widgets[0].id]:[])
  window.history.pushState({mode:'monitor',monitorExplore:true},'',target)
  setWorkspaceModeState('monitor')
  setMonitorExplore(true)
 }
 const closeMonitorExplorer=()=>{
  setMonitorExplore(false)
  syncBrowserUrl('monitor',view,active,folder)
 }
 const [monitorBoard,setMonitorBoard]=useState<MonitorBoard|null>(null)
 const [monitorGroup,setMonitorGroup]=useState<string>('all')
 const [selectedMonitorMetricId,setSelectedMonitorMetricId]=useState<string|null>(null)
 const [companionOpen,setCompanionOpen]=useState(false)
 const [companionTab,setCompanionTab]=useState<'comments'|'agent'|'monitor'>('comments')
 const [agentPrompt,setAgentPrompt]=useState('')
 const {comments,commit:commitComments,addComment}=useDocumentComments(pageLibrary,setWritingFeedback)
 const [commentRequest,requestComments]=useState<CommentRequest|null>(null)
 const commentsOpen=commentRequest?.docId===active
 const openCount=comments.filter(t=>t.docId===active&&!t.resolved).length
 const showComments=React.useCallback((next:CommentRequest|null)=>{
  if(!next?.anchor&&!next?.id)keepDiscussionPosition()
  if(next)setCompanionOpen(false)
  requestComments(next)
 },[])
 const uploadCommentImage=React.useCallback(async(file:File)=>{
  const form=new FormData()
  form.append('file',file)
  return (await api<{url:string}>('upload',{method:'POST',body:form})).url
 },[])
 useEffect(()=>{if(commentRequest&&(active!==commentRequest.docId||workspaceMode!=='writing'))requestComments(null)},[active,workspaceMode,commentRequest])
 const [confirmState,setConfirmState]=useState<ConfirmState|null>(null)
 const [importAnchor,setImportAnchor]=useState<{button:HTMLButtonElement;parent:string}|null>(null)
 const [dropTarget,setDropTarget]=useState<DropDestination|null>(null)
 const directoryInput=useRef<HTMLInputElement>(null),formatInput=useRef<HTMLInputElement>(null)
 const importParent=useRef(''),importing=useRef(false)
 const closeImportMenu=React.useCallback(()=>setImportAnchor(null),[])
 const [historyTarget,setHistoryTarget]=useState<{id:string;trigger:HTMLButtonElement}|null>(null)
 useEffect(()=>{setImportAnchor(null);setDropTarget(null)},[view,folder,workspaceMode,settingsOpen])
 const [refsHideNoAsk,setRefsHideNoAsk]=useState(()=>localStorage.getItem('mws-refs-hide-no-ask')==='true')
 const [noAskChecked,setNoAskChecked]=useState(false)
 const [linkPanelState,setLinkPanelState]=useState<LinkPanelState|null>(null)
 const [linkHoverState,setLinkHoverState]=useState<LinkHoverState|null>(null)
 const linkHoverTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
 const [mentionState,setMentionState]=useState<MentionBoxState|null>(null)
 const [mentionIndex,setMentionIndex]=useState(0)
 const mentionDismissed=useRef('')
 const [emojiPickerState,setEmojiPickerState]=useState<EmojiPickerState|null>(null)
 const refreshMonitor=async(force=false)=>{try{const b=await api<MonitorBoard>('monitor'+(force?'?force=1':''));setMonitorBoard(b)}catch{}}
 useEffect(()=>{void refreshMonitor()},[])
 useEffect(()=>{
  const iv=setInterval(()=>void refreshMonitor(),(monitorBoard?.settings.refreshSeconds||10)*1000)
  return()=>clearInterval(iv)
 },[monitorBoard?.settings.refreshSeconds])
 const activeRef=useRef(''), timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined), pending=useRef(new Map<string,DocumentDraft[]>()), queue=useRef(Promise.resolve()), inputFile=useRef<HTMLInputElement>(null),imageFile=useRef<HTMLInputElement>(null),searchRef=useRef<HTMLInputElement>(null)
 const [draftStore]=useState(()=>new DocumentDraftStore(pageLibrary))
 const saveDeadline=useRef(0)
 const bodyBase=useRef<Pick<Item,'content'|'text'>|undefined>(undefined)
 const syncingEditor=useRef(false)
 const titleHistory=useRef<(action:TitleHistoryAction)=>void>(null)
 const slashKey=useRef<((event:KeyboardEvent)=>boolean)|null>(null),mentionKey=useRef<((event:KeyboardEvent)=>boolean)|null>(null),creating=useRef(false),attachmentFile=useRef<HTMLInputElement>(null),focusNewNote=useRef('')
 const updateItems=(xs:Item[])=>{itemsRef.current=xs;setItems(xs);updateDocLinksRegistry(xs,docId=>{const target=itemsRef.current.find(x=>x.id===docId);if(target&&!target.deleted)void navigate(target.kind==='folder'?'folder':'note',docId)})}
 const putLocal=(x:Item)=>updateItems([...itemsRef.current.filter(v=>v.id!==x.id),x])
 const withDrafts=(item:Item)=>Object.assign({...item},...(pending.current.get(item.id)||[]).map(draft=>draft.patch))
 const acceptItem=(item:Item)=>{
  const existing=itemsRef.current.find(x=>x.id===item.id)
  if(!existing||item.revision>=existing.revision)putLocal(withDrafts(item))
 }
 const acceptItems=(xs:Item[])=>{
  const existing=new Map(itemsRef.current.map(item=>[item.id,item]))
  updateItems(xs.map(item=>{
   const local=existing.get(item.id)
   return local&&local.revision>item.revision?local:withDrafts(item)
  }))
 }
 const queueDraft=(draft:DocumentDraft)=>{
  const drafts=pending.current.get(draft.id)
  if(drafts)drafts.push(draft)
  else pending.current.set(draft.id,[draft])
 }
 const writeDraft=(draft:DocumentDraft)=>{
  try{draftStore.write(draft)}catch{setError('无法写入浏览器草稿，自动保存仍会继续。')}
 }
 const scheduleSave=()=>{
  clearTimeout(timer.current)
  const time=Date.now()
  if(!saveDeadline.current)saveDeadline.current=time+1500
  timer.current=setTimeout(()=>void flush().catch(()=>{}),Math.min(600,Math.max(0,saveDeadline.current-time)))
 }
 const persistDraft=(key:string,patch:DocumentPatch,base?:Partial<Item>)=>{
  const current=itemsRef.current.find(x=>x.id===key)
  if(!current)return
  const previous={...current,...base}
  let draft=pending.current.get(key)?.at(-1)
  if(!draft||draft.sealed){draft=draftStore.make(key,previous,patch);queueDraft(draft)}
  else draftStore.append(draft,previous,patch)
  writeDraft(draft)
  putLocal({...current,...patch})
  setStatus('尚未保存');scheduleSave()
 }
 const updateDocumentCover=(id:string,cover:CoverData|null)=>{
  const item=itemsRef.current.find(x=>x.id===id)
  if(!item||item.deleted)return
  persistDraft(id,{cover})
 }
 const flush=():Promise<void>=>{
  clearTimeout(timer.current)
  saveDeadline.current=0
  const task=queue.current.catch(()=>{}).then(async()=>{
   if(!pending.current.size)return
   setStatus('正在保存…')
   let failure:unknown
   let archived=false
   for(const [key,drafts] of [...pending.current]){
    for(const draft of [...drafts]){
     draft.sealed=true
     writeDraft(draft)
     const discard=()=>{drafts.shift();if(!drafts.length)pending.current.delete(key)}
     try{
      const saved=await saveEdit(draft)
      discard()
      acceptItem(saved)
      try{draftStore.remove(draft)}catch{}
     }catch(e){
      if(e instanceof APIError&&(e.documentConflict||e.status===404)){
       try{draftStore.archive(draft)}catch{failure??=e;break}
       archived=true
       discard()
       if(e.documentConflict)acceptItem(e.documentConflict)
       setNotice(e.documentConflict?e.message:'文档已删除，未同步的修改已保留为草稿。')
      }else{failure??=e;break}
     }
    }
   }
   if(failure){setStatus('保存失败 · 草稿已保留');setError((failure as Error).message);throw failure}
   setStatus(pending.current.size?'尚未保存':archived?'已同步 · 有草稿备份':'已保存到本机');setError('')
  });queue.current=task;return task
 }
 const editor=useEditor({extensions:[EquationClipboard.configure({
  onError:message=>setNotice(message),
  canApplyFeishuImages:()=>!!activeRef.current,
  downloadFeishuImage:async source=>(await api<{url:string}>('upload/feishu-image',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(source)})).url,
 }),Equation,Whiteboard,Countdown.configure({onFinished:()=>setNotice('倒计时已结束')}),DocLinkNode,DocumentRoles,PersonMention,SourceHistory,SourceFolding,SourceTextDrag,SourceBlockSelection,SourceBlockMarquee,SourceNest,SourceFocus,SourceCodeBlock,ReadingGuard,FindHighlight,Callout,Column,Columns,Attachment,Video,StarterKit.configure({undoRedo:false,codeBlock:false,trailingNode:{notAfter:['heading','sourceNest']},heading:{levels:[1,2,3,4,5]},link:{openOnClick:false}}),SourceImage.configure({allowBase64:true}),SourceTables,TaskList,TaskItem.configure({nested:true,HTMLAttributes:{'data-type':'taskItem'}}),Placeholder.configure({placeholder:'输入“/”快速插入内容'})],content:empty,onUpdate:({editor})=>{
  const key=activeRef.current
  if(!key||syncingEditor.current)return
  const patch={content:editor.getJSON(),text:editor.getText()}
  const base=bodyBase.current
  bodyBase.current=patch
  persistDraft(key,patch,base)
 },editorProps:{handleKeyDown:(_view,event)=>{if(editor&&!editor.isEditable){if(event.key==='e'&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();void setReading(false);return true}if(event.key.length===1&&!event.metaKey&&!event.ctrlKey||['Backspace','Delete','Enter','Tab'].includes(event.key)){event.preventDefault();return true}return false}if(mentionKey.current?.(event))return true;return slashKey.current?.(event)||false},attributes:{class:'writing-area','aria-label':'文档正文','aria-keyshortcuts':'Alt+F10',tabindex:'0'},handlePaste:(_view,event)=>{if(editor&&!editor.isEditable)return true;const file=Array.from(event.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));if(file){event.preventDefault();void addImage(file);return true}return false},handleDrop:(_view,event)=>{if(editor&&!editor.isEditable)return true;const files=Array.from(event.dataTransfer?.files||[]);if(files.length){event.preventDefault();for(const f of files)if(f.type.startsWith('image/'))void addImage(f);return true}return false}}})
 useLayoutEffect(()=>{if(view==='note'&&active&&focusNewNote.current===active&&editor){focusNewNote.current='';editor.view.focus()}},[view,active,editor])
 useEffect(()=>{
  let disposed=false
  const load=async()=>{
  const [xs]=await Promise.all([api<Item[]>('items'),draftStore.start()])
  if(disposed)return
  try{
   const {drafts,unreadable}=await draftStore.recover()
   drafts.forEach(queueDraft)
   if(unreadable)setNotice('发现无法解析的草稿，可下载草稿备份。')
  }catch{setNotice('无法读取浏览器草稿。')}
  for(const x of xs){
   const key=recoveryKey(x.id)
   try{
    if(!localStorage.getItem(key)||!await draftStore.claim('legacy:'+x.id))continue
    const raw=localStorage.getItem(key)
    if(!raw)continue
    const legacy=readLegacyDocumentDraft(raw)
    const patch=legacy.patch
    if(JSON.stringify(documentBase(x,patch))!==JSON.stringify(patch)){
     let base:Partial<Item>|undefined
     if(legacy.revision===x.revision)base=x
     else if(legacy.revision>0&&Object.keys(patch).every(field=>['title','text','content','icon','cover'].includes(field))){
      try{
       const history=await api<{snapshot:Partial<Item>;entry?:{changes?:string[]}}>(`items/${x.id}/history/${legacy.revision}`)
       if(legacy.revision>1||history.entry?.changes?.includes('创建文档'))base=history.snapshot
      }
      catch(e){if(!(e instanceof APIError)||e.status!==404)throw e}
     }
     if(base){
      const draft=draftStore.make(x.id,base,patch)
      draftStore.write(draft);queueDraft(draft)
     }else{
      localStorage.setItem('mws-draft-conflict-'+x.id+'-'+Date.now(),raw)
      setNotice('旧草稿缺少可验证的原始版本，已保留为草稿备份。')
     }
    }
    localStorage.removeItem(key)
   }catch{setNotice('有旧草稿尚未恢复，可下载草稿备份。')}
  }
  if(disposed)return
  acceptItems(xs);setReady(true)
  if(pending.current.size){setStatus('尚未保存');scheduleSave()}
  const r=parseUrlRoute()
  if(!r.settings && r.mode==='writing'){
   if(r.view==='note'&&r.key){const found=xs.find(x=>x.id===r.key&&!x.deleted);if(found)void navigate('note',r.key,false,false)}
   else if(r.view==='folder'&&r.key){void navigate('folder',r.key,false,false)}
   else if(r.view==='starred'||r.view==='trash'){void navigate(r.view,'',false,false)}
  }
  }
  void load().catch(e=>{if(!disposed)setError(e.message)})
  return()=>{disposed=true;clearTimeout(timer.current);draftStore.close()}
 },[])
 useEffect(()=>{
  if(!ready)return
  let disposed=false,running=false,latest:Record<string,number>|undefined
  const reconcile=()=>{
   if(disposed||running||!latest)return
   running=true
   const task=queue.current.catch(()=>{}).then(async()=>{
    const revisions=latest!;latest=undefined
    const local=new Map(itemsRef.current.map(item=>[item.id,item.revision]))
    const changed=Object.keys(revisions).filter(id=>revisions[id]>(local.get(id)||0))
    const removed=[...local.keys()].some(id=>!Object.hasOwn(revisions,id))
    if(!changed.length&&!removed)return
    let item:Item|undefined
    if(changed.length===1&&!removed){
     try{item=await api<Item>('items/'+changed[0])}
     catch(e){if(!(e instanceof APIError)||e.status!==404)throw e}
    }
    const incoming=item?[item]:await api<Item[]>('items')
    if(disposed)return
    const updates=incoming.filter(next=>{
     if(!writingOptions.optionsRef.current[next.id]?.watching||next.deleted||pending.current.has(next.id))return false
     const prev=itemsRef.current.find(x=>x.id===next.id)
     return prev&&prev.revision<next.revision&&(prev.title!==next.title||prev.icon!==next.icon||JSON.stringify(prev.content)!==JSON.stringify(next.content)||JSON.stringify(prev.cover)!==JSON.stringify(next.cover))
    })
    if(updates.length)setWritingFeedback(updates.length>1?updates.length+' 篇关注的文档有更新':'「'+displayTitle(updates[0])+'」有更新')
    if(item)acceptItem(item)
    else acceptItems(incoming)
   })
   queue.current=task
   void task.catch(()=>{}).finally(()=>{running=false;reconcile()})
  }
  const online=()=>{if(pending.current.size)void flush().catch(()=>{})}
  const disconnect=revisionsSession.subscribe(revisions=>{latest=revisions;reconcile()},online)
  window.addEventListener('online',online)
  return()=>{disposed=true;disconnect();window.removeEventListener('online',online)}
 },[ready,revisionsSession])
 const returnToWorkbench=async()=>{
  if(workspaceMode==='writing'&&pending.current.size){
   try{await flush()}catch{return}
  }
  setSettingsOpen(false)
  setSearchOpen(false)
  setMenu(null)
  setFind(null)
  setShortcutHelp(false)
  setWorkspaceMode('workbench')
 }
 useLayoutEffect(()=>{if(!settingsOpen&&workspaceMode==='writing'){const el=document.querySelector('.document-scroll');if(el)el.scrollTop=settingsScroll.current;if(activeRef.current)editor?.view.focus()}},[settingsOpen])
 const openSettings=async(page:SettingsPage='appearance')=>{
  try{
   await flush();settingsScroll.current=document.querySelector('.document-scroll')?.scrollTop||0;setMenu(null)
   previousRouteRef.current={mode:workspaceMode,view,active,folder}
   setSettingsPage(page)
   setSettingsOpen(true)
   syncBrowserUrl(workspaceMode,view,active,folder,false,true,page)
  }catch{}
 }
 const closeSettings=()=>{
  setSettingsOpen(false)
  const prev=previousRouteRef.current
  setWorkspaceModeState(prev.mode)
  if(prev.mode==='writing'){
   if(prev.view==='note'&&prev.active){void navigate('note',prev.active,false)}
   else if(prev.view==='folder'&&prev.folder){void navigate('folder',prev.folder,false)}
   else if(prev.view==='starred'||prev.view==='trash'){void navigate(prev.view,'',false)}
   else{void navigate('home','',false)}
  }
  syncBrowserUrl(prev.mode,prev.view,prev.active,prev.folder,false)
 }
 const handleSettingsPageChange=(nextPage:SettingsPage)=>{
  setSettingsPage(nextPage)
  syncBrowserUrl(workspaceMode,view,active,folder,false,true,nextPage)
 }
 useEffect(()=>{const handler=(e:BeforeUnloadEvent)=>{if(pending.current.size){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler)},[])
 useEffect(()=>{
  const onPop=()=>{
   setHistoryTarget(null)
   setMenu(null)
   setSearchOpen(false)
   setFind(null)
   setShortcutHelp(false)
   const r=parseUrlRoute()
   if(r.settings){
    setSettingsOpen(true)
    if(r.settingsPage)setSettingsPage(r.settingsPage)
   }else{
    setSettingsOpen(false)
    setWorkspaceModeState(r.mode)
    setMonitorExplore(!!r.monitorExplore)
    if(r.mode==='writing')void navigate(r.view,r.key,false)
   }
  }
  window.addEventListener('popstate',onPop)
  return()=>window.removeEventListener('popstate',onPop)
 },[])

 const navigate=async(next:View,key='',pushHistory=true,save=true)=>{try{if(save)await flush();setFind(null);setMenu(null);if(next==='note'){const x=itemsRef.current.find(i=>i.id===key);if(!x||x.deleted)return false;activeRef.current='';editor?.commands.setContent(x.content||empty,{emitUpdate:false});editor?.setEditable(!x.reading,false);bodyBase.current={content:x.content,text:x.text};activeRef.current=key;recordDocumentVisit(key);setActive(key);setFolder(x.parent);if(pushHistory)syncBrowserUrl('writing','note',key,x.parent)}else{activeRef.current='';setActive('');if(next==='folder'){recordDocumentVisit(key);setFolder(key)}if(next==='home')setFolder('');if(pushHistory)syncBrowserUrl('writing',next,'',next==='folder'?key:'')}setView(next);setWorkspaceModeState('writing');return true}catch{return false}}
 const openSearch=()=>{setMenu(null);setSearchOpen(true)}
 const create=async(kind:'note'|'folder',title:string,parent=folder)=>{
  if(creating.current)return
  creating.current=true
  try{await flush();const x=await api<Item>('items',json({kind,title:title.trim(),parent,text:'',content:kind==='note'?empty:undefined}));putLocal(x);if(kind==='note'){focusNewNote.current=x.id;await navigate('note',x.id)}else{await navigate('folder',x.id);setSidebar(true);setRenaming({id:x.id,title:x.title})}}finally{creating.current=false}
 }
 const askCreate=(kind:'note'|'folder',destination?:string)=>{
  const parent=destination??((view==='folder'||view==='note')?folder:'')
  if(kind==='note'){void create('note','',parent).catch(e=>setError(e.message));return}
  void create('folder','未命名文件夹',parent).catch(e=>setError(e.message))
 }
 const openLink=()=>{
  if(!editor?.isEditable)return
  const onlyLink=!editor.state.selection.empty
  if(!onlyLink&&editor.isActive('link')){editor.chain().focus().extendMarkRange('link').run()}
  const {from,to}=editor.state.selection
  const text=editor.state.doc.textBetween(from,to,' ')
  const href=String(editor.getAttributes('link').href||'')
  const coords=editor.view.coordsAtPos(from)
  setLinkHoverState(null)
  setLinkPanelState({x:coords.left,y:coords.bottom+6,text,url:href,onlyLink,from,to})
 }
 useEffect(()=>{
  // A direct workspace link can outlive the initial, unmounted Tiptap instance.
  // Always detach from the same node, even if Tiptap has since disposed its view.
  if(!editor||editor.isDestroyed)return
  const dom=editor.view.dom
  const updateMention=()=>{
   const {selection}=editor.state,{$from}=selection
   if(!editor.isFocused||!selection.empty||!$from.parent.isTextblock||editor.isActive('codeBlock')||editor.isActive('code')||editor.view.composing){
    setMentionState(null);return
   }
   const before=$from.parent.textBetween(0,$from.parentOffset,'\n','\ufffc')
   const match=/(?:^|[\s([{"'“‘])[@＠]([^\s@＠]{0,30})$/u.exec(before)
   if(!match){setMentionState(null);mentionDismissed.current='';return}
   const query=match[1]
   const triggerPos=$from.pos-query.length-1
   const key=`${triggerPos}:${query}`
   if(key===mentionDismissed.current){setMentionState(null);return}
   const pt=editor.view.coordsAtPos(triggerPos)
   setMentionIndex(0)
   setMentionState({x:pt.left,y:pt.bottom+4,query,triggerPos})
  }
  const onDomMouseOver=(e:MouseEvent)=>{
   const anchor=(e.target as HTMLElement|null)?.closest?.('a[href]') as HTMLAnchorElement|null
   if(!anchor||!dom.contains(anchor))return
   clearTimeout(linkHoverTimer.current)
   const pos=editor.view.posAtDOM(anchor,0)
   const rect=anchor.getBoundingClientRect()
   const text=anchor.textContent||''
   const url=anchor.getAttribute('href')||''
   setLinkHoverState({x:rect.left,y:rect.bottom+6,text,url,from:pos,to:pos+text.length})
  }
  const onDomMouseOut=(e:MouseEvent)=>{
   const anchor=(e.target as HTMLElement|null)?.closest?.('a[href]')
   if(!anchor)return
   clearTimeout(linkHoverTimer.current)
   linkHoverTimer.current=setTimeout(()=>setLinkHoverState(null),280)
  }
  const onDomClick=(e:MouseEvent)=>{
   if(!editor.isEditable)return
   const board=(e.target as Element|null)?.closest<HTMLAnchorElement>('p[data-document-role=board] a[href]')
   if(board&&board.protocol==='https:'&&dom.contains(board)){
    e.preventDefault()
    window.open(board.href,'_blank','noopener,noreferrer')
    return
   }
   const calloutIcon=(e.target as HTMLElement|null)?.closest?.('.callout-icon') as HTMLElement|null
   if(calloutIcon&&dom.contains(calloutIcon)){
    e.preventDefault();e.stopPropagation()
    const pos=editor.view.posAtDOM(calloutIcon,0)
    const $pos=editor.state.doc.resolve(pos)
    for(let d=$pos.depth;d>=0;d--){
     const node=$pos.node(d)
     if(node.type.name==='callout'){
      const nodePos=$pos.before(d)
      const rect=calloutIcon.getBoundingClientRect()
      setEmojiPickerState({
       target:'callout',
       x:rect.left,
       y:rect.bottom+6,
       currentEmoji:String(node.attrs.emoji||'💡'),
       onSelect:(ch:string)=>{
        const current=editor.state.doc.nodeAt(nodePos);if(editor.isEditable&&current?.type.name==='callout'){saveCalloutSetting(current.attrs.calloutBg,current.attrs.calloutBorder,ch);editor.view.dispatch(editor.state.tr.setNodeMarkup(nodePos,undefined,{...current.attrs,emoji:ch}))}
       },
      })
      break
     }
    }
   }
  }
  editor.on('transaction',updateMention)
  editor.on('selectionUpdate',updateMention)
  dom.addEventListener('mouseover',onDomMouseOver)
  dom.addEventListener('mouseout',onDomMouseOut)
  const onIconKey=(e:KeyboardEvent)=>{if((e.key==='Enter'||e.key===' ')&&(e.target as HTMLElement)?.matches('.callout-icon')){e.preventDefault();(e.target as HTMLElement).click()}}
  dom.addEventListener('keydown',onIconKey)
  dom.addEventListener('click',onDomClick)
  return()=>{
   editor.off('transaction',updateMention)
   editor.off('selectionUpdate',updateMention)
   dom.removeEventListener('mouseover',onDomMouseOver)
   dom.removeEventListener('mouseout',onDomMouseOut)
   dom.removeEventListener('keydown',onIconKey)
   dom.removeEventListener('click',onDomClick)
  }
 },[editor])
 useEffect(()=>{
  if(!mentionState||!editor){mentionKey.current=null;return}
  mentionKey.current=(event:KeyboardEvent)=>{
   if(event.isComposing||editor.view.composing)return false
   const candidates=getMentionCandidates(itemsRef.current,activeRef.current,mentionState.query)
   if(event.key==='Escape'){
    event.preventDefault()
    mentionDismissed.current=`${mentionState.triggerPos}:${mentionState.query}`
    setMentionState(null)
    return true
   }
   if(event.key==='ArrowDown'){
    event.preventDefault()
    setMentionIndex(i=>Math.min(Math.max(0,candidates.length-1),i+1))
    return true
   }
   if(event.key==='ArrowUp'){
    event.preventDefault()
    setMentionIndex(i=>Math.max(0,i-1))
    return true
   }
   if((event.key==='Enter'||event.key==='Tab')&&candidates.length>0){
    event.preventDefault()
    const picked=candidates[Math.min(mentionIndex,candidates.length-1)]
    if(picked){
     editor.chain().focus().deleteRange({from:mentionState.triggerPos,to:editor.state.selection.from}).insertContent({type:'docLink',attrs:{docId:picked.id,title:displayTitle(picked)}}).run()
     setMentionState(null)
    }
    return true
   }
   return false
  }
  return()=>{mentionKey.current=null}
 },[mentionState,mentionIndex,editor])
 async function addAttachment(file:File){
  const target=activeRef.current;if(!target||!editor?.isEditable)return
  try{const form=new FormData();form.append('file',file);const saved=await api<{url:string;type:string}>('upload?kind=attachment',{method:'POST',body:form});if(target!==activeRef.current){setNotice('文档已切换，请返回后重新插入附件。');return}
   editor.chain().focus().createParagraphNear().insertContent(saved.type.startsWith('video/')?{type:'localVideo',attrs:{src:saved.url,name:file.name}}:{type:'attachment',attrs:{src:saved.url,name:file.name,size:file.size}}).run()
  }catch(e){setError((e as Error).message)}
 }
 const change=async(key:string,patch:DocumentPatch)=>{
  const item=itemsRef.current.find(x=>x.id===key)
  if(!item)return
  // Reserve the operation after flushing the preceding edits from this page.
  await flush()
  const draft=draftStore.immediate(key,item,patch)
  const task=queue.current.catch(()=>{}).then(async()=>{
   try{acceptItem(await saveEdit(draft))}
   catch(e){
    if(e instanceof APIError&&e.documentConflict){
     acceptItem(e.documentConflict)
     try{draftStore.archive(draft)}catch{throw new Error('文档已更新，浏览器无法写入草稿备份。')}
    }
    throw e
   }
  })
  queue.current=task;await task
 }
 const setReading=async(reading:boolean)=>{
  const id=activeRef.current
  if(modeBusy||!id)return false
  setModeBusy(true)
  try{
   await change(id,{reading})
   if(activeRef.current!==id)return false
   editor?.setEditable(!reading,false);setFind(null);setMenu(null)
   return true
  }catch(e){setError((e as Error).message);return false}
  finally{setModeBusy(false)}
 }
 const duplicateItems=async(ids:string[],open=false)=>{
  await flush();const revisions=Object.fromEntries(ids.map(id=>[id,itemsRef.current.find(x=>x.id===id)?.revision]))
  const task=queue.current.catch(()=>{}).then(async()=>{const result=await api<{items:Item[];created:string[]}>('duplicate',json({ids,revisions}));acceptItems(result.items);return result.created})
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
   acceptItems(saved)
   const opened=saved.find(x=>x.id===activeRef.current);if(opened)setFolder(opened.parent)
  })
  queue.current=task;await task
 }
 const trashDelete=async(ids:string[])=>{
  await flush()
  const res=await api<{items:Item[]}>('trash',json({action:'delete',ids}))
  acceptItems(res.items)
  const gone=new Set(res.items.filter(x=>x.deleted).map(x=>x.id))
  if(gone.has(activeRef.current)||(folder&&view==='folder'&&gone.has(folder)))await navigate('home')
 }
 const trashRestore=async(id:string)=>{
  await flush()
  const res=await api<{items:Item[];movedToRoot?:boolean}>('trash',json({action:'restore',ids:[id]}))
  acceptItems(res.items)
  setNotice(res.movedToRoot?'恢复成功。部分文档由于原位置不存在，已恢复到“我的文档”':'恢复成功')
 }
 const trashPurge=async(id:string)=>{
  await flush()
  const res=await api<{items:Item[]}>('trash',json({action:'purge',ids:[id]}))
  acceptItems(res.items)
  setNotice('已彻底删除')
 }
 const trashEmpty=async()=>{
  await flush()
  const res=await api<{items:Item[]}>('trash',json({action:'empty'}))
  acceptItems(res.items)
 }
 const remove=async(x:Item)=>{try{await trashDelete([x.id])}catch(e){setError((e as Error).message)}}
 const requestToggleRefs=(docId:string,show:boolean)=>{
  setMenu(null)
  if(!show&&refsHideNoAsk){
   act(async()=>{await change(docId,{refsHidden:true});setNotice('已隐藏页面底部引用列表')})
   return
  }
  setNoAskChecked(false)
  setConfirmState({kind:'refs',show})
 }
 const handleConfirm=async(c:ConfirmState)=>{
  setConfirmState(null)
  try{
   if(c.kind==='delete')await trashDelete(c.ids)
   else if(c.kind==='restore')await trashRestore(c.id)
   else if(c.kind==='purge')await trashPurge(c.id)
   else if(c.kind==='empty_trash')await trashEmpty()
   else if(c.kind==='import')await runImport(c.files,c.destination,false)
   else if(c.kind==='refs'){
    if(!c.show&&noAskChecked){setRefsHideNoAsk(true);try{localStorage.setItem('mws-refs-hide-no-ask','true')}catch{}}
    if(activeRef.current){await change(activeRef.current,{refsHidden:!c.show});setNotice(c.show?'已开启页面底部引用列表':'已隐藏页面底部引用列表')}
   }
  }catch(e){setError((e as Error).message)}
 }
 async function addImage(file:File){const target=activeRef.current;if(!target||!editor?.isEditable)return;try{const form=new FormData();form.append('file',file);const saved=await api<{url:string}>('upload',{method:'POST',body:form});if(target!==activeRef.current){setNotice('文档已切换，请返回后重新插入图片。');return}editor?.chain().focus().setImage({src:saved.url,alt:file.name}).run()}catch(e){setError((e as Error).message)}}
 const openImportMenu=(event:React.MouseEvent<HTMLButtonElement>,parent:string)=>{
  const button=event.currentTarget
  setMenu(null)
  setImportAnchor(previous=>previous?.button===button?null:{button,parent})
 }
 const pickImport=(kind:ImportKind)=>{
  if(!importAnchor)return
  importParent.current=importAnchor.parent
  setImportAnchor(null)
  if(kind==='folder')directoryInput.current?.click()
  else if(formatInput.current){
   formatInput.current.accept=kind==='markdown'?'.md,.markdown':'.xml'
   formatInput.current.click()
  }
 }
 const runImport=async(files:ImportFile[],destination:ImportDestination,open:boolean)=>{
  if(importing.current||!editor)return
  importing.current=true;setBusy(true);setError('')
  let count=0,lastNote='',firstFolder=''
  const failures:string[]=[],topLevel:string[]=[]
  try{
   await flush()
   const tree=importTree(files)
   if(!tree.length)throw new Error('没有可导入的 Markdown 或 DocxXML 文档。')
   const importMarkdown=importImageResolver(files,async file=>{
    const form=new FormData();form.append('file',file)
    return (await api<{url:string}>('upload',{method:'POST',body:form})).url
   })
   const titleFor=(value:string)=>Array.from(value.trim()).slice(0,200).join('')
   const createNote=async({file,path}:ImportFile,parent:string)=>{
    const source=await readImportText(file)
    const {text}=source
    let title=source.title,html='',warning='',original='',icon='',cover:Item['cover']
    if(/\.xml$/i.test(file.name)){
     const parsed=readXML(text);html=parsed.html;title=parsed.title.trim()||title;warning=parsed.warning;icon=parsed.icon||'';cover=parsed.cover
     const form=new FormData();form.append('file',file);original=(await api<{id:string}>('upload?kind=original',{method:'POST',body:form})).id
    }else{
     const imported=await importMarkdown(text,path)
     html=imported.html
     if(imported.missing)warning='部分本地图片随文档导入失败。'
    }
    const content=generateJSON(html,editor.options.extensions)
    const note=await api<Item>('items',json({kind:'note',parent,title:titleFor(title),icon,cover,content,text:generateText(content,editor.options.extensions),warning,original}))
    putLocal(note);count++;lastNote=note.id
    return note.id
   }
   const createNodes=async(nodes:ImportNode[],parent:string,root=false)=>{
    // The standard create endpoint prepends entries. Write in reverse display order.
    for(const node of [...nodes].reverse()){
     try{
      let key:string
      if('file' in node)key=await createNote(node,parent)
      else{
       const created=await api<Item>('items',json({kind:'folder',parent,title:titleFor(node.name)||'未命名文件夹'}))
       putLocal(created);key=created.id
       if(root)firstFolder=key
       await createNodes(node.children,key)
      }
      if(root)topLevel.unshift(key)
     }catch(error){failures.push(`${'file' in node?node.file.name:node.name}（${(error as Error).message}）`)}
    }
   }
   await createNodes(tree,destination.parent,true)
   if(destination.before||destination.append){
    for(const key of topLevel)await moveInTree(key,destination.parent,destination.before)
   }
   if(open&&firstFolder){await navigate('folder',firstFolder);setSidebar(true)}
   else if(open&&lastNote)await navigate('note',lastNote)
   if(destination.parent)setTreeReveal({id:destination.parent,token:Date.now()})
   if(count)setNotice(`已导入 ${count} 篇文档。`)
   if(failures.length)setError(`有 ${failures.length} 项导入失败。 ${failures[0]}`)
  }catch(error){setError((error as Error).message);if(count)setNotice(`已导入 ${count} 篇文档。`)}
  finally{importing.current=false;setBusy(false)}
 }
 const importFiles=async(files:FileList|null,parent?:string)=>{
  if(!files?.length)return
  await runImport(selectedFiles(files),{parent:parent??((view==='folder'||view==='note')?folder:'')},true)
  if(inputFile.current)inputFile.current.value=''
 }
 const fileDropTarget=(event:React.DragEvent)=>workspaceMode==='writing'&&view!=='trash'&&!confirmState&&!busy
  ?importDropAt(event,view==='folder'?folder:'',sidebar,view==='home'||view==='folder',itemsRef.current):null
 const onWritingDragOver=(event:React.DragEvent)=>{
  const target=fileDropTarget(event)
  if(target){event.preventDefault();event.dataTransfer.dropEffect='copy'}
  setDropTarget(previous=>previous?.kind===target?.kind&&previous?.parent===target?.parent&&previous?.before===target?.before&&previous?.rect.top===target?.rect.top&&previous?.rect.left===target?.rect.left?previous:target)
 }
 const onWritingDrop=(event:React.DragEvent)=>{
  const target=fileDropTarget(event)
  setDropTarget(null)
  if(!target)return
  event.preventDefault()
  event.stopPropagation()
  void droppedFiles(event.dataTransfer).then(files=>{
   if(!importTree(files).length){setError('没有可导入的 Markdown 或 DocxXML 文档。');return}
   if(target.sidebar){
    const parent=itemsRef.current.find(item=>item.id===target.parent)
    setConfirmState({kind:'import',files,destination:target,label:parent?displayTitle(parent):'我的文档'})
   }else void runImport(files,target,false)
  }).catch(error=>setError((error as Error).message))
 }
 const exportNote=async(key=active)=>{const item=itemsRef.current.find(x=>x.id===key);if(!item||!editor)return;try{const html=key===active?editor.getHTML():generateHTML(item.content||empty,editor.options.extensions);const body=await markdownFromHTML(html);const file=markdownFile(item.title,body);download(file.content,file.name);setMenu(null)}catch(e){setError((e as Error).message)}}
 const backupDrafts=()=>{const drafts:Record<string,string>={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i)!;if(k.startsWith('mws-draft-'))drafts[k]=localStorage.getItem(k)!}download(JSON.stringify(drafts,null,2),'myWorkStation-草稿备份.json','application/json')}
 // Preview a sidebar rename without putting partial input in the document save queue.
 const displayItems=React.useMemo(()=>{
  if(!renaming)return items
  const title=renaming.title.trim()
  return title?items.map(item=>item.id===renaming.id?{...item,title}:item):items
 },[items,renaming])
 const current=items.find(x=>x.id===active),parent=displayItems.find(x=>x.id===folder),live=items.filter(x=>!x.deleted),notes=live.filter(x=>x.kind==='note')
 const titlePreview=renaming?.id===active?renaming.title.trim()||undefined:undefined
 const currentLabel=titlePreview??displayTitle(current)
 const reading=!!current?.reading
 const preview=quickPreview&&notes.find(x=>x.id===quickPreview.id)
 useEffect(()=>{if(quickPreview&&(!preview||current||workspaceMode!=='writing'))setQuickPreview(null)},[quickPreview,preview,current,workspaceMode])
 useLayoutEffect(()=>{
  if(!editor||!current||current.id!==activeRef.current)return
  const apply=()=>{
   if(current.id!==activeRef.current||editor.view.composing)return
   if(editor.isEditable===reading)editor.setEditable(!reading,false)
   if(bodyBase.current?.content===current.content&&bodyBase.current?.text===current.text)return
   syncingEditor.current=true
   try{
    applyDocumentContent(editor,current.content||empty)
    bodyBase.current={content:current.content,text:current.text}
   }catch{setError('无法显示同步后的正文，可重新打开文档。')}
   finally{syncingEditor.current=false}
  }
  apply()
  let afterComposition:ReturnType<typeof setTimeout>|undefined
  const dom=editor.view.dom
  const onCompositionEnd=()=>{afterComposition=setTimeout(apply,20)}
  dom.addEventListener('compositionend',onCompositionEnd)
  return()=>{clearTimeout(afterComposition);dom.removeEventListener('compositionend',onCompositionEnd)}
 },[editor,current,reading])
 useEffect(()=>{
  if(ready&&active&&(!current||current.deleted)){
   if(workspaceMode==='writing'&&!settingsOpen)void navigate('home','',true,false)
   else {activeRef.current='';setActive('');setFolder('');setView('home')}
  }
 },[ready,active,current?.deleted,current?.id,workspaceMode,settingsOpen])
 useEffect(()=>{clearTimeout(linkHoverTimer.current);setLinkPanelState(null);setLinkHoverState(null);setMentionState(null);setEmojiPickerState(null);mentionDismissed.current=''},[active,reading,workspaceMode])
 const title=view==='home'?'我的文档':view==='starred'?'收藏':view==='trash'?'回收站':view==='search'?'搜索文档':parent?.title||'我的文档'
 const menuItem=menu?.target==='document'?current:menu?.target==='library'?(current||(view==='folder'?parent:undefined)):items.find(x=>x.id===menu?.target)
 const openMore=(event:React.MouseEvent<HTMLButtonElement>,target:string)=>{const trigger=event.currentTarget,rect=trigger.getBoundingClientRect();const width=target==='mode'?180:200;setMenu(menu?.target===target?null:{target,trigger,left:Math.max(8,Math.min(rect.right-width,window.innerWidth-width-8)),top:rect.bottom+6,above:rect.top})}
 const act=(fn:()=>Promise<unknown>)=>void fn().catch(e=>setError((e as Error).message))
 const openDocumentTool=(tool:DocumentTool)=>{
  if(!current||workspaceMode!=='writing')return
  const trigger=menu?.trigger||document.querySelector<HTMLButtonElement>('.mode-trigger')
  if(!trigger)return
  setDocumentTool({id:current.id,tool,trigger})
  setMenu(null);setFind(null)
 }
 useEffect(()=>{
  if(active&&workspaceMode==='writing'&&!settingsOpen&&reviewing(reviewKey(pageLibrary,active)))openDocumentTool('review')
 },[active,workspaceMode,settingsOpen])
 // Wait for React to remove the modal and release the page's inert state.
 // A frame scheduled from an async restore can run before that commit.
 const returnAfterDialog=useRef<HTMLButtonElement|null>(null)
 useLayoutEffect(()=>{
  if(documentTool||historyTarget)return
  const trigger=returnAfterDialog.current
  returnAfterDialog.current=null
  if(trigger?.isConnected)trigger.focus({preventScroll:true})
 },[documentTool,historyTarget])
 const closeDocumentTool=()=>{
  returnAfterDialog.current=documentTool?.trigger??null
  setDocumentTool(null)
 }
 useEffect(()=>{if(documentTool&&(documentTool.id!==active||workspaceMode!=='writing'))setDocumentTool(null)},[active,workspaceMode])
 const commentRange=(from:number,to:number)=>{
  if(!editor||!active)return
  const anchor=anchorAt(editor.state.doc,{from,to})
  if(anchor)showComments({docId:active,kind:'compose',anchor})
 }
 const openComments=(kind:CommentRequest['kind']='list')=>{
  if(!editor||!active||workspaceMode!=='writing')return
  setMenu(null)
  const anchor=kind==='compose'||(kind==='list'&&!window.getSelection()?.isCollapsed)?selectedAnchor(editor):undefined
  showComments({docId:active,kind:anchor?'compose':kind,anchor})
 }
 const actions=(group:React.ComponentProps<typeof DocumentActions>['group'])=>current&&<DocumentActions
  group={group} id={current.id} options={writingOptions} open={openDocumentTool} comments={()=>openComments('history')}
  toggle={setting=>{
   const next=!writingOptions.values[current.id]?.[setting]
   if(next&&setting==='template'&&emptyDocument(current.content)){setWritingFeedback('请先填写模板正文');setMenu(null);return}
   try{
    writingOptions.update(current.id,{[setting]:next})
    setWritingFeedback(setting==='template'?(next?'已加入本机模板，新建空白文档时可使用':'已从本机模板中移除'):(next?'文档更新时将在此工作空间提示':'已取消关注文档更新'))
   }catch(e){setWritingFeedback((e as Error).message)}
   setMenu(null)
  }}
 />
 const closeHistory=()=>{
  returnAfterDialog.current=historyTarget?.trigger??null
  setHistoryTarget(null)
 }
 const restoreHistory=async(id:string,version:number,revision:number)=>{
  await flush()
  const task=queue.current.then(async()=>{
   const saved=await api<Item>(`items/${id}/history/${version}/restore`,json({revision}))
   acceptItem(saved)
   if(activeRef.current===id&&!pending.current.get(id)?.some(draft=>draft.patch.content)){
    editor?.commands.setContent(saved.content||empty,{emitUpdate:false})
    bodyBase.current={content:saved.content,text:saved.text}
   }
   setStatus(pending.current.size?'尚未保存':'已保存到本机')
  })
  queue.current=task
  await task
  setNotice('已恢复历史版本')
  closeHistory()
 }

 const convert=(kind:string,fallback:()=>unknown)=>{if(editor&&!convertSourceSelection(editor,kind))fallback()}
 const editCommand=(run:()=>unknown)=>{if(settingsOpen||workspaceMode!=='writing'||!activeRef.current||!editor)return false;if(!editor.isEditable)return true;run();return true}
 const docCommand=(run:()=>unknown)=>{if(settingsOpen||workspaceMode!=='writing'||!activeRef.current)return false;run();return true}
 useShortcutDispatcher({
  NewDoc:()=>{setSettingsOpen(false);askCreate('note')},OpenSettings:()=>{void openSettings()},GoHome:()=>void returnToWorkbench(),ToggleSidebar:()=>setSidebar(v=>!v),FocusSearch:()=>{if(settingsOpen)return false;openSearch()},ToggleShortcuts:()=>setShortcutHelp(v=>!v),ImportDoc:()=>inputFile.current?.click(),Save:()=>{void flush().catch(()=>{})},
  AddComment:()=>docCommand(()=>openComments('compose')),ReviewMode:()=>docCommand(()=>openDocumentTool('review')),
  EditMode:()=>docCommand(()=>void setReading(false)),ReadMode:()=>docCommand(()=>void setReading(true)),FindInDoc:()=>docCommand(()=>openFind()),ReplaceInDoc:()=>docCommand(()=>openFind(true)),Print:()=>docCommand(()=>act(()=>printNote(activeRef.current))),
  Undo:titleTarget=>editCommand(()=>titleTarget?titleHistory.current?.('undo'):editor?.chain().focus().undo().run()),
  Redo:titleTarget=>editCommand(()=>titleTarget?titleHistory.current?.('redo'):editor?.chain().focus().redo().run()),
  CopyMarkdown:()=>docCommand(()=>act(()=>copyMarkdown(activeRef.current))),Link:()=>editCommand(openLink),
  Bold:()=>editCommand(()=>editor?.chain().focus().toggleBold().run()),Italic:()=>editCommand(()=>editor?.chain().focus().toggleItalic().run()),Underline:()=>editCommand(()=>editor?.chain().focus().toggleUnderline().run()),Strike:()=>editCommand(()=>editor?.chain().focus().toggleStrike().run()),InlineCode:()=>editCommand(()=>editor?.chain().focus().toggleCode().run()),
  TurnText:()=>editCommand(()=>convert('paragraph',()=>editor?.chain().focus().setParagraph().run())),...Object.fromEntries(([1,2,3,4,5] as const).map(level=>['TurnH'+level,()=>editCommand(()=>convert('h'+level,()=>editor?.chain().focus().setHeading({level}).run()))])),
  TurnOrdered:()=>editCommand(()=>convert('orderedList',()=>editor?.chain().focus().toggleOrderedList().run())),TurnBullet:()=>editCommand(()=>convert('bulletList',()=>editor?.chain().focus().toggleBulletList().run())),TurnTodo:()=>editCommand(()=>convert('taskList',()=>editor?.chain().focus().toggleTaskList().run())),TurnCode:()=>editCommand(()=>convert('codeBlock',()=>editor?.chain().focus().toggleCodeBlock().run())),TurnQuote:()=>editCommand(()=>convert('blockquote',()=>editor?.chain().focus().toggleBlockquote().run())),InsertDivider:()=>editCommand(()=>editor?.chain().focus().setHorizontalRule().run()),InsertTable:()=>editCommand(()=>editor?.chain().focus().insertTable({rows:3,cols:3}).run()),
 },!historyTarget&&!documentTool&&!quickPreview)
 // Leave embedded sessions mounted behind settings so their drafts survive the round trip.
 return <>
 {settingsOpen&&<>
  <SettingsView
   onSwitchLibrary={async id=>{await flush();await api('libraries',json({id},'PUT'));window.location.assign('/settings/library')}}
   page={settingsPage}
   onPageChange={handleSettingsPageChange}
   onOpenWorkspace={mode=>{setSettingsOpen(false);setWorkspaceMode(mode)}}
   monitorSettings={monitorBoard?.settings}
   onSaveMonitorSettings={async payload=>{const b=await api<MonitorBoard>('monitor/settings',json(payload,'POST'));setMonitorBoard(b)}}
   prefs={prefs}
   onChange={changePreferences}
   onBack={closeSettings}
   onHome={returnToWorkbench}
   onTrash={()=>{setSettingsOpen(false);void navigate('trash')}}
   onImport={()=>inputFile.current?.click()}
   onBackup={()=>download(JSON.stringify({version:1,items:itemsRef.current},null,2),'myWorkStation-文档数据.json','application/json')}
   sidebar={sidebar}
   onSidebar={()=>setSidebar(!sidebar)}
  />
  <input ref={inputFile} type="file" accept=".md,.markdown,.xml" multiple hidden onChange={e=>void importFiles(e.target.files).then(()=>setSettingsOpen(false))}/>
 </>}
 <div hidden={settingsOpen} className={settingsOpen?undefined:`app ${sidebar?'':'sidebar-hidden'} app-mode-${workspaceMode}`} onDragOver={onWritingDragOver} onDrop={onWritingDrop} onDragLeave={event=>{if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setDropTarget(null)}}>
 {!settingsOpen&&compactSidebar&&drawer&&<button className="workspace-sidebar-scrim" aria-label={workspaceMode==='monitor'?'关闭监控侧栏':'关闭文档侧栏'} onClick={()=>setDrawer(false)}/>}
 {settingsOpen?null:workspaceMode==='writing'?(
  <WorkspaceSidebar key="writing" mode="writing" open={sidebar} compact={compactSidebar}>
   <WritingSidebar
    view={view}
    active={active}
    folder={folder}
    items={items}
    notesCount={notes.length}
    pinsClosed={pinsClosed}
    onTogglePins={()=>setPinsClosed(v=>{localStorage.setItem('mws-pins-closed',String(!v));return !v})}
    busy={busy}
    menu={menu}
    treeReveal={treeReveal}
    renaming={renaming}
    dark={dark}
    onOpenSearch={openSearch}
    onNavigate={navigate}
    onOpenMore={openMore}
    onAskCreate={askCreate}
    onMoveInTree={moveInTree}
    onRenameChange={setRenaming}
    onRename={async(id,title)=>{
     const item=itemsRef.current.find(x=>x.id===id)
     if(item&&!item.deleted&&title!==item.title)await change(id,{title})
     setRenaming(draft=>draft?.id===id?null:draft)
    }}
    onError={setError}
    onImportClick={event=>openImportMenu(event,(view==='folder'||view==='note')?folder:'')}
    onOpenSettings={()=>void openSettings()}
    onToggleTheme={()=>changePreferences({appearance:dark?'light':'dark'})}
   />
  </WorkspaceSidebar>
 ):workspaceMode==='monitor'?(
  <WorkspaceSidebar key="monitor" mode="monitor" open={sidebar} compact={compactSidebar}>
   <MonitorSidebar
    board={monitorBoard}
    activeGroup={monitorGroup}
    onSelectGroup={grp=>{setDrawer(false);if(monitorExplore)closeMonitorExplorer();setMonitorGroup(grp)}}
    onOpenDetail={(w: MonitorWidget)=>openMonitorExplorer([w.id])}
    onCreateGroup={async name=>{
     const b=await api<MonitorBoard>('monitor/groups',json({name},'POST'))
     setMonitorBoard(b)
    }}
    onRenameGroup={async(id,name)=>{
     const b=await api<MonitorBoard>('monitor/groups/'+id,json({name},'PUT'))
     setMonitorBoard(b)
    }}
    onDeleteGroup={async id=>{
     const b=await api<MonitorBoard>('monitor/groups/'+id,{method:'DELETE'})
     setMonitorBoard(b)
     setMonitorGroup('all')
    }}
    onUpdateWidget={async(id,patch)=>{
     const b=await api<MonitorBoard>('monitor/widgets/'+id,json(patch,'PUT'))
     setMonitorBoard(b)
    }}
   />
  </WorkspaceSidebar>
 ):null}
 <ReturnToWorkbench.Provider value={returnToWorkbench}>
 <main onKeyDown={event=>{if(!reading||!(event.target as Element).closest('.document-frame')||event.nativeEvent.isComposing)return;if(!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.shiftKey&&event.key==='e'){event.preventDefault();void setReading(false)}else if(!event.metaKey&&!event.ctrlKey&&(event.key.length===1||['Backspace','Delete','Enter','Tab'].includes(event.key))){event.preventDefault()}}} className={workspaceMode!=='writing'?'':(['home','folder','starred','trash'].includes(view)?'native-library-page':reading?'editor-reading':'')}>
 <DpskWorkspace active={!settingsOpen&&workspaceMode==='dpsk'} dark={dark} lowMotion={prefs.motion==='low'}/>
 <KnowledgeWorkspace active={!settingsOpen&&workspaceMode==='knowledge'} dark={dark} articles={items} articlesReady={ready}/>
 {settingsOpen?null:workspaceMode==='workbench'?(
  <Workbench
   previous={lastWorkspace.current}
   writingHref={writingHref(view,active,folder)}
   onSelect={setWorkspaceMode}
   alerts={monitorBoard?.widgets.filter(w=>['warning','critical','error'].includes(w.status)).length??0}
   dark={dark}
   onToggleTheme={()=>changePreferences({appearance:dark?'light':'dark'})}
   onOpenSettings={()=>void openSettings()}
  />
 ):workspaceMode==='knowledge'||workspaceMode==='dpsk'?<WorkbenchButton/>:workspaceMode==='monitor'?(monitorExplore?<MetricExplorer board={monitorBoard} sidebar={sidebar} onToggleSidebar={()=>{setMenu(null);setSidebar(!sidebar)}} onBack={closeMonitorExplorer} onRefresh={()=>refreshMonitor(true)} onAskAgent={prompt=>{setAgentPrompt(prompt);setMonitorExplore(false);setWorkspaceMode('agents')}}/>:<MonitorView board={monitorBoard} sidebar={sidebar} activeGroup={monitorGroup} selectedWidgetId={selectedMonitorMetricId} onSelectWidgetDetail={id => { if (id) openMonitorExplorer([id]); else setSelectedMonitorMetricId(null) }} onSelectGroup={setMonitorGroup} onToggleSidebar={()=>{setMenu(null);setSidebar(!sidebar)}} onRefresh={()=>refreshMonitor(true)} onUpdateWidget={async(id,patch)=>{const b=await api<MonitorBoard>('monitor/widgets/'+id,json(patch,'PUT'));setMonitorBoard(b)}} onCreateWidget={async payload=>{const b=await api<MonitorBoard>('monitor/widgets',json(payload,'POST'));setMonitorBoard(b)}} onDeleteWidget={async id=>{const b=await api<MonitorBoard>('monitor/widgets/'+id,{method:'DELETE'});setMonitorBoard(b)}} onCreateGroup={async name=>{const b=await api<MonitorBoard>('monitor/groups',json({name},'POST'));setMonitorBoard(b)}} onRenameGroup={async(id,name)=>{const b=await api<MonitorBoard>('monitor/groups/'+id,json({name},'PUT'));setMonitorBoard(b)}} onDeleteGroup={async id=>{const b=await api<MonitorBoard>('monitor/groups/'+id,{method:'DELETE'});setMonitorBoard(b);setMonitorGroup('all')}} onAskAgentWithMetric={w => { setAgentPrompt(`监控指标【${w.name}】当前为 ${w.value}${w.unit}，请分析`); setWorkspaceMode('agents') }} onOpenExplorer={openMonitorExplorer}/>):workspaceMode==='bots'?<BotsWorkspace dark={dark}/>:workspaceMode==='agents'?<AgentHubView appearance={prefs.appearance} onAppearance={appearance=>changePreferences({appearance})} sidebar={sidebar} onToggleSidebar={()=>{setMenu(null);setSidebar(!sidebar)}} board={monitorBoard} onOpenMonitor={grp=>{if(grp)setMonitorGroup(grp);setWorkspaceMode('monitor')}} initialPrompt={agentPrompt} onClearInitialPrompt={()=>setAgentPrompt('')}/>:<>
 {view==='note'&&<header className="topbar writing-topbar"><WorkbenchButton/><div className="writing-breadcrumbs"><button aria-label="切换侧栏" title="切换侧栏" aria-expanded={sidebar} aria-controls="workspace-sidebar" onClick={()=>{setMenu(null);setSidebar(!sidebar)}}>{sidebar?<PanelLeftClose size={18}/>:<PanelLeftOpen size={18}/>}</button><button className="breadcrumb" onClick={()=>void navigate('home')}>我的文档</button>{parent&&<><ChevronRight size={13}/><button className="breadcrumb" onClick={()=>void navigate('folder',parent.id)}>{displayTitle(parent)}</button></>}<ChevronRight size={13}/><span className="crumb-current" title={currentLabel}>{currentLabel}</span>
  {current&&feishuWriting&&<button type="button" className="writing-quick-star" aria-pressed={current.pinned} title={current.pinned?'取消收藏':'收藏文档'} aria-label="收藏当前文档" onClick={()=>act(()=>change(current.id,{pinned:!current.pinned}))}><Star size={16} fill={current.pinned?'currentColor':'none'}/></button>}
  {current&&feishuWriting&&!dark&&<button type="button" className="writing-last-modified" title={modifiedDate(current.updated)} onClick={event=>{setMenu(null);setFind(null);setHistoryTarget({id:current.id,trigger:event.currentTarget})}}>最近修改于 {relativeDate(current.updated)}</button>}
 </div><div className="top-actions">
  {current&&feishuWriting&&<>
   <button className="writing-quick-link" title="复制本机文档链接" aria-label="复制本机文档链接" onClick={()=>act(async()=>{
    const url=new URL('/writing/articles/'+encodeURIComponent(current.id),window.location.origin)
    await navigator.clipboard.writeText(url.href)
    setWritingFeedback('已复制本机文档链接')
   })}><Link size={17}/></button>
   <button className="writing-quick-comments" aria-label="文档评论" title={'文档评论 · '+shortcutHint('AddComment')} onMouseDown={event=>event.preventDefault()} aria-pressed={commentsOpen} onClick={()=>commentsOpen?showComments(null):openComments()}>
    <MessageSquareText size={17}/>{openCount>0&&<span className="discussion-count" aria-label={openCount+' 条未解决评论'}>{openCount>99?'99+':openCount}</span>}
   </button>
  </>}
  {current&&hasReview(reviewKey(pageLibrary,current.id))&&<button className="writing-resume-review" aria-label="继续修订" title="继续修订" onClick={()=>openDocumentTool('review')}><FileText size={16}/></button>}
  {current&&<button type="button" className="mode-trigger" data-document-menu-trigger aria-label="文档模式" aria-description={reading?'当前为阅读模式':'当前为编辑模式'} aria-haspopup="dialog" aria-expanded={menu?.target==='mode'} disabled={modeBusy} onClick={event=>openMore(event,'mode')}>
   {reading?<Eye size={15}/>:<Pencil size={15}/>}<span>{reading?'阅读':'编辑'}</span><ChevronDown size={13}/>
  </button>}
  <button data-document-menu-trigger aria-label="文档更多" title="更多" aria-haspopup="dialog" aria-expanded={menu?.target==='document'} onClick={event=>openMore(event,'document')}><MoreHorizontal size={18}/></button><button aria-label="搜索文档" title="搜索" onClick={openSearch}><Search size={18}/></button><button aria-label="新建文档" title="新建文档" onClick={()=>askCreate('note')}><Plus size={20}/></button></div></header>}
 {error&&<div className="banner error" role="alert"><span>{error}</span><button onClick={()=>void flush().catch(()=>{})}>重试保存</button><button onClick={backupDrafts}>备份草稿</button><button aria-label="关闭错误" onClick={()=>setError('')}><X size={16}/></button></div>}
 {notice&&<div className="banner notice" role="status"><span>{notice}</span><button onClick={backupDrafts}>备份草稿</button><button aria-label="关闭提示" onClick={()=>setNotice('')}><X size={16}/></button></div>}
 {!ready&&<WorkbenchButton/>}
 {!ready?<div className="loading">{error?'无法载入文档库，请检查本地服务。':'正在打开工作空间…'}</div>:view==='note'&&current?<><div className="editor-below-header"><section className="editor-pane">
 {editor&&<SelectionToolbar key={current.id} editor={editor} reading={reading} convert={convert} onLink={openLink}
  onComment={()=>openComments('compose')} onImage={()=>imageFile.current?.click()} onFeedback={setWritingFeedback}/>}
 {find&&editor&&<FindPanel readOnly={reading} editor={editor} title={current.title} onTitle={title=>persistDraft(active,{title})} replace={find.replace} token={find.token} onClose={()=>setFind(null)}/>}
 <DocumentLayout
  editor={editor!} title={current.title} id={current.id} width={current.width}
  standardWidth={themeWidths[prefs.theme]} dismissibleOutline={feishuWriting} discussion={commentsOpen} catalogueOpen={current.catalogueOpen}
  onCatalogue={open=>act(()=>change(current.id,{catalogueOpen:open}))}
  cover={current.cover?.src&&<DocumentCover
   key={current.id+':'+reading}
   cover={current.cover}
   reading={reading}
   onChangeCover={cover=>updateDocumentCover(current.id,cover)}
   onUploadCoverFile={async file=>{
    const form=new FormData()
    form.append('file',file)
    const saved=await api<{url:string}>('upload',{method:'POST',body:form})
    return saved.url
   }}
  />}
 >
  <div className="document-header-zone">
   <DocumentHeaderEntries
    hasIcon={Boolean(current.icon)}
    hasCover={Boolean(current.cover?.src)}
    reading={reading}
    onAddIcon={anchorEl=>{
     const icon=pickRandomEmoji()
     persistDraft(current.id,{icon})
     const rect=anchorEl.getBoundingClientRect()
     setEmojiPickerState({
      target:'doc_icon',
      x:rect.left,
      y:rect.bottom+6,
      currentEmoji:icon,
      onSelect:ch=>{
       persistDraft(current.id,{icon:ch})
      },
      onRemove:()=>{
       persistDraft(current.id,{icon:''})
      }
     })
    }}
    onAddCover={()=>updateDocumentCover(current.id,{src:'/covers/gradient-1.jpg',x:0,y:0})}
   />
   <div className="qm-doc-title-with-icon">
    {current.icon&&<button id="doc-icon" type="button" className="qm-doc-icon-btn" aria-label="文档图标" disabled={reading} onClick={e=>{
     const rect=e.currentTarget.getBoundingClientRect()
     setEmojiPickerState({
      target:'doc_icon',
      x:rect.left,
      y:rect.bottom+6,
      currentEmoji:current.icon,
      onSelect:ch=>{
       persistDraft(current.id,{icon:ch})
      },
      onRemove:()=>{
       persistDraft(current.id,{icon:''})
      }
     })
    }}>{current.icon}</button>}
    <DocumentTitle key={current.id} value={current.title} preview={titlePreview} readOnly={reading} historyRef={titleHistory} onChange={title=>persistDraft(active,{title})} onSelectAllDoc={()=>{if(editor){editor.commands.focus();editor.view.dispatch(editor.state.tr.setSelection(sourceSelectAll(editor.state)).setMeta('addToHistory',false))}}}/>
   </div>
   {feishuWriting&&<div className="writing-doc-meta">
    <button type="button" aria-label="打开文档信息" onClick={()=>act(async()=>{await flush();setInfoId(current.id)})}><img src="/brand/workbench-cat.png" alt="" width={20} height={20}/>本地工作空间</button>
    <span aria-hidden="true"/>
    <button type="button" aria-label="查看修改记录" title={relativeDate(current.updated)} onClick={event=>{setMenu(null);setFind(null);setHistoryTarget({id:current.id,trigger:event.currentTarget})}}><time dateTime={current.updated}>{modifiedDate(current.updated)}</time></button>
   </div>}
  </div>
  {current.warning&&<div className="import-warning">{current.warning}{current.original&&<a href={'/api/originals/'+current.original}>下载 XML 原文件 <ArrowUpRight size={13}/></a>}</div>}
  <EditorContent editor={editor}/>{editor&&<><ImageControls key={current.id} editor={editor} onComment={commentRange}/><TableControls editor={editor}/><BlockControls editor={editor} onComment={commentRange}/><CalloutControls editor={editor}/><BlockDrag editor={editor}/><BlockFolds editor={editor}/><EquationEditor editor={editor} reading={reading}/><WhiteboardHost key={'board-'+current.id} editor={editor} docId={current.id} threads={comments} update={commitComments} onComment={commentRange} status={status} upload={uploadCommentImage} onEdit={()=>setReading(false)} flush={flush}/></>}{!reading&&<SlashMenu editor={editor} onImage={()=>imageFile.current?.click()} onFile={()=>attachmentFile.current?.click()} onLink={openLink} registerKey={handler=>{slashKey.current=handler}}/>}
  {!reading&&editor&&prefs.theme==='feishu'&&emptyDocument(current.content)&&<DocumentTemplates key={current.id} editor={editor} saved={notes.filter(note=>note.id!==current.id&&writingOptions.values[note.id]?.template)}/>}
  <DocumentReferencesBox
   currentDocId={current.id}
   currentContent={current.content}
   refsHidden={current.refsHidden}
   items={items}
   onNavigateDoc={docId=>{
    const target=itemsRef.current.find(x=>x.id===docId)
    if(target)void navigate(target.kind==='folder'?'folder':'note',docId)
   }}
   onRequestHideRefs={()=>requestToggleRefs(current.id,false)}
  />
 </DocumentLayout>
 {feishuWriting&&editor&&!commentsOpen&&!companionOpen&&<FullCommentButton key={'comment-button-'+current.id} editor={editor} onClick={()=>showComments({docId:current.id,kind:'compose'})}/>}
 <footer className="editor-footer"><span /><span><button role="switch" aria-checked={companionOpen} aria-label="协作与联动抽屉" title="协作与联动抽屉" onClick={()=>{showComments(null);setCompanionOpen(v=>!v)}}><Bot size={14}/></button><span className="save-status" aria-live="polite" style={{display:'none'}}>{status}</span><button className="shortcut-help-toggle" aria-label="查看快捷键" title={shortcutHint('ToggleShortcuts')} onClick={()=>setShortcutHelp(v=>!v)}>?</button></span></footer></section>
 {editor&&<DocumentComments key={current.id} editor={editor} docId={current.id} comments={comments} update={commitComments}
  request={commentRequest} show={showComments} reading={reading} feedback={setWritingFeedback} upload={uploadCommentImage}/>}
 {companionOpen&&<CompanionDrawer activeTab={companionTab} onTabChange={setCompanionTab} onClose={()=>setCompanionOpen(false)} docId={current.id} docTitle={displayTitle(current)} selectedText={editor?editor.state.doc.textBetween(editor.state.selection.from,editor.state.selection.to,' '):''} comments={comments} onAddComment={addComment} board={monitorBoard} onOpenMonitor={grp=>{if(grp)setMonitorGroup(grp);setWorkspaceMode('monitor')}} onOpenAgentHub={prompt=>{if(prompt)setAgentPrompt(prompt);setWorkspaceMode('agents')}}/>}{shortcutHelp&&<ShortcutHelp onClose={()=>setShortcutHelp(false)}/>}</div></>:view!=='trash'?<HomeView items={displayItems} onPreview={(id,trigger)=>{setMenu(null);setQuickPreview({id,trigger})}} openMenuId={menu?.target} extensions={editor?.options.extensions||[]} view={view==='folder'?'folder':view==='starred'?'starred':'home'} folder={folder} sidebar={sidebar} onToggleSidebar={()=>{setMenu(null);setSidebar(!sidebar)}} onNavigate={navigate} onSearch={openSearch} onCreate={askCreate} onImport={event=>openImportMenu(event,view==='folder'?folder:'')} onMore={openMore} onMove={async(ids,parent)=>{for(const id of ids)await moveInTree(id,parent)}} onRequestMove={openMove} onCopy={ids=>duplicateItems(ids)} onDelete={async ids=>{await trashDelete(ids)}}/>:<TrashView items={items} sidebarCollapsed={!sidebar} onExpandSidebar={()=>setSidebar(true)} onOpenSearch={openSearch} onDirectRestore={id=>act(()=>trashRestore(id))} onRequestRestore={id=>setConfirmState({kind:'restore',id})} onRequestPurge={id=>setConfirmState({kind:'purge',id})} onRequestEmptyTrash={()=>setConfirmState({kind:'empty_trash'})}/>}
 </>}
 </main>
 </ReturnToWorkbench.Provider>
 {!settingsOpen&&<>
 {menu&&<MoreMenu className={menu.target==='mode'?'mode-menu':'document-menu-source'} anchor={menu} onClose={()=>setMenu(null)}>
 {menu.target==='mode'&&<DocumentModeItems active={reading?'read':'edit'} busy={modeBusy}
  select={mode=>mode==='review'?openDocumentTool('review'):void setReading(mode==='read')}/>}
 {menu.target==='library'&&<><button onClick={()=>void navigate('starred')}><Star size={16}/>查看收藏</button><div className="more-divider"/></>}
 {menuItem&&menu?.target==='document'&&<>
  <PageWidthControl width={menuItem.width} onChange={width=>change(menuItem.id,{width})}/>{actions('view')}<div className="more-divider"/>
  <button onClick={()=>{setMenu(null);openFind()}}><TextSearch size={16}/>查找和替换</button><div className="more-divider"/>
  <button onClick={()=>openMove([menuItem.id])}><FolderInput size={16}/>移动到</button>
  <button onClick={()=>act(async()=>{await change(menuItem.id,{topPinned:!menuItem.topPinned});setMenu(null)})}>{menuItem.topPinned?<PinOff size={16}/>:<Pin size={16}/>}<span>{menuItem.topPinned?'从“置顶”移除':'添加到“置顶”'}</span></button>
  <button onClick={()=>act(async()=>{await change(menuItem.id,{pinned:!menuItem.pinned});setMenu(null);setNotice(menuItem.pinned?'已从“收藏”中移除':'已添加到“收藏”')})}><Star size={16}/>{menuItem.pinned?'取消收藏':'添加到收藏'}</button><div className="more-divider"/>
  {actions('template')}
  <button onClick={()=>act(()=>duplicateItems([menuItem.id],true))}><Copy size={16}/>创建副本</button>
  <DocumentSubmenu label="下载为" icon={<Download size={16}/>}><button onClick={()=>act(()=>printNote(menuItem.id,true))}>PDF</button><button aria-label="导出 Markdown" onClick={()=>void exportNote(menuItem.id)}>Markdown</button></DocumentSubmenu><div className="more-divider"/>
  <button onClick={()=>act(()=>printNote(menuItem.id))}><Printer size={16}/>打印</button>{actions('version')}<div className="more-divider"/>
  <button onClick={()=>act(async()=>{await flush();setMenu(null);setInfoId(menuItem.id)})}><Info size={16}/>文档信息</button>{actions('mentions')}
  <button onClick={()=>{setHistoryTarget({id:menuItem.id,trigger:menu.trigger});setMenu(null);setFind(null)}}><History size={16}/>历史记录</button>{actions('comments')}<div className="more-divider"/>
  <DocumentSubmenu label="更多" icon={<MoreHorizontal size={16}/>} width={210}><button onClick={()=>act(()=>copyMarkdown(menuItem.id))}>复制为 Markdown</button><button role="menuitemcheckbox" aria-checked={!menuItem.refsHidden} onClick={()=>requestToggleRefs(menuItem.id,Boolean(menuItem.refsHidden))}><span>显示引用列表</span><span className="document-menu-switch" data-on={!menuItem.refsHidden}/></button></DocumentSubmenu>
  <button onClick={()=>act(async()=>{setMenu(null);await remove(menuItem)})}><Trash2 size={16}/>删除</button><div className="more-divider"/>
  <button onClick={()=>{setMenu(null);setShortcutHelp(true)}}><Keyboard size={16}/>快捷键</button>
 </>}
 {menuItem&&menu?.target!=='document'&&<><div className="more-caption">{displayTitle(menuItem)}</div>{menuItem.kind==='note'&&<><PageWidthControl width={menuItem.width} onChange={async width=>{try{await change(menuItem.id,{width})}catch(e){setError((e as Error).message)}}}/><div className="more-divider"/></>}<button aria-label={menuItem.topPinned?'从“置顶”移除':'添加到“置顶”'} onClick={()=>act(async()=>{await change(menuItem.id,{topPinned:!menuItem.topPinned});setMenu(null)})}>{menuItem.topPinned?<PinOff size={16}/>:<Pin size={16}/>}<span>{menuItem.topPinned?'从“置顶”移除':'添加到“置顶”'}</span></button><button aria-label={menuItem.pinned?'取消收藏':'添加到收藏'} onClick={()=>act(async()=>{const item=menuItem;await change(item.id,{pinned:!item.pinned});setMenu(null);if(!item.pinned)await navigate('starred')})}><Star size={16} fill={menuItem.pinned?'currentColor':'none'}/>{menuItem.pinned?'取消收藏':'添加到收藏'}</button>
 {menuItem.kind==='note'&&<button onClick={()=>act(async()=>{if(activeRef.current!==menuItem.id&&!await navigate('note',menuItem.id))return;openFind()})}><Search size={16}/>查找和替换</button>}
 <button onClick={()=>act(()=>duplicateItems([menuItem.id],true))}><Copy size={16}/>创建副本</button>{menuItem.kind==='note'&&<DocumentSubmenu label="下载为" icon={<Download size={16}/>}><button onClick={()=>act(()=>printNote(menuItem.id,true))}>PDF</button><button aria-label="导出 Markdown" onClick={()=>void exportNote(menuItem.id)}>Markdown</button></DocumentSubmenu>}{menuItem.kind==='note'&&<button onClick={()=>act(()=>printNote(menuItem.id))}><Printer size={16}/>打印</button>}{menuItem.kind==='note'&&<DocumentSubmenu label="更多" icon={<MoreHorizontal size={16}/>} width={210}><button onClick={()=>act(()=>copyMarkdown(menuItem.id))}>复制为 Markdown</button><button id="dm-refs" role="menuitemcheckbox" aria-checked={!menuItem.refsHidden} onClick={()=>requestToggleRefs(menuItem.id,Boolean(menuItem.refsHidden))}><span>显示引用列表</span><Check size={14} style={{opacity:menuItem.refsHidden?0:1}}/></button></DocumentSubmenu>}
 <button onClick={()=>{setMenu(null);if(menuItem.kind==='folder'){setSidebar(true);setRenaming({id:menuItem.id,title:menuItem.title})}else setDialog({title:'重命名文档',value:menuItem.title,submit:async title=>{await change(menuItem.id,{title})}})}}><FileText size={16}/>重命名</button>
 {menuItem.kind==='note'&&<button onClick={()=>act(async()=>{await flush();setMenu(null);setInfoId(menuItem.id)})}><FileText size={16}/>文档信息</button>}
 <button onClick={()=>openMove([menuItem.id])}><FolderInput size={16}/>移动到</button>
 {menuItem.original&&<a href={'/api/originals/'+menuItem.original}><Download size={16}/>下载 XML 原文件</a>}
 <div className="more-divider"/><button className="danger" onClick={()=>act(async()=>{const item=menuItem;setMenu(null);await remove(item)})}><Trash2 size={16}/>移入回收站</button></>}
 </MoreMenu>}
 {preview&&editor&&<DocumentPresentation key={preview.id} title={displayTitle(preview)} icon={preview.icon} cover={preview.cover}
  content={preview.content||empty} extensions={editor.options.extensions} width={themeWidths[prefs.theme]}
  onClose={()=>{setQuickPreview(null);quickPreview?.trigger.focus({preventScroll:true})}}
  onOpen={()=>{setQuickPreview(null);void navigate('note',preview.id)}}/>}
 {writingFeedback&&<div className="writing-feedback" role="status">{writingFeedback}</div>}
 {documentTool&&current&&editor&&current.id===documentTool.id&&<>
  {documentTool.tool==='presentation'&&<DocumentPresentation editor={editor} title={displayTitle(current)} icon={current.icon} cover={current.cover} width={themeWidths[prefs.theme]} onClose={closeDocumentTool}/>}
  {documentTool.tool==='mentions'&&<MentionList editor={editor} onClose={closeDocumentTool}/>}
  {documentTool.tool==='review'&&<DocumentReview source={editor} storageKey={reviewKey(pageLibrary,current.id)}
   title={displayTitle(current)} width={themeWidths[prefs.theme]} reading={reading} onClose={closeDocumentTool}
   pageWidth={current.width} catalogueOpen={current.catalogueOpen} icon={current.icon} cover={current.cover}
   names={Array.from(new Set(Array.from(editor.view.dom.querySelectorAll('[data-person-mention]'),el=>el.textContent?.trim()||'').filter(Boolean)))}
   onMode={setReading} upload={uploadCommentImage}
   onApply={async(base,content)=>{
    await flush()
    // Commit with a revision check before changing the source editor. A failed
    // request must leave both the source and the review card intact for retry.
    const task=queue.current.catch(()=>{}).then(async()=>{
     const id=current.id
     const latest=await api<Item>('items/'+id)
     const local=itemsRef.current.find(item=>item.id===id)
     if(!local||latest.deleted||latest.reading||latest.revision!==local.revision||activeRef.current!==id||
        pending.current.has(id)||!editor.isEditable||!foldOnlyChange(base,editor.state.doc)){
      throw new Error('原文状态已变化，已保留修订草稿。请重新核对后再采纳。')
     }
     const accepted=editor.schema.nodeFromJSON(content)
     accepted.check()
     const tr=writeSuggestions(closeUndoGroup(editor.state.tr),accepted)
     const text=getText(tr.doc,{textSerializers:getTextSerializersFromSchema(editor.schema)})
     const saved=await api<Item>('items/'+id,json({...latest,content:tr.doc.toJSON(),text},'PUT'))
     if(activeRef.current===id&&!editor.isDestroyed&&editor.state.doc.eq(tr.before)){
      syncingEditor.current=true
      try{
       editor.view.dispatch(tr)
       editor.view.dispatch(closeUndoGroup(editor.state.tr))
       bodyBase.current={content:saved.content,text:saved.text}
      }finally{syncingEditor.current=false}
     }
     acceptItem(saved)
     setWritingFeedback('已更新正文，可通过撤销恢复')
    })
    queue.current=task
    await task
   }}/>}
  {documentTool.tool==='version'&&<NameVersion onClose={closeDocumentTool} names={writingOptions.values[current.id]?.versions}
   load={async signal=>{await flush();return api('items/'+current.id+'/history',{signal})}}
   save={(version,name)=>{writingOptions.update(current.id,{versions:{[version]:name}});setWritingFeedback('版本名称已保存到本机')}}/>}
 </>}
 {historyTarget&&editor&&active===historyTarget.id&&<DocumentHistory
  key={historyTarget.id} names={writingOptions.values[historyTarget.id]?.versions} schema={editor.schema} width={themeWidths[prefs.theme]+96}
  loadList={async(signal,before)=>{if(!before)await flush();return api(`items/${historyTarget.id}/history${before?`?before=${before}`:''}`,{signal})}}
  loadVersion={(version,signal)=>api(`items/${historyTarget.id}/history/${version}`,{signal})}
  onRestore={(version,revision)=>restoreHistory(historyTarget.id,version,revision)} onClose={closeHistory}
 />}
 {infoId&&items.find(x=>x.id===infoId)&&<DocumentInfo item={items.find(x=>x.id===infoId)!} onClose={()=>setInfoId(null)}/>}
 {moveRequest&&<MoveDialog items={items} ids={moveRequest.ids} onClose={closeMove} onMove={async target=>{await flush();for(const id of moveRequest.ids){const item=itemsRef.current.find(x=>x.id===id);if(item&&!item.deleted&&item.parent!==target)await moveInTree(id,target)}if(target)setTreeReveal({id:target,token:Date.now()});moveRequest.onMoved?.();closeMove();setNotice('移动成功')}}/>}
 {searchOpen&&<SearchDialog items={items} onClose={()=>setSearchOpen(false)} onOpen={async id=>{const item=itemsRef.current.find(item=>item.id===id);if(item&&await navigate(item.kind==='folder'?'folder':'note',id))setSearchOpen(false)}}/>}
 {linkPanelState&&editor&&<LinkPanel
  state={linkPanelState}
  onConfirm={({text,url,onlyLink,from,to})=>{
   setLinkPanelState(null)
   if(!editor.isEditable)return
   const existing=editor.state.doc.textBetween(from,to,' ')
   if(from!==to&&(onlyLink||text===existing)){
    editor.chain().focus().setTextSelection({from,to}).setLink({href:url}).setTextSelection(to).run()
   }else{
    editor.chain().focus().setTextSelection({from,to}).insertContent({type:'text',text:text.trim()||url,marks:[{type:'link',attrs:{href:url}}]}).run()
   }
   editor.view.focus()
  }}
  onClose={()=>{setLinkPanelState(null);editor.view.focus()}}
 />}
 {linkHoverState&&editor&&<LinkHoverCard
  hover={linkHoverState}
  readOnly={reading}
  onMouseEnter={()=>clearTimeout(linkHoverTimer.current)}
  onMouseLeave={()=>{clearTimeout(linkHoverTimer.current);linkHoverTimer.current=setTimeout(()=>setLinkHoverState(null),280)}}
  onEdit={h=>{
   if(!editor.isEditable)return
   setLinkHoverState(null)
   setLinkPanelState({...h,onlyLink:false})
  }}
  onRemove={h=>{
   if(!editor.isEditable)return
   setLinkHoverState(null)
   editor.chain().focus().setTextSelection({from:h.from,to:h.to}).extendMarkRange('link').unsetLink().run()
  }}
  onCopyUrl={async url=>{
   try{await navigator.clipboard.writeText(url);setNotice('已复制链接')}
   catch{setError('无法复制链接，请检查浏览器剪贴板权限。')}
   setLinkHoverState(null)
  }}
 />}
 {mentionState&&editor&&<MentionPopup
  state={mentionState}
  items={items}
  currentDocId={active}
  selectedIndex={mentionIndex}
  onSelectIndex={setMentionIndex}
  onPickItem={item=>{
   if(!editor.isEditable)return
   const m=mentionState
   editor.chain().focus().deleteRange({from:m.triggerPos,to:editor.state.selection.from}).insertContent({type:'docLink',attrs:{docId:item.id,title:displayTitle(item)}}).run()
   setMentionState(null)
  }}
 />}
 {emojiPickerState&&<EmojiPicker state={emojiPickerState} onClose={()=>setEmojiPickerState(null)}/>}
 {dropTarget&&<ImportDropHint target={dropTarget}/>}
 {importAnchor&&<ImportMenu anchor={importAnchor.button} onPick={pickImport} onClose={closeImportMenu}/>}
 <input ref={formatInput} type="file" aria-label="选择导入文档" multiple hidden onChange={event=>{void importFiles(event.currentTarget.files,importParent.current);event.currentTarget.value=''}}/>
 <input ref={directoryInput} type="file" aria-label="选择导入文件夹" {...{webkitdirectory:""}} multiple hidden onChange={event=>{void importFiles(event.currentTarget.files,importParent.current);event.currentTarget.value=''}}/>
 {confirmState&&<ConfirmModal
  confirm={confirmState}
  items={items}
  noAskChecked={noAskChecked}
  onToggleNoAsk={setNoAskChecked}
  onCancel={()=>setConfirmState(null)}
  onConfirm={c=>void handleConfirm(c)}
 />}
 <input ref={attachmentFile} type="file" aria-label="上传视频或文件" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void addAttachment(file);e.target.value=''}}/><input ref={inputFile} type="file" accept=".md,.markdown,.xml" multiple hidden onChange={e=>void importFiles(e.target.files)}/><input ref={imageFile} type="file" aria-label="上传图片" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void addImage(file);e.target.value=''}}/>
 {dialog&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setDialog(null)}}><form className="modal" onSubmit={e=>{e.preventDefault();if(busy)return;const form=e.currentTarget;const value=String(new FormData(form).get('value')||'').trim();setBusy(true);dialog.submit(value).then(()=>setDialog(null)).catch(e=>setError(e.message)).finally(()=>setBusy(false))}}><h2>{dialog.title}</h2><input name="value" aria-label={dialog.title} defaultValue={dialog.value} autoFocus maxLength={dialog.title.includes('链接')?2000:200} onFocus={e=>e.target.select()}/><div><button type="button" className="secondary" disabled={busy} onClick={()=>setDialog(null)}>取消</button><button className="primary" disabled={busy}>{busy?'正在处理…':'确定'}</button></div></form></div>}
 </>}
 </div>
 </>
}
class RootErrorBoundary extends React.Component<{children: React.ReactNode}, {error: Error | null}> {
  state = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) {
    console.error("RootErrorBoundary caught:", error)
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{color:'#ff6b6b',padding:24,fontFamily:'monospace',whiteSpace:'pre-wrap',background:'#241414'}}>
          {(this.state.error as Error).message}
        </div>
      )
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    {location.pathname.startsWith('/join/') ? <JoinWorkspace/> : <App/> }
  </RootErrorBoundary>
)

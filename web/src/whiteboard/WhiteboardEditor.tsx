import {useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent as KeyEvent,type ClipboardEvent as Clipboard} from 'react'
import {ChevronDown,ChevronUp,ChevronRight,ExternalLink,LoaderCircle,Presentation} from 'lucide-react'
import {BoardHeader} from './BoardHeader'
import {BoardDiscussion,type BoardDiscussionData,type PinAction} from './BoardDiscussion'
import {LocalPresence} from './LocalPresence'
import {BoardTranslation} from './BoardTranslation'
import {BoardStart,useRecommendation} from './BoardStart'
import {BoardHints,DrawingTools,Placement} from './DrawingTools'
import {recommendations} from './templates'
import {WritingDialog} from '../WritingDialog'
import {canConnect,canLabel,canRotate,cellGrid,clamp,frameColors,make,MAX_CHARS,noteFills,shapes,uid,
  type BranchLayout,type LineStyle,type Kind,type Item,type Scene,type Point} from './model'
import {add,alignItems,box,bounds,center,connect,copyItems,drawingBox,expandSelection,indexItems,layoutMind,
  mindChild,mindRoot,opposite,overlaps,port,rotate,sub,translate,visibleItems,without,type Alignment} from './geometry'
import {boardFont,fitText,inkModes,lineHeight,wrap} from './drawing'
import {Art,fitView,Outline,Ports,screen,Selection,world,zoomAt,type TextEdit,type View} from './render'
import {cellAt,copyStyle,editBounds,editText,editValue,replaceItems,searchItems,stack,tableOp} from './editing'
import {acceptBoards,exportBoard,importFile,type ExportType,type Upload as BoardUpload} from './files'
import {boardMime,clipboardScene,selectionData,setClipboard,writeClipboard} from './clipboard'
import {useBoardHistory} from './useBoardHistory'
import {changeLaneCount,swimlane,turnLanes} from './swimlane'
import {useBoardPointer,type Settings,type Tool,type Popup} from './useBoardPointer'
import {Btn,Close,ExportPanel,Help,isBoardSymbol,Library,Navigator,PanelTitle,ShapePicker,ToolDock,toolMime,type Panel,type Pen} from './Controls'
import {Actions,AtPoint,SelectionTools,type Operation} from './SelectionTools'
import {isMaterial,type Material} from './materials'
import type {OpenRequest} from './extension'
import {useBoardEntrance,type BoardOrigin} from './entrance'

export type EditorProps={
  id?:string;docId?:string;discussion?:BoardDiscussionData;share?:()=>Promise<void>
  initial:Scene;origin?:BoardOrigin;source?:string;legacy?:boolean;initialAction?:OpenRequest['action']
  readOnly:boolean;status:string;upload?:BoardUpload;onEdit?:()=>Promise<boolean>
  onSave:(scene:Scene)=>void;onClose:()=>void
  watch?:(receive:(scene:Scene)=>boolean)=>()=>void
}
const storageKey='mws-whiteboard-settings-v1'
function settingsFromStorage(){
  const defaults:Settings={rapid:true,grid:false,precise:false,size:false,snap:true,minimap:false,toolbar:true,cursors:true}
  try{
    const saved=JSON.parse(localStorage.getItem(storageKey)||'{}')
    for(const key of Object.keys(defaults) as (keyof Settings)[])if(typeof saved?.[key]==='boolean')defaults[key]=saved[key]
  }catch{}
  return defaults
}
function isInput(el:EventTarget|null){return el instanceof Element&&!!el.closest('input,textarea,select,[contenteditable=true]')}
const toolKeys:Record<string,Tool>={v:'select',r:'rounded',s:'rect',o:'ellipse',d:'diamond',t:'text',n:'note',f:'frame',p:'ink',e:'eraser',l:'line',a:'line'}
const groupIds=(items:Item[])=>items.map(n=>n.id)
const maxZoom=8
export default function WhiteboardEditor(props:EditorProps){
  const h=useBoardHistory(props.initial,props.onSave),{scene,current}=h
  const pinAction=useRef<PinAction>(null)
  const canvas=useRef<SVGSVGElement>(null),input=useRef<HTMLTextAreaElement>(null)
  useBoardEntrance(canvas,props.origin)
  const imageInput=useRef<HTMLInputElement>(null),fileInput=useRef<HTMLInputElement>(null)
  const [readOnly,setReadOnly]=useState(props.readOnly),[settings,setSettings]=useState(settingsFromStorage)
  const [size,setSize]=useState({w:innerWidth,h:innerHeight})
  const [view,setView]=useState<View>(()=>props.initial.items.length?fitView(drawingBox(visibleItems(props.initial.items)),size,1):
    {x:innerWidth/2,y:innerHeight/2,z:1})
  const [tool,setTool]=useState<Tool>('select'),[panel,setPanel]=useState<Panel>(props.initialAction==='export'||props.initialAction==='share'?props.initialAction:
    props.initialAction==='place'&&props.discussion?'comment':null)
  const [popup,setPopup]=useState<Popup|null>(null),[space,setSpace]=useState(false)
  const [recommend,setRecommend]=useState(true),[recIndex,setRecIndex]=useState(-1)
  const [ids,setIds]=useState<string[]>([]),[cell,setCell]=useState<[number,number]>()
  const [edit,setEdit]=useState<TextEdit>(),[sticky,setSticky]=useState(noteFills[0])
  const [line,setLine]=useState<{route:LineStyle;arrow:boolean}>({route:'elbow',arrow:true})
  const [material,setMaterial]=useState<Material>('server')
  const [pen,setPen]=useState<Pen>({color:'#b85446',marker:false,width:3})
  const [style,setStyle]=useState<Partial<Item>>(),[message,setMessage]=useState('')
  const [processing,setProcessing]=useState(false),[exportSelection,setExportSelection]=useState(false)
  const [query,setQuery]=useState(''),[replace,setReplace]=useState(''),[showReplace,setShowReplace]=useState(false)
  const [foundIndex,setFoundIndex]=useState(0),search=useRef<HTMLInputElement>(null)
  const [rename,setRename]=useState(false),nameInput=useRef<HTMLInputElement>(null)
  const [draggingFile,setDraggingFile]=useState(false),[forceLeave,setForceLeave]=useState(false)
  const [showImport,setShowImport]=useState(props.initialAction==='import')
  const copied=useRef<Item[]>([]),pasteCount=useRef(0),toastTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const screenCenter={x:size.w/2,y:size.h/2},worldCenter=world(view,screenCenter)
  const visible=useMemo(()=>visibleItems(scene.items),[scene.items])
  const matches=useMemo(()=>searchItems(visible,query),[visible,query])
  const found=panel==='find'?matches[foundIndex%Math.max(matches.length,1)]:undefined
  const info=(text:string)=>{
    setMessage(text);clearTimeout(toastTimer.current)
    toastTimer.current=setTimeout(()=>setMessage(''),3300)
  }
  const focus=()=>canvas.current?.focus({preventScroll:true})
  const clear=()=>{setPanel(null);setPopup(null);setShowImport(false)}
  const choose=(next:Tool)=>{
    if(readOnly&&next!=='pan'&&next!=='select')return
    clear();setTool(next);setIds([]);setCell(undefined);focus()
  }
  function setConfig(next:Settings){
    setSettings(next)
    try{localStorage.setItem(storageKey,JSON.stringify(next))}catch{}
  }
  function zoom(z:number){
    setView(v=>zoomAt(v,clamp(z,.02,maxZoom),screenCenter))
    setPanel(null);focus()
  }
  const go=(p:Point)=>setView(v=>({...v,x:size.w/2-p.x*v.z,y:size.h/2-p.y*v.z}))
  function fit(selected=false){
    const items=selected&&ids.length?visible.filter(n=>ids.includes(n.id)):visible
    setView(items.length?fitView(drawingBox(items),size):{...screenCenter,z:1})
    clear();focus()
  }
  function travel(redo=false){
    if(readOnly)return
    setEdit(undefined);setIds([]);setCell(undefined);clear()
    h.travel(redo);focus()
  }
  function activeItems(){return current.current.items.filter(n=>ids.includes(n.id))}
  function change(next:Item[],key=''){return !readOnly&&h.items(next,key)}
  function stopEdit(){
    if(!edit)return
    if(edit.fresh){
      const n=current.current.items.find(n=>n.id===edit.id)
      if(n?.kind==='text'&&!n.text.trim()){
        change(current.current.items.filter(it=>it.id!==n.id),'text-'+n.id)
        setIds([])
      }
    }
    setEdit(undefined)
  }
  function beginEdit(n:Item,p?:Point,fresh=false,overwrite?:string){
    if(readOnly||n.locked||(!canLabel(n)&&!n.cells))return
    const rc=n.cells?(p?cellAt(n,p):cell||[0,0]):undefined
    setCell(rc as [number,number]|undefined)
    const next={id:n.id,row:rc?.[0],col:rc?.[1],fresh,typing:overwrite!==undefined}
    setEdit(next)
    if(overwrite!==undefined)writeText(next,overwrite)
  }
  function writeText(where:TextEdit,value:string){
    let mind=false
    let items=current.current.items.map(n=>{
      if(n.id!==where.id)return n
      mind=n.kind==='mind'
      return editText(n,where,value)
    })
    if(mind)items=layoutMind(items,where.id)
    change(items,'text-'+where.id)
  }
  function makeAt(kind:Kind,p:Point):Item{
    const n=make(kind,p.x,p.y,{},current.current.theme)
    if(kind==='text')Object.assign(n,{font:16,w:68,h:24})
    if(kind==='line'){n.lineStyle=line.route;n.endTip=line.arrow?'arrow':'none'}
    if(kind==='frame'){
      const i=scene.items.filter(it=>it.kind==='frame').length
      const [fill,stroke]=frameColors[i%frameColors.length]
      Object.assign(n,{text:'分区 '+(i+1),fill,stroke,weight:1.5,frameTag:true,bold:true,color:'#ffffff'})
    }
    if(kind==='ink'){n.stroke=pen.color;n.weight=pen.width;n.opacity=pen.marker?.4:1}
    if(kind==='table')Object.assign(n,{w:720,h:192,fill:'none',stroke:'#8f959e',align:'left'})
    if(kind==='note')Object.assign(n,{fill:sticky,w:132,h:132,align:'center',vertical:'middle',noteAuthor:'我'})
    if(kind==='material')n.material=material
    return n
  }
  const pointer=useBoardPointer({
    items:scene.items,view,ids,tool,settings,readOnly,space,select:setIds,changeTool:setTool,setView,
    commit:change,makeAt,edit:beginEdit,stopEdit,popup:setPopup,clearUI:()=>{setPanel(null);setShowImport(false);setCell(undefined)},selectCell:setCell,
  })
  const receive=useRef<(scene:Scene)=>boolean>(()=>false)
  receive.current=next=>{
    if(!h.receive(next))return false
    pointer.cancel()
    const available=indexItems(visibleItems(current.current.items))
    setIds(ids=>ids.filter(id=>available.has(id)))
    if(edit&&!available.has(edit.id))setEdit(undefined)
    setPopup(null)
    info('已同步另一窗口的画板修改')
    return true
  }
  useLayoutEffect(()=>props.watch?.(value=>receive.current(value)),[])
  const items=pointer.preview?visibleItems(pointer.preview):visible
  const map=useMemo(()=>indexItems(items),[items])
  const ink=useMemo(()=>inkModes(items,scene.background),[items,scene.background])
  const selection=items.filter(n=>ids.includes(n.id))
  const single=selection.length===1?selection[0]:undefined
  const starting=!readOnly&&!props.legacy&&!items.length&&tool==='select'&&!pointer.mode&&!edit&&!popup
  const showRecommendations=starting&&recommend&&size.w>=920&&size.h>=560
  const preview=useRecommendation(showRecommendations&&!panel?recIndex:-1,size)
  useEffect(()=>{if(!showRecommendations||panel)setRecIndex(-1)},[showRecommendations,panel])
  const showSelection=selection.length>0&&!readOnly&&tool==='select'
  const hover=map.get(pointer.hover),over=pointer.target?.target&&map.get(pointer.target.target)
  const b=single&&single.kind!=='line'?single:bounds(selection.map(n=>box(n,map)))
  const locked=selection.some(n=>n.locked)
  const editing=edit&&map.get(edit.id)
  // Keep the format bar available while typing a label. A new empty text
  // box stays unobstructed until the author actually starts writing.
  const formattingLabel=!!(editing?.text&&!editing.cells&&canConnect(editing))
  useLayoutEffect(()=>{
    const svg=canvas.current!
    const resize=()=>setSize(prev=>{
      const w=svg.clientWidth,h=svg.clientHeight
      if(w===prev.w&&h===prev.h)return prev
      setView(v=>({...v,x:v.x+(w-prev.w)/2,y:v.y+(h-prev.h)/2}))
      return {w,h}
    })
    const observer=new ResizeObserver(resize)
    observer.observe(svg);focus()
    const wheel=(event:WheelEvent)=>{
      event.preventDefault()
      const s=event.deltaMode===1?16:event.deltaMode===2?svg.clientHeight:1
      const r=svg.getBoundingClientRect(),p={x:event.clientX-r.x,y:event.clientY-r.y}
      if(event.ctrlKey||event.metaKey){
        setView(v=>zoomAt(v,clamp(v.z*Math.exp(-event.deltaY*s*(event.ctrlKey?.009:.002)),.02,maxZoom),p))
      }else setView(v=>({...v,x:v.x-(event.shiftKey&&!event.deltaX?event.deltaY:event.deltaX)*s,y:v.y-(event.shiftKey?0:event.deltaY)*s}))
      setPopup(null)
    }
    const release=(e?:globalThis.KeyboardEvent)=>{if(!e||e.code==='Space')setSpace(false)}
    const blur=()=>release()
    svg.addEventListener('wheel',wheel,{passive:false})
    window.addEventListener('keyup',release);window.addEventListener('blur',blur)
    return ()=>{
      clearTimeout(toastTimer.current)
      observer.disconnect()
      svg.removeEventListener('wheel',wheel)
      window.removeEventListener('keyup',release);window.removeEventListener('blur',blur)
    }
  },[])
  useLayoutEffect(()=>{
    if(!edit||!input.current)return
    input.current.focus({preventScroll:true})
    if(edit.typing)input.current.setSelectionRange(input.current.value.length,input.current.value.length)
    else input.current.select()
  },[edit?.id,edit?.row,edit?.col])
  useLayoutEffect(()=>{if(rename){nameInput.current?.focus();nameInput.current?.select()}},[rename])
  useLayoutEffect(()=>{
    if(panel==='find'){search.current?.focus();search.current?.select();return}
    // Switching from a menu to a different popover removes the focused row.
    // Restore the canvas so the next Escape dismisses only the open popover.
    if(document.activeElement===document.body)focus()
  },[panel,popup])
  useEffect(()=>{
    if(!found)return
    const c=center(box(found,indexItems(visible)))
    go(c)
  },[found?.id])
  async function enable(){
    if(!readOnly)return true
    if(!props.onEdit||!await props.onEdit()){info('暂时无法切换至编辑模式');return false}
    setReadOnly(false);setPanel(null);setTool('select');focus();return true
  }
  const explicitEdit=useRef(false)
  useEffect(()=>{
    if(explicitEdit.current||!['edit','rename'].includes(props.initialAction||''))return
    explicitEdit.current=true
    if(props.initialAction==='rename')void enable().then(ok=>{if(ok)setRename(true)})
    else if(readOnly&&props.onEdit)void enable()
  },[])
  function finish(){
    if(processing){info('正在处理文件，请稍候');return}
    if(edit)stopEdit()
    pointer.cancel()
    if(!readOnly&&!h.flush()){setForceLeave(true);return}
    props.onClose()
  }
  function insert(items:Item[],focusAll=false,at=worldCenter,source?:Scene){
    if(!items.length||readOnly)return
    const base=current.current
    const empty=!base.items.length
    const b=drawingBox(items),{x,y}=center(b)
    // Keep additional templates and imported diagrams clear of the existing artwork.
    if(focusAll&&!empty){
      const occupied=drawingBox(visibleItems(base.items))
      if(overlaps(occupied,{x:at.x-b.w/2,y:at.y-b.h/2,w:b.w,h:b.h})){
        at={x:occupied.x+occupied.w+b.w/2+48,y:center(occupied).y}
      }
    }
    const next=copyItems(items,groupIds(items),{x:Math.round(at.x-x),y:Math.round(at.y-y)})
    const merged=[...base.items,...next]
    if(!h.apply({...(empty&&source?source:base),items:merged}))return
    clear();setTool('select')
    setIds(focusAll?[]:groupIds(next))
    if(focusAll)setView(fitView(drawingBox(visibleItems(merged)),size,1.25))
    focus()
    return next
  }
  function quick(kind:Kind|null){
    if(readOnly||popup?.type!=='shape')return
    const {point,link}=popup
    const nodes:Item[]=[]
    let item:Item
    if(kind){
      item=makeAt(kind,point);item.x-=item.w/2;item.y-=item.h/2
      if(link?.side){
        const side=opposite(link.side)
        const d=sub(point,port(item,side))
        item.x+=d.x;item.y+=d.y
        nodes.push(connect(link,port(item,side),{lineStyle:line.route,endTip:line.arrow?'arrow':'none'}))
      }
    }else if(link)item=connect(link,point,{lineStyle:line.route,endTip:line.arrow?'arrow':'none'})
    else return
    if(!change([...scene.items,...nodes,item]))return
    clear();setIds([item.id]);setTool('select')
    if(kind==='text')beginEdit(item,undefined,true)
    else focus()
  }


  async function loadFiles(files:File[],at=worldCenter){
    if(!files.length||processing||readOnly)return
    setProcessing(true)
    try{
      let i=0
      for(const file of files){
        const pos=add(at,{x:i*32,y:i*32})
        const {image,scene:incoming,warning}=await importFile(file,pos,props.upload)
        if(!incoming.items.length){info('这个文件中没有可插入的图形');continue}
        insert(incoming.items,!image,pos,image?undefined:incoming)
        i++
        if(warning)info(warning)
      }
    }catch(e){info((e as Error).message)}
    finally{setProcessing(false);setDraggingFile(false)}
  }
  async function saveAs(type:ExportType,scale=2,transparent=false,selected=exportSelection){
    if(processing)return
    const value=current.current
    const slice=selected&&ids.length?copyItems(value.items,ids):value.items
    if(!slice.length){info('请先添加画板内容');return}
    setProcessing(true)
    try{
      await exportBoard({...value,items:slice},type,scale,transparent)
      setPanel(null);focus()
      if(type!=='print')info(type==='copy'?'已复制为图片':type==='json'?'已导出可编辑画板':'已导出画板')
    }catch(e){info((e as Error).message||'导出失败')}
    finally{setProcessing(false)}
  }
  function patch(changes:Partial<Item>,key=''){
    const selected=new Set(ids)
    const items=current.current.items.map(n=>{
      if(!selected.has(n.id)||n.locked&&changes.locked!==false)return n
      const next={...n,...changes}
      return changes.font||changes.bold!==undefined||'list' in changes||'textAngle' in changes?
        fitText(next,!!edit?.fresh&&edit.id===n.id&&n.kind==='text'):next
    })
    change(items,key)
  }
  function remove(){
    const deletion=new Set(activeItems().filter(n=>!n.locked).map(n=>n.id))
    if(!deletion.size)return
    change(without(current.current.items,deletion));setIds([]);setEdit(undefined);focus()
  }
  function copySelection(cut:boolean,data?:DataTransfer){
    if(!ids.length)return
    const base=current.current
    const clipboard=copyItems(base.items,ids)
    copied.current=clipboard;pasteCount.current=0
    const value=selectionData(clipboard,base)
    if(data){
      setClipboard(data,value)
      if(cut)remove()
      return
    }
    void writeClipboard(value).then(()=>{
      if(!cut){info('已复制');return}
      if(base===current.current&&canvas.current?.isConnected)remove()
      else info('内容已变化，已复制并保留原图形')
    }).catch(()=>info(cut?'未能剪切，请使用键盘快捷键':'已复制到画板内部'))
  }
  function pasteScene(value:Scene|null,at?:Point){
    if(!value?.items.length){info('无法粘贴此画板内容');return}
    const offset=24*(++pasteCount.current)
    const pt=add(center(drawingBox(value.items)),{x:offset,y:offset})
    const pixel=screen(view,pt)
    const inView=pixel.x>72&&pixel.y>64&&pixel.x<size.w-12&&pixel.y<size.h-54
    insert(value.items,false,at||(inView?pt:worldCenter))
  }
  function pasteText(text:string,at?:Point){
    if(readOnly||!text.trim())return
    insert([fitText(makeAtText(text.slice(0,MAX_CHARS)),true)],false,at)
  }
  const makeAtText=(text:string)=>({...makeAt('text',worldCenter),text})
  function paste(e:Clipboard){
    if(readOnly||isInput(e.target))return
    e.preventDefault()
    const data=e.clipboardData,images=Array.from(data.files).filter(f=>f.type.startsWith('image/'))
    const text=data.getData('text/plain')
    const value=clipboardScene(data.getData(boardMime),data.getData('text/html'),text)
    if(value!==undefined){pasteScene(value);return}
    if(images.length){void loadFiles(images);return}
    pasteText(text)
  }
  async function contextPaste(at?:Point){
    if(readOnly)return
    try{
      // Invoked only by an explicit Paste menu action. Native keyboard paste uses the event above.
      if(!navigator.clipboard?.read)throw Error()
      const entries=await navigator.clipboard.read()
      for(const item of entries){
        const get=async(type:string)=>item.types.includes(type)?(await item.getType(type)).text():''
        const text=await get('text/plain'),value=clipboardScene('',await get('text/html'),text)
        if(value!==undefined){pasteScene(value,at);return}
        const image=item.types.find(type=>type.startsWith('image/'))
        if(image){void loadFiles([new File([await item.getType(image)],'粘贴图片',{type:image})],at);return}
        if(text){pasteText(text,at);return}
      }
      info('剪贴板中没有可粘贴的图形、图片或文字')
    }catch{
      if(copied.current.length)insert(copied.current,false,at)
      else info('请使用 ⌘ V 或 Ctrl V 粘贴')
    }
  }
  function addTopic(sibling=false){
    if(!single||single.kind!=='mind'||single.locked)return
    const parent=(sibling&&single.parent&&map.get(single.parent))||single
    const child=mindChild(parent,scene.theme)
    const items=scene.items.map(n=>n.id===parent.id?{...n,collapsed:false}:n)
    items.splice(sibling?items.indexOf(single)+1:items.length,0,child)
    const result=layoutMind(items,parent.id)
    if(!change(result))return
    const placed=result.find(n=>n.id===child.id)!
    setIds([placed.id])
    const pt=screen(view,center(placed))
    if(pt.x>size.w-150||pt.y>size.h-100||pt.x<170||pt.y<110)go(center(placed))
    beginEdit(placed,undefined,true)
  }
  function act(op:Operation){
    if(readOnly)return
    const all=current.current.items,selected=new Set(ids)
    setPopup(null)
    const n=single||selection[0]
    if(op.startsWith('layout:')&&n?.kind==='mind'){
      const root=mindRoot(n,map)
      const layout=op.slice(7) as BranchLayout
      const next=layoutMind(all.map(item=>item.id===root.id?{...item,layout}:item),root.id)
      if(change(next)){
        const tree=expandSelection(next,[root.id],true)
        const nodes=visibleItems(next).filter(item=>tree.has(item.id))
        setView(fitView(drawingBox(nodes),size,1.25))
      }
      focus();return
    }
    switch(op){
      case 'copy':copySelection(false);break
      case 'copyImage':void saveAs('copy',2,false,true);break
      case 'cut':copySelection(true);break
      case 'paste':void contextPaste(popup?.point);break
      case 'selectAll':setIds(groupIds(visible.filter(i=>!i.locked)));setTool('select');break
      case 'delete':remove();break
      case 'duplicate':{
        const clones=copyItems(all,ids,{x:24,y:24}).map(v=>({...v,locked:false}))
        if(change([...all,...clones]))setIds(groupIds(clones))
        break
      }
      case 'front':case 'back':case 'up':case 'down':change(stack(all,selected,op));break
      case 'group':patch({group:uid()});break
      case 'ungroup':patch({group:undefined});break
      case 'lock':patch({locked:!locked});break
      case 'flipX':case 'flipY':patch({[op]:!n[op]});break
      case 'rotate':patch({angle:((Math.floor((n.angle||0)/90)+1)*90)%360});break
      case 'copyStyle':setStyle(copyStyle(n));info('已复制样式');break
      case 'applyStyle':if(style)patch(style);break
      case 'export':setPanel('export');setExportSelection(!!ids.length);break
      case 'edit':beginEdit(n);return
      case 'fit':fit();break
      case 'addChild':case 'addSibling':addTopic(op==='addSibling');return
      case 'collapse':{
        if(!all.some(it=>it.parent===n.id)){info('此主题还没有子主题');return}
        change(layoutMind(all.map(i=>i===n?{...n,collapsed:!n.collapsed}:i),n.id));break
      }
      case 'addLane':case 'removeLane':
        change(all.map(it=>it.id===n.id?changeLaneCount(n,op==='addLane'?1:-1):it));setCell([0,0]);break
      case 'turnLanes':{
        const next=turnLanes(all,n)
        if(change(next))setView(fitView(drawingBox(visibleItems(next)),size,1.15))
        setCell([0,0]);break
      }
      case 'row':case 'column':case 'deleteRow':case 'deleteColumn':
        change(all.map(it=>it.id===n.id?tableOp(n,cell||[0,0],op):it));setCell([0,0]);break
      case 'reverse':patch({from:n.to,to:n.from});break
      case 'resetBend':patch({bend:undefined});break
    }
    focus()
  }
  function openFind(replacing=false){
    setPanel('find');setPopup(null);setShowReplace(replacing&&!readOnly)
    setFoundIndex(0);setIds([]);search.current?.focus()
  }
  function replaceText(all:boolean){
    const nodes=all?matches:found?[found]:[]
    if(!nodes.length||!query.trim())return
    const ids=new Set(nodes.filter(it=>!it.locked).map(it=>it.id))
    if(!ids.size){info('图形已锁定');return}
    change(replaceItems(scene.items,ids,query,replace))
    setFoundIndex(0);info('已替换 '+ids.size+' 个图形中的文字')
  }
  function searchStep(d:number){setFoundIndex(i=>(i+d+matches.length)%Math.max(matches.length,1))}
  function nudge(dx:number,dy:number){
    const items=current.current.items,move=expandSelection(items,ids,true),map=indexItems(items)
    change(items.map(n=>move.has(n.id)&&!n.locked?translate(n,{x:dx,y:dy},move,map):n),'nudge')
  }
  function nextCell(n:Item,step:number){
    if(!edit||!n.cells)return
    const cols=n.cells[0].length,total=n.cells.length*cols
    const next=((edit.row||0)*cols+(edit.col||0)+step+total)%total
    const row=Math.floor(next/cols),col=next%cols
    setEdit({id:n.id,row,col});setCell([row,col])
  }
  function dismiss(){
    if(forceLeave){setForceLeave(false);return}
    if(rename){
      if(nameInput.current)nameInput.current.value=scene.title
      setRename(false);focus();return
    }
    if(edit){stopEdit();focus();return}
    if(pointer.cancel())return
    if(recIndex>=0){setRecIndex(-1);focus();return}
    if(panel||popup||showImport){clear();focus();return}
    if(tool!=='select'||ids.length){choose('select');return}
    finish();return
  }
  function onKey(e:KeyEvent){
    if(e.nativeEvent.isComposing||e.key==='Process')return
    const mod=e.ctrlKey||e.metaKey
    // Option can produce a different letter on macOS (e.g. ⌥M becomes µ).
    const key=e.altKey&&e.code.startsWith('Key')?e.code.slice(3).toLowerCase():e.key.toLowerCase()
    const stop=()=>e.preventDefault()
    if(key==='escape'){stop();dismiss();return}
    const formatKey=mod&&!e.altKey&&!e.shiftKey
      ?key==='b'?'bold':key==='i'?'italic':key==='u'?'underline':undefined
      :undefined
    if(isInput(e.target)){
      if(formatKey&&editing&&e.target===input.current){
        stop()
        patch({[formatKey]:!editing[formatKey]})
        return
      }
      if(editing?.kind==='mind'&&key==='tab'){stop();addTopic();return}
      if(editing&&key==='tab'&&editing.cells){stop();nextCell(editing,e.shiftKey?-1:1)}
      if(editing&&key==='enter'&&(mod||editing.kind==='mind'&&!e.shiftKey)){stop();stopEdit();focus()}
      return
    }
    if(!mod&&!panel&&showRecommendations){
      if(key==='arrowdown'||key==='arrowup'){
        stop()
        const total=recommendations.length
        // Moving focus to the canvas fires the list's blur handler. Advance
        // from the preview that was visible when the key was pressed.
        const next=recIndex===-1?(key==='arrowdown'?0:total-1):(recIndex+(key==='arrowdown'?1:-1)+total)%total
        focus()
        setRecIndex(next)
        return
      }
      if(key==='enter'&&preview.items){
        stop();insert(preview.items,true);return
      }
    }
    if(e.defaultPrevented)return
    if((e.target as Element).closest('button,a')&&['enter',' '].includes(key))return
    if(panel==='help'||panel==='templates'||showImport||forceLeave)return
    if(mod&&key==='s'){stop();if(!readOnly)h.flush();return}
    if(mod&&(key==='f'||key==='h'&&e.shiftKey)){stop();openFind(key==='h');return}
    if(e.shiftKey&&['Digit0','Digit1','Digit2'].includes(e.code)||mod&&e.code==='Digit0'){
      stop();if(e.code==='Digit0')zoom(1);else fit(e.code==='Digit2');return
    }
    if(['=','+','-','_'].includes(key)){stop();zoom(view.z*(key==='-'||key==='_'?.8:1.25));return}
    if(readOnly)return
    if(key===' '){stop();setSpace(true);return}
    if(mod){
      if(key==='z'||key==='y'){stop();travel(e.shiftKey||key==='y')}
      if(key==='a'){stop();act('selectAll')}
      if(ids.length){
        if(key==='d'){stop();act('duplicate')}
        if(e.shiftKey&&key==='c'){stop();act('copyImage')}
        if(e.altKey&&key==='l'){stop();act('lock')}
        if(key==='g'){stop();act(e.shiftKey?'ungroup':'group')}
        if(key==='['||key===']'){stop();act(key==='['?'back':'front')}
        if(e.altKey&&(key==='c'||key==='v')){stop();act(key==='c'?'copyStyle':'applyStyle')}
        if(formatKey){stop();patch({[formatKey]:!selection[0]?.[formatKey]})}
      }
      return
    }
    if(key==='h'){stop();choose(tool==='pan'?'select':'pan');return}
    if(key==='m'){
      stop();setPopup(null);setPanel(e.altKey?'materials':'shapes')
      return
    }
    if(key==='?'){stop();setPanel('help');return}
    if((key==='backspace'||key==='delete')&&ids.length){stop();remove();return}
    if(ids.length&&['arrowup','arrowleft','arrowdown','arrowright'].includes(key)){
      stop();const delta=e.shiftKey?10:1
      nudge(key==='arrowleft'?-delta:key==='arrowright'?delta:0,key==='arrowup'?-delta:key==='arrowdown'?delta:0)
      return
    }
    if((key==='tab'||key==='enter')&&single?.kind==='mind'){
      stop();addTopic(key==='enter');return
    }
    if((key==='enter'||key==='f2')&&single){stop();beginEdit(single);return}
    if(!e.altKey&&Object.hasOwn(toolKeys,key)){
      stop()
      if(key==='l'||key==='a')setLine({route:'straight',arrow:key==='a'})
      choose(toolKeys[key]);return
    }
    if(single&&!e.altKey&&e.key.length===1&&canLabel(single)){
      stop();beginEdit(single,undefined,false,e.key)
    }
  }


  const hand=readOnly||space||tool==='pan'
  const cursor=readOnly&&hover?.href&&!pointer.mode?'pointer':hand?(pointer.mode==='pan'?'grabbing':'grab'):tool==='select'?'default':tool==='text'?'text':'crosshair'
  const gridStep=view.z*(view.z<.1?240:view.z<.4?72:view.z<.8?36:view.z>2?8:20)
  const popAt=popup&&screen(view,popup.point)
  const chooseLine=(route:LineStyle,arrow:boolean)=>{setLine({route,arrow});choose('line')}
  const chooseTable=(rows:number,cols:number)=>{
    const n=makeAt('table',worldCenter)
    n.cells=cellGrid(rows,cols);n.w=clamp(cols*138,150,840);n.h=rows*52
    insert([n])
  }
  const symbolItem=(text:string)=>make('text',0,0,{text,w:74,h:78,font:48,align:'center'})
  const addSymbol=(text:string)=>insert([symbolItem(text)])
  function dropTool(data:string,at:Point){
    // A drop may originate in another application. Only accept known tools and colours.
    const [kind,value]=data.split(':')
    let item:Item
    if(kind==='lane'&&(value==='horizontal'||value==='vertical'))item=swimlane(value==='vertical')
    else if(kind==='material'&&isMaterial(value))item=make('material',0,0,{material:value},current.current.theme)
    else if(kind==='symbol'&&isBoardSymbol(value))item=symbolItem(value)
    else if(kind==='note'&&noteFills.includes(value))item={...makeAt('note',at),fill:value}
    else if(kind==='line'){
      item=makeAt('line',at)
      item.from={x:at.x-70,y:at.y};item.to={x:at.x+70,y:at.y}
    }
    else if(kind==='ink'){choose('ink');return}
    else if(kind==='material'||kind==='table'||kind==='text'||kind==='frame'||kind==='mind')item=makeAt(kind,at)
    else{
      const shape=shapes.find(s=>s===kind)
      if(!shape)return
      item=makeAt(shape,at)
    }
    const placed=insert([item],false,at)?.[0]
    if(placed&&['text','note','mind'].includes(kind))beginEdit(placed,undefined,true)
  }
  const renameBoard=()=>{
    if(!rename)return
    const title=nameInput.current?.value.trim()||current.current.title
    if(title!==current.current.title)h.apply({...current.current,title})
    setRename(false)
  }
  function textArea(n:Item,editing:TextEdit){
    const r=editBounds(n,editing,map),value=editValue(n,editing)
    const start=rotate(r,center(r),n.textAngle||0)
    const v=screen(view,rotate(start,center(n),n.angle||0))
    const line=lineHeight(n),rows=wrap(n,value,r.w),height=Math.max(r.h,line*rows.length)
    const dy=n.vertical==='top'?0:n.vertical==='bottom'?1:.5
    const top=Math.max(0,(height-line*rows.length)*dy)
    const color=ink.get(n.id)==='auto'?'var(--wb-ink)':ink.get(n.id)==='light'?'#fff':n.color
    const adaptive=n.adaptive&&scene.background==='none'
    return <textarea data-adaptive-ink={adaptive?n.color:undefined} key={`edit-${n.id}`} ref={input} className="wb-text-edit" aria-label="编辑画板文字" placeholder="输入文本"
      value={value} maxLength={n.cells?1000:MAX_CHARS} spellCheck={false}
      onBlur={stopEdit}
      onChange={e=>writeText(editing,e.target.value)}
      style={{left:v.x,top:v.y,width:Math.max(10,r.w),height:height+2,paddingTop:top,
        transform:'scale('+view.z+') rotate('+((n.angle||0)+(n.textAngle||0))+'deg)',transformOrigin:'0 0',
        color:adaptive?'var(--wb-edit-ink,'+color+')':color,
        fontFamily:boardFont,fontSize:n.font,lineHeight:line+'px',fontStyle:n.italic?'italic':'normal',fontWeight:n.bold||n.cells&&editing.row===0?700:400,
        textAlign:n.align||'center',textDecoration:n.underline?'underline':n.strike?'line-through':'none',background:n.kind==='line'?'#fff':undefined}}/>
  }
  const showPanel=(name:Panel)=>{setPopup(null);setPanel(name)}
  const changeMode=(reading:boolean)=>{
    if(!reading&&!readOnly){clear();focus();return}
    if(!reading){void enable();return}
    if(processing)return
    if(edit)stopEdit()
    if(!h.flush())return
    pointer.cancel();choose('select');setReadOnly(true)
  }
  function startComment(){
    if(!items.length){info('请先添加画板内容');return}
    choose('select');showPanel(panel==='comment'?null:'comment')
  }
  async function share(){
    if(!h.flush())return
    try{await props.share?.();info('已复制本机画板链接');clear()}
    catch{info('无法复制链接，请检查画板保存状态和剪贴板权限')}
  }
  const closePanel=()=>{clear();focus()}
  return <WritingDialog className="writing-board" label={readOnly?'查看画板':'编辑画板'} onClose={dismiss} onKeyDown={onKey}>
    <div className="wb-root" data-discussion={panel==='comments'} data-local-escape="" data-active-tool={hand?'pan':tool}
      onMouseDownCapture={e=>{
        if(!formattingLabel||e.button!==0)return
        // A toolbar press must not blur the textarea and lose the caret.
        // Real form fields such as the link editor still receive focus.
        const button=(e.target as Element).closest('button')
        if(button?.closest('.wb-trigger-text,.wb-trigger-kind,.wb-trigger-color,.wb-trigger-size,.wb-paragraph-tools,.wb-sizes,.wb-text-type,.wb-style-menu .wb-paint'))e.preventDefault()
      }}
      onPaste={paste} onCopy={e=>{if(!isInput(e.target)&&ids.length){e.preventDefault();copySelection(false,e.clipboardData)}}}
      onCut={e=>{if(!readOnly&&!isInput(e.target)&&ids.length){e.preventDefault();copySelection(true,e.clipboardData)}}}
      onDragOver={e=>{
        e.stopPropagation()
        const file=e.dataTransfer.types.includes('Files')
        if(readOnly||(!file&&!e.dataTransfer.types.includes(toolMime)))return
        e.preventDefault()
        e.dataTransfer.dropEffect='copy'
        if(file)setDraggingFile(true)
      }}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDraggingFile(false)}}
      onDrop={e=>{
        e.preventDefault();e.stopPropagation();setDraggingFile(false)
        if(readOnly||!canvas.current)return
        const r=canvas.current.getBoundingClientRect()
        const at=world(view,{x:e.clientX-r.left,y:e.clientY-r.top})
        const data=e.dataTransfer.getData(toolMime)
        if(data){if(canvas.current.contains(e.target as Node))dropTool(data,at);return}
        void loadFiles(Array.from(e.dataTransfer.files),at)
      }}>
      <svg className="wb-canvas" ref={canvas} role="application" tabIndex={0} aria-label="画板画布"
        data-grid={settings.grid} data-auto={scene.background==='none'}
        style={{cursor,backgroundColor:scene.background==='none'?undefined:scene.background,
          backgroundSize:gridStep+'px '+gridStep+'px',backgroundPosition:view.x+'px '+view.y+'px'}} {...pointer.handlers}>
        <g transform={'translate('+view.x+' '+view.y+') scale('+view.z+')'}>
          <Art interactive items={items} map={map} ink={ink} edit={edit}/>
          {found&&<Outline b={box(found,map)} z={view.z} accent/>}
          {hover&&!hand&&!edit&&!pointer.mode&&!ids.includes(hover.id)&&tool==='select'&&hover.kind!=='line'&&hover.kind!=='ink'&&
            <Outline b={hover} z={view.z} angle={hover.angle}/>}
          {tool==='line'&&hover&&canConnect(hover)&&<Ports item={hover} z={view.z} active/>}
          {showSelection&&editing&&single&&!locked&&canConnect(single)&&<g className="wb-typing-handles">
            {single.kind==='note'?
              <Selection b={b} z={view.z} item={single} map={map} canSpin={false} locked={false} showSize={false} moving={false} guide={[]}/>:
              <Outline b={b} z={view.z} angle={single.angle}/>}
            <Ports item={single} z={view.z}/>
          </g>}
          {showSelection&&!edit&&<>
            {selection.length>1&&selection.map(n=><Outline key={n.id} b={box(n,map)} z={view.z}/>)}
            <Selection b={b} z={view.z} item={single} map={map} locked={locked} canSpin={!!single&&canRotate(single)}
              moving={!!pointer.mode} showSize={settings.size} guide={pointer.guides}/>
            {single&&!locked&&canConnect(single)&&!pointer.mode&&<Ports item={single} z={view.z}/>}
          </>}
          {over&&<><Outline b={over} z={view.z} angle={over.angle}/><Ports item={over} z={view.z} active/></>}
          {pointer.target?.target&&<circle cx={pointer.target.x} cy={pointer.target.y} r={7/view.z} fill="#3370ff" stroke="#fff" strokeWidth={2/view.z}/>}
          {pointer.marquee&&<rect className="wb-marquee" x={pointer.marquee.x} y={pointer.marquee.y} width={pointer.marquee.w} height={pointer.marquee.h} fill="#3370ff21" stroke="#3370ff" strokeWidth={1/view.z} pointerEvents="none"/>}
        </g>
        {!hand&&!pointer.mode&&!edit&&!panel&&!popup&&tool!=='select'&&tool!=='line'&&tool!=='ink'&&tool!=='eraser'&&tool!=='text'&&
          <Placement node={makeAt(tool,{x:0,y:0})} canvas={canvas} view={view}/>}
      </svg>
      <BoardHints/>
      {!readOnly&&<DrawingTools tool={tool} pen={pen} setPen={setPen} panel={panel} show={showPanel} choose={choose}/>}
      {settings.cursors&&props.id&&<LocalPresence board={props.docId+'-'+props.id} canvas={canvas} view={view}/>}
      {starting&&panel!=='templates'&&panel!=='help'&&panel!=='comments'&&panel!=='comment'&&<BoardStart preview={preview} selected={recIndex} recommend={showRecommendations} select={setRecIndex}
        hide={()=>{setRecommend(false);setRecIndex(-1);focus()}} open={()=>setPanel('templates')} insert={items=>insert(items,true)}/>}
      {editing&&edit&&textArea(editing,edit)}
      {(props.legacy||readOnly)&&!items.length&&!pointer.mode&&!edit&&(tool==='select'||readOnly)&&!panel&&!popup&&
        <div className="wb-intro">
          {props.legacy?<><div className="wb-graphic"><Presentation size={36}/></div>
            <h2>{scene.title==='画板'?'飞书画板':scene.title}</h2>
            <p>原文只附带了画板入口，图形未随正文复制。</p>
            <div className="wb-intro-actions">
              {props.source&&<a href={props.source} target="_blank" rel="noreferrer noopener">查看原图<ExternalLink size={14}/></a>}
              {readOnly?props.onEdit&&<button className="wb-primary" onClick={()=>void enable()}>编辑本地画板</button>:<>
                <button onClick={()=>setPanel('templates')}>选择模板</button>
                <button className="wb-primary" onClick={()=>fileInput.current?.click()}>导入画板</button></>}
            </div>
          </>:<p>空白画板</p>}
        </div>}
      <BoardHeader panel={panel} show={showPanel} scene={scene} source={props.source} readOnly={readOnly} editable={!!props.onEdit}
        changeMode={changeMode} finish={finish} status={h.error?'画板未保存':h.pending?'正在保存…':props.status}
        rename={rename} startRename={()=>{if(!readOnly){clear();setRename(true)}}} nameInput={nameInput} saveName={renameBoard}
        prefs={settings} setPrefs={setConfig} paint={background=>h.apply({...scene,background},'backdrop')}
        importFile={()=>{clear();fileInput.current?.click()}} exportFile={()=>{setExportSelection(false);showPanel('export')}} find={openFind}
        copyLink={props.share?()=>void share():undefined} copyImage={()=>void saveAs('copy',2,false,false)}
        comment={props.discussion?()=>showPanel(panel==='comments'?null:'comments'):undefined}
        count={props.discussion?.threads.filter(t=>!t.resolved).length}/>
      {!readOnly&&<ToolDock hidden={!settings.toolbar} panel={panel} setPanel={showPanel} tool={tool} choose={choose} comment={startComment}
        image={()=>{clear();imageInput.current?.click()}} sticky={sticky} setSticky={setSticky}
        material={value=>{setMaterial(value);choose('material')}} setLine={chooseLine} table={chooseTable} lanes={vertical=>insert([swimlane(vertical)],true)} symbol={addSymbol} theme={scene.theme}
        setTheme={theme=>{h.apply({...scene,theme});closePanel()}}/>}
      <input hidden type="file" ref={imageInput} aria-label="添加画板图片" multiple accept="image/jpeg,image/png,image/gif,image/webp,image/svg+xml"
        onChange={e=>{void loadFiles(Array.from(e.target.files||[]));e.target.value=''}}/>
      <input hidden type="file" ref={fileInput} aria-label="导入画板文件" accept={acceptBoards}
        onChange={e=>{void loadFiles(Array.from(e.target.files||[]));e.target.value=''}}/>


      <Navigator previewZoom={preview.zoom} view={view} size={size} zoom={zoom} fit={()=>fit()} reset={()=>zoom(1)} hand={hand}
        setHand={()=>choose(tool==='pan'?'select':'pan')} panel={panel} setPanel={setPanel}
        toggleMap={()=>setConfig({...settings,minimap:!settings.minimap})} mini={settings.minimap}
        items={visible} go={go} selection={()=>fit(true)} exitPreview={readOnly} travel={travel} canUndo={h.canUndo} canRedo={h.canRedo}/>
      {showSelection&&!pointer.mode&&(!edit||formattingLabel)&&!popup&&!panel&&!rename&&
        <SelectionTools key={`tools-${ids.join(',')}`} items={selection} b={b} size={size} view={view} cell={cell}
          layout={single?.kind==='mind'?mindRoot(single,map).layout:undefined}
          comment={props.discussion?()=>pinAction.current?.place({x:b.x+b.w,y:b.y},single):undefined}
          act={act} patch={patch} canPaint={!!style} close={clear}
          align={(how:Alignment)=>{change(alignItems(scene.items,ids,how));focus()}}/>}
      {popup?.type==='link'&&popAt&&<AtPoint at={popAt} size={size} kind="wb-url">
        <a href={popup.href} aria-label="打开图形链接" target="_blank" rel="noopener noreferrer" title={popup.href}>
          <ExternalLink size={15}/><span>{popup.href}</span>
        </a>
        <Close onClick={closePanel}/>
      </AtPoint>}
      {popup&&popup.type!=='link'&&popAt&&!readOnly&&<AtPoint at={popAt} size={size} kind="wb-quick">
        {popup.type==='shape'?<ShapePicker quick pick={quick} close={closePanel} onLine={popup.link?()=>quick(null):undefined}/>:
          <Actions items={selection} act={act} canPaint={!!style} close={closePanel}/>}
      </AtPoint>}
      {panel==='templates'&&!readOnly&&<Library insert={items=>insert(items,true)} close={closePanel}/>}
      {panel==='translate'&&<BoardTranslation items={visible} close={closePanel} onInsert={readOnly?undefined:items=>insert(items,true)}/>}
      {props.discussion&&props.docId&&<BoardDiscussion pinAction={pinAction} data={props.discussion} docId={props.docId} nodes={items} upload={props.upload}
        mode={panel==='comments'?'list':panel==='comment'?'place':'off'} open={()=>showPanel('comments')} close={closePanel}
        view={view} center={go} feedback={info} flush={h.flush}/>}

      {panel==='help'&&<Help close={closePanel}/>}
      {panel==='export'&&<ExportPanel selected={exportSelection} setSelected={setExportSelection} hasSelection={!!ids.length}
        run={(...args)=>void saveAs(...args)} close={closePanel} busy={processing}/>}
      {panel==='find'&&<div className="wb-find wb-float">
        <div className="wb-inline">
          {!readOnly&&<Btn label="展开替换" expanded={showReplace} onClick={()=>setShowReplace(!showReplace)}>{showReplace?<ChevronDown size={15}/>:<ChevronRight size={15}/>}</Btn>}
          <label className="wb-search"><input ref={search} placeholder="查找" aria-label="查找画板文字" value={query}
            onChange={e=>{setQuery(e.target.value);setFoundIndex(0)}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();searchStep(e.shiftKey?-1:1)}}}/>
            <span>{matches.length?foundIndex%matches.length+1:0}/{matches.length}</span></label>
          <Btn label="上一处" disabled={!matches.length} onClick={()=>searchStep(-1)}><ChevronUp size={17}/></Btn>
          <Btn label="下一处" disabled={!matches.length} onClick={()=>searchStep(1)}><ChevronDown size={17}/></Btn>
          <Close onClick={closePanel}/>
        </div>
        {showReplace&&!readOnly&&<div className="wb-inline">
          <input placeholder="替换为" aria-label="替换为" value={replace} onChange={e=>setReplace(e.target.value)}/>
          <Btn label="替换" disabled={!found} onClick={()=>replaceText(false)}>替换</Btn>
          <Btn label="全部替换" disabled={!found} onClick={()=>replaceText(true)}>全部替换</Btn>
        </div>}
      </div>}
      {showImport&&<div className="wb-scrim" onPointerDown={e=>{if(e.target===e.currentTarget)closePanel()}}>
        <div className="wb-dialog wb-float"><PanelTitle title="导入画板" close={closePanel}/>
          <p>选择可编辑画板、draw.io 文件、飞书节点 JSON 或图片。导入后保留飞书原文入口。</p>
          {readOnly&&<p>继续后会切换到编辑模式。</p>}
          <div className="wb-dialog-actions"><button className="wb-primary" onClick={async()=>{
            if(!await enable())return
            setShowImport(false);fileInput.current?.click()
          }}>选择文件</button></div>
        </div>
      </div>}
      {forceLeave&&<div className="wb-scrim">
        <div className="wb-dialog wb-float"><PanelTitle title="画板尚未保存" close={()=>setForceLeave(false)}/>
          <p>{h.error||'请先导出副本，避免丢失未保存的画板内容。'}</p>
          <div className="wb-dialog-actions"><button onClick={props.onClose}>放弃未保存修改</button>
            <button className="wb-primary" onClick={()=>{setForceLeave(false);setPanel('export')}}>导出副本</button>
          </div>
        </div>
      </div>}
      {draggingFile&&<div className="wb-drop">松开以插入画板或图片</div>}
      {(h.error||message||processing)&&!forceLeave&&<div className="wb-toast" role={h.error?'alert':'status'}>
        {processing?<><LoaderCircle size={16} className="wb-loading"/>正在处理…</>:message||h.error}
      </div>}
    </div>
  </WritingDialog>
}

import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type DragEvent,type MouseEvent} from 'react'
import {ArrowUpRight,Check,Info,Map as MapIcon,Scan,Maximize,ZoomIn,ChevronLeft,ChevronRight,Download,Printer,Rows3,Columns3,FileJson,MousePointer2,Palette,Search,
  Smile,Spline,Table2,Type,X,Minus as StraightLine,CornerDownRight,FileImage,Copy} from 'lucide-react'
import {clamp,isShape,labels,lightNoteFills,noteFills,noteLabels,palettes,shapes,type Item,type Kind,type LineStyle,type Point} from './model'
import {bounds,box,drawingBox,indexItems} from './geometry'
import {templates} from './templates'
import {ToolIcon} from './BoardIcons'
import {materialKeys,materials,type Material} from './materials'
import {draw,ShapeIcon,Thumbnail,world,type Size,type View} from './render'
import {materialArt} from './drawing'
import {type Tool} from './useBoardPointer'
import {type ExportType} from './files'
import {useHoverMenu} from './useHoverMenu'

export const toolMime='application/x-mws-board-tool'
function dragTool(tool?:string){
  return tool?{draggable:true,onDragStart:(e:DragEvent)=>{
    e.dataTransfer.effectAllowed='copy'
    e.dataTransfer.setData(toolMime,tool)
  }}:{}
}
export function Btn({label,children,active,disabled,onClick,shortcut,className='',expanded,pressed,drag,options}:{
  label:string;children:ReactNode;drag?:string;active?:boolean;disabled?:boolean;onClick:()=>void;shortcut?:string;className?:string;expanded?:boolean;pressed?:boolean;options?:()=>void
}){
  return <button type="button" {...dragTool(drag)} className={'wb-btn '+className+(active?' is-active':'')} aria-label={label}
    onContextMenu={options?(e:MouseEvent)=>{e.preventDefault();options()}:undefined}
    onKeyDown={options?e=>{if(e.key==='ArrowDown'||e.key==='F10'&&e.shiftKey){e.preventDefault();e.stopPropagation();options()}}:undefined}
    aria-haspopup={options?'dialog':undefined}
    data-hint={label} data-shortcut={shortcut} aria-pressed={pressed} aria-expanded={expanded} disabled={disabled} onClick={onClick}>{children}</button>
}
export function Close({onClick}:{onClick:()=>void}){return <Btn label="关闭" onClick={onClick}><X size={17}/></Btn>}
export function PanelTitle({title,close}:{title:string;close:()=>void}){
  return <div className="wb-panel-heading"><strong>{title}</strong><Close onClick={close}/></div>
}
export type Tray='more'|'shapes'|'materials'|'lines'|'sticky'|'table'|'symbols'|'theme'
export type Panel=Tray|'templates'|'settings'|'help'|'find'|'export'|'zoom'|'menu'|'mode'|'comments'|'share'|'penWidth'|'penColor'|'comment'|'translate'|null
export type Pen={color:string;width:number;marker:boolean}
export const colors=[
  '#ffffff','#e5e6eb','#c9cdd4','#86909c','#646a73','#373c43','#1f2329','#000000',
  '#ffece8','#fff3e1','#fff9bc','#e2f8d5','#d9f5f1','#e1eaff','#ece2fe','#ffe4ee',
  '#fbbfbc','#ffce92','#ffec79','#ace69c','#75e2d4','#adcbff','#d1b6ff','#f7afcf',
  '#f54a45','#ff8800','#ffc60a','#34b52d','#14b7a8','#3370ff','#8456e8','#e64592',
  '#b32027','#a94e00','#8f6800','#277b1d','#067c73','#1456c4','#5b30b1','#ac2b66',
]
export function Swatches({label,value,onChange,none=true,options=colors}:{label:string;value:string;onChange:(color:string)=>void;none?:boolean;options?:string[]}){
  return <div className="wb-paint" aria-label={label} role="group">
    <div className="wb-swatches">
      {options.map(color=><button type="button" key={color} style={{background:color}} aria-label={label+' '+color} title={color}
        aria-pressed={value===color} onClick={()=>onChange(color)}>
        {value===color&&<Check size={13} strokeWidth={3} color={parseInt(color.slice(3,5),16)>152?'#1f2329':'#fff'}/>}
      </button>)}
    </div>
    <div className="wb-custom">
      {none&&<button type="button" onClick={()=>onChange('none')}><i className="wb-none"/>无颜色</button>}
      <label><input aria-label={'自定义'+label} type="color" value={value==='none'?'#ffffff':value.slice(0,7)} onChange={e=>onChange(e.target.value)}/>自定义</label>
    </div>
  </div>
}

const commonShapes=['rounded','pill','diamond','rect','ellipse',
  'cylinder','chevron','tag','data','trapezoid',
  'bubble','speech','rightTriangle','triangle','star',
  'hexagon','pentagon','octagon','leftArrow','rightArrow',
  'bothArrow','cloud','braceLeft','braceRight','plus'] as const
const shapeKeys:Partial<Record<Kind,string>>={rounded:'R',rect:'S',ellipse:'O',diamond:'D'}
export function ShapePicker({pick,close,quick=false,onLine,lanes}:{pick:(shape:Kind)=>void;close:()=>void;quick?:boolean;onLine?:()=>void;lanes?:(vertical:boolean)=>void}){
  const [more,setMore]=useState(false),[q,setQ]=useState('')
  const options=(more?shapes:commonShapes).filter(k=>!q||k.toLowerCase().includes(q.toLowerCase())||labels[k].includes(q))
  return <div className="wb-shapes" data-compact={!more&&!quick}>
    {(quick||more)&&<PanelTitle title={more?'更多图形':'插入图形'} close={close}/>}
    {more&&<label className="wb-search"><Search size={16}/><input autoFocus placeholder="搜索图形" aria-label="搜索图形" value={q} onChange={e=>setQ(e.target.value)}/></label>}
    <div className="wb-shape-grid">
      {!q&&(quick||more)&&<Btn label="文本框" drag={lanes?'text':undefined} onClick={()=>pick('text')}><Type size={19}/></Btn>}
      {options.map(k=><Btn key={k} label={labels[k]} drag={lanes?k:undefined} shortcut={shapeKeys[k]} onClick={()=>pick(k)}><ShapeIcon kind={k}/></Btn>)}
    </div>
    {lanes&&more&&(!q||'水平泳道垂直泳道'.includes(q))?<LaneButtons lanes={lanes}/>:!options.length&&<div className="wb-hint">没有匹配的图形</div>}
    {quick&&onLine&&<button type="button" className="wb-row" onClick={onLine}><ArrowUpRight size={16}/>仅添加连线</button>}
    <button type="button" className="wb-row wb-more-shapes" aria-label={more?'常用图形':'更多图形'} onClick={()=>{setMore(!more);setQ('')}}>{more?'常用图形':'更多图形'}{more?<ChevronRight size={15}/>:<kbd>M</kbd>}</button>
  </div>
}
export const lines=[{value:'straight',label:'直线',Icon:StraightLine},{value:'elbow',label:'折线',Icon:CornerDownRight},{value:'curve',label:'曲线',Icon:Spline}] as const
function LaneButtons({lanes}:{lanes:(vertical:boolean)=>void}){
  return <>
    <button className="wb-row" {...dragTool('lane:horizontal')} onClick={()=>lanes(false)}><Rows3 size={17}/>横向泳道图</button>
    <button className="wb-row" {...dragTool('lane:vertical')} onClick={()=>lanes(true)}><Columns3 size={17}/>纵向泳道图</button>
  </>
}
const symbols=[
  ['常用','👍','❤️','😄','👏','💪','🤔','🎉','✨','💡','🔥','🚀','📣','🎯','🏆','💬','📍','📝','📊','🔍','🛠️'],
  ['标注','✅','❌','⚠️','❓','❗','🟢','🟡','🔴','🔵','🟣','⭐','🧩','🔒','🕒','⏳','📌','🧭','💻','📱','🌐'],
]
export const isBoardSymbol=(s:string)=>symbols.some(([, ...icons])=>icons.includes(s))
export function TablePicker({select}:{select:(rows:number,cols:number)=>void}){
  const [[rows,cols],set]=useState([3,3])
  return <><div className="wb-table-grid">{Array.from({length:64},(_,i)=>{
    const r=Math.floor(i/8)+1,c=i%8+1
    return <button key={i} aria-label={r+' 行 '+c+' 列'} data-filled={r<=rows&&c<=cols}
      onMouseEnter={()=>set([r,c])} onFocus={()=>set([r,c])} onClick={()=>select(r,c)}/>
  })}</div><div className="wb-hint">{rows} 行 × {cols} 列</div></>
}
export function Materials({pick,drag=false}:{pick:(key:Material)=>void;drag?:boolean}){
  const [q,setQ]=useState('')
  const keys=materialKeys.filter(k=>[k,...materials[k].slice(0,2)].join(' ').includes(q.trim().toLowerCase()))
  const categories=[...new Set(keys.map(k=>materials[k][0]))]
  return <div className="wb-materials">
    <label className="wb-search"><Search size={16}/><input placeholder="搜索素材" aria-label="搜索素材" value={q} onChange={e=>setQ(e.target.value)}/></label>
    {categories.map(group=><div key={group}>
      <p className="wb-subtitle">{group}</p>
      <div className="wb-shape-grid">
        {keys.filter(k=>materials[k][0]===group).map(k=><Btn key={k} label={materials[k][1]} drag={drag?'material:'+k:undefined} onClick={()=>pick(k)}>
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{draw(materialArt(k))}</svg>
        </Btn>)}
      </div>
    </div>)}
    {!keys.length&&<p className="wb-hint">没有匹配的素材</p>}
  </div>
}
const orderKey='mws-whiteboard-tools'
const defaultOrder=['shapes','text','sticky','lines','frame','table','pen','mind','materials','image'] as const
type DockTool=typeof defaultOrder[number]
// Leave room for the fixed controls and separators. Preserve the user's
// ordering when the last buttons move into the overflow menu.
function dockLimit(){
  const narrow=innerWidth<=525
  return clamp(Math.floor((innerHeight-(narrow?255:296))/(narrow?35:42)),1,defaultOrder.length)
}
function toolOrder():DockTool[]{
  try{
    const keys=JSON.parse(localStorage.getItem(orderKey)||'[]')
    if(Array.isArray(keys)&&keys.length===defaultOrder.length&&defaultOrder.every(k=>keys.includes(k)))return keys
  }catch{}
  return [...defaultOrder]
}

export function ToolDock({hidden,panel,setPanel,tool,choose,material,image,sticky,setSticky,setLine,table,lanes,symbol,theme,setTheme,comment}:{
  hidden:boolean;comment:()=>void;panel:Panel;setPanel:(p:Panel)=>void;tool:Tool;choose:(k:Tool)=>void;material:(key:Material)=>void;image:()=>void
  sticky:string;setSticky:(c:string)=>void;setLine:(line:LineStyle,arrow:boolean)=>void;table:(rows:number,cols:number)=>void;lanes:(vertical:boolean)=>void
  symbol:(s:string)=>void;theme:number;setTheme:(theme:number)=>void
}){
  const dock=useRef<HTMLDivElement>(null),tray=useRef<HTMLDivElement>(null)
  const [top,setTop]=useState(70)
  const [order,setOrder]=useState(toolOrder)
  const [limit,setLimit]=useState(dockLimit)
  const custom=order.some((id,i)=>id!==defaultOrder[i])
  const [expanded,setExpanded]=useState(false)
  useEffect(()=>{if(panel!=='more')setExpanded(false)},[panel])
  // In the shorter default palette the mind tool stays beside the table.
  // A manual order always has priority.
  const arranged:readonly DockTool[]=!custom&&limit===7?[...order.slice(0,6),'mind','pen','materials','image']:order
  const overflow=arranged.slice(limit)
  useLayoutEffect(()=>{
    const resize=()=>setLimit(dockLimit())
    window.addEventListener('resize',resize)
    return ()=>window.removeEventListener('resize',resize)
  },[])
  const dragging=useRef<DockTool|null>(null)
  const [target,setTarget]=useState<DockTool|null>(null)
  function reorder(next:DockTool[]){
    setOrder(next)
    try{localStorage.setItem(orderKey,JSON.stringify(next))}catch{}
  }
  const finishDrag=()=>{dragging.current=null;setTarget(null)}
  const hover=useRef<ReturnType<typeof setTimeout>|null>(null)
  const stop=()=>{if(hover.current)clearTimeout(hover.current)}
  // Only transient hover panels dismiss on pointer leave. Clicks and keyboard commands pin them.
  const floating=useRef<Tray|null>(null)
  const dismiss=()=>{
    stop()
    if(floating.current)hover.current=setTimeout(()=>{floating.current=null;setPanel(null)},240)
  }
  useEffect(()=>{if(floating.current!==panel){stop();floating.current=null}},[panel])
  useEffect(()=>stop,[])
  useLayoutEffect(()=>{
    const anchor=dock.current?.querySelector<HTMLElement>('[data-tray="'+panel+'"]')
      ??dock.current?.querySelector<HTMLElement>('[data-tray=more]')
    const el=tray.current,bar=dock.current
    if(!el||!bar)return
    if(hidden||!anchor){setTop(76);return}
    const place=()=>{
      const y=panel==='more'?bar.getBoundingClientRect().bottom-el.offsetHeight:
        anchor.getBoundingClientRect().top-(panel==='shapes'?7:0)
      setTop(clamp(y,62,Math.max(62,innerHeight-el.offsetHeight-14)))
    }
    place()
    const observer=new ResizeObserver(place)
    observer.observe(el)
    window.addEventListener('resize',place)
    bar.addEventListener('scroll',place)
    return ()=>{observer.disconnect();window.removeEventListener('resize',place);bar.removeEventListener('scroll',place)}
  },[panel,order,limit,hidden])
  function overflowRow(label:string,icon:ReactNode,shortcut:string|undefined,click:()=>void){
    return <button className="wb-row" aria-label={label} onClick={click}>{icon}
      {label==='图片'?'上传图片':label==='设计素材'?'素材':label}{shortcut&&<kbd>{shortcut}</kbd>}
    </button>
  }
  function fly(type:Tray,label:string,icon:ReactNode,active=false,key?:string){
    const open=()=>{
      stop()
      const pinned=panel===type&&!floating.current
      floating.current=null
      setPanel(pinned?null:type)
    }
    if(overflow.some(id=>id===type))return overflowRow(label,icon,key,open)
    return <div className="wb-tool-fly" data-tray={type}
      onPointerEnter={e=>{
        if(dragging.current||e.pointerType!=='mouse'||(panel&&!floating.current))return
        stop()
        if(panel!==type)hover.current=setTimeout(()=>{floating.current=type;setPanel(type)},panel?85:200)
      }}
      onPointerLeave={dismiss}>
      <Btn label={label} active={panel===type||active} expanded={panel===type} shortcut={key} onClick={open}>
        {icon}
      </Btn>
    </div>
  }
  function toolButton(type:Tool,label:string,shortcut:string,icon:ReactNode,options?:Tray){
    const active=type===tool||type==='ink'&&tool==='eraser'
    const expand=options?()=>{stop();floating.current=null;setPanel(options)}:undefined
    const click=active&&expand?expand:()=>choose(type)
    if(overflow.some(id=>id===(type==='line'?'lines':type==='ink'?'pen':type)))return overflowRow(label,icon,shortcut,click)
    return <div data-tray={options}>
      <Btn label={label} drag={type==='select'?undefined:type} pressed={active} active={active} shortcut={shortcut}
        options={expand} onClick={click}>{icon}</Btn>
    </div>
  }
  const close=()=>{stop();floating.current=null;setPanel(null)}
  const tools:Record<DockTool,ReactNode>={
    shapes:fly('shapes','图形',<ToolIcon name="shape"/>,tool!=='pan'&&tool!=='select'&&tool!=='eraser'&&isShape(tool),'M'),
    text:toolButton('text','文本','T',<ToolIcon name="text"/>),
    sticky:fly('sticky','便签',<ToolIcon name="sticky"/>,tool==='note','N'),
    lines:toolButton('line','连线','L',<ToolIcon name="line"/>,'lines'),
    frame:toolButton('frame','分区','F',<ToolIcon name="section"/>),
    table:toolButton('table','表格','',<ToolIcon name="table"/>,'table'),
    pen:toolButton('ink','画笔','P',<ToolIcon name="pen"/>),
    mind:toolButton('mind','思维导图','',<ToolIcon name="mind"/>),
    materials:fly('materials','设计素材',<ToolIcon name="assets"/>,tool==='material','⌥ + M'),
    image:overflow.includes('image')?overflowRow('图片',<ToolIcon name="picture"/>,undefined,image):<Btn label="图片" onClick={image}><ToolIcon name="picture"/></Btn>,
  }
  return <>
    <div hidden={hidden} className="wb-dock wb-float" style={{'--wb-visible':limit+3} as React.CSSProperties} role="toolbar" aria-label="画板工具" ref={dock} aria-orientation="vertical">
      <Btn label="模板库" onClick={()=>setPanel('templates')} className="wb-templates-button"><ToolIcon name="library"/></Btn>
      <div className="wb-sep"/>
      {arranged.slice(0,limit).map(id=><div key={id} draggable className="wb-tool-slot" data-place={target===id?arranged.indexOf(dragging.current!)<arranged.indexOf(id)?'after':'before':undefined}
        onDragStart={e=>{
          stop();dragging.current=id;e.dataTransfer.effectAllowed='copyMove'
          if(!e.dataTransfer.types.includes(toolMime)){
            const mode=({shapes:'rounded',lines:'line',sticky:'note:'+sticky,pen:'ink',materials:'material',image:''} as Record<string,string>)[id]??id
            if(mode)e.dataTransfer.setData(toolMime,mode)
            else e.dataTransfer.setData('application/x-mws-dock',id)
          }
          setPanel(null)
        }}
        onDragOver={e=>{if(!dragging.current)return;e.stopPropagation();e.preventDefault();e.dataTransfer.dropEffect='move';setTarget(id!==dragging.current?id:null)}}
        onDrop={e=>{
          if(!dragging.current)return
          e.stopPropagation();e.preventDefault()
          const next=arranged.filter(k=>k!==dragging.current)
          next.splice(arranged.indexOf(id),0,dragging.current);reorder(next);finishDrag()
        }} onDragEnd={finishDrag}>{tools[id]}</div>)}
      {fly('more','更多工具',<ToolIcon name="tools"/>,panel==='theme'||panel==='symbols')}
      <div className="wb-sep"/>
      <Btn label="添加画板评论" onClick={comment}><ToolIcon name="comment"/></Btn>
    </div>
    {panel&&['shapes','materials','lines','sticky','theme','symbols','table','more'].includes(panel)&&
      <div className="wb-float wb-tray" ref={tray} style={{top}} data-panel={panel} onPointerEnter={stop}
        onPointerDown={()=>{stop();floating.current=null}} onPointerLeave={dismiss}>
        {panel==='more'?<>
          {overflow.map(id=><div className="wb-overflow" key={id}>{tools[id]}</div>)}
          <button className="wb-row" onClick={()=>setPanel('theme')}><Palette size={17}/>主题</button>
          {(!overflow.length||expanded)&&<>
          <button className="wb-row" onClick={()=>setPanel('symbols')}><Smile size={17}/>表情</button>
          <button className="wb-row" onClick={()=>choose('select')}><MousePointer2 size={17}/>选择<kbd>V</kbd></button>
          <button className="wb-row" onClick={()=>setPanel('lines')}><CornerDownRight/>选择线型</button>
          <button className="wb-row" onClick={()=>setPanel('table')}><Table2/>选择表格行列</button>
          <LaneButtons lanes={lanes}/>
          {custom&&<button className="wb-row" onClick={()=>{reorder([...defaultOrder]);close()}}>恢复工具顺序</button>}
          </>}
          <div className="wb-reorder-tip"><Info size={15}/>拖拽可调整工具栏顺序
            {!!overflow.length&&<button type="button" aria-label={expanded?'收起其他工具':'展开其他工具'}
              aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}><ChevronRight size={16}/></button>}
          </div>
        </>:
        panel==='shapes'?<ShapePicker close={close} pick={choose} lanes={lanes}/>:
        panel==='sticky'?<>
          <div className="wb-note-heading">便签<kbd>N</kbd></div>
          <div className="wb-note-grid">{noteFills.map((fill,i)=><button key={fill} {...dragTool('note:'+fill)}
            aria-label={noteLabels[i]+'便签'} aria-pressed={fill===sticky} style={{'--note-fill':fill,'--note-light':lightNoteFills[i]} as React.CSSProperties}
            onClick={()=>{setSticky(fill);choose('note')}}/>)}</div>
        </>:<>
          <PanelTitle title={{materials:'设计素材',lines:'插入连线',theme:'主题',symbols:'插入表情',table:'插入表格'}[panel as Exclude<Tray,'shapes'|'more'|'sticky'>]} close={close}/>
          {panel==='materials'&&<Materials pick={material} drag/>}
          {panel==='lines'&&<div className="wb-line-grid">
            {lines.flatMap(({value,label},i)=>[true,false].map(arrow=><Btn key={value+arrow} label={label+(arrow?'箭头':'')} onClick={()=>setLine(value,arrow)}>
              <svg width="48" height="29" viewBox="0 0 48 29" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
                <path d={['M4 24L44 5','M4 24H24V5H44','M4 24C30 24 17 5 44 5'][i]}/>
                {arrow&&<path d={i?'M37 0.8L44 5L37 10':'M35 4L44 5L40 13'}/>}
              </svg>
            </Btn>))}
          </div>}
          {panel==='table'&&<>
            <TablePicker select={table}/>
            <div className="wb-sep"/>
            <LaneButtons lanes={lanes}/>
          </>}
          {panel==='symbols'&&symbols.map(([title,...icons])=><div key={title}><p className="wb-subtitle">{title}</p><div className="wb-icons">{icons.map(s=><Btn label={s} key={s} drag={'symbol:'+s} onClick={()=>symbol(s)}>{s}</Btn>)}</div></div>)}
          {panel==='theme'&&<><p className="wb-subtitle">选择后应用于新图形</p>
            <div className="wb-themes">{palettes.map(({label,fill,stroke,color},i)=><Btn label={label} active={theme===i} key={label} onClick={()=>setTheme(i)}>
              <svg width="74" height="36" viewBox="0 0 74 36" aria-hidden="true"><rect x="2" y="2" width="70" height="32" rx="6" stroke={stroke} strokeWidth="1.5" fill={fill}/><text x="37" y="23" fill={color} fontSize="15" textAnchor="middle">Aa</text></svg>
              {label}</Btn>)}</div>
          </>}
        </>}
      </div>}
  </>
}

export function Library({insert,close}:{insert:(items:Item[])=>void;close:()=>void}){
  const [category,setCategory]=useState('全部'),[q,setQ]=useState(''),[detail,setDetail]=useState(-1)
  const cards=useMemo(()=>templates.map(t=>({...t,items:t.build()})),[])
  const categories=['全部',...new Set(templates.map(t=>t.category))]
  const content=cards.filter(t=>(category==='全部'||t.category===category)&&[t.label,t.category,t.keywords].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
  const active=cards[detail]
  return <div className="wb-scrim" onPointerDown={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="wb-library wb-float" role="region" aria-label="画板模板库">
      <div className="wb-panel-heading">
        {active&&<Btn label="返回模板库" onClick={()=>setDetail(-1)}><ChevronLeft size={18}/></Btn>}
        <strong>{active?active.label:'模板库'}</strong>
        {!active&&<label className="wb-search"><Search size={16}/><input type="search" autoFocus aria-label="搜索模板" placeholder="搜索模板" value={q} onChange={e=>setQ(e.target.value)}/></label>}
        <Close onClick={close}/>
      </div>
      {active?<><div className="wb-template-preview"><Thumbnail items={active.items}/></div>
        <div className="wb-dialog-actions"><button className="wb-primary" onClick={()=>insert(active.items)}>使用模板</button></div></>:
        <><div className="wb-categories">{categories.map(c=><Btn key={c} label={c} active={c===category} onClick={()=>setCategory(c)}>{c}</Btn>)}</div>
        <div className="wb-library-body">
          {content.map(t=><article key={t.label}>
            <button type="button" className="wb-card-preview" aria-label={'预览'+t.label} onClick={()=>setDetail(cards.indexOf(t))}>
              <Thumbnail items={t.items} pad={34}/>
              <span>预览</span>
            </button>
            <div className="wb-card-label"><span>{t.label}</span><button aria-label={'使用'+t.label} onClick={()=>insert(t.items)}>使用</button></div>
          </article>)}
          {!content.length&&<div className="wb-hint">未找到此模板</div>}
        </div></>}
    </div>
  </div>
}
export function Navigator({previewZoom,view,size,zoom,fit,reset,hand,setHand,panel,setPanel,toggleMap,mini,items,go,selection,exitPreview,canUndo,canRedo,travel}:{
  previewZoom?:number;canUndo:boolean;canRedo:boolean;travel:(redo?:boolean)=>void
  view:View;size:Size;zoom:(z:number)=>void;fit:()=>void;reset:()=>void;hand:boolean;setHand:()=>void;panel:Panel;setPanel:(p:Panel)=>void
  toggleMap:()=>void;mini:boolean;items:Item[];go:(p:Point)=>void;selection:()=>void;exitPreview:boolean
}){
  const zoomMenu=useHoverMenu(panel,'zoom',setPanel)
  const [showLevels,expandLevels]=useState(false)
  useEffect(()=>{if(panel!=='zoom')expandLevels(false)},[panel])
  const visible={...world(view,{x:0,y:0}),w:size.w/view.z,h:size.h/view.z}
  const b=bounds([drawingBox(items),visible])
  const k=Math.min(184/(b.w||1),116/(b.h||1))
  const x=(196-b.w*k)/2-b.x*k,y=(128-b.h*k)/2-b.y*k
  const map=indexItems(items)
  return <>
    {mini&&<div className="wb-minimap wb-float"><svg width={196} height={128} aria-label="画板小地图"
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);const r=e.currentTarget.getBoundingClientRect();go({x:(e.clientX-r.x-x)/k,y:(e.clientY-r.y-y)/k})}}
      onPointerMove={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;const r=e.currentTarget.getBoundingClientRect();go({x:(e.clientX-r.x-x)/k,y:(e.clientY-r.y-y)/k})}}>
      <g transform={'translate('+x+' '+y+') scale('+k+')'}>
        {items.map(n=>{const r=box(n,map);return <rect key={n.id} x={r.x} y={r.y} width={Math.max(1/k,r.w)} height={Math.max(1/k,r.h)}
          fill={n.fill==='none'?'#8594ad':n.fill} stroke="#8c9ab1" strokeWidth=".6" vectorEffect="non-scaling-stroke"/>})}
        <rect x={visible.x} y={visible.y} width={visible.w} height={visible.h} fill="#3370ff22" stroke="#3370ff" vectorEffect="non-scaling-stroke" strokeWidth="1.4"/>
      </g>
    </svg></div>}
    <div className="wb-bottom">
      {!exitPreview&&<div className="wb-history wb-float">
        <Btn label="撤销" shortcut="⌘ Z" disabled={!canUndo} onClick={()=>travel()}><ToolIcon name="undo" size={18}/></Btn>
        <div className="wb-sep"/>
        <Btn label="重做" shortcut="⌘ ⇧ Z" disabled={!canRedo} onClick={()=>travel(true)}><ToolIcon name="redo" size={18}/></Btn>
      </div>}
      <div className="wb-navigator wb-float" role="toolbar" aria-label="缩放和移动">
        {!exitPreview&&<>
          <Btn label="小手" shortcut="H" active={hand} pressed={hand} onClick={setHand}><ToolIcon name="move" size={20}/></Btn>
          <div className="wb-sep"/>
        </>}
        <Btn label="缩小" disabled={view.z<=.02} onClick={()=>zoom(view.z/1.25)}><ToolIcon name="minus" size={18}/></Btn>
        <div className="wb-zoom-trigger" {...zoomMenu.trigger}>
          <Btn label="缩放比例" className="wb-zoom-value" active={panel==='zoom'} expanded={panel==='zoom'} onClick={zoomMenu.toggle}>{Math.round((previewZoom??view.z)*100)}%</Btn>
        </div>
        <Btn label="放大" disabled={view.z>=8} onClick={()=>zoom(view.z*1.25)}><ToolIcon name="plus" size={18}/></Btn>
        {panel==='zoom'&&<div className="wb-zoom-menu wb-float" role="menu" {...zoomMenu.content}>
          <button className="wb-row" aria-label="缩放至 100%" onClick={reset}><Maximize/>缩放至 100%<kbd>{/Mac/i.test(navigator.platform)?'⌘':'Ctrl'} + 0</kbd></button>
          <button className="wb-row" aria-label="全览" onClick={fit}><Scan/>全览<kbd>Shift + 1</kbd></button>
          <button className="wb-row" aria-label="缩放至选区" onClick={selection}><ZoomIn/>缩放到选中<kbd>Shift + 2</kbd></button>
          {!zoomMenu.preview&&<>
            <div className="wb-sep"/>
            <div className="wb-zoom-actions">
              <button className="wb-row" aria-label="小地图" aria-pressed={mini} onClick={()=>{toggleMap();setPanel(null)}}><MapIcon/>小地图{mini&&<Check size={15}/>}</button>
              <button className="wb-row" aria-label="预设倍率" aria-expanded={showLevels} onClick={()=>expandLevels(!showLevels)}>倍率<ChevronRight size={14}/></button>
            </div>
            {showLevels&&<div className="wb-zoom-levels">
              {[.25,.5,.75,1,1.5,2,4,8].map(z=><button key={z} aria-pressed={Math.abs(z-view.z)<.001} onClick={()=>zoom(z)}>{Math.round(z*100)}%</button>)}
            </div>}
          </>}
        </div>}
      </div>
      <div className="wb-aux wb-float"><Btn label="快捷键" shortcut="?" onClick={()=>setPanel('help')}><ToolIcon name="help" size={18}/></Btn></div>
    </div>
  </>
}
export function ExportPanel({selected,setSelected,hasSelection,run,close,busy}:{
  selected:boolean;setSelected:(value:boolean)=>void;hasSelection:boolean;run:(type:ExportType,scale:number,transparent:boolean)=>void;close:()=>void;busy:boolean
}){
  const [scale,setScale]=useState(2),[transparent,setTransparent]=useState(false)
  return <div className="wb-float wb-export">
    <PanelTitle title="导出画板" close={close}/>
    {hasSelection&&<label className="wb-row"><input type="checkbox" checked={selected} onChange={e=>setSelected(e.target.checked)}/>仅选中内容</label>}
    <label className="wb-row"><input type="checkbox" checked={transparent} onChange={e=>setTransparent(e.target.checked)}/>透明背景</label>
    <label className="wb-row">图片清晰度<select aria-label="图片清晰度" value={scale} onChange={e=>setScale(+e.target.value)}>
      {[1,2,3].map(k=><option key={k} value={k}>{k}×</option>)}</select></label>
    <div className="wb-sep"/>
    {([['png','下载 PNG 图片',FileImage],['svg','下载 SVG 矢量图',Download],['json','下载可编辑画板',FileJson],['copy','复制为图片',Copy],['print','打印或存为 PDF',Printer]] as const)
      .map(([key,name,Icon])=><button className="wb-row" key={key} disabled={busy} onClick={()=>run(key,scale,transparent)}><Icon size={16}/>{name}</button>)}
  </div>
}
const shortcuts=[
  ['选择','V'],['图形库','M'],['设计素材','⌥ M'],['圆角矩形 / 矩形','R / S'],['椭圆 / 菱形','O / D'],['文本 / 便签','T / N'],['连线 / 箭头','L / A'],
  ['画笔 / 橡皮擦','P / E'],['分区','F'],['移动画布','H / 空格 + 拖动'],['缩放','⌘ + 滚轮'],
  ['全览 / 选区 / 原比例','⇧ 1 / 2 / 0'],['复制 / 粘贴','⌘ C / ⌘ V'],['创建副本','⌘ D / ⌥ 拖动'],
  ['组合 / 取消组合','⌘ G / ⌘ ⇧ G'],['置顶 / 置底','⌘ ] / ⌘ ['],['撤销 / 重做','⌘ Z / ⌘ ⇧ Z'],
  ['选择全部','⌘ A'],['查找 / 替换','⌘ F / ⌘ ⇧ H'],['添加子主题 / 同级主题','Tab / Enter'],['微移 / 快速移动','方向键 / ⇧ 方向键'],
  ['删除','⌫'],['完成文字编辑','⌘ Enter / Esc'],['退出当前操作','Esc'],
]
export function Help({close}:{close:()=>void}){
  return <div className="wb-scrim" onPointerDown={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="wb-float wb-help" role="region" aria-label="画板快捷键">
      <PanelTitle title="快捷键" close={close}/>
      <div className="wb-keys">{shortcuts.map(([name,key])=><div key={name}><span>{name}</span><kbd>{/Mac/i.test(navigator.platform)?key:key.replaceAll('⌘','Ctrl').replaceAll('⌥','Alt')}</kbd></div>)}</div>
    </div>
  </div>
}


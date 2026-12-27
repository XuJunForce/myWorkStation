import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {AlignCenter,AlignLeft,AlignRight,ArrowDown,ArrowUp,ArrowDownToLine,ArrowUpToLine,Bold,Check,ChevronDown,Copy,CopyPlus,
  ArrowDownUp,ChevronRight,Quote,RotateCw,Type,Network,ArrowLeft,ArrowRight,Clipboard,Columns2,Columns3,FlipHorizontal2,FlipVertical2,Group,Italic,Link2,List,ListOrdered,Lock,LockOpen,MoreHorizontal,
  PaintBucket,Paintbrush,Pencil,Plus,Rows2,Scissors,Strikethrough,Trash2,Underline,Ungroup,Waypoints,ArrowLeftRight,
  Download,SquareDashed,Shapes,TextCursorInput,Unlink,ExternalLink,AlignHorizontalJustifyStart,AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,AlignVerticalJustifyStart,AlignVerticalJustifyCenter,AlignVerticalJustifyEnd,
  AlignHorizontalSpaceBetween,AlignVerticalSpaceBetween,Minus,ChevronsUp,ChevronsDown} from 'lucide-react'
import {Btn,lines,Materials,Swatches,ShapePicker} from './Controls'
import {ToolIcon} from './BoardIcons'
import {canLabel,canRotate,clamp,isShape,safeLink,type BranchLayout,type Item,type Box,type Point,type Tip} from './model'
import {screen,ShapeIcon,type View,type Size} from './render'
import type {Alignment} from './geometry'
import {verticalLanes} from './swimlane'

export type Operation=`layout:${BranchLayout}`|'copy'|'copyImage'|'cut'|'paste'|'duplicate'|'front'|'back'|'up'|'down'|'lock'|'group'|'ungroup'|
  'delete'|'rotate'|'flipX'|'flipY'|'copyStyle'|'applyStyle'|'selectAll'|'export'|'edit'|'addChild'|'addSibling'|'collapse'|'fit'|
  'addLane'|'removeLane'|'turnLanes'|'row'|'column'|'deleteRow'|'deleteColumn'|'reverse'|'resetBend'
type SelectionProps={
  items:Item[];act:(operation:Operation)=>void;patch:(changes:Partial<Item>,key?:string)=>void
  align:(a:Alignment)=>void;canPaint:boolean;close:()=>void;comment?:()=>void
}
const alignOptions=[
  ['left','左对齐',AlignHorizontalJustifyStart],['center','水平居中',AlignHorizontalJustifyCenter],['right','右对齐',AlignHorizontalJustifyEnd],
  ['top','顶端对齐',AlignVerticalJustifyStart],['middle','垂直居中',AlignVerticalJustifyCenter],['bottom','底端对齐',AlignVerticalJustifyEnd],
  ['horizontal','水平等间距',AlignHorizontalSpaceBetween],['vertical','垂直等间距',AlignVerticalSpaceBetween],
] as const
export function Actions({items,act,canPaint,close}:Pick<SelectionProps,'items'|'act'|'canPaint'|'close'>){
  const n=items[0],locked=items.some(it=>it.locked),multi=items.length>1
  const [sub,setSub]=useState<'layer'|'other'|null>(null)
  function row(key:Operation,label:string,icon:ReactNode,hint='',disabled=false){
    return <button type="button" className={'wb-row '+(key==='delete'?'wb-danger':'')} role="menuitem" disabled={disabled}
      aria-label={label} title={key==='rotate'?'顺时针旋转至下一个直角':undefined} onClick={()=>{close();act(key)}}>{icon}{label}{hint&&<kbd>{/Mac/i.test(navigator.platform)?hint:hint.replace('⌘','Ctrl ')}</kbd>}</button>
  }
  if(!n)return <div role="menu" aria-label="画布菜单">
    {row('paste','粘贴',<Clipboard/>, '⌘V')}{row('selectAll','全选',<SquareDashed/>, '⌘A')}
    {row('fit','全览',<ChevronsUp/>, '⇧1')}{row('export','导出画板',<Download/>)}
  </div>
  if(sub)return <div role="menu" aria-label={sub==='layer'?'层级':'其他操作'} className="wb-object-actions"
    onKeyDown={e=>{if(e.key==='ArrowLeft'){e.preventDefault();e.stopPropagation();setSub(null)}}}>
    <button className="wb-row" role="menuitem" onClick={()=>setSub(null)}><ArrowLeft/>返回</button>
    <div className="wb-sep"/>
    {sub==='layer'?<>
      {row('front','置于顶层',<ArrowUpToLine/>, '⌘]')}{row('up','上移一层',<ArrowUp/>)}
      {row('down','下移一层',<ArrowDown/>)}{row('back','置于底层',<ArrowDownToLine/>, '⌘[')}
    </>:<>
      {!locked&&!multi&&canLabel(n)&&row('edit','编辑文字',<TextCursorInput/>)}
      {!locked&&row('cut','剪切',<Scissors/>, '⌘X')}
      {!locked&&(isShape(n.kind)||n.kind==='picture'||n.kind==='material')&&<>
        {row('flipX','水平翻转',<FlipHorizontal2/>)}{row('flipY','垂直翻转',<FlipVertical2/>)}
      </>}
      {row('export','导出所选内容',<Download/>)}
    </>}
  </div>
  const section=(id:'layer'|'other',label:string)=><button type="button" role="menuitem" className="wb-row" aria-haspopup="menu"
    onKeyDown={e=>{if(e.key==='ArrowRight'){e.stopPropagation();e.preventDefault();setSub(id)}}}
    onClick={()=>setSub(id)}>{label}<ChevronRight/></button>
  return <div role="menu" aria-label="图形菜单" className="wb-object-actions wb-actions-main">
    {row('copy','复制',<Copy/>, '⌘C')}{row('copyImage','复制为图片',<Copy/>, '⌘⇧C')}
    {row('paste','粘贴',<Clipboard/>, '⌘V')}{row('duplicate','创建副本',<CopyPlus/>, '⌘D')}
    <div className="wb-sep"/>
    {!locked&&<>
      {multi&&row('group','组合',<Group/>,'⌘G')}
      {items.some(i=>i.group)&&row('ungroup','取消组合',<Ungroup/>,'⌘⇧G')}
      {section('layer','层级')}
      <div className="wb-sep"/>
      {row('copyStyle','复制样式',<Paintbrush/>, '⌘⌥C')}{row('applyStyle','粘贴样式',<PaintBucket/>, '⌘⌥V',!canPaint)}
      {!multi&&canRotate(n)&&<><div className="wb-sep"/>{row('rotate','旋转',<RotateCw/>)}</>}
    </>}
    {section('other','其他操作')}
    <div className="wb-sep"/>
    {row('lock',locked?'解锁':'锁定',locked?<LockOpen/>:<Lock/>,'⌘⌥L')}
    {!locked&&row('delete','删除',<Trash2/>, '⌫')}
  </div>
}

export function AtPoint({at,size,children,kind='',anchor}:{at:Point;size:Size;children:ReactNode;kind?:string;anchor?:{top:number;above:boolean}}){
  const ref=useRef<HTMLDivElement>(null)
  const [offset,setOffset]=useState({w:245,h:360})
  useLayoutEffect(()=>{
    const el=ref.current!
    const measure=()=>setOffset({w:el.offsetWidth,h:el.offsetHeight})
    measure()
    const res=new ResizeObserver(measure)
    res.observe(el);return ()=>res.disconnect()
  },[])
  const above=anchor&&(anchor.above||at.y+offset.h>size.h-10)&&anchor.top-offset.h>=8
  const y=above?anchor.top-offset.h:at.y
  return <div className={'wb-at wb-float '+kind} ref={ref} style={{
    left:Math.max(8,Math.min(at.x-(anchor?offset.w/2:0),size.w-offset.w-10)),top:Math.max(8,Math.min(y,size.h-offset.h-8)),
  }}>{children}</div>
}

function LinkPanel({item,patch,close}:{item:Item;patch:SelectionProps['patch'];close:()=>void}){
  const [url,setURL]=useState(item.href||'')
  return <form className="wb-link-editor" onSubmit={e=>{e.preventDefault();if(!safeLink(url))return;patch({href:safeLink(url)});close()}}>
    <input aria-label="链接地址" autoFocus placeholder="https://" type="url" value={url} onChange={e=>setURL(e.target.value)}/>
    <button type="submit" className="wb-btn is-active" aria-label="确定链接" disabled={!safeLink(url)}><Check size={17}/></button>
    {item.href&&<>
      <a href={item.href} aria-label="打开链接" target="_blank" rel="noopener noreferrer" className="wb-btn"><ExternalLink size={16}/></a>
      <Btn label="移除链接" onClick={()=>{patch({href:undefined});close()}}><Unlink size={16}/></Btn>
    </>}
  </form>
}
const tips:[Tip,string][]=[['none','无箭头'],['arrow','开放箭头'],['triangle','实心箭头'],['dot','圆点'],['diamond','菱形']]
export function SelectionTools({items,act,patch,canPaint,align,view,size,b,cell,layout,comment}:SelectionProps&{view:View;size:Size;b:Box;cell?:[number,number];layout?:BranchLayout}){
  const [menu,setMenu]=useState(''),[barWidth,setBarWidth]=useState(395)
  const root=useRef<HTMLDivElement>(null)
  const n=items[0],multi=items.length>1,locked=items.some(it=>it.locked)
  const labelable=canLabel(n)||!!n.cells
  const close=()=>setMenu('')
  useLayoutEffect(()=>{
    const el=root.current!
    setBarWidth(el.offsetWidth)
    const obs=new ResizeObserver(()=>setBarWidth(el.offsetWidth))
    obs.observe(el)
    return ()=>obs.disconnect()
  },[])
  useEffect(()=>{
    function outside(e:Event){
      if(!(e.target as Element).closest?.('.wb-selection-tools,.wb-style-menu'))close()
    }
    function escape(e:KeyboardEvent){
      if(!menu||e.key!=='Escape'||e.isComposing)return
      e.preventDefault();e.stopPropagation()
      if(!document.activeElement?.matches('.wb-text-edit'))root.current?.closest('.wb-root')?.querySelector<SVGSVGElement>('.wb-canvas')?.focus()
      close()
    }
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('keydown',escape,true)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('keydown',escape,true)
    }
  },[menu])
  const a=screen(view,b),end=screen(view,{x:b.x+b.w,y:b.y+b.h})
  const minLeft=size.w>920?84:68
  const left=Math.max(minLeft,Math.min((a.x+end.x-barWidth)/2,size.w-barWidth-12))
  const margin=size.w<=525?108:68
  const above=a.y>=margin+76
  const top=clamp(above?a.y-74:end.y+84<size.h?end.y+34:margin,margin,Math.max(margin,size.h-112))
  const toggle=(key:string)=>setMenu(menu===key?'':key)
  const trigger=(key:string,label:string,body:ReactNode,dropdown=false)=>
    <Btn label={label} className={'wb-trigger-'+key} active={menu===key} expanded={menu===key} onClick={()=>toggle(key)}>
      {body}{dropdown&&<ChevronDown className="wb-format-caret" size={12}/>}
    </Btn>
  const operation=(key:Operation,label:string,icon:ReactNode,disabled=false)=>
    <Btn label={label} disabled={disabled} onClick={()=>{close();act(key)}}>{icon}</Btn>
  const apply=(changes:Partial<Item>)=>{patch(changes);close()}
  const paint=(key:'fill'|'stroke',name:string)=>
    trigger(key,name,<span className={'wb-color-dot '+(n[key]==='none'?'wb-no-paint':'')}
      style={{color:n[key],backgroundColor:key==='fill'?n[key]:undefined}}/>,true)
  function format(key:'bold'|'italic'|'underline'|'strike',label:string,icon:ReactNode){
    return <Btn label={label} active={!!n[key]} pressed={!!n[key]} onClick={()=>patch({[key]:!n[key]})}>{icon}</Btn>
  }
  const button=menu?root.current?.querySelector('.wb-trigger-'+menu)?.getBoundingClientRect():undefined
  const menuPoint={x:button?button.left+button.width/2:left+barWidth/2,y:top+46}
  const sep=<div className="wb-sep"/>
  const plain=!multi&&n.kind==='text'
  const textStyle=trigger('text','文字排版',<svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M1.5 16 6.1 4l4.7 12m-7.7-4.1h6.1m2-6.9h7m-6 4h6m-4.7 4h4.7" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>,true)
  return <>
    <div className="wb-selection-tools wb-float" ref={root} style={{top,left}} role="toolbar" aria-label="图形格式">
      {locked?operation('lock','解锁',<Lock/>):<>
        {multi&&<>
          {trigger('align','排列对齐',<AlignHorizontalJustifyCenter/>)}
          {items.every(i=>i.group&&i.group===n.group)?operation('ungroup','取消组合',<Ungroup/>):operation('group','组合',<Group/>)}
          {sep}
        </>}
        {n.kind==='line'&&!multi&&<>
          {trigger('line','连线样式',<Waypoints/>)}
          {operation('reverse','反转连线',<ArrowLeftRight/>)}{sep}
        </>}
        {n.kind==='table'&&!multi&&<>
          {trigger('cells','表格行列',<Columns3/>)}{sep}
        </>}
        {n.kind==='swimlane'&&!multi&&<>
          {operation('turnLanes',verticalLanes(n)?'切换为横向泳道':'切换为纵向泳道',verticalLanes(n)?<Rows2/>:<Columns2/>)}
          {operation('addLane','增加泳道',<Plus/>,n.cells!.flat().length>=24)}
          {operation('removeLane','移除末尾泳道，保留图形',<Minus/>,n.cells!.flat().length<=2)}{sep}
        </>}
        {n.kind==='mind'&&!multi&&<>
          {trigger('layout','导图布局',<Network/>)}
          {operation('addChild','添加子主题',<Plus/>)}{n.parent&&operation('addSibling','添加同级主题',<Rows2/>)}
          {operation('collapse',n.collapsed?'展开子主题':'折叠子主题',n.collapsed?<ChevronsDown/>:<ChevronsUp/>)}{sep}
        </>}
        {!multi&&n.kind==='material'&&trigger('material','更换素材',<Shapes/>)}
        {!multi&&isShape(n.kind)&&<>{trigger('shape','更换图形',<ShapeIcon kind={n.kind} size={20}/>,true)}{sep}</>}
        {plain&&<>{trigger('kind','文字类型',<ToolIcon name="text" size={19}/>,true)}{sep}</>}
        {!plain&&n.kind!=='picture'&&<>
          {n.kind!=='ink'&&n.kind!=='line'&&paint('fill','填充颜色')}
          {paint('stroke','描边颜色')}
          {(n.kind==='line'||n.kind==='ink')&&trigger('weight','线条粗细和样式',<span className="wb-weight-icon">☰</span>,true)}
          {sep}
        </>}
        {labelable&&<>
          {trigger('color','文字颜色',<span className="wb-color-indicator" style={{'--wb-letter':n.color} as React.CSSProperties}>A</span>,true)}
          {trigger('size','字号',n.font,true)}
          {textStyle}{sep}
        </>}
      </>}
      {comment&&<><Btn label="评论所选图形" onClick={comment}><ToolIcon name="comment" size={19}/></Btn>{sep}</>}
      {trigger('more','更多操作',<MoreHorizontal/>)}
    </div>
    {menu&&<AtPoint at={menuPoint} anchor={{top:top-6,above}} size={size} kind="wb-style-menu">
      {menu==='kind'&&<div className="wb-text-type">
        {([['正文',16],['标题',28],['副标题',20],['说明',12]] as const).map(([label,font],i)=>
          <button className="wb-row" key={label} style={{fontSize:font}} onClick={()=>apply({font,bold:i===1||i===2})}>{label}</button>)}
        <div className="wb-sep"/>
        <button className="wb-row" onClick={()=>setMenu('fill')}><PaintBucket/>填充颜色</button>
        <button className="wb-row" onClick={()=>setMenu('stroke')}><Pencil/>描边颜色</button>
      </div>}
      {menu==='layout'&&<div style={{minWidth:158}}>
        {([['right','向右展开',ArrowRight],['left','向左展开',ArrowLeft],['both','双向展开',ArrowLeftRight],
          ['bottom','向下展开',ArrowDown],['top','向上展开',ArrowUp]] as const).map(([key,label,Icon])=>
          <button className="wb-row" key={key} onClick={()=>{close();act(('layout:'+key) as Operation)}}>
            <Icon size={16}/>{label}{key===(layout||'right')&&<Check size={15}/>}
          </button>)}
      </div>}
      {menu==='more'&&<Actions items={items} act={act} canPaint={canPaint} close={close}/>}
      {menu==='material'&&<Materials pick={material=>apply({material})}/>}
      {menu==='shape'&&<ShapePicker pick={kind=>apply({kind})} close={close}/>}
      {menu==='link'&&<LinkPanel item={n} patch={patch} close={close}/>}
      {menu==='align'&&<div className="wb-align">{alignOptions.map(([key,label,Icon])=>
        <Btn label={label} key={key} disabled={(key==='horizontal'||key==='vertical')&&items.length<3} onClick={()=>align(key)}><Icon size={18}/></Btn>)}</div>}
      {menu==='text'&&<div className="wb-paragraph-tools" role="group" aria-label="文字排版">
        <div className="wb-inline">
          {([[undefined,'普通文本',Type],['number','有序列表',ListOrdered],['bullet','无序列表',List],['quote','引用',Quote]] as const).map(([list,name,Icon])=>
            <Btn key={name} label={name} active={n.list===list} onClick={()=>patch({list:n.list===list?undefined:list})}><Icon/></Btn>)}
        </div>
        <div className="wb-inline">
          {format('bold','加粗',<Bold/>)}{format('strike','删除线',<Strikethrough/>)}
          {format('underline','下划线',<Underline/>)}{format('italic','斜体',<Italic/>)}
          {trigger('link','链接',<Link2/>)}
        </div>
        {sep}
        <div className="wb-inline">
          {([['left','左对齐',AlignLeft],['center','居中对齐',AlignCenter],['right','右对齐',AlignRight]] as const).map(([align,name,Icon])=>
            <Btn key={align} label={name} active={(n.align||'center')===align} onClick={()=>patch({align})}><Icon/></Btn>)}
        </div>
        <div className="wb-inline">
          {([['top','居上',ArrowUpToLine],['middle','居中',ArrowDownUp],['bottom','居下',ArrowDownToLine]] as const).map(([vertical,name,Icon])=>
            <Btn key={vertical} label={name} active={(n.vertical||'middle')===vertical} onClick={()=>patch({vertical})}><Icon/></Btn>)}
        </div>
        {isShape(n.kind)&&!multi&&<><div className="wb-sep"/>
          <Btn label="旋转文本" onClick={()=>patch({textAngle:((n.textAngle||0)+90)%360||undefined})}><RotateCw/>旋转文本</Btn>
        </>}
      </div>}
      {menu==='size'&&<div className="wb-sizes">{[10,12,14,16,18,20,24,28,32,36,48,64,72,96,120].map(v=>
        <Btn label={v+' 号'} active={v===n.font} key={v} onClick={()=>apply({font:v})}>{v}</Btn>)}</div>}
      {(menu==='weight'||menu==='stroke')&&<div role="group" aria-label="线条粗细和样式" className="wb-stroke-tools">
        <div className="wb-inline">{[0,1,2,3,5,8].map(weight=><Btn label={weight?weight+' 像素':'无描边'} key={weight} active={weight===n.weight}
          onClick={()=>patch({weight,stroke:n.stroke==='none'&&weight?'#646a73':n.stroke})}>{weight||'无'}</Btn>)}</div>
        <div className="wb-inline">{([undefined,'dash','dot'] as const).map((dash,i)=>
          <Btn key={i} label={['实线','虚线','点线'][i]} active={n.dash===dash} onClick={()=>patch({dash})}>
            <svg width="40" height="20"><path d="M1 10H39" stroke="currentColor" strokeWidth="2" strokeDasharray={['','6 4','2 4'][i]}/></svg>
          </Btn>)}</div>
        <label className="wb-row">不透明度<input aria-label="不透明度" type="range" min="5" max="100" value={Math.round((n.opacity??1)*100)} onChange={e=>patch({opacity:+e.target.value/100},'opacity')}/></label>
      </div>}
      {menu==='line'&&<>
        <div className="wb-inline">{lines.map(({value,label,Icon})=>
          <Btn key={value} label={label} active={n.lineStyle===value} onClick={()=>patch({lineStyle:value,bend:undefined})}><Icon/>{label}</Btn>)}</div>
        {(['startTip','endTip'] as const).map((k,i)=>
          <label className="wb-row" key={k}>{i?'终点':'起点'}<select value={n[k]||'none'} onChange={e=>patch({[k]:e.target.value})}>
            {tips.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>)}
        <button className="wb-row" onClick={()=>{close();act('resetBend')}}>重置控制点</button>
      </>}
      {menu==='cells'&&n.cells&&<div className="wb-table-actions">
        <p className="wb-subtitle">第 {(cell?.[0]||0)+1} 行 · 第 {(cell?.[1]||0)+1} 列</p>
        {operation('row','在下方插入行',<><Rows2/>插入行</>,n.cells.length>=40)}
        {operation('column','在右侧插入列',<><Columns2/>插入列</>,n.cells[0].length>=24)}
        {operation('deleteRow','删除行',<><Minus/>删除行</>,n.cells.length<=1)}
        {operation('deleteColumn','删除列',<><Minus/>删除列</>,n.cells[0].length<=1)}
      </div>}
      {(['fill','stroke','color'] as const).map((key,i)=>menu===key&&
        <Swatches key={key} label={['填充颜色','描边颜色','文字颜色'][i]} value={n[key]} none={key!=='color'}
          onChange={value=>apply({[key]:value,...(key==='stroke'&&value!=='none'&&!n.weight?{weight:1.5}:{})})}/>)}
    </AtPoint>}
  </>
}

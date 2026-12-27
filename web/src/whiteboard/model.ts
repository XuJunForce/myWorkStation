import {isMaterial,type Material} from './materials'

// Persist document coordinates, never the user's viewport, active tool or selection.
export type Point = {x:number; y:number}
export type Box = Point & {w:number; h:number}
export const sides = ['top','right','bottom','left'] as const
export type Side = typeof sides[number]
export const branchLayouts=['right','left','both','bottom','top'] as const
export type BranchLayout = typeof branchLayouts[number]
export type Endpoint = Point & {target?:string; side?:Side}
export type LineStyle = 'straight' | 'elbow' | 'curve'
export type Tip = 'none' | 'arrow' | 'triangle' | 'dot' | 'diamond'
export const shapeLabels = {
  rect:'矩形', rounded:'圆角矩形', ellipse:'椭圆', diamond:'菱形', pill:'开始或结束',
  cylinder:'数据库', data:'平行四边形', hexagon:'六边形', document:'文档', process:'预定义流程',
  triangle:'三角形', inverted:'倒三角形', trapezoid:'梯形', pentagon:'五边形', octagon:'八边形',
  rightArrow:'右箭头', leftArrow:'左箭头', bothArrow:'双向箭头', chevron:'燕尾箭头', plus:'十字形',
  star:'五角星', heart:'心形', cloud:'云朵', speech:'对话框', actor:'参与者',
  delay:'延迟', manual:'手动输入', display:'显示器', page:'页面', collate:'整理',
  tag:'五边形箭头', bubble:'椭圆标注',rightTriangle:'直角三角形',braceLeft:'左大括号',braceRight:'右大括号',
}
export type Shape = keyof typeof shapeLabels
export const shapes = Object.keys(shapeLabels) as Shape[]
export const labels = {...shapeLabels, text:'文本', note:'便签', picture:'图片', material:'设计素材', ink:'画笔',
  line:'连线', frame:'分区', mind:'思维导图', table:'表格', swimlane:'泳道图'}
export type Kind = keyof typeof labels
export type Item = Box & {
  id:string; kind:Kind; fill:string; stroke:string; weight:number; text:string; color:string; font:number
  align?:'left'|'center'|'right'; vertical?:'top'|'middle'|'bottom'
  bold?:boolean; italic?:boolean; underline?:boolean; strike?:boolean; list?:'bullet'|'number'|'quote'; textAngle?:number
  dash?:'dash'|'dot'; angle?:number; opacity?:number; locked?:boolean; group?:string
  href?:string; flipX?:boolean; flipY?:boolean
  // Relative side inset keeps adjacent tiers flush at any zoom. Adaptive
  // neutrals are opt-in, so existing drawings keep their literal colours.
  insetRatio?:number; cornerRadius?:number; adaptive?:boolean
  // Connections are resolved against the current targets on every render.
  from?:Endpoint; to?:Endpoint; lineStyle?:LineStyle; startTip?:Tip; endTip?:Tip; bend?:Point
  points?:Point[]; noteAuthor?:string; frameTag?:boolean; src?:string; material?:Material; parent?:string; collapsed?:boolean; layout?:BranchLayout; cells?:string[][]
}
// Relative dimensions belong to the embed, not the world coordinates of the
// drawing. Omitting both keeps existing documents at their natural aspect.
export type Scene = {version:1; items:Item[]; background:string; title:string; theme:number; embedWidth?:number; embedHeight?:number}
export const palettes = [
  {label:'经典蓝', stroke:'#4e83fd', fill:'#e1eaff', color:'#1f2329', link:'#646a73'},
  {label:'清透', stroke:'#8f959e', fill:'#ffffff', color:'#1f2329', link:'#646a73'},
  {label:'薄荷', stroke:'#22a194', fill:'#d9f5f1', color:'#173f3b', link:'#198578'},
  {label:'紫藤', stroke:'#8f64e4', fill:'#ece2fe', color:'#372360', link:'#9165d8'},
  {label:'日落', stroke:'#f59d3a', fill:'#fff1d9', color:'#623f15', link:'#db852e'},
  {label:'深海', stroke:'#315b9c', fill:'#274878', color:'#ffffff', link:'#5c86c8'},
]
export const noteFills = ['#eacc7c','#f5d1a7','#9ad9a0','#cdf7cc','#c9e8ef','#99aae3','#c9bcfe','#f1c5e7','#f6c8c8']
export const lightNoteFills = ['#fff1cc','#f9cea3','#dff5e5','#cdf7cc','#c9e8ef','#d7dbf5','#d3ccee','#f1c5e7','#f6c8c8']
export const frameColors = [
  ['#fffbf0','#ffad20','#da9100'],['#f2f8f4','#67c07b','#5cb16b'],
  ['#fff4f2','#ff7660','#ed7057'],['#f4f0fc','#a580f2','#9977de'],
] as const
export const noteLabels = ['黄色','橙色','绿色','浅绿色','浅蓝色','蓝色','紫色','粉色','红色']
export const blankScene = (title='画板'):Scene => ({version:1, title, background:'none', theme:0, items:[]})
export const uid = () => crypto.randomUUID()
export const clamp = (n:number,min:number,max:number) => Math.min(max,Math.max(min,n))
export const round = (n:number) => Math.round(n * 100)/100
export const isShape = (kind:Kind):kind is Shape => Object.hasOwn(shapeLabels,kind)
export const isContainer = (n:Item) => n.kind==='frame'||n.kind==='swimlane'
export const canLabel = (n:Item) => n.kind!=='picture' && n.kind!=='ink' && !n.cells
export const canConnect = (n:Item) => !isContainer(n)&&n.kind!=='line'&&n.kind!=='ink'
export const canRotate = (n:Item) => canConnect(n)&&n.kind!=='mind'&&!n.cells
export const cellGrid = (rows=3,cols=3) => Array.from({length:rows},()=>Array<string>(cols).fill(''))
export const boardText = (scene:Scene) => [scene.title,...scene.items.map(n=>n.cells?.flat().join(' ')||n.text)].filter(Boolean).join('\n')

export function make(kind:Kind,x=0,y=0,attrs:Partial<Item>={},theme=0):Item {
  const themeStyle=palettes[theme]||palettes[0]
  const n:Item={id:uid(), kind, x,y,w:156,h:80, text:'', color:themeStyle.color, font:16,
    fill:themeStyle.fill,stroke:themeStyle.stroke,weight:1.5}
  switch(kind){
    case 'text': Object.assign(n,{font:20,h:38,w:180,fill:'none',stroke:'none',weight:0,color:'#1f2329',align:'left'});break
    case 'note': Object.assign(n,{w:180,h:180,fill:noteFills[0],stroke:'none',weight:0,vertical:'top',align:'left',font:18,color:'#352b1a'});break
    case 'line': Object.assign(n,{w:140,h:0,from:{x,y},to:{x:x+140,y},stroke:themeStyle.link,weight:2,fill:'none',lineStyle:'straight',endTip:'arrow',font:14,color:'#1f2329'});break
    case 'ink': Object.assign(n,{stroke:'#1f2329',fill:'none',weight:3,points:[]});break
    case 'frame': Object.assign(n,{w:560,h:360,fill:'#f5f7fa',stroke:'#bbbfc4',color:'#646a73',weight:1,align:'left',text:'分区 1'});break
    case 'mind': Object.assign(n,{w:156,h:52,fill:themeStyle.stroke,color:'#ffffff',stroke:themeStyle.stroke,bold:true,text:'中心主题'});break
    case 'material': Object.assign(n,{material:'server',w:100,h:96,fill:'none',stroke:themeStyle.stroke,color:'#1f2329',font:14,weight:2});break
    case 'picture': Object.assign(n,{fill:'none',stroke:'none',weight:0});break
    case 'swimlane': Object.assign(n,{w:780,h:360,fill:'#e1eaff',stroke:'#bac4d5',weight:1,cells:[['泳道 1'],['泳道 2'],['泳道 3']],font:16,bold:true,color:'#1c4b9e'});break
    case 'table': Object.assign(n,{w:420,h:156,fill:'#ffffff',stroke:'#a9b5c7',weight:1,cells:cellGrid(),font:15,color:'#1f2329'});break
    case 'rightTriangle': case 'star': case 'actor': case 'heart': case 'plus': case 'pentagon': case 'octagon':
    case 'triangle': case 'inverted': Object.assign(n,{w:112,h:112});break
    case 'diamond': case 'hexagon': Object.assign(n,{w:140,h:100});break
    case 'cylinder': case 'page': Object.assign(n,{w:108,h:120});break
    case 'pill': n.h=60;break
  }
  return {...n,...attrs}
}

export const MAX_ITEMS = 2000
export const MAX_CHARS = 8000
export const MAX_FILE = 6*1024*1024
const isID = (s:unknown):s is string => typeof s==='string'&&/^[\w:-]{1,100}$/.test(s)
export const localImage = (s:unknown):s is string => typeof s==='string'&&/^\/api\/assets\/[0-9a-f]{32}\.(png|jpg|jpeg|gif|webp)$/.test(s)
export function safeLink(s:unknown){
  if(typeof s!=='string'||s.length>4096||!/^https?:\/\//i.test(s))return ''
  try{const u=new URL(s);return u.username||u.password?'':u.href}catch{return ''}
}
const num=(n:unknown,otherwise=0,min=-1e6,max=1e6)=>typeof n==='number'&&Number.isFinite(n)?clamp(n,min,max):otherwise
const point=(p:Point):Point=>({x:num(p?.x),y:num(p?.y)})
const paint=(s:unknown,otherwise:string)=>typeof s==='string'&&/^(?:#[0-9a-f]{6}(?:[0-9a-f]{2})?|none)$/i.test(s)?s:otherwise
const string=(s:unknown,size=MAX_CHARS)=>typeof s==='string'?s.slice(0,size):''
const oneOf=<T extends string>(s:unknown,values:readonly T[])=>values.includes(s as T)?s as T:undefined
function endpoint(p:Endpoint):Endpoint{
  const side=oneOf(p?.side,sides)
  return isID(p?.target)&&side ? {...point(p),target:p.target,side} : point(p)
}

// One ingestion boundary for the clipboard, Markdown, document versions and files.
// Only local image assets and explicit web links survive. Never inject SVG or CSS from files.
export function readScene(raw:unknown):Scene|null{
  try {
    if(typeof raw==='string'){
      if(raw.length>MAX_FILE)return null
      raw=JSON.parse(raw)
    }
    const s=raw as Scene
    if(!s||s.version!==1||!Array.isArray(s.items)||s.items.length>MAX_ITEMS)return null
    const result=blankScene(string(s.title,120).trim()||'画板'),ids=new Set<string>()
    result.theme=Math.floor(num(s.theme,0,0,palettes.length-1))
    result.background=paint(s.background,'none')
    if(Number.isFinite(s.embedWidth)&&Number.isFinite(s.embedHeight)){
      result.embedWidth=num(s.embedWidth,100,10,100)
      result.embedHeight=num(s.embedHeight,44,10,180)
    }
    let points=0,chars=0
    for(const v of s.items){
      if(!v||typeof v.kind!=='string'||!Object.hasOwn(labels,v.kind)||!isID(v.id)||ids.has(v.id))return null
      ids.add(v.id)
      const n=make(v.kind,num(v.x),num(v.y),{id:v.id},result.theme)
      const min=['ink','line'].includes(v.kind)?0:1
      n.w=num(v.w,n.w,min,50000);n.h=num(v.h,n.h,min,50000)
      n.weight=num(v.weight,n.weight,0,60);n.font=num(v.font,n.font,6,240)
      n.fill=paint(v.fill,n.fill);n.color=paint(v.color,n.color);n.stroke=paint(v.stroke,n.stroke)
      n.text=string(v.text);chars+=n.text.length
      n.align=oneOf(v.align,['left','center','right'])||n.align
      n.vertical=oneOf(v.vertical,['top','middle','bottom'])||n.vertical
      n.dash=oneOf(v.dash,['dash','dot']);n.list=oneOf(v.list,['bullet','number','quote'])
      if(isShape(n.kind)&&v.textAngle&&[90,180,270].includes(v.textAngle))n.textAngle=v.textAngle
      if(n.kind==='trapezoid'&&Number.isFinite(v.insetRatio))n.insetRatio=num(v.insetRatio,0,0,.5)
      if(n.kind==='rounded'&&Number.isFinite(v.cornerRadius))n.cornerRadius=num(v.cornerRadius,0,0,Math.min(n.w,n.h)/2)
      if(v.adaptive===true)n.adaptive=true
      if(n.kind==='note'&&v.noteAuthor)n.noteAuthor=string(v.noteAuthor,32)
      if(n.kind==='frame'&&v.frameTag===true)n.frameTag=true
      for(const key of ['bold','italic','strike','underline','locked','flipX','flipY','collapsed'] as const){
        if(typeof v[key]==='boolean')n[key]=v[key]
      }
      if(v.angle&&canRotate(n))n.angle=num(v.angle)%360
      if(typeof v.opacity==='number')n.opacity=num(v.opacity,1,0.05,1)
      if(isID(v.group))n.group=v.group
      const href=safeLink(v.href);if(href)n.href=href
      if(n.kind==='material'){
        if(!isMaterial(v.material))return null
        n.material=v.material
      }
      if(n.kind==='picture'){
        if(!localImage(v.src))return null
        n.src=v.src
      }
      if(n.kind==='table'||n.kind==='swimlane'){
        if(!Array.isArray(v.cells)||v.cells.length<1||v.cells.length>40)return null
        const cols=v.cells[0]?.length
        if(!cols||cols>24||v.cells.some(row=>!Array.isArray(row)||row.length!==cols))return null
        if(n.kind==='swimlane'&&((cols===1)===(v.cells.length===1)||v.cells.length>24))return null
        n.cells=v.cells.map(row=>row.map(c=>{const t=string(c,1000);chars+=t.length;return t}))
      }
      if(n.kind==='mind')n.layout=oneOf(v.layout,branchLayouts)
      if(n.kind==='mind'&&isID(v.parent)&&v.parent!==n.id)n.parent=v.parent
      if(n.kind==='ink'){
        if(!Array.isArray(v.points)||!v.points.length)return null
        points+=v.points.length
        if(points>120000)return null
        n.points=v.points.map(point)
      }
      if(n.kind==='line'){
        if(!v.from||!v.to)return null
        n.from=endpoint(v.from);n.to=endpoint(v.to)
        n.lineStyle=oneOf(v.lineStyle,['straight','elbow','curve'])||'straight'
        const tips=['none','arrow','triangle','dot','diamond'] as const
        n.startTip=oneOf(v.startTip,tips);n.endTip=oneOf(v.endTip,tips)||'none'
        if(v.bend)n.bend=point(v.bend)
      }
      if(chars>1000000)return null
      result.items.push(n)
    }
    const map=new Map(result.items.map(n=>[n.id,n]))
    for(const n of result.items){
      if(n.parent){
        const seen=new Set([n.id])
        let parent=map.get(n.parent)
        if(parent?.kind!=='mind')delete n.parent
        while(parent){
          if(seen.has(parent.id)||seen.size>100)return null
          seen.add(parent.id)
          parent=parent.parent?map.get(parent.parent):undefined
        }
      }
      for(const p of [n.from,n.to]){
        if(p?.target&&!canTarget(map.get(p.target))){delete p.target;delete p.side}
      }
    }
    return result
  }catch{return null}
}
function canTarget(n?:Item){return n && canConnect(n)}


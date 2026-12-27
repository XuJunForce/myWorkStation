import {blankScene,make,readScene,MAX_FILE,MAX_ITEMS,uid,type Endpoint,type Kind,type Point,type Tip,type Item} from './model'
import {add,center,connect,distance,drawingBox,port} from './geometry'

// draw.io stores either an XML graph or base64(deflateRaw(encodeURIComponent(xml))).
// Parse it as data. In particular, labels must not mount HTML or initiate network requests.
function xml(text:string){
  if(text.length>MAX_FILE||/<!DOCTYPE/i.test(text))throw new Error('不支持此 XML 文件。')
  const doc=new DOMParser().parseFromString(text,'application/xml')
  if(doc.querySelector('parsererror'))throw new Error('无法解析 draw.io 文件。')
  return doc
}
async function unpack(page:Element){
  const model=page.querySelector('mxGraphModel')
  if(model)return model
  const body=page.textContent?.trim()||''
  if(body.startsWith('<'))return xml(body).documentElement
  if(!body||body.length>MAX_FILE)throw new Error('画板页面为空或过大。')
  const raw=Uint8Array.from(atob(body),c=>c.charCodeAt(0))
  const stream=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader=stream.getReader(),decoder=new TextDecoder()
  let text=''
  for(;;){
    const {done,value}=await reader.read()
    if(done)break
    text+=decoder.decode(value,{stream:true})
    if(text.length>MAX_FILE){await reader.cancel();throw new Error('画板解压后超过大小限制。')}
  }
  return xml(decodeURIComponent(text+decoder.decode())).documentElement
}
function label(cell:Element){
  const raw=cell.getAttribute('value')||cell.parentElement?.getAttribute('label')||''
  const tmp=document.createElement('template')
  tmp.innerHTML=raw.replace(/<br\s*\/?>|<\/(?:div|p)>/gi,'\n')
  tmp.content.querySelectorAll('style,script').forEach(el=>el.remove())
  return (tmp.content.textContent||'').trim()
}
function styles(cell:Element){
  return Object.fromEntries((cell.getAttribute('style')||'').split(';').map(t=>{
    const i=t.indexOf('=')
    return i<0?[t,'1']:[t.slice(0,i),t.slice(i+1)]
  }))
}
const shapeMap:Record<string,Kind>={
  ellipse:'ellipse',rhombus:'diamond',hexagon:'hexagon',cylinder:'cylinder',cylinder3:'cylinder',cloud:'cloud',actor:'actor',
  parallelogram:'data',document:'document',process:'process',text:'text',note:'note',triangle:'triangle',
  trapezoid:'trapezoid',swimlane:'frame',rectangle:'rect',step:'chevron',callout:'speech',card:'page',star:'star',
}
function kind(style:Record<string,string>):Kind{
  if(Object.hasOwn(shapeMap,style.shape))return shapeMap[style.shape]
  for(const [key,value] of Object.entries(shapeMap))if(style[key]==='1')return value
  return style.rounded==='1'?'rounded':'rect'
}
const point=(el:Element|null):Point=>({x:Number(el?.getAttribute('x'))||0,y:Number(el?.getAttribute('y'))||0})
const paint=(v:string|undefined,fallback:string)=>v&&/^(?:#[0-9a-f]{6}|none)$/i.test(v)?v:fallback
function tip(name:string):Tip{
  if(name==='none')return 'none'
  if(name?.includes('diamond'))return 'diamond'
  if(name?.includes('oval'))return 'dot'
  return name?.includes('open')?'arrow':'triangle'
}
function pageItems(model:Element){
  const cells=Array.from(model.querySelectorAll('mxCell'))
  if(cells.length>MAX_ITEMS*2)throw new Error('此页面的图形过多。')
  const id=(el:Element)=>el.getAttribute('id')||el.parentElement?.getAttribute('id')||''
  const all=new Map(cells.map(c=>[id(c),c])),shapes=new Map<string,Item>(),groups=new Map<string,string>()
  const result:Item[]=[],edges:Item[]=[]
  let skipped=0
  function group(key:string){
    if(!groups.has(key))groups.set(key,uid())
    return groups.get(key)
  }
  function origin(c:Element){
    let pos={x:0,y:0},groupId:string|undefined
    let parent=all.get(c.getAttribute('parent')||'')
    for(let i=0;parent&&i<48;i++){
      pos=add(pos,point(parent.querySelector('mxGeometry')))
      if(styles(parent).group==='1')groupId=group(id(parent))
      parent=all.get(parent.getAttribute('parent')||'')
    }
    return {pos,group:groupId}
  }
  for(const c of cells){
    if(c.getAttribute('vertex')!=='1')continue
    const g=c.querySelector('mxGeometry'),s=styles(c),name=label(c)
    if(!g||s.group==='1'||s.edgeLabel==='1')continue
    if(s.image){skipped++;if(!name)continue}
    const base=origin(c),p=add(point(g),base.pos),font=Number(s.fontStyle)||0,type=kind(s)
    const n=make(type,p.x,p.y,{
      w:Number(g.getAttribute('width'))||100,h:Number(g.getAttribute('height'))||48,
      group:base.group,text:name,font:Number(s.fontSize)||13,angle:Number(s.rotation)||0,
      fill:paint(s.fillColor,type==='text'?'none':'#ffffff'),color:paint(s.fontColor,'#1f2329'),
      stroke:paint(s.strokeColor,type==='text'?'none':'#646a73'),weight:Number(s.strokeWidth)||1.3,
      bold:!!(font&1),italic:!!(font&2),underline:!!(font&4),strike:!!(font&8),
      dash:s.dashed==='1'?'dash':undefined,align:s.align==='left'?'left':s.align==='right'?'right':'center',
      vertical:s.verticalAlign==='top'?'top':s.verticalAlign==='bottom'?'bottom':'middle',
    })
    result.push(n);shapes.set(id(c),n)
  }
  for(const c of cells){
    if(c.getAttribute('edge')!=='1')continue
    const g=c.querySelector('mxGeometry'),s=styles(c)
    const base=origin(c),a=shapes.get(c.getAttribute('source')||''),b=shapes.get(c.getAttribute('target')||'')
    const start=add(base.pos,point(g?.querySelector('[as=sourcePoint]')||null))
    const end=add(base.pos,point(g?.querySelector('[as=targetPoint]')||null))
    function endpoint(n:Item|undefined,fallback:Point,other:Point,prefix:string):Endpoint{
      if(!n)return fallback
      const x=parseFloat(s[prefix+'X']),y=parseFloat(s[prefix+'Y'])
      const p=Number.isFinite(x)&&Number.isFinite(y)?{x:n.x+n.w*x,y:n.y+n.h*y}:other
      return [port(n,'left'),port(n,'right'),port(n,'top'),port(n,'bottom')].sort((a,b)=>distance(a,p)-distance(b,p))[0]
    }
    const from=endpoint(a,start,b?center(b):end,'exit'),to=endpoint(b,end,a?center(a):start,'entry')
    const bend=g?.querySelector('Array[as=points] > mxPoint')
    const caption=cells.find(v=>v.getAttribute('parent')===id(c)&&v.getAttribute('vertex')==='1')
    edges.push(connect(from,to,{
      group:base.group,text:label(c)||(caption?label(caption):''),font:Number(s.fontSize)||13,
      bend:bend?add(base.pos,point(bend)):undefined,
      lineStyle:s.curved==='1'?'curve':/orthogonal|elbow|entityRelation/i.test(s.edgeStyle||'')?'elbow':'straight',
      stroke:paint(s.strokeColor,'#646a73'),weight:Number(s.strokeWidth)||1.5,dash:s.dashed==='1'?'dash':undefined,
      startTip:tip(s.startArrow||'none'),endTip:tip(s.endArrow),
    }))
  }
  return {items:[...result,...edges],skipped}
}
export async function drawioFile(file:File){
  const doc=xml(await file.text()),pages=Array.from(doc.querySelectorAll('diagram'))
  if(!pages.length&&doc.documentElement.tagName==='mxGraphModel')pages.push(doc.documentElement)
  if(!pages.length||pages.length>40)throw new Error('请选择包含 1 至 40 页的 draw.io 文件。')
  const scene=blankScene(file.name.replace(/\.(drawio|xml)$/i,''))
  let offset=0,omitted=0
  for(const page of pages){
    const model=page.tagName==='mxGraphModel'?page:await unpack(page)
    const {items,skipped}=pageItems(model)
    omitted+=skipped
    if(scene.items.length+items.length>MAX_ITEMS)throw new Error('文件包含的图形过多，请分开导入。')
    if(pages.length>1){
      const b=drawingBox(items)
      const move={x:offset-b.x,y:-b.y}
      for(const n of items){
        n.x+=move.x;n.y+=move.y
        if(n.from)n.from={...n.from,...add(n.from,move)}
        if(n.to)n.to={...n.to,...add(n.to,move)}
        if(n.bend)n.bend=add(n.bend,move)
      }
      scene.items.push(make('frame',offset,0,{text:page.getAttribute('name')||'分区',w:b.w,h:b.h}))
      offset+=b.w+84
    }
    scene.items.push(...items)
  }
  const valid=readScene(scene)
  if(!valid?.items.length)throw new Error('此文件没有可导入的图形。')
  return {scene:valid,warning:omitted?'已跳过 '+omitted+' 个外部图片资源':''}
}

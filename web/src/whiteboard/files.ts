import {drawioFile} from './drawio'
import coreFont from './fonts/board-sans.woff2?url'
import hanFont from './fonts/board-sans-sc.woff2?url'
import coreHan from './fonts/core-han.txt?raw'
import {blankScene, localImage, make, MAX_ITEMS, readScene, sides, type Endpoint, type Item, type Kind, type Point, type Scene, type Tip} from './model'
import {boardSVG, svgNS} from './drawing'
import {connect, distance, port} from './geometry'

export type Upload=(file:File)=>Promise<string>
const fileKind='mws-whiteboard'
export const acceptBoards='.drawio,.xml,.json,.board,.svg,.png,.jpeg,.jpg,.gif,.webp'
const maxImageBytes=19*1024*1024
export type ExportType='svg'|'png'|'json'|'copy'|'print'
function dataURL(blob:Blob){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('图片读取失败'))
    reader.readAsDataURL(blob)
  })
}
// A standalone SVG (including the one rasterised for PNG) cannot reference
// the editor stylesheet. Include only local font data, never imported CSS.
async function embedBoardFonts(svg:SVGSVGElement){
  const content=svg.textContent
  if(!content)return
  const sources=[['Board Sans',coreFont]]
  if(Array.from(content).some(c=>/[\u4e00-\u9fff]/.test(c)&&!coreHan.includes(c)))sources.push(['Board Sans SC',hanFont])
  const rules=await Promise.all(sources.map(async([family,src])=>{
    const response=await fetch(src,{mode:'same-origin',redirect:'error'})
    if(!response.ok)throw Error('画板字体读取失败，请稍后重试。')
    const url=await dataURL(new Blob([await response.arrayBuffer()],{type:'font/woff2'}))
    return '@font-face{font-family:"'+family+'";font-weight:100 900;src:url("'+url+'") format("woff2")}'
  }))
  const style=document.createElementNS(svgNS,'style')
  style.textContent=rules.join('')
  svg.prepend(style)
}
function toImage(blob:Blob){
  return new Promise<HTMLImageElement>((resolve,reject)=>{
    const img=new Image(),url=URL.createObjectURL(blob)
    img.onload=()=>{URL.revokeObjectURL(url);resolve(img)}
    img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('无法读取此图片'))}
    img.src=url
  })
}
async function raster(blob:Blob,width?:number,height?:number){
  const img=await toImage(blob)
  const canvas=document.createElement('canvas')
  const w=width||img.naturalWidth||1000,h=height||img.naturalHeight||800
  const scale=Math.min(1,8192/w,8192/h,Math.sqrt(24e6/(w*h)))
  canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale))
  const c=canvas.getContext('2d')
  if(!c)throw new Error('此浏览器暂不支持图片导出。')
  c.drawImage(img,0,0,canvas.width,canvas.height)
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('图片生成失败')),'image/png'))
}
async function assetsOf(scene:Scene){
  const assets:Record<string,string>={}
  for(const n of scene.items){
    if(!localImage(n.src)||assets[n.src])continue
    const r=await fetch(n.src,{redirect:'error',mode:'same-origin'})
    if(!r.ok)throw new Error('画板中的图片读取失败，请稍后重试。')
    const b=await r.blob()
    if(!/^image\/(jpeg|png|webp|gif)$/.test(b.type))throw new Error('画板图片格式无效')
    assets[n.src]=await dataURL(b)
  }
  return assets
}
function download(blob:Blob,name:string){
  const a=document.createElement('a'),url=URL.createObjectURL(blob)
  a.href=url;a.download=name
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
// Keep paths and text as vectors. Do not print toolbars or the surrounding document.
async function printBoard(svg:SVGSVGElement,name:string){
  const frame=document.createElement('iframe')
  frame.title='画板打印'
  frame.setAttribute('sandbox','allow-same-origin allow-modals')
  frame.style.cssText='position:fixed;left:-10000px;top:0;width:960px;height:720px;border:0'
  document.body.append(frame)
  try{
    const doc=frame.contentDocument!,win=frame.contentWindow!
    doc.title=name
    const landscape=svg.viewBox.baseVal.width>svg.viewBox.baseVal.height
    const style=doc.createElement('style')
    style.textContent='@page{size:A4 '+(landscape?'landscape':'portrait')+'; margin:10mm}'+
      'html,body{margin:0;padding:0;print-color-adjust:exact}svg{width:100%;height:99vh;display:block;break-inside:avoid}'
    doc.head.append(style)
    doc.body.append(doc.importNode(svg,true))
    await doc.fonts.ready
    await Promise.all([...svg.querySelectorAll('image')].map(n=>{
      const img=new Image()
      img.src=n.getAttribute('href')||''
      return img.decode()
    }))
    const clean=()=>{frame.remove();window.removeEventListener('afterprint',clean)}
    win.addEventListener('afterprint',clean,{once:true})
    window.addEventListener('afterprint',clean,{once:true})
    setTimeout(clean,120000)
    win.focus();win.print()
  }catch(e){frame.remove();throw e}
}
export async function exportBoard(scene:Scene,type:ExportType,scale=2,transparent=false){
  const assets=await assetsOf(scene)
  const name=scene.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim()||'画板'
  const portable={format:fileKind,scene,assets}
  if(type==='json'){
    download(new Blob([JSON.stringify(portable)],{type:'application/json'}),name+'.board.json')
    return
  }
  const svg=boardSVG({...scene,background:transparent?'none':scene.background==='none'?'#ffffff':scene.background})
  for(const img of svg.querySelectorAll('image'))img.setAttribute('href',assets[img.getAttribute('href')!]||'')
  await embedBoardFonts(svg)
  if(type==='print'){await printBoard(svg,name);return}
  if(type==='svg'){
    // Our exported SVG reopens as editable objects. Other SVGs stay inert images.
    const meta=document.createElementNS(svgNS,'metadata')
    meta.id=fileKind;meta.textContent=JSON.stringify(scene)
    svg.prepend(meta)
    let i=0
    for(const img of svg.querySelectorAll('image')){
      const source=scene.items.filter(n=>n.kind==='picture')[i++]?.src
      if(source)img.setAttribute('data-asset',source)
    }
  }
  const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'})
  if(type==='svg'){download(blob,name+'.svg');return}
  const png=await raster(blob,Number(svg.getAttribute('width'))*scale,Number(svg.getAttribute('height'))*scale)
  if(type==='copy'){
    if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw new Error('浏览器不支持复制图片，请改用下载。')
    await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
  }else download(png,name+'.png')
}

export async function imageItem(file:File,at:Point,upload?:Upload){
  if(!upload)throw new Error('此视图不支持本地图片。')
  if(file.size>maxImageBytes)throw new Error('单张图片请小于 19 MB')
  if(file.type==='image/svg+xml'||/\.svg$/i.test(file.name)){
    file=new File([await raster(new Blob([file],{type:'image/svg+xml'}))],'画板图片.png',{type:'image/png'})
  }
  const image=await toImage(file),w=image.naturalWidth||320,h=image.naturalHeight||240
  const k=Math.min(1,760/w,540/h),src=await upload(file)
  if(!localImage(src))throw new Error('图片未写入本地素材库')
  return make('picture',at.x-w*k/2,at.y-h*k/2,{w:w*k,h:h*k,src})
}
function imageFile(raw:string){
  const match=/^data:image\/(png|jpeg|gif|webp);base64,([0-9a-z+/=\r\n]+)$/i.exec(raw)
  if(!match||match[2].length>maxImageBytes*1.35)throw new Error('文件中包含不受支持的图片。')
  return new File([Uint8Array.from(atob(match[2]),ch=>ch.charCodeAt(0))],'画板图片.'+match[1],{type:'image/'+match[1]})
}
async function restoreFiles(value:unknown,assets:Record<string,string>,upload?:Upload){
  const scene=readScene(value)
  if(!scene)throw new Error('画板文件损坏、过大或版本不受支持。')
  const paths=new Map<string,string>()
  for(const n of scene.items){
    if(!n.src)continue
    if(!paths.has(n.src)){
      if(!Object.hasOwn(assets,n.src)||!upload)throw new Error('画板缺少图片资源，请重新导出画板。')
      const src=await upload(imageFile(assets[n.src]))
      if(!localImage(src))throw new Error('图片未能保存到本机。')
      paths.set(n.src,src)
    }
    n.src=paths.get(n.src)!
  }
  return scene
}
export async function importFile(file:File,at:Point,upload?:Upload):Promise<{scene:Scene;warning?:string;image?:boolean}>{
  if(file.size>64*1024*1024)throw new Error('画板文件过大，请拆分后导入。')
  if(/\.(drawio|xml)$/i.test(file.name))return drawioFile(file)
  if(/\.svg$/i.test(file.name)||file.type==='image/svg+xml'){
    const svg=new DOMParser().parseFromString(await file.text(),'image/svg+xml')
    const meta=svg.querySelector('svg > metadata#'+fileKind)
    if(meta?.textContent){
      const assets:Record<string,string>={}
      for(const n of svg.querySelectorAll('image[data-asset]')){
        const src=n.getAttribute('data-asset')
        if(localImage(src))assets[src]=n.getAttribute('href')||''
      }
      return {scene:await restoreFiles(meta.textContent,assets,upload)}
    }
  }
  if(/\.json$|\.board$/i.test(file.name)||file.type==='application/json'){
    let value
    try{value=JSON.parse(await file.text())}catch{throw new Error('文件内容不是有效的画板 JSON。')}
    if(value?.format===fileKind)return {scene:await restoreFiles(value.scene,value.assets||{},upload)}
    const scene=readScene(value)
    if(scene)return {scene}
    return feishuNodes(value,file.name.replace(/\.json$/i,''))
  }
  return {scene:{...blankScene(),items:[await imageItem(file,at,upload)]},image:true}
}

const foreignShapes:Record<string,Kind>={
  round_rect:'rounded',round_rect2:'pill',rectangle:'rect',rect:'rect',ellipse:'ellipse',circle:'ellipse',
  diamond:'diamond',triangle:'triangle',inverted_triangle:'inverted',parallelogram:'data',cylinder:'cylinder',
  database:'cylinder',pentagon:'pentagon',hexagon:'hexagon',octagon:'octagon',cloud:'cloud',heart:'heart',
  trapezoid:'trapezoid',document:'document',actor:'actor',star:'star',right_arrow:'rightArrow',
  left_arrow:'leftArrow',predefined_process:'process',cross:'plus',delay:'delay',
}
const color=(v:unknown,fallback:string)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:fallback
type ForeignEnd={attached_object?:{id?:string;position?:Point};position?:Point;arrow_style?:string}
type ForeignNode=Point&{
  id:string;type:string;width:number;height:number;angle?:number;composite_shape?:{type:string}
  style?:{fill_color?:string;border_color?:string;border_style?:string;border_width?:string;fill_opacity?:number;border_opacity?:number}
  text?:{text?:string;font_size?:number;text_color?:string;font_weight?:string;italic?:boolean;underline?:boolean;line_through?:boolean;horizontal_align?:Item['align']}
  connector?:{start?:ForeignEnd;end?:ForeignEnd;shape?:string;captions?:{data?:{text?:string}[]}}
}
function foreignEnd(end:ForeignEnd|undefined,fallback:Point,all:Map<string,Item>):Endpoint{
  const target=end?.attached_object?.id&&all.get(end.attached_object.id),p=end?.attached_object?.position
  if(target){
    const at=p?{x:target.x+p.x*target.w,y:target.y+p.y*target.h}:fallback
    return sides.map(side=>port(target,side)).sort((a,b)=>distance(a,at)-distance(b,at))[0]
  }
  return end?.position||fallback
}
function foreignTip(end?:ForeignEnd):Tip{
  const s=end?.arrow_style||'none'
  return s.includes('triangle')?'triangle':s.includes('circle')?'dot':s.includes('diamond')?'diamond':s==='none'?'none':'arrow'
}
// Both +export --output-type raw and whiteboard-cli --to openapi wrap their node arrays.
export function feishuNodes(raw:unknown,title='导入的画板'){
  const value=raw as {nodes?:unknown;data?:{nodes?:unknown;result?:{nodes?:unknown}}}
  const nodes=(Array.isArray(raw)?raw:value?.nodes||value?.data?.nodes||value?.data?.result?.nodes) as ForeignNode[]
  if(!Array.isArray(nodes)||!nodes.length||nodes.length>MAX_ITEMS)throw new Error('请选择本地画板文件或飞书画板节点 JSON。')
  const scene=blankScene(title),map=new Map<string,Item>()
  let skipped=0,substituted=0
  for(const v of nodes){
    if(!v?.id||typeof v.type!=='string')throw new Error('无法识别画板节点。')
    if(v.type==='connector')continue
    const key=v.composite_shape?.type||v.type
    let kind:Kind
    if(Object.hasOwn(foreignShapes,key))kind=foreignShapes[key]
    else if(v.type==='text_shape'||v.type==='text')kind='text'
    else if(v.type==='sticky_note'||v.type==='sticky')kind='note'
    else if(v.type==='section'||v.type==='frame')kind='frame'
    else if(v.type==='composite_shape'||v.text?.text){kind='rect';substituted++}
    else {skipped++;continue}
    const w=v.width,h=v.height,s=v.style,t=v.text
    const n=make(kind,v.x,v.y,{w,h,angle:v.angle,text:t?.text||'',font:t?.font_size||15,bold:t?.font_weight==='bold',
      color:color(t?.text_color,'#1f2329'),align:t?.horizontal_align,italic:!!t?.italic,underline:!!t?.underline,strike:!!t?.line_through})
    n.fill=s?.fill_opacity===0?'none':color(s?.fill_color,n.fill)
    n.stroke=s?.border_opacity===0?'none':color(s?.border_color,n.stroke)
    n.weight=s?.border_width==='bold'?3:s?.border_width==='narrow'?1.3:n.weight
    if(s?.border_style?.includes('dash'))n.dash='dash'
    map.set(v.id,n);scene.items.push(n)
  }
  for(const v of nodes){
    if(v.type!=='connector')continue
    const e=v.connector
    const a=foreignEnd(e?.start,{x:v.x,y:v.y},map)
    const b=foreignEnd(e?.end,{x:v.x+v.width,y:v.y+v.height},map)
    scene.items.push(connect(a,b,{lineStyle:e?.shape==='curve'?'curve':e?.shape==='straight'||e?.shape==='line'?'straight':'elbow',
      stroke:color(v.style?.border_color,'#646a73'),startTip:foreignTip(e?.start),endTip:foreignTip(e?.end),
      text:e?.captions?.data?.map(v=>v.text||'').join(' ')||''}))
  }
  const checked=readScene(scene)
  if(!checked?.items.length)throw new Error('此文件没有可导入的图形，可尝试导入图片。')
  const warning=[skipped?'跳过 '+skipped+' 个不支持的节点':'',substituted?substituted+' 个特殊节点转为矩形':''].filter(Boolean).join('，')
  return {scene:checked,warning}
}


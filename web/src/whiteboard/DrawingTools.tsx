import {useLayoutEffect,useRef,useState,type CSSProperties,type RefObject} from 'react'
import {ChevronDown} from 'lucide-react'
import {ToolIcon} from './BoardIcons'
import {Btn,Swatches,type Panel,type Pen} from './Controls'
import {graphic} from './drawing'
import {clamp,type Item} from './model'
import {draw,type View} from './render'
import type {Tool} from './useBoardPointer'

type InkProps={
  tool:Tool; pen:Pen; panel:Panel
  setPen:(pen:Pen)=>void; show:(name:Panel)=>void; choose:(tool:Tool)=>void
}

export function DrawingTools({tool,pen,panel,setPen,show,choose}:InkProps){
  // Switching tips brings back the previous width and colour for that tip.
  const brush=useRef<Pen>({width:3,color:'#b85446',marker:false})
  const marker=useRef<Pen>({width:18,color:'#f9ce41',marker:true})
  const erasing=tool==='eraser'
  useLayoutEffect(()=>{(pen.marker?marker:brush).current=pen},[pen])
  if(tool!=='ink'&&!erasing)return null
  const switchPen=(highlight:boolean)=>{
    setPen(highlight?marker.current:brush.current)
    choose('ink')
  }
  const width=panel==='penWidth',colour=panel==='penColor'
  const tint=(highlight:boolean)=>({'--tip':pen.marker===highlight?pen.color:highlight?marker.current.color:brush.current.color} as CSSProperties)
  const apply=(change:Partial<Pen>)=>{setPen({...pen,...change});choose('ink')}
  return <div className="wb-ink-bar wb-float" role="toolbar" aria-label="画笔工具">
    <div className="wb-nibs">
      <Btn label="钢笔" pressed={!erasing&&!pen.marker} onClick={()=>switchPen(false)}>
        <span className="wb-nib wb-pen" style={tint(false)}/>
      </Btn>
      <Btn label="荧光笔" pressed={!erasing&&pen.marker} onClick={()=>switchPen(true)}>
        <span className="wb-nib wb-marker" style={tint(true)}/>
      </Btn>
      <Btn label="橡皮擦" pressed={erasing} shortcut="E" onClick={()=>choose('eraser')}>
        <span className="wb-nib wb-eraser"/>
      </Btn>
    </div>
    <div className="wb-sep"/>
    <Btn label="线条粗细" expanded={width} active={width} disabled={erasing} onClick={()=>show(width?null:'penWidth')}>
      <svg width="18" height="18" fill="none" stroke="currentColor" aria-hidden="true">
        <path d="M1 4h16" strokeWidth="1.5"/><path d="M1 9h16" strokeWidth="2.5"/><path d="M1 14h16" strokeWidth="4"/>
      </svg>
      <ChevronDown size={12}/>
    </Btn>
    <Btn label="画笔颜色" expanded={colour} active={colour} disabled={erasing} onClick={()=>show(colour?null:'penColor')}>
      <i className="wb-ink-chip" style={{background:pen.color}}/><ChevronDown size={12}/>
    </Btn>
    <Btn label="关闭画笔" shortcut="Esc" onClick={()=>choose('select')}><ToolIcon name="close" size={16}/></Btn>
    {width&&<div className="wb-line-width wb-float">
      <div className="wb-inline">
        <input type="range" min="1" max="40" aria-label="画笔粗细" value={pen.width} onChange={e=>setPen({...pen,width:+e.target.value})}/>
        <output>{pen.width}</output>
      </div>
      <div className="wb-inline">
        {[1,3,6,10,18,24].map(n=><Btn key={n} active={n===pen.width} label={n+' 像素'} onClick={()=>apply({width:n})}>
          <i style={{background:pen.color,width:n,height:n}}/>
        </Btn>)}
      </div>
    </div>}
    {colour&&<div className="wb-pen-palette wb-float">
      <Swatches label="画笔颜色" value={pen.color} none={false} onChange={color=>apply({color})}/>
    </div>}
  </div>
}

// The translucent item never enters the document or the undo stack. Moving
// just one SVG transform keeps placement smooth even on a large diagram.
export function Placement({node,canvas,view}:{node:Item;canvas:RefObject<SVGSVGElement|null>;view:View}){
  const ref=useRef<SVGGElement>(null)
  useLayoutEffect(()=>{
    const svg=canvas.current,layer=ref.current
    if(!svg||!layer)return
    const hide=()=>{layer.style.visibility='hidden'}
    const move=(e:PointerEvent)=>{
      if(e.pointerType==='touch'||e.buttons){hide();return}
      const b=svg.getBoundingClientRect()
      layer.setAttribute('transform','translate('+(e.clientX-b.x)+' '+(e.clientY-b.y)+') scale('+view.z+') translate('+(-node.w/2)+' '+(-node.h/2)+')')
      layer.style.visibility='visible'
    }
    svg.addEventListener('pointermove',move)
    svg.addEventListener('pointerleave',hide)
    return ()=>{svg.removeEventListener('pointermove',move);svg.removeEventListener('pointerleave',hide)}
  },[node.w,node.h,canvas,view.z])
  return <g ref={ref} className="wb-placement" aria-hidden="true" visibility="hidden" pointerEvents="none" opacity={node.kind==='table'?.65:.5}>
    {draw(graphic(node,new Map()))}
  </g>
}

type Hint={target:HTMLElement;label:string;key?:string}
export function BoardHints(){
  const ref=useRef<HTMLDivElement>(null)
  const [hint,setHint]=useState<Hint>()
  useLayoutEffect(()=>{
    const el=ref.current?.parentElement
    if(!el)return
    let timer:ReturnType<typeof setTimeout>|undefined
    let current:HTMLElement|undefined
    const hide=()=>{clearTimeout(timer);current=undefined;setHint(undefined)}
    const handle=(e:PointerEvent|FocusEvent)=>{
      if('pointerType' in e&&e.pointerType==='touch')return
      const target=(e.target as Element).closest<HTMLElement>('button[data-hint]')
      if(target===current)return
      hide()
      if(!target||target.matches(':disabled,.wb-tool-fly > button,[aria-expanded=true]'))return
      current=target
      timer=setTimeout(()=>{
        if(!target.isConnected||target.matches('[aria-expanded=true]'))return
        if(!target.matches(':hover,:focus-visible'))return
        const again=target.getAttribute('aria-pressed')==='true'&&target.hasAttribute('aria-haspopup')
        setHint({target,label:again?(target.dataset.hint==='表格'?'选择表格行列':'选择线型'):target.dataset.hint!,key:again?'↓':target.dataset.shortcut})
      },280)
    }
    el.addEventListener('pointerover',handle)
    el.addEventListener('focusin',handle)
    const dismiss=['pointerdown','pointerleave','keydown','focusout','dragstart','scroll','wheel'] as const
    dismiss.forEach(event=>el.addEventListener(event,hide,true))
    window.addEventListener('resize',hide)
    return ()=>{
      clearTimeout(timer)
      el.removeEventListener('pointerover',handle)
      el.removeEventListener('focusin',handle)
      dismiss.forEach(event=>el.removeEventListener(event,hide,true))
      window.removeEventListener('resize',hide)
    }
  },[])
  useLayoutEffect(()=>{
    const el=ref.current
    if(!el||!hint)return
    const r=hint.target.getBoundingClientRect()
    const dock=hint.target.closest('.wb-dock')
    const side=dock?'right':r.top>el.offsetHeight+14?'top':'bottom'
    const x=dock?dock.getBoundingClientRect().right+10:(r.left+r.right-el.offsetWidth)/2
    const y=dock?(r.top+r.bottom-el.offsetHeight)/2:side==='top'?r.top-el.offsetHeight-9:r.bottom+9
    el.dataset.side=side
    const left=clamp(x,6,innerWidth-el.offsetWidth-6)
    el.style.left=left+'px'
    el.style.setProperty('--hint-arrow',clamp((r.left+r.right)/2-left-4,8,el.offsetWidth-16)+'px')
    el.style.top=clamp(y,6,innerHeight-el.offsetHeight-6)+'px'
  },[hint])
  return <div className="wb-tooltip" aria-hidden="true" ref={ref} hidden={!hint}>
    {hint?.label==='小手'?<>移动画布<kbd>H</kbd><kbd>空格 + 拖拽</kbd><kbd>右键拖拽</kbd></>:<>{hint?.label}{hint?.key&&<kbd>{hint.key}</kbd>}</>}
  </div>
}

import {useMemo} from 'react'
import {RecommendIcon,TemplateIcon,ToolIcon} from './BoardIcons'
import {recommendations} from './templates'
import {Thumbnail,type Size} from './render'
import {drawingBox,frameHeading,visibleItems} from './geometry'
import type {Item} from './model'

// Leave the tools and the recommendation list visible at all preview scales.
const insets={left:121,right:324,top:91,bottom:79}
export function useRecommendation(index:number,size:Size){
  const active=recommendations[index]
  const items=useMemo(()=>active?.build(),[active])
  const box=useMemo(()=>items&&drawingBox(visibleItems(items),0),[items])
  const zoom=box&&Math.min(1,(size.w-insets.left-insets.right)/box.w,(size.h-insets.top-insets.bottom)/box.h)
  // A frame's tag hangs above the frame. Centre the content, leaving
  // space for the tag in the fit calculation without centring on its ink.
  const tag=items?.find(n=>n.frameTag)
  const shift=tag&&zoom?-frameHeading(tag)*zoom/2:0
  return {items,zoom,shift}
}

type Props={
  preview:ReturnType<typeof useRecommendation>; selected:number;recommend:boolean;select:(index:number)=>void;hide:()=>void
  open:()=>void;insert:(items:Item[])=>void
}
export function BoardStart({preview,selected,select,recommend,hide,open,insert}:Props){
  const active=recommendations[selected]
  return <>
    {preview.items&&recommend?<div className="wb-start-preview" style={{...insets,translate:'0 '+preview.shift+'px'}} role="img" aria-label={'模板预览 '+active.label}>
      <Thumbnail items={preview.items} pad={0} natural/>
    </div>:<div className="wb-start">
      <span>双击开始画图，或选择</span><button onClick={open}><TemplateIcon/>模板</button>
    </div>}
    {recommend&&<aside className="wb-recommend" aria-label="从模板创建">
      <header>
        <div>从模板创建<button type="button" aria-label="关闭模板推荐" onClick={hide}><ToolIcon name="close" size={16}/></button></div>
        <p>用 ↑↓ 键切换预览模板，点击插入模板</p>
      </header>
      <div className="wb-recommend-list" onPointerLeave={()=>select(-1)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))select(-1)}}>
        {recommendations.map(({label,icon,build},i)=><button key={icon} type="button" aria-label={'插入模板 '+label}
          data-selected={i===selected} onPointerEnter={e=>{if(e.pointerType!=='touch')select(i)}}
          onFocus={()=>select(i)} onClick={()=>insert(preview.items&&selected===i?preview.items:build())}>
          <RecommendIcon name={icon}/><span>{label}</span>
        </button>)}
      </div>
      <footer><button type="button" onClick={open}>更多模板</button></footer>
    </aside>}
  </>
}


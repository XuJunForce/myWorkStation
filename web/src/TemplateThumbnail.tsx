import {memo,type CSSProperties} from 'react'
import type {Extensions} from '@tiptap/core'
import {DocumentPreview} from './DocumentPreview'
import type {WritingTemplate} from './templateCatalog'

export function coverURL(item:WritingTemplate) {
  return item.cover ? new URL(`./templateCovers/${item.cover}.webp`,import.meta.url).href : undefined
}

export const TemplateThumbnail=memo(function TemplateThumbnail({item,extensions}:{
  item:WritingTemplate;extensions:Extensions
}){
  const banner=coverURL(item)
  const frame=item.frame&&{'--drawing-width':item.frame.width+'%','--drawing-offset':item.frame.offset+'%'} as CSSProperties
  return <div className="template-thumbnail" style={frame} data-template={item.categories.includes('我的模板')?'personal':'builtin'} aria-hidden="true">
    {banner&&<img className="template-banner" alt="" src={banner} draggable={false}/>}
    <DocumentPreview item={item} pad={0} paper extensions={extensions}/>
  </div>
})

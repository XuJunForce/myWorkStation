import { Node, mergeAttributes } from '@tiptap/core'
import {ReactNodeViewRenderer} from '@tiptap/react'
import {ColumnGridView,columnRatios,columnTracks,removeEmptyColumn} from './ColumnGrid'
import {calloutColorAttribute} from './calloutStyle'

// Web counterparts of Quiet.md's callout, columns and file blocks.
export const Callout = Node.create({
 name:'callout',group:'block',content:'block+',defining:true,
 addAttributes:()=>({
  calloutBg:calloutColorAttribute('fill','light-orange'),
  calloutBorder:calloutColorAttribute('border','orange'),
  calloutColor:calloutColorAttribute('text',null),
  emoji:{
   default:'💡',
   parseHTML:el=>el.getAttribute('data-emoji')||el.querySelector('.callout-icon')?.textContent||'💡',
   renderHTML:attrs=>({'data-emoji':attrs.emoji||'💡'}),
  },
 }),
 parseHTML:()=>[{tag:'aside[data-type="callout"]',contentElement:'.callout-body'}],
 renderHTML:({node,HTMLAttributes})=>['aside',mergeAttributes(HTMLAttributes,{'data-type':'callout',class:'callout-block'}),['span',{class:'callout-icon',contenteditable:'false',role:'button',tabindex:'0','aria-label':'更换高亮块图标',title:'点击更换图标'},node.attrs.emoji||'💡'],['div',{class:'callout-body'},0]],
})
export const Column = Node.create({
 name:'column',content:'block+',isolating:true,
 addAttributes:()=>({ratio:{
  default:null,
  parseHTML:el=>{const ratio=Number(el.getAttribute('data-column-ratio'));return Number.isFinite(ratio)&&ratio>0?ratio:null},
  renderHTML:({ratio})=>typeof ratio==='number'&&Number.isFinite(ratio)&&ratio>0?{'data-column-ratio':ratio}:{},
 }}),
 parseHTML:()=>[{tag:'div[data-type="column"]'}],
 renderHTML:({HTMLAttributes})=>['div',mergeAttributes(HTMLAttributes,{'data-type':'column',class:'column-block'}),0],
})
export const Columns = Node.create({
 name:'columns',group:'block',content:'column{2,10}',isolating:true,defining:true,
 parseHTML:()=>[{tag:'div[data-type="columns"]'}],
 renderHTML:({node,HTMLAttributes})=>['div',mergeAttributes(HTMLAttributes,{'data-type':'columns',class:'columns-block',style:`grid-template-columns:${columnTracks(columnRatios(node))}`}),0],
 addNodeView(){return ReactNodeViewRenderer(ColumnGridView)},
 addKeyboardShortcuts(){return {Backspace:()=>removeEmptyColumn(this.editor)}},
})
const localAsset = (src:unknown) => typeof src==='string'&&/^\/api\/assets\/[a-f0-9]{32}\.[a-z0-9]+$/.test(src)?src:''
export const Attachment = Node.create({
 name:'attachment',group:'block',atom:true,draggable:true,
 addAttributes:()=>({src:{default:''},name:{default:'附件'},size:{default:0}}),
 parseHTML:()=>[{tag:'div[data-type="attachment"]',getAttrs:element=>({src:localAsset(element.querySelector('a')?.getAttribute('href')?.split('?')[0]),name:element.getAttribute('data-name')||'附件',size:Number(element.getAttribute('data-size'))||0})}],
 renderHTML:({node})=>['div',{'data-type':'attachment',class:'attachment-block','data-name':node.attrs.name,'data-size':node.attrs.size},['a',{'data-attachment':'true',href:localAsset(node.attrs.src)+'?name='+encodeURIComponent(node.attrs.name),download:node.attrs.name,contenteditable:'false'},`↧ ${node.attrs.name}`],['small',{},node.attrs.size?`${(node.attrs.size/1024).toFixed(1)} KB`:'附件']],
})
export const Video = Node.create({
 name:'localVideo',group:'block',atom:true,draggable:true,
 addAttributes:()=>({src:{default:''},name:{default:'视频'}}),
 parseHTML:()=>[{tag:'figure[data-type="video"]',getAttrs:element=>({src:localAsset(element.querySelector('video')?.getAttribute('src')),name:element.querySelector('figcaption')?.textContent||'视频'})}],
 renderHTML:({node})=>['figure',{'data-type':'video',class:'video-block'},['video',{src:localAsset(node.attrs.src),controls:'true',preload:'metadata'}],['figcaption',{},node.attrs.name]],
})

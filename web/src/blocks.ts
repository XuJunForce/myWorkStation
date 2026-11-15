import { Node, mergeAttributes } from '@tiptap/core'

// Web counterparts of Quiet.md's callout, columns and file blocks.
export const Callout = Node.create({
 name:'callout',group:'block',content:'block+',defining:true,
 parseHTML:()=>[{tag:'aside[data-type="callout"]',contentElement:'.callout-body'}],
 renderHTML:({HTMLAttributes})=>['aside',mergeAttributes(HTMLAttributes,{'data-type':'callout',class:'callout-block'}),['span',{class:'callout-icon',contenteditable:'false'},'💡'],['div',{class:'callout-body'},0]],
})
export const Column = Node.create({
 name:'column',content:'block+',isolating:true,
 parseHTML:()=>[{tag:'div[data-type="column"]'}],
 renderHTML:({HTMLAttributes})=>['div',mergeAttributes(HTMLAttributes,{'data-type':'column',class:'column-block'}),0],
})
export const Columns = Node.create({
 name:'columns',group:'block',content:'column{2,5}',isolating:true,defining:true,
 parseHTML:()=>[{tag:'div[data-type="columns"]'}],
 renderHTML:({HTMLAttributes})=>['div',mergeAttributes(HTMLAttributes,{'data-type':'columns',class:'columns-block'}),0],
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

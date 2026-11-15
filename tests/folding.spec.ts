import {test,expect} from '@playwright/test'
import {getSchema} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {SourceNest} from '../web/src/SourceNesting'
import {SourceFolding,sourceCanFold,foldOnlyChange} from '../web/src/SourceFolding'
import {Columns,Column,Callout} from '../web/src/blocks'
import {readSourceBlocks,sourceBlockIndex,sourceVisibility,sourceSelectionIds,sourceVisibleFragment,selectedBlockFragment,moveSourceBlocks,sourceFoldEnd} from '../web/src/blockMovement'
const schema=getSchema([StarterKit,SourceNest,SourceFolding,Columns,Column,Callout]),p=(text:string)=>schema.nodes.paragraph.create(null,schema.text(text)),h=(text:string,level=1,folded=false)=>schema.nodes.heading.create({level,folded},schema.text(text)),doc=(...nodes:any[])=>schema.nodes.doc.create(null,nodes),find=(d:any,text:string)=>sourceBlockIndex(readSourceBlocks(d)).find(x=>x.block.node.textContent===text)!.block.id

test('source heading folds hide lower sections and block selection carries hidden siblings through copy and movement',()=>{
 const before=doc(h('A',1,true),p('秘密甲'),h('B',2,true),p('秘密乙'),h('C'),p('可见')),blocks=readSourceBlocks(before),visible=sourceBlockIndex(blocks,true).map(x=>x.block.node.textContent);expect(visible).toEqual(['A','C','可见']);const a=find(before,'A'),ids=sourceSelectionIds(blocks,a,a);expect(ids).toHaveLength(4);expect(selectedBlockFragment(before,ids).childCount).toBe(4);expect(sourceVisibleFragment(before,ids).childCount).toBe(1);expect(sourceFoldEnd(blocks,a)).toBe(find(before,'C'));const moved=moveSourceBlocks(before,ids,find(before,'可见'),'after')!;expect(moved.doc.textContent).toBe('C可见A秘密甲B秘密乙');expect(sourceBlockIndex(readSourceBlocks(moved.doc),true).map(x=>x.block.node.textContent)).toEqual(['C','可见','A'])
})
test('source paragraph and list folds hide children only and callout descendants cannot fold',()=>{
 const nested=schema.nodes.sourceNest.create(null,[schema.nodes.paragraph.create({folded:true},schema.text('父')),p('子')]),li=schema.nodes.listItem.create({folded:true},[p('列表父'),schema.nodes.bulletList.create(null,schema.nodes.listItem.create(null,p('列表子')))]),callout=schema.nodes.callout.create(null,[h('高亮内标题',1,true),p('高亮内正文')]),before=doc(nested,p('同级'),schema.nodes.bulletList.create(null,li),callout),blocks=readSourceBlocks(before),shown=sourceBlockIndex(blocks,true).map(x=>x.block.node.textContent);expect(shown).toContain('同级');expect(shown).not.toContain('子');expect(shown).not.toContain('列表子');expect(shown).toContain('高亮内正文');const entry=sourceBlockIndex(blocks).find(x=>x.block.node.textContent==='高亮内标题')!;expect(sourceCanFold(entry.block,entry.chain)).toBe(false);expect(sourceVisibility(blocks).hiddenBy.get(find(before,'子'))).toEqual([find(before,'父')])
})
test('read-only fold allowance rejects text and unrelated attribute mutations',()=>{
 const before=doc(h('A')),folded=doc(h('A',1,true));expect(foldOnlyChange(before,folded)).toBe(true);expect(foldOnlyChange(before,doc(h('B')))).toBe(false);expect(foldOnlyChange(before,doc(h('A',2)))).toBe(false);expect(foldOnlyChange(before,doc(h('A'),p('新增')))).toBe(false)
})
import {nestSourceBlocks} from '../web/src/blockMovement'
test('source folded section indentation moves all hidden siblings and outdent keeps the following tail below the group',()=>{
 const before=doc(p('父'),h('章',1,true),p('隐藏'),h('下一章')),blocks=readSourceBlocks(before),ids=sourceSelectionIds(blocks,find(before,'章'),find(before,'章')),nested=nestSourceBlocks(before,ids)!;expect(nested.doc.firstChild!.type.name).toBe('sourceNest');expect(nested.doc.firstChild!.childCount).toBe(3);const reverse=nestSourceBlocks(nested.doc,nested.moved,true)!;expect(reverse.doc.toJSON()).toEqual(before.toJSON());const li=schema.nodes.listItem.create(null,p('列表尾')),end=doc(h('章',1,true),schema.nodes.bulletList.create(null,li));expect(sourceFoldEnd(readSourceBlocks(end),0)).toBe(end.content.size)
})

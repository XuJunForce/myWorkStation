import {test,expect} from '@playwright/test'
import {getSchema} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {SourceNest} from '../web/src/SourceNesting'
import {Columns,Column,Callout} from '../web/src/blocks'
import {SourceTables} from '../web/src/SourceTable'
import {moveSourceBlocks,readSourceBlocks,sourceBlockIndex,selectedBlockFragment} from '../web/src/blockMovement'
const schema=getSchema([StarterKit,SourceNest,Columns,Column,Callout,SourceTables]),p=(text:string)=>schema.nodes.paragraph.create(null,schema.text(text)),doc=(...nodes:any[])=>schema.nodes.doc.create(null,nodes),nest=(text:string,...children:any[])=>schema.nodes.sourceNest.create(null,[p(text),...children])
const find=(d:any,text:string)=>sourceBlockIndex(readSourceBlocks(d)).find(x=>x.block.node.textContent===text)!.block.id
test('source block moves keep subtree and group order and reject self descendants and adjacent no-ops',()=>{
 const before=doc(nest('父',p('子')),p('乙'),p('丙'));const a=find(before,'父'),b=find(before,'乙'),c=find(before,'丙'),child=find(before,'子');expect(moveSourceBlocks(before,[a],child,'after')).toBeNull();expect(moveSourceBlocks(before,[a],b,'before')).toBeNull();const after=moveSourceBlocks(before,[b,a],c,'after')!;expect(after.doc.textContent).toBe('丙父子乙');expect(after.moved).toHaveLength(2);expect(before.textContent).toBe('父子乙丙');expect(selectedBlockFragment(before,[a,child]).childCount).toBe(1);expect(selectedBlockFragment(before,[a,child]).firstChild!.type.name).toBe('sourceNest')
})
test('source move can nest into text, lift a last child and normalize an emptied text wrapper',()=>{
 const before=doc(p('甲'),p('乙'));const into=moveSourceBlocks(before,[find(before,'乙')],find(before,'甲'),'child')!;expect(into.doc.firstChild!.type.name).toBe('sourceNest');const out=moveSourceBlocks(into.doc,[find(into.doc,'乙')],find(into.doc,'甲'),'after')!;expect(out.doc.toJSON()).toEqual(before.toJSON())
})
test('source list item movement crosses list wrappers without losing item attributes or other siblings',()=>{
 const li=(text:string)=>schema.nodes.listItem.create(null,p(text)),before=doc(schema.nodes.bulletList.create(null,[li('甲'),li('乙'),li('丙')]),p('外面'));const after=moveSourceBlocks(before,[find(before,'乙')],find(before,'外面'),'after')!;expect(after.doc.textContent).toBe('甲丙外面乙');expect(after.doc.lastChild!.type.name).toBe('bulletList');expect(after.doc.lastChild!.firstChild!.textContent).toBe('乙');const nested=moveSourceBlocks(after.doc,[find(after.doc,'外面')],find(after.doc,'甲'),'child')!;expect(nested.doc.firstChild!.firstChild!.lastChild!.textContent).toBe('外面')
})
test('source container move refuses tables in quotes and callouts and preserves columns and cell contents',()=>{
 const cell=schema.nodes.tableCell.create(null,p('单元格')),table=schema.nodes.table.create(null,schema.nodes.tableRow.create(null,cell)),quote=schema.nodes.blockquote.create(null,p('引用')),cols=schema.nodes.columns.create(null,[schema.nodes.column.create(null,p('左')),schema.nodes.column.create(null,p('右'))]),before=doc(table,quote,cols,p('末尾'),schema.nodes.callout.create(null,p('高亮'))),index=sourceBlockIndex(readSourceBlocks(before)),t=index.find(x=>x.block.kind==='table')!.block.id,q=index.find(x=>x.block.kind==='blockquote')!.block.id
 expect(moveSourceBlocks(before,[t],q,'child')).toBeNull();expect(moveSourceBlocks(before,[t],index.find(x=>x.block.kind==='callout')!.block.id,'child')).toBeNull();const col=index.find(x=>x.block.kind==='column')!.block.id,into=moveSourceBlocks(before,[find(before,'末尾')],col,'child')!;expect(into.doc.child(2).firstChild!.textContent).toBe('末尾左');expect(into.doc.firstChild!.eq(table)).toBe(true);expect(moveSourceBlocks(before,[index.find(x=>x.block.kind==='columns')!.block.id],q,'child')).toBeNull()
})
import {EditorState,Selection} from '@tiptap/pm/state'
import {BlockSelection} from '../web/src/BlockSelection'
import {findSourceBlockDrop} from '../web/src/blockDrop'
test('source multi-block selection copies only chosen children, normalizes deletion, replaces content and keeps a bookmark',()=>{
 const before=doc(nest('父',p('甲'),p('乙')),p('丙')),selection=new BlockSelection(before,find(before,'甲'),find(before,'丙'));expect(selection.content().content.textBetween(0,selection.content().content.size,' ')).toBe('甲 乙 丙');expect(Selection.fromJSON(before,selection.toJSON())).toBeInstanceOf(BlockSelection);expect(selection.getBookmark().resolve(before).eq(selection)).toBe(true);const state=EditorState.create({schema,doc:before,selection}),deleted=state.tr;selection.replace(deleted);expect(deleted.doc.textContent).toBe('父');expect(deleted.doc.firstChild!.type.name).toBe('paragraph');const replace=state.tr;selection.replaceWith(replace,schema.text('替换'));expect(replace.doc.textContent).toBe('父替换');expect(replace.doc.firstChild!.type.name).toBe('sourceNest')
})
test('source drop walk follows nested rows and horizontal outdent hints and rejects outside points',()=>{
 const before=doc(p('拖动'),nest('父',p('子')),p('末尾')),blocks=readSourceBlocks(before),drag=find(before,'拖动'),parent=find(before,'父'),child=find(before,'子'),last=find(before,'末尾'),r=(left:number,top:number,right=200,bottom=top+20)=>({left,top,right,bottom}),bounds=new Map([[drag,r(0,0)],[parent,r(0,30)],[child,r(25,50)],[last,r(0,80)]]),viewport=r(-100,-100,500,500)
 expect(findSourceBlockDrop(blocks,bounds,[drag],100,45,viewport)).toMatchObject({target:parent,place:'child',hints:1});expect(findSourceBlockDrop(blocks,bounds,[drag],30,68,viewport)).toMatchObject({target:child,place:'after',hints:1});expect(findSourceBlockDrop(blocks,bounds,[drag],10,68,viewport)).toMatchObject({target:parent,place:'after',hints:0});expect(findSourceBlockDrop(blocks,bounds,[parent],40,60,viewport)).toBeNull();expect(findSourceBlockDrop(blocks,bounds,[drag],600,60,viewport)).toBeNull()
})

test('source block drag rejects a destination deeper than sixteen ancestors',()=>{let nested=p('底');for(let i=0;i<16;i++)nested=nest('层'+i,nested);const before=doc(nested,p('移动'));expect(moveSourceBlocks(before,[find(before,'移动')],find(before,'底'),'child')).toBeNull();expect(before.lastChild!.textContent).toBe('移动')})

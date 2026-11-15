import {test,expect} from '@playwright/test'
import {getSchema} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import {SourceNest} from '../web/src/SourceNesting'
import {SourceFolding} from '../web/src/SourceFolding'
import {Callout,Columns,Column} from '../web/src/blocks'
import {readSourceBlocks,sourceBlockIndex} from '../web/src/blockMovement'
import {turnSourceBlocks,unwrapSourceBlocks,conversionActive} from '../web/src/blockConversion'
const schema=getSchema([StarterKit,SourceNest,SourceFolding,TaskList,TaskItem,Callout,Columns,Column]),p=(text:string,attrs={})=>schema.nodes.paragraph.create(attrs,schema.text(text)),doc=(...nodes:any[])=>schema.nodes.doc.create(null,nodes),id=(d:any,text:string)=>sourceBlockIndex(readSourceBlocks(d)).find(x=>x.block.node.textContent===text)!.block.id

test('source conversion preserves head formatting and child trees, while code strips marks and releases children after itself',()=>{
 const head=schema.nodes.heading.create({level:2,folded:true,blockUid:'stable',blockAlign:'center'},schema.text('Head',[schema.marks.bold.create()])),before=doc(schema.nodes.sourceNest.create(null,[head,p('Child')]),p('Tail')),list=turnSourceBlocks(before,[0],'taskList')!;expect(list).not.toBeNull();expect(list.doc.firstChild!.type.name).toBe('taskList');const item=list.doc.firstChild!.firstChild!;expect(item.attrs.folded).toBe(false);expect(item.attrs.blockUid).toBe('stable');expect(item.firstChild!.firstChild!.marks[0].type.name).toBe('bold');expect(item.lastChild!.textContent).toBe('Child');const code=turnSourceBlocks(list.doc,[id(list.doc,'Head')],'codeBlock')!;expect(code.doc.childCount).toBe(3);expect(code.doc.firstChild!.type.name).toBe('codeBlock');expect(code.doc.firstChild!.firstChild!.marks).toEqual([]);expect(code.doc.child(1).textContent).toBe('Child');expect(code.doc.child(2).textContent).toBe('Tail')
})
test('source quote and callout wrapping groups adjacent siblings, preserves gaps and skips already quoted content',()=>{
 const before=doc(p('A'),p('B'),p('Gap'),p('C')),wrapped=turnSourceBlocks(before,[id(before,'A'),id(before,'B'),id(before,'C')],'blockquote')!;expect(wrapped.doc.childCount).toBe(3);expect(wrapped.doc.child(0).childCount).toBe(2);expect(wrapped.doc.child(2).type.name).toBe('blockquote');expect(turnSourceBlocks(wrapped.doc,[id(wrapped.doc,'A')],'blockquote')).toBeNull();expect(turnSourceBlocks(wrapped.doc,[0],'blockquote')).toBeNull();expect(turnSourceBlocks(wrapped.doc,[0],'h1')).toBeNull()
})
test('source callout conversion applies to every direct child and adjacent list items remain in one list wrapper',()=>{
 const before=doc(schema.nodes.callout.create(null,[p('A'),p('B')])),children=sourceBlockIndex(readSourceBlocks(before)).filter(x=>x.parent?.kind==='callout').map(x=>x.block.id),converted=turnSourceBlocks(before,children,'h2')!;expect(converted.doc.firstChild!.childCount).toBe(2);expect(converted.doc.firstChild!.child(0).attrs.level).toBe(2);expect(converted.doc.firstChild!.child(1).attrs.level).toBe(2);expect(conversionActive(converted.doc,0,'h2')).toBe(true);const list=turnSourceBlocks(before,children,'bulletList')!;expect(list.doc.firstChild!.childCount).toBe(1);expect(list.doc.firstChild!.firstChild!.childCount).toBe(2);const active=sourceBlockIndex(readSourceBlocks(list.doc)).filter(x=>x.parent?.kind==='callout').map(x=>x.block.id),unwrapped=unwrapSourceBlocks(list.doc,active)!;expect(unwrapped.doc.firstChild!.type.name).toBe('bulletList');expect(unwrapped.doc.firstChild!.childCount).toBe(2)
})
test('source lifting a middle child splits its container and preserves both sides and nested content',()=>{
 const nested=schema.nodes.sourceNest.create(null,[p('B'),p('Nested')]),before=doc(schema.nodes.callout.create(null,[p('A'),nested,p('C')])),result=unwrapSourceBlocks(before,[id(before,'B')])!;expect(result.doc.childCount).toBe(3);expect(result.doc.child(0).type.name).toBe('callout');expect(result.doc.child(0).textContent).toBe('A');expect(result.doc.child(1).type.name).toBe('sourceNest');expect(result.doc.child(1).textContent).toBe('BNested');expect(result.doc.child(2).textContent).toBe('C')
})
test('source heading rank changes retain a fold, while crossing the heading kind resets it and code preserves line breaks',()=>{
 const before=doc(schema.nodes.heading.create({level:1,folded:true},schema.text('A'))),rank=turnSourceBlocks(before,[0],'h3')!;expect(rank.doc.firstChild!.attrs.folded).toBe(true);expect(turnSourceBlocks(rank.doc,[0],'paragraph')!.doc.firstChild!.attrs.folded).toBe(false);const breaks=doc(schema.nodes.paragraph.create(null,[schema.text('A'),schema.nodes.hardBreak.create(),schema.text('B')]));expect(turnSourceBlocks(breaks,[0],'codeBlock')!.doc.textContent).toBe('A\nB')
})

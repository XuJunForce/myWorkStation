import {test,expect} from '@playwright/test'
import {getSchema} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {EditorState,TextSelection} from '@tiptap/pm/state'
import {SourceTables} from '../web/src/SourceTable'
import {Callout,Column,Columns} from '../web/src/blocks'
import {SourceNest} from '../web/src/SourceNesting'
import {SourceFolding} from '../web/src/SourceFolding'
import {BlockSelection,CellContentSelection,sourceSelectAll} from '../web/src/BlockSelection'
const schema=getSchema([StarterKit,SourceTables,Callout,Column,Columns,SourceNest,SourceFolding]),p=(text='')=>schema.nodes.paragraph.create(null,text?schema.text(text):null),doc=(...nodes:any[])=>schema.nodes.doc.create(null,nodes)
const at=(d:any,text:string)=>{let found=0;d.descendants((n:any,pos:number)=>{if(n.isTextblock&&n.textContent===text)found=pos+1});return found}
const next=(s:EditorState)=>s.apply(s.tr.setSelection(sourceSelectAll(s)))
test('source select all first selects block text, then document blocks without changing content or selecting the title',()=>{
 const d=doc(p('First'),p('Second'),p()),s=EditorState.create({doc:d,selection:TextSelection.create(d,2)}),one=next(s),all=next(one)
 expect(one.selection).toBeInstanceOf(TextSelection);expect(one.selection.content().content.textBetween(0,one.selection.content().content.size)).toBe('First')
 expect(all.selection).toBeInstanceOf(BlockSelection);expect((all.selection as BlockSelection).ids).toHaveLength(3);expect(next(all).selection.eq(all.selection)).toBe(true);expect(all.doc.eq(d)).toBe(true)
 expect(sourceSelectAll(EditorState.create({doc:d,selection:TextSelection.create(d,d.content.size-1)}))).toBeInstanceOf(BlockSelection)
 const removed=all.apply(all.tr.deleteSelection());expect(removed.doc.childCount).toBe(1);expect(removed.doc.textContent).toBe('')
})
test('source select all escalates from text to enclosing callout then root, skipping quote and column wrappers',()=>{
 const callout=schema.nodes.callout.create(null,[p('Inside')]),d=doc(p('Outside'),callout),one=next(EditorState.create({doc:d,selection:TextSelection.create(d,at(d,'Inside'))})),two=next(one),three=next(two)
 expect((two.selection as BlockSelection).ids).toEqual([d.firstChild!.nodeSize]);expect((three.selection as BlockSelection).ids).toHaveLength(2)
 const columns=schema.nodes.columns.create(null,[schema.nodes.column.create(null,[p('Column')]),schema.nodes.column.create(null,[p('Other')])]),q=doc(schema.nodes.blockquote.create(null,[columns]),p('Tail')),start=EditorState.create({doc:q,selection:TextSelection.create(q,at(q,'Column'))})
 expect((next(next(start)).selection as BlockSelection).ids).toEqual([0,q.firstChild!.nodeSize])
})
test('source select all in a multi-block cell selects cell contents, table, enclosing callout and document in turn',()=>{
 const cell=schema.nodes.tableCell.create(null,[p('A'),p('B')]),table=schema.nodes.table.create(null,[schema.nodes.tableRow.create(null,[cell,schema.nodes.tableCell.create(null,p('C'))])]),d=doc(schema.nodes.callout.create(null,[table]),p('Tail'))
 let s=EditorState.create({doc:d,selection:TextSelection.create(d,at(d,'A'))});s=next(s);s=next(s);expect(s.selection).toBeInstanceOf(CellContentSelection);expect(s.selection.content().content.childCount).toBe(2)
 const deleted=s.apply(s.tr.deleteSelection());deleted.doc.check();expect(deleted.doc.textContent).toBe('CTail');expect(deleted.doc.firstChild!.firstChild!.firstChild!.childCount).toBe(2)
 s=next(s);expect((s.selection as BlockSelection).ids).toEqual([1]);s=next(s);expect((s.selection as BlockSelection).ids).toEqual([0]);s=next(s);expect((s.selection as BlockSelection).ids).toEqual([0,d.firstChild!.nodeSize])
})
test('source document selection includes the hidden tail of a folded heading',()=>{
 const h=schema.nodes.heading.create({level:1,folded:true},schema.text('Folded')),d=doc(p('Start'),h,p('Hidden')),all=next(next(EditorState.create({doc:d,selection:TextSelection.create(d,1)})))
 expect((all.selection as BlockSelection).ids).toHaveLength(3);expect(all.selection.content().content.textBetween(0,all.selection.content().size,'\n')).toContain('Hidden')
})

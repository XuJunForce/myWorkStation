import {test,expect} from '@playwright/test'
import {getSchema} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {SourceTables} from '../web/src/SourceTable'
import {reorderTableLines,tableBoundaryOpen} from '../web/src/tableMovement'
import {TableMap} from '@tiptap/pm/tables'
const schema=getSchema([StarterKit,SourceTables]),p=(text:string)=>schema.nodes.paragraph.create(null,schema.text(text)),cell=(text:string,attrs={},header=false)=>schema.nodes[header?'tableHeader':'tableCell'].create(attrs,p(text)),row=(...cells:ReturnType<typeof cell>[])=>schema.nodes.tableRow.create(null,cells),table=(...rows:ReturnType<typeof row>[])=>schema.nodes.table.create(null,rows)
test('source strip reorder keeps the grid, content, header semantics and selected group range',()=>{
 const original=table(row(cell('A',{},true),cell('B',{},true),cell('C',{},true)),row(cell('D'),cell('E'),cell('F')),row(cell('G'),cell('H'),cell('I')))
 const moved=reorderTableLines(original,false,0,1,3)!;expect(moved.from).toBe(1);expect(moved.to).toBe(2);expect(moved.node.textContent).toBe('GHIABCDEF');expect(moved.node.child(0).firstChild!.type.name).toBe('tableHeader');expect(moved.node.child(1).firstChild!.type.name).toBe('tableCell');expect(TableMap.get(moved.node).problems).toBeNull();expect(original.textContent).toBe('ABCDEFGHI')
 const cols=reorderTableLines(original,true,0,1,3)!;expect(cols.node.textContent).toBe('CABFDEIGH');expect(cols.node.firstChild!.childCount).toBe(3);expect(reorderTableLines(original,false,0,1,2)).toBeNull()
})
test('source strip reorder refuses boundaries through merged cells and preserves spans and per-column widths',()=>{
 const original=table(row(cell('wide',{colspan:2,colwidth:[120,80],bg:'light-blue'}),cell('C',{colwidth:[100]})),row(cell('D',{colwidth:[120]}),cell('E',{colwidth:[80]}),cell('F',{colwidth:[100]})))
 expect(tableBoundaryOpen(original,true,1)).toBe(false);expect(reorderTableLines(original,true,0,0,3)).toBeNull();expect(reorderTableLines(original,true,2,2,1)).toBeNull();const moved=reorderTableLines(original,true,0,1,3)!;expect(moved.node.firstChild!.child(1).attrs).toMatchObject({colspan:2,colwidth:[120,80],bg:'light-blue'});expect(moved.node.textContent).toBe('CwideFDE');expect(TableMap.get(moved.node).problems).toBeNull()
 const tall=table(row(cell('tall',{rowspan:2}),cell('B')),row(cell('D')),row(cell('E'),cell('F')));expect(tableBoundaryOpen(tall,false,1)).toBe(false);const end=reorderTableLines(tall,false,0,1,3)!;expect(end.node.child(1).firstChild!.attrs.rowspan).toBe(2);expect(end.node.textContent).toBe('EFtallBD');expect(TableMap.get(end.node).problems).toBeNull()
})

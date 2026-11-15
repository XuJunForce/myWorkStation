import {test,expect} from '@playwright/test'
import {getSchema} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {SourceNest,indentBlockChange,outdentBlockChange} from '../web/src/SourceNesting'
const schema=getSchema([StarterKit,SourceNest]),p=(text:string)=>schema.nodes.paragraph.create(null,schema.text(text)),doc=(...content:any[])=>schema.nodes.doc.create(null,content)
function apply(before:any,change:any){expect(change).not.toBeNull();return before.replace(change.from,change.to,new Slice(Fragment.fromArray(change.nodes),0,0))}
// Use schema replacement validation directly; no DOM or component mirror is needed.
import {Slice,Fragment} from '@tiptap/pm/model'

test('source indent nests under preceding text and outdent adopts following siblings when the lifted block can parent',()=>{
 let d=doc(p('父块'),p('子块'),p('后续块'));const change=indentBlockChange(d, d.child(0).nodeSize)!;d=apply(d,change);expect(d.firstChild.type.name).toBe('sourceNest');expect(d.firstChild.child(1).textContent).toBe('子块');expect(d.childCount).toBe(2)
 const first=d.firstChild;d=apply(d,indentBlockChange(d,first.nodeSize));const nested=d.firstChild;expect(nested.childCount).toBe(3);const lift=outdentBlockChange(d,1+nested.firstChild.nodeSize)!;d=apply(d,lift);expect(d.childCount).toBe(2);expect(d.firstChild.textContent).toBe('父块');expect(d.child(1).type.name).toBe('sourceNest');expect(d.child(1).child(0).textContent).toBe('子块');expect(d.child(1).child(1).textContent).toBe('后续块')
})
test('source nesting rejects the first block, non-nestable predecessors and excessive depth',()=>{
 expect(indentBlockChange(doc(p('首块')),0)).toBeNull();const code=schema.nodes.codeBlock.create(null,schema.text('代码'));expect(indentBlockChange(doc(code,p('后块')),code.nodeSize)).toBeNull();let nested=schema.nodes.sourceNest.create(null,[p('父'),p('前块'),p('末块')]);for(let i=0;i<15;i++)nested=schema.nodes.sourceNest.create(null,[p('父'),nested]);const d=doc(nested);let at=0,n=d.firstChild;while(n.type.name==='sourceNest'){const index=n.childCount-1;at+=1+Array.from({length:index},(_,i)=>n.child(i).nodeSize).reduce((a,b)=>a+b,0);n=n.child(index)}expect(indentBlockChange(d,at)).toBeNull();expect(outdentBlockChange(doc(p('根块')),0)).toBeNull()
})

test('source lifting a code block keeps following siblings beside it and removes the empty parent wrapper',()=>{
 const code=schema.nodes.codeBlock.create(null,schema.text('代码')),before=doc(schema.nodes.sourceNest.create(null,[p('父块'),code,p('后续块')])),change=outdentBlockChange(before,1+before.firstChild!.firstChild!.nodeSize)!;const after=apply(before,change);expect(after.childCount).toBe(3);expect(after.child(0).type.name).toBe('paragraph');expect(after.child(1).type.name).toBe('codeBlock');expect(after.child(2).textContent).toBe('后续块')
})
test('source text and code after a list can nest under its last item and lift back beside the list',()=>{
 const code=schema.nodes.codeBlock.create(null,schema.text('代码')),list=schema.nodes.bulletList.create(null,[schema.nodes.listItem.create(null,p('列表甲')),schema.nodes.listItem.create(null,p('列表乙'))]),before=doc(list,code,p('最后'));const change=indentBlockChange(before,list.nodeSize)!;const nested=apply(before,change);expect(nested.firstChild!.lastChild!.lastChild!.type.name).toBe('codeBlock');expect(nested.childCount).toBe(2);const lifted=apply(nested,outdentBlockChange(nested,change.selected));expect(lifted.toJSON()).toEqual(before.toJSON())
})

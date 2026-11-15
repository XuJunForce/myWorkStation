import {test,expect} from '@playwright/test'
import {getSchema,Node} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {Slice,Fragment} from '@tiptap/pm/model'
import {containsEquation,equationPlainText,readEquationClipboard} from '../web/src/EquationClipboard'
const equation=Node.create({name:'equation',group:'inline',inline:true,atom:true,addAttributes(){return {latex:{default:'',validate:'string'}}}}),schema=getSchema([StarterKit,equation]),eq=(latex:string)=>schema.nodes.equation.create({latex}),p=(...nodes:any[])=>schema.nodes.paragraph.create(null,nodes)
test('source equation rich clipboard keeps node attributes and marks while ordinary copy emits plain LaTeX',()=>{
 const fragment=Fragment.fromArray([p(schema.text('Before ',[schema.marks.bold.create()]),eq('x^2'),schema.text(' After')),p(eq('a\nb'))]),slice=new Slice(fragment,1,1),read=readEquationClipboard(schema,JSON.stringify({version:1,slice:slice.toJSON()}))!;expect(read.toJSON()).toEqual(slice.toJSON());expect(containsEquation(fragment)).toBe(true);expect(equationPlainText(fragment)).toBe('Before x^2 After\na\nb')
})
test('source equation rich clipboard rejects invalid versions, node attributes and impossible slice depth',()=>{
 const slice=new Slice(Fragment.from(p(eq('x'))),1,1).toJSON();expect(readEquationClipboard(schema,JSON.stringify({version:2,slice}))).toBeNull();expect(readEquationClipboard(schema,'{')).toBeNull();expect(readEquationClipboard(schema,JSON.stringify({version:1,slice:{...slice,openStart:99}}))).toBeNull();expect(readEquationClipboard(schema,JSON.stringify({version:1,slice:{content:[{type:'paragraph',content:[{type:'equation',attrs:{latex:{bad:true}}}]}]}}))).toBeNull();expect(readEquationClipboard(schema,JSON.stringify({version:1,slice:{content:[{type:'paragraph',content:[{type:'text',text:'plain'}]}]}}))).toBeNull()
})

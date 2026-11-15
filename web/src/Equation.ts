import {Node,mergeAttributes} from '@tiptap/core'
import type {Editor} from '@tiptap/core'
import {equationHTML,isBlockEquation} from './equationMath'
import 'katex/dist/katex.min.css'
import './equation.css'
export const equationEvent='mws-equation-open',equationSession='source-equation-session'
export function openEquation(editor:Editor,pos:number){editor.view.dom.dispatchEvent(new CustomEvent(equationEvent,{detail:{pos}}))}
function draw(dom:HTMLElement,source:string){const html=equationHTML(source),selected=dom.classList.contains('selected-equation');dom.removeAttribute('data-invalid');dom.className='source-equation'+(isBlockEquation(source)?' display-equation':'')+(html?'':' equation-placeholder')+(selected?' selected-equation':'');dom.dataset.type='equation';dom.dataset.latex=source;dom.setAttribute('aria-label',source?'公式 '+source:'添加 LaTeX 公式');if(html)dom.innerHTML=html;else{dom.textContent=source.trim()?'无效公式':'添加 LaTeX 公式';if(source.trim()){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','14');svg.setAttribute('height','14');svg.setAttribute('aria-hidden','true');svg.innerHTML='<path d="M10.3 3.7 1.8 18.4a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/>';dom.prepend(svg)}dom.dataset.invalid=String(!!source.trim())}}
export const Equation=Node.create({name:'equation',group:'inline',inline:true,atom:true,selectable:true,
 addAttributes(){return {latex:{default:'',validate:'string',parseHTML:el=>el.getAttribute('data-latex')??el.textContent??'',rendered:false}}},
 parseHTML(){return [{tag:'span[data-type="equation"]'}]},
 renderHTML({node,HTMLAttributes}){const dom=document.createElement('span');for(const [key,value] of Object.entries(mergeAttributes(HTMLAttributes)))dom.setAttribute(key,String(value));draw(dom,node.attrs.latex);return dom},
 renderText({node}){return node.attrs.latex},
 addNodeView(){return ({node,editor,getPos})=>{const dom=document.createElement('span');dom.contentEditable='false';dom.setAttribute('role','math');draw(dom,node.attrs.latex);dom.addEventListener('mousedown',event=>{if(!editor.isEditable||event.button!==0)return;const pos=getPos();if(typeof pos==='number'){event.preventDefault();event.stopPropagation();openEquation(editor,pos)}});return {dom,update(next){if(next.type!==node.type)return false;node=next;draw(dom,node.attrs.latex);return true},selectNode(){dom.classList.add('selected-equation')},deselectNode(){dom.classList.remove('selected-equation')},stopEvent(event){return event.type==='mousedown'},ignoreMutation(){return true}}}},
})

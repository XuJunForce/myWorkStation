import {TableView} from '@tiptap/extension-table'
import type {Node as PMNode} from '@tiptap/pm/model'
import type {EditorView} from '@tiptap/pm/view'
// Quiet.md table.rs::Sticky: 26px from the document viewport, bounded by table bottom.
export class StickyTableView extends TableView{
 private pane:HTMLElement|null=null
 private frame=0
 private mask:HTMLDivElement
 private observer:ResizeObserver
 private schedule=()=>{if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.measure()})}
 constructor(node:PMNode,min:number,view?:EditorView,attrs:Record<string,unknown>={}){super(node,min,view,attrs);this.mask=this.dom.appendChild(document.createElement('div'));this.mask.className='table-header-mask';this.mask.contentEditable='false';this.mask.setAttribute('aria-hidden','true');this.mask.hidden=true;this.observer=new ResizeObserver(this.schedule);this.observer.observe(this.table);if(view)this.observer.observe(view.dom);window.addEventListener('scroll',this.schedule,true);window.addEventListener('resize',this.schedule);this.schedule()}
 update(node:PMNode){const ok=super.update(node);if(ok)this.schedule();return ok}
 private measure(){if(!this.dom.isConnected)return;const pane=this.dom.closest<HTMLElement>('.document-scroll');if(pane!==this.pane){if(this.pane)this.observer.unobserve(this.pane);if(pane)this.observer.observe(pane);this.pane=pane}const row=this.node.firstChild,eligible=!!pane&&!!row&&row.childCount>0&&Array.from({length:row.childCount},(_,i)=>row.child(i)).every(cell=>cell.type.name==='tableHeader'&&(cell.attrs.rowspan||1)<=1);let shift=0
  if(eligible){const grid=this.table.getBoundingClientRect(),first=this.table.rows[0];if(first){const rowRect=first.getBoundingClientRect();shift=Math.max(0,Math.min(pane!.getBoundingClientRect().top+26-rowRect.top,grid.bottom-rowRect.bottom));const pinned=rowRect.top+shift,top=Math.max(pinned-26.5,rowRect.top-10.5),bounds=pane!.getBoundingClientRect();this.mask.hidden=shift<=0||pinned+rowRect.height<=bounds.top||pinned>=bounds.bottom;if(!this.mask.hidden)Object.assign(this.mask.style,{left:Math.max(bounds.left,grid.left-16)+'px',top:Math.max(bounds.top,top)+'px',width:Math.max(0,Math.min(grid.right,bounds.right)-Math.max(bounds.left,grid.left-16))+'px',height:Math.max(0,pinned-Math.max(bounds.top,top))+'px'})}}
  if(!eligible)this.mask.hidden=true;const value=shift.toFixed(3),changed=this.table.dataset.headerShift!==value||this.table.dataset.stickyHeader!==String(eligible);this.table.dataset.stickyHeader=String(eligible);this.table.dataset.headerShift=value;this.table.style.setProperty('--table-header-shift',value+'px');if(changed)this.dom.dispatchEvent(new CustomEvent('mws-table-sticky',{bubbles:true}))
 }
 destroy(){cancelAnimationFrame(this.frame);this.observer.disconnect();window.removeEventListener('scroll',this.schedule,true);window.removeEventListener('resize',this.schedule)}
}

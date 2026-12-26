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
 private measure(){
  if(!this.dom.isConnected)return
  const width=this.table.style.width||this.table.style.minWidth
  const widthChanged=this.dom.style.getPropertyValue('--table-content-width')!==width
  if(widthChanged)this.dom.style.setProperty('--table-content-width',width)
  const pane=this.dom.closest<HTMLElement>('.document-scroll')
  if(pane!==this.pane){
   if(this.pane)this.observer.unobserve(this.pane)
   if(pane)this.observer.observe(pane)
   this.pane=pane
  }
  const header=this.node.firstChild,first=this.table.rows[0]
  const eligible=!!pane&&!!first&&!!header?.childCount&&header.children.every(cell=>cell.type.name==='tableHeader'&&cell.attrs.rowspan<=1)
  let shift=0
  this.mask.hidden=true
  if(eligible){
   const grid=this.table.getBoundingClientRect(),row=first.getBoundingClientRect()
   const viewport=pane.getBoundingClientRect(),scrollport=this.dom.getBoundingClientRect()
   shift=Math.max(0,Math.min(viewport.top+26-row.top,grid.bottom-row.bottom))
   const pinned=row.top+shift,top=Math.max(viewport.top,pinned-26.5,row.top-10.5)
   const left=Math.max(viewport.left,scrollport.left-6,grid.left-16)
   const right=Math.min(viewport.right,scrollport.right,grid.right)
   if(shift>0&&pinned+row.height>viewport.top&&pinned<viewport.bottom&&right>left){
    this.mask.hidden=false
    Object.assign(this.mask.style,{left:`${left}px`,top:`${top}px`,width:`${right-left}px`,height:`${Math.max(0,pinned-top)}px`})
   }
  }
  const value=shift.toFixed(3)
  const changed=this.table.dataset.headerShift!==value||this.table.dataset.stickyHeader!==String(eligible)
  this.table.dataset.stickyHeader=String(eligible)
  this.table.dataset.headerShift=value
  this.table.style.setProperty('--table-header-shift',`${value}px`)
  if(changed||widthChanged)this.dom.dispatchEvent(new CustomEvent('mws-table-sticky',{bubbles:true}))
 }
 destroy(){cancelAnimationFrame(this.frame);this.observer.disconnect();window.removeEventListener('scroll',this.schedule,true);window.removeEventListener('resize',this.schedule)}
}

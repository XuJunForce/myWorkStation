import Image from '@tiptap/extension-image'

// Keep the native img as the node DOM so block selection, drag and printing retain their semantics.
// Resize previews change only DOM styles; the final dimensions enter history in one transaction.
export const SourceImage=Image.extend({
 addNodeView(){return ({node,HTMLAttributes})=>{
  let current=node
  const dom=document.createElement('img')
  const render=()=>{
   for(const key of ['src','alt','title','width','height']){
    const value=current.attrs[key]
    if(value===null||value===undefined)dom.removeAttribute(key);else dom.setAttribute(key,String(value))
   }
   for(const [key,value] of Object.entries(HTMLAttributes))if(!['src','alt','title','width','height','style'].includes(key)&&value!=null)dom.setAttribute(key,String(value))
   dom.style.removeProperty('width');dom.style.removeProperty('height')
  }
  render()
  return {dom,update(next){if(next.type!==current.type)return false;current=next;render();return true},ignoreMutation:mutation=>mutation.type==='attributes'&&mutation.target===dom}
 }},
})

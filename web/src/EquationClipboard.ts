import {Extension} from '@tiptap/core'
import {DOMParser as ProseMirrorParser,Slice,Fragment,type Schema} from '@tiptap/pm/model'
import {Plugin,TextSelection} from '@tiptap/pm/state'
import {closeHistory} from '@tiptap/pm/history'
import type {EditorView} from '@tiptap/pm/view'
import {BlockSelection} from './BlockSelection'
import {readMarkdown} from './formats'
import {hasDisplayEquation} from './equationMarkdown'
import {createFeishuImageImporter,feishuImageImportAttribute,normalizeFeishuClipboardHTML,type FeishuImageSource} from './feishuClipboard'
import {syncSourceNativeSelection} from './SourceFocus'
export const equationClipboardType='application/x-myworkstation-richtext'
export function containsEquation(fragment:Fragment){let found=false;fragment.descendants(node=>{if(node.type.name==='equation')found=true});return found}
export function equationPlainText(fragment:Fragment){return fragment.textBetween(0,fragment.size,'\n',node=>node.type.name==='equation'?node.attrs.latex:node.type.name==='hardBreak'?'\n':'')}
export function readEquationClipboard(schema:Schema,text:string){try{const json=JSON.parse(text);if(json.version!==1)return null;const slice=Slice.fromJSON(schema,json.slice);slice.content.forEach(node=>node.check());const depth=(node:import('@tiptap/pm/model').Node|null)=>{let n=0;while(node&&!node.isLeaf){n++;node=node.firstChild}return n};if(!Number.isInteger(slice.openStart)||!Number.isInteger(slice.openEnd)||slice.openStart<0||slice.openEnd<0||slice.openStart>depth(slice.content.firstChild)||slice.openEnd>depth(slice.content.lastChild))return null;return containsEquation(slice.content)?slice:null}catch{return null}}
export function pasteLiteralText(view:EditorView,text:string){if(!text)return;const selection=view.state.selection,tr=closeHistory(view.state.tr),literal=text.replace(/\r\n?/g,'\n');if(selection instanceof BlockSelection)tr.setSelection(TextSelection.near(tr.doc.resolve(selection.to),-1));let code=false;for(let d=1;d<=tr.selection.$from.depth;d++)if(tr.selection.$from.node(d).type.spec.code)code=true;if(code||!literal.includes('\n'))tr.insertText(literal);else{const paragraphs=literal.split('\n').map(line=>view.state.schema.nodes.paragraph.create(null,line?view.state.schema.text(line):null));tr.replaceSelection(new Slice(Fragment.fromArray(paragraphs),1,1))}view.dispatch(tr.scrollIntoView().setMeta('paste',true))}
// Open HTML slices discard the first paragraph's alignment and block role
// when ProseMirror merges it with an empty paragraph. Replace that paragraph
// as a whole when its container accepts all of the incoming blocks.
function pasteFeishu(view:EditorView,html:string){
 const {selection,schema}=view.state
 const {$from}=selection
 if(selection instanceof TextSelection&&selection.empty&&$from.parent.type===schema.nodes.paragraph&&$from.parent.content.size===0){
  const fragment=document.createElement('template')
  fragment.innerHTML=html
  const parsed=ProseMirrorParser.fromSchema(schema).parse(fragment.content)
  const index=$from.index(-1)
  if(parsed.content.size&&$from.node(-1).canReplace(index,index+1,parsed.content)){
   const start=$from.before()
   const tr=closeHistory(view.state.tr).replaceWith(start,$from.after(),parsed.content)
   tr.setSelection(TextSelection.near(tr.doc.resolve(start+parsed.content.size),-1))
   view.dispatch(tr.scrollIntoView().setMeta('paste',true).setMeta('uiEvent','paste'))
   return true
  }
 }
 return view.pasteHTML(html)
}
// view.rs::copy_selection / paste: plain source plus private rich metadata.
// HTML carries the same equation attrs when a browser drops the custom format.
export const EquationClipboard=Extension.create<{
 onError:(message:string)=>void
 downloadFeishuImage:(source:FeishuImageSource)=>Promise<string>
 canApplyFeishuImages:()=>boolean
}>({name:'equationClipboard',priority:1250,
 addOptions(){return {onError:()=>{},downloadFeishuImage:async()=>'',canApplyFeishuImages:()=>true}},
 addGlobalAttributes(){return [{types:['link'],attributes:{feishuImageImport:feishuImageImportAttribute}}]},
 addProseMirrorPlugins(){let plainNext=false,request=0;const options=this.options
 const imageImporter=createFeishuImageImporter(options.downloadFeishuImage,options.onError,options.canApplyFeishuImages)
 const copy=(view:EditorView,event:ClipboardEvent,cut=false)=>{if(cut&&!view.editable){event.preventDefault();return true}syncSourceNativeSelection(view);const slice=view.state.selection.content(),data=event.clipboardData;if(!data||view.state.selection.empty||!containsEquation(slice.content))return false;const {dom}=view.serializeForClipboard(slice);try{data.setData('text/plain',equationPlainText(slice.content));data.setData('text/html',dom.innerHTML);try{data.setData(equationClipboardType,JSON.stringify({version:1,slice:slice.toJSON()}))}catch{}event.preventDefault();if(cut)view.dispatch(closeHistory(view.state.tr).deleteSelection().scrollIntoView());return true}catch{return false}}
 return [new Plugin({view:()=>({update(view,previous){if(previous.doc!==view.state.doc)queueMicrotask(()=>imageImporter.apply(view))}}),props:{handleDOMEvents:{keydown(view,event){syncSourceNativeSelection(view);plainNext=event.key.toLowerCase()==='v'&&(event.metaKey||event.ctrlKey)&&event.shiftKey;if(!plainNext||!view.editable)return false;event.preventDefault();const doc=view.state.doc,selection=view.state.selection,token=++request;if(!navigator.clipboard?.readText){options.onError('浏览器未允许读取剪贴板，请使用浏览器菜单粘贴为纯文本。');return true}navigator.clipboard.readText().then(text=>{if(token===request&&!view.isDestroyed&&view.editable&&view.hasFocus()&&view.state.doc===doc&&view.state.selection.eq(selection))pasteLiteralText(view,text)}).catch(()=>{if(token===request&&!view.isDestroyed&&view.state.doc===doc)options.onError('浏览器未允许读取剪贴板，请使用浏览器菜单粘贴为纯文本。')});return true},keyup(){plainNext=false;return false},copy:(view,event)=>copy(view,event),cut:(view,event)=>copy(view,event,true),paste(view,event){const plain=plainNext;plainNext=false;if(!view.editable)return false;syncSourceNativeSelection(view);const data=event.clipboardData;if(!data)return false
  const text=data.getData('text/plain'),internal=readEquationClipboard(view.state.schema,data.getData(equationClipboardType)),html=data.getData('text/html')
  const selection=view.state.selection,afterBlocks=selection instanceof BlockSelection?TextSelection.near(view.state.doc.resolve(selection.to),-1):selection;let code=false;for(let depth=1;depth<=afterBlocks.$from.depth;depth++)if(afterBlocks.$from.node(depth).type.spec.code)code=true
  if(plain){event.preventDefault();pasteLiteralText(view,text);return true}
  if(code){if(internal&&selection instanceof BlockSelection)view.dispatch(view.state.tr.setSelection(afterBlocks));return false}
  if(!internal){
   const feishu=normalizeFeishuClipboardHTML(html,text)
   if(feishu&&pasteFeishu(view,feishu.html)){
    event.preventDefault()
    if(feishu.images.length)void imageImporter.import(view,feishu.images)
    return true
   }
   if(Array.from(data.files).some(file=>file.type.startsWith('image/')))return false
  }
  let slice=internal
  if(!slice&&!html&&text.includes('|')&&text.includes('\n')){
   const parsed=new DOMParser().parseFromString(readMarkdown(text),'text/html')
   if(parsed.body.querySelector('table'))slice=ProseMirrorParser.fromSchema(view.state.schema).parseSlice(parsed.body)
  }
  if(!slice&&text.includes('$')){const rich=new DOMParser().parseFromString(html,'text/html'),restates=!!html&&!rich.body.querySelector('b,strong,i,em,a,code,pre,table,img,svg,math,[data-type]')&&rich.body.textContent?.trim()===text.trim();if(!html||restates||hasDisplayEquation(text)){const parsed=new DOMParser().parseFromString(readMarkdown(text,!(afterBlocks.empty&&afterBlocks.$from.parent.content.size===0)),'text/html');if(parsed.body.querySelector('[data-type=equation]'))slice=ProseMirrorParser.fromSchema(view.state.schema).parseSlice(parsed.body)}}
  if(!slice)return false;try{const tr=closeHistory(view.state.tr);if(selection instanceof BlockSelection)tr.setSelection(afterBlocks);tr.replaceSelection(slice);event.preventDefault();if(selection instanceof BlockSelection)view.dispatch(view.state.tr.setSelection(afterBlocks));if(view.someProp('handlePaste',handler=>handler(view,event,slice!)))return true;view.dispatch((selection instanceof BlockSelection?closeHistory(view.state.tr).replaceSelection(slice):tr).scrollIntoView().setMeta('paste',true));return true}catch{return false}
 }}}})]
}})

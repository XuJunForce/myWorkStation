import {Extension,Mark} from '@tiptap/core'

// A pasted person is a label, not a local docLink or a workspace account.
// Keep the text editable, and never import a private user ID or external avatar.
export const PersonMention=Mark.create({
 name:'personMention',
 inclusive:false,
 parseHTML:()=>[{tag:'span[data-person-mention]'}],
 renderHTML:()=>['span',{'data-person-mention':'true'},0],
})

export const DocumentRoles=Extension.create({
 name:'documentRoles',
 addGlobalAttributes(){
  return [{types:['paragraph'],attributes:{
   documentRole:{
    default:null,
    keepOnSplit:false,
    parseHTML:el=>['caption','board'].includes(el.dataset.documentRole||'')?el.dataset.documentRole:null,
    renderHTML:attrs=>['caption','board'].includes(attrs.documentRole)?{'data-document-role':attrs.documentRole}:{},
   },
  }}]
 },
})

export type DocumentReference={href:string;label:string}
export function feishuReference(value:unknown,label:string){
 if(typeof value!=='string')return
 try{
  const url=new URL(value)
  if(url.protocol!=='https:'||url.username||url.password||url.port||
     !/(^|\.)(feishu\.cn|larkoffice\.com|larksuite\.com)$/i.test(url.hostname))return
  const match=/^\/(wiki|docx?|sheets|base|slides|mindnotes|file)\/([a-zA-Z0-9]+)\/?$/.exec(url.pathname)
  if(!match)return
  return {id:url.origin+'/'+match[1]+'/'+match[2],href:url.href,label:label.trim()||url.hostname}
 }catch{return}
}

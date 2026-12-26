import type {JSONContent} from '@tiptap/react'
import type {CoverData} from './DocumentCover'
import type {PageWidth} from './DocumentLayout'

export type DocumentItem={topPinned?:boolean;width?:PageWidth;reading?:boolean;catalogueOpen?:boolean;refsHidden?:boolean;icon?:string;cover?:CoverData|null;id:string;kind:'note'|'folder';parent:string;title:string;content?:JSONContent;text:string;revision:number;updated:string;created?:string;order?:number;deleted:boolean;deletedAt?:number;deletedRoot?:string;pinned:boolean;original?:string;warning?:string}

const defaults={title:'',text:'',icon:'',cover:null,content:null,width:'',pinned:false,topPinned:false,reading:false,catalogueOpen:false,refsHidden:false}
type Field=keyof typeof defaults
export type DocumentPatch=Partial<Pick<DocumentItem,Field>>
const fieldsOf=(patch:DocumentPatch)=>Object.keys(patch) as Field[]
export const documentBase=(item:Partial<DocumentItem>,patch:DocumentPatch)=>Object.fromEntries(
 fieldsOf(patch).map(field=>[field,item[field]??defaults[field]])
)

export type DocumentDraft={
 key:string
 id:string
 client:string
 sequence:number
 editedAt:string
 base:Record<string,unknown>
 patch:DocumentPatch
 sealed?:boolean
 archived?:boolean
}

export function readLegacyDocumentDraft(raw:string):{revision:number;patch:DocumentPatch}{
 const value=JSON.parse(raw)
 if(!Number.isSafeInteger(value?.revision)||!validPatch(value.patch))throw new Error('草稿格式无效')
 return value
}

function validPatch(patch:DocumentPatch|undefined){
 return !!patch&&Object.keys(patch).length>0&&fieldsOf(patch).every(field=>Object.hasOwn(defaults,field))
}

// A draft belongs to its original page while that page holds the lock. On a
// reload or crash another page can claim it without touching live drafts.
export class DocumentDraftStore{
 private readonly client=crypto.randomUUID().replaceAll('-','')
 private readonly immediateClient=crypto.randomUUID().replaceAll('-','')
 private readonly prefix:string
 private sequence=0
 private releases:(()=>void)[]=[]
 private closed=false
 private previousClient:string|null=null

 constructor(library:string){this.prefix=`mws-draft-v2-${library}:`}

 start(){
  try{
   this.previousClient=sessionStorage.getItem(this.prefix)
   sessionStorage.setItem(this.prefix,this.client)
  }catch{}
  return this.claim(this.client)
 }

 claim(client:string):Promise<boolean>{
  if(!navigator.locks)return Promise.resolve(!this.closed)
  return new Promise(resolve=>{
   void navigator.locks.request(this.prefix+client,{ifAvailable:true},lock=>{
    if(!lock||this.closed){resolve(false);return}
    return new Promise<void>(release=>{this.releases.push(release);resolve(true)})
   }).catch(()=>resolve(false))
  })
 }

 close(){this.closed=true;this.releases.forEach(release=>release());this.releases=[]}

 async recover(){
  const drafts:DocumentDraft[]=[]
  const owners=new Map<string,string[]>()
  let unreadable=false
  for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i)!
   if(!key.startsWith(this.prefix))continue
   const [client]=key.slice(this.prefix.length).split(':')
   if(client===this.client||!(/^[a-f0-9]{32}$/).test(client)||!navigator.locks&&client!==this.previousClient)continue
   const keys=owners.get(client)||[]
   keys.push(key)
   owners.set(client,keys)
  }
  for(const [client,keys] of owners){
   if(!await this.claim(client))continue
   const owned:DocumentDraft[]=[]
   for(const key of keys){
    try{
     const raw=localStorage.getItem(key)
     if(!raw)continue
     const draft=JSON.parse(raw) as DocumentDraft
     if(draft.archived)continue
     if(draft.client!==client||key!==this.prefix+client+':'+draft.sequence||!draft.base||!validPatch(draft.patch)||!(/^[a-f0-9]{32}$/).test(draft.id))throw new Error('草稿格式无效')
     owned.push({...draft,key,sealed:true})
    }catch{unreadable=true}
   }
   drafts.push(...owned.sort((a,b)=>a.sequence-b.sequence))
  }
  return {drafts,unreadable}
 }

 make(id:string,item:Partial<DocumentItem>,patch:DocumentPatch,base=documentBase(item,patch)):DocumentDraft{
  const sequence=++this.sequence
  return {key:`${this.prefix}${this.client}:${sequence}`,id,client:this.client,sequence,editedAt:new Date().toISOString(),base,patch}
 }

 immediate(id:string,item:DocumentItem,patch:DocumentPatch):DocumentDraft{
  return {...this.make(id,item,patch),client:this.immediateClient}
 }

 append(draft:DocumentDraft,item:Partial<DocumentItem>,patch:DocumentPatch){
  draft.base={...documentBase(item,patch),...draft.base}
  draft.patch={...draft.patch,...patch}
  draft.editedAt=new Date().toISOString()
 }

 write(draft:DocumentDraft){localStorage.setItem(draft.key,JSON.stringify(draft))}
 remove(draft:DocumentDraft){localStorage.removeItem(draft.key)}
 archive(draft:DocumentDraft){this.write({...draft,archived:true})}
}

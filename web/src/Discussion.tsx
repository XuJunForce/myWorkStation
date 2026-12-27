import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {AtSign,Check,ImagePlus,MoreHorizontal,Reply,Send,SmilePlus,X} from 'lucide-react'
import {WritingDialog} from './WritingDialog'
import {CommentPicture,CommentPictureEditor,validRegions,type PictureRegion} from './CommentPicture'

export type Message={
 id:string;author:string;created:string;content:string
 image?:string;regions?:PictureRegion[];edited?:boolean;reactions?:string[]
}
export type Discussion={replies?:Message[];reactions?:string[]}
// Data is shared with the legacy notes drawer and may predate threads.
const validReactions=(value:unknown)=>value===undefined||Array.isArray(value)&&value.every(v=>typeof v==='string')
export function validMessage(value:Message){
 return !!value&&[value.id,value.author,value.created,value.content].every(v=>typeof v==='string')&&
  (value.image===undefined||typeof value.image==='string')&&validRegions(value.regions)&&validReactions(value.reactions)
}
export function validDiscussion(value:Discussion){
 return !!value&&validReactions(value.reactions)&&
  (value.replies===undefined||Array.isArray(value.replies)&&value.replies.every(validMessage))
}
export type Entry=Pick<Message,'content'|'image'|'regions'>
export type ComposerTools={upload?:(file:File)=>Promise<string>;names?:string[]}
export const newMessage=(entry:Entry):Message=>({
 id:crypto.randomUUID(),author:'我',created:new Date().toISOString(),...entry
})
const emojis=['👍','❤️','👏','✅','🙏','👀','💡','🎉','🤔','😊','👌','🚀']

function timeLabel(value:string){
 const date=new Date(value)
 if(!Number.isFinite(date.valueOf()))return value
 const short=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
 return date.toDateString()===new Date().toDateString()?short:
  date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric',year:date.getFullYear()===new Date().getFullYear()?undefined:'numeric'})+' '+short
}
const localImage=(url?:string)=>url&&/^\/api\/assets\/[a-zA-Z0-9._%-]+$/.test(url)?url:undefined

export function DiscussionAuthor({name='我',date,edited,children}:{name?:string;date?:string;edited?:boolean;children?:ReactNode}){
 return <header className="discussion-author">
  {name==='我'?<img src="/brand/workbench-cat.png" width={24} height={24} alt=""/>:<span className="discussion-avatar">{name.slice(0,1)}</span>}
  <strong title={name}>{name}</strong>
  {date&&<time title={date}>{timeLabel(date)}</time>}
  {edited&&<small>已编辑</small>}
  <span className="discussion-actions">{children}</span>
 </header>
}

function usePopup(){
 const [open,setOpen]=useState(false)
 const ref=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  if(!open)return
  const outside=(e:Event)=>{if(!ref.current?.contains(e.target as Node))setOpen(false)}
  const escape=(e:KeyboardEvent)=>{
   if(e.key==='Escape'&&!e.isComposing){
    e.preventDefault();e.stopPropagation();setOpen(false)
    if(!(e.target instanceof HTMLTextAreaElement))ref.current?.querySelector('button')?.focus()
   }
  }
  document.addEventListener('pointerdown',outside,true)
  document.addEventListener('focusin',outside)
  window.addEventListener('keydown',escape,true)
  return ()=>{
   document.removeEventListener('pointerdown',outside,true)
   document.removeEventListener('focusin',outside)
   window.removeEventListener('keydown',escape,true)
  }
 },[open])
 useLayoutEffect(()=>{
  if(!open||!ref.current)return
  const trigger=ref.current,node=trigger.lastElementChild as HTMLElement
  const composer=trigger.closest('.discussion-composer')
  const stream=trigger.closest('.discussion-stream,.writing-review-list,.document-scroll')
  const place=()=>{
   const region=stream?.getBoundingClientRect(),button=trigger.getBoundingClientRect()
   // Keep the text and caret visible while the user filters people by name.
   const anchor=composer?.getBoundingClientRect()??button
   const above=anchor.top-Math.max(0,region?.top??0)-6
   const below=Math.min(innerHeight,region?.bottom??innerHeight)-anchor.bottom-6
   node.style.translate='';node.style.maxHeight=''
   const bounds=node.getBoundingClientRect()
   const flip=bounds.height>below&&above>below
   const gap=flip?button.top-anchor.top:anchor.bottom-button.bottom
   node.classList.toggle('above',flip)
   node.style.setProperty('--pop-gap',gap+3+'px')
   const space=flip?above:below
   if(space<bounds.height){node.style.maxHeight=Math.max(32,space)+'px';node.style.overflowY='auto'}
   const left=Math.max(region?.left??0,0)+4,right=Math.min(region?.right??innerWidth,innerWidth)-4
   const shift=Math.min(right-bounds.right,Math.max(0,left-bounds.left))
   if(shift)node.style.translate=shift+'px 0'
  }
  place()
  const observer=new ResizeObserver(place)
  if(composer)observer.observe(composer)
  if(stream)observer.observe(stream)
  window.addEventListener('resize',place)
  return ()=>{observer.disconnect();window.removeEventListener('resize',place)}
 },[open])
 return {ref,open,show:()=>setOpen(true),toggle:()=>setOpen(v=>!v),close:()=>setOpen(false)}
}

function EmojiPicker({onPick,compose=false}:{onPick:(emoji:string)=>void;compose?:boolean}){
 const pop=usePopup()
 const label=compose?'插入表情':'表情回应'
 return <div className="discussion-pop" ref={pop.ref}>
  <button type="button" title={label} aria-label={label} aria-expanded={pop.open} onClick={pop.toggle}><SmilePlus size={16}/></button>
  {pop.open&&<div className="discussion-emojis" role="group" aria-label={label}>
   {emojis.map(icon=><button type="button" key={icon} onClick={()=>{onPick(icon);pop.close()}}>{icon}</button>)}
  </div>}
 </div>
}

export function ReactionButton({value=[],onChange}:{value?:string[];onChange:(items:string[])=>void}){
 return <EmojiPicker onPick={icon=>onChange(value.includes(icon)?value.filter(v=>v!==icon):[...value,icon])}/>
}
export function Reactions({value=[],onChange}:{value?:string[];onChange:(items:string[])=>void}){
 return value.length?<div className="discussion-reactions">{value.map(emoji=>
  <button key={emoji} type="button" title="取消回应" aria-label={'取消回应 '+emoji} onClick={()=>onChange(value.filter(v=>v!==emoji))}>{emoji} 1</button>
 )}</div>:null
}

export type ComposerDraft=Entry&{picture?:File}
type ComposerProps=ComposerTools&{
 draft?:{current:ComposerDraft|undefined}
 label:string;placeholder:string;submitLabel:string;initial?:Entry;focus?:boolean
 onCancel?:()=>void;onSend:(entry:Entry)=>boolean;children?:ReactNode
}
export function CommentComposer({label,placeholder,submitLabel,initial,focus,onCancel,onSend,children,upload,names=[],draft}:ComposerProps){
 const [text,setText]=useState(()=>draft?.current?.content??initial?.content??'')
 const [image,setImage]=useState(()=>draft?.current?.image??initial?.image)
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const input=useRef<HTMLTextAreaElement>(null),fileInput=useRef<HTMLInputElement>(null)
 const caretAfterInsert=useRef<number|null>(null)
 const people=usePopup(),listId=useId()
 const [mention,setMention]=useState<{from:number;to:number;term:string;index:number}>()
 const handles=[...new Set(names.map(n=>'@'+n.replace(/^[@＠]/,'')))]
 const options=mention?handles.filter(n=>n.toLowerCase().includes(mention.term)):handles
 const suggesting=people.open&&mention&&options.length>0
 const suggest=(node:HTMLTextAreaElement)=>{
  if(!handles.length)return
  const to=node.selectionStart
  // An email address or a selected range must not trigger the people picker.
  const hit=node.selectionEnd===to&&node.value.slice(0,to).match(/(?:^|[^a-zA-Z0-9._+@＠-])[@＠]([^\s@＠，。！？、]{0,48})$/u)
  if(!hit||!handles.some(n=>n.toLowerCase().includes(hit[1].toLowerCase()))){
   people.close();setMention(undefined);return
  }
  setMention({from:to-hit[1].length-1,to,term:hit[1].toLowerCase(),index:0})
  people.show()
 }
 useLayoutEffect(()=>{
  if(suggesting)people.ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
 },[suggesting,mention])
 const [picture,setPicture]=useState<File|undefined>(()=>draft?.current?.picture)
 const [regions,setRegions]=useState(()=>draft?.current?.regions??initial?.regions)
 const [annotating,setAnnotating]=useState(false)
 // Keep unsent input in this document only, including a File awaiting upload.
 useLayoutEffect(()=>{
  if(draft)draft.current=text||image||picture?{content:text,image,picture,regions}:undefined
 },[draft,text,image,picture,regions])
 const reset=()=>{
  if(draft)draft.current=undefined
  setImage(undefined);setPicture(undefined);setRegions(undefined);setText('');setError('')
 }
 const cancel=()=>{reset();onCancel?.()}
 const [preview,setPreview]=useState<string>()
 useEffect(()=>{
  if(!picture){setPreview(undefined);return}
  const url=URL.createObjectURL(picture)
  setPreview(url)
  return ()=>URL.revokeObjectURL(url)
 },[picture])
 useLayoutEffect(()=>{if(focus)input.current?.focus({preventScroll:true})},[focus])
 useLayoutEffect(()=>{
  const node=input.current
  if(node){node.style.height='auto';node.style.height=node.scrollHeight+'px'}
 },[text])
 // Restore the caret in the same commit, before the next keystroke can land.
 useLayoutEffect(()=>{
  const node=input.current,pos=caretAfterInsert.current
  if(node&&pos!==null){
   caretAfterInsert.current=null
   node.focus({preventScroll:true})
   node.setSelectionRange(pos,pos)
  }
 })
 const insert=(value:string,range?:{from:number;to:number})=>{
  const node=input.current!
  const from=range?.from??node.selectionStart
  caretAfterInsert.current=from+value.length
  setText(text.slice(0,from)+value+text.slice(range?.to??node.selectionEnd))
 }
 const pick=(name:string)=>{
  insert(name+' ',mention)
  people.close();setMention(undefined)
 }
 const attach=(file:File)=>{
  if(!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)){setError('请选择 PNG、JPG、GIF 或 WebP 图片');return}
  setPicture(file);setImage(undefined);setRegions(undefined);setError('')
 }
 const enabled=!!(text.trim()||image||picture)&&!busy
 const send=async()=>{
  if(!enabled)return
  setBusy(true);setError('')
  try{
   const url=picture&&upload?await upload(picture):image
   if(picture){setPicture(undefined);setImage(url)}
   if(!input.current)return
   if(onSend({content:text.trim(),image:url,regions:url&&regions?.length?regions:undefined}))reset()
  }catch(e){setError((e as Error).message||'未能发送，请重试')}
  finally{setBusy(false)}
 }
 const src=preview||localImage(image)
 return <form className="discussion-composer" data-local-escape={onCancel?'':undefined} onSubmit={e=>{e.preventDefault();void send()}} onKeyDown={e=>{
  if(e.nativeEvent.isComposing)return
  if(e.key==='Escape'&&onCancel){e.preventDefault();e.stopPropagation();if(!busy)cancel()}
 }}>
  {children}
  <textarea aria-label={label} ref={input} placeholder={placeholder} rows={1} value={text} disabled={busy}
   aria-autocomplete={handles.length?'list':undefined} aria-controls={suggesting?listId:undefined}
   aria-activedescendant={suggesting?listId+'-'+mention.index:undefined}
   onChange={e=>{
    setText(e.target.value)
    if(!(e.nativeEvent as InputEvent).isComposing)suggest(e.target)
   }} onCompositionEnd={e=>suggest(e.currentTarget)}
   onKeyDown={e=>{
    if(e.nativeEvent.isComposing||e.keyCode===229)return
    if(suggesting&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey){
     if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      setMention({...mention,index:(mention.index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length})
      return
     }
     if((e.key==='Enter'||e.key==='Tab')&&options[mention.index]){
      e.preventDefault();pick(options[mention.index]);return
     }
    }
    if(people.open&&['ArrowLeft','ArrowRight','Home','End','Tab'].includes(e.key))people.close()
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void send()}
   }} onPaste={e=>{
    const file=e.clipboardData.files[0]
    if(upload&&file?.type.startsWith('image/')){e.preventDefault();attach(file)}
   }}/>
  {src&&<div className="discussion-attachment">
   <button type="button" aria-label="框选评论" title="框选评论" disabled={busy} onClick={()=>setAnnotating(true)}>
    <CommentPicture src={src} alt="评论配图" regions={regions}/>
   </button>
   <button type="button" aria-label="移除配图" disabled={busy} onClick={()=>{setPicture(undefined);setImage(undefined);setRegions(undefined)}}><X size={13}/></button>
   {annotating&&<CommentPictureEditor src={src} initial={regions} onCancel={()=>setAnnotating(false)}
    onSave={value=>{setRegions(value);setAnnotating(false);input.current?.focus()}}/>}
  </div>}
  {error&&<small role="alert">{error}</small>}
  <div className="discussion-compose-actions">
   {names.length>0&&<div className="discussion-pop" ref={people.ref}>
    <button type="button" title="提及文档中的人" aria-label="提及文档中的人" aria-expanded={people.open} onClick={()=>{setMention(undefined);people.toggle()}}><AtSign size={16}/></button>
    {people.open&&<div id={listId} className="discussion-menu discussion-people" role={mention?'listbox':'group'} aria-label="提及">
     {options.map((name,i)=><button key={name} type="button" id={listId+'-'+i} role={mention?'option':undefined}
      aria-selected={mention?mention.index===i:undefined} onMouseDown={e=>e.preventDefault()} onClick={()=>pick(name)}><span>{name}</span></button>)}
     <small>仅在本机显示，不发送通知</small>
    </div>}
   </div>}
   <EmojiPicker compose onPick={insert}/>
   {upload&&<>
    <input type="file" ref={fileInput} hidden accept="image/png,image/jpeg,image/gif,image/webp" aria-label="选择评论图片" onChange={e=>{
     const file=e.target.files?.[0];if(file)attach(file);e.target.value=''
    }}/>
    <button type="button" title="插入图片" aria-label="插入评论图片" disabled={busy} onClick={()=>fileInput.current?.click()}><ImagePlus size={16}/></button>
   </>}
   <span/>
   {onCancel&&<button type="button" disabled={busy} onClick={cancel}>取消</button>}
   <button type="submit" disabled={!enabled} title={submitLabel+' (Enter)'} aria-label={submitLabel}>{initial?<Check size={15}/>:<Send size={15}/>}</button>
  </div>
 </form>
}

type MessageProps=ComposerTools&{
 message:Message;reply?:boolean;children?:ReactNode;onEdit:(patch:Partial<Message>)=>boolean
 onDelete:()=>void;onCopy?:()=>void;onReply?:()=>void
}
export function DiscussionMessage({message:m,reply,children,onEdit,onDelete,onCopy,onReply,...tools}:MessageProps){
 const menu=usePopup()
 const text=m.content.split(/(@[^\s@，。！？、]+)/g).map((part,i)=>part.startsWith('@')?<span key={i}>{part}</span>:part)
 const [editing,setEditing]=useState(false),[confirm,setConfirm]=useState(false),[zoom,setZoom]=useState(false)
 const actions=(m.author==='我'||onCopy)&&<div className="discussion-pop" ref={menu.ref}>
  <button type="button" aria-label={reply?'回复操作':'评论操作'} aria-expanded={menu.open} onClick={menu.toggle}><MoreHorizontal size={16}/></button>
  {menu.open&&<div className="discussion-menu" role="group">
   {onCopy&&<button onClick={()=>{menu.close();onCopy()}}>复制评论链接</button>}
   {m.author==='我'&&<>
    <button onClick={()=>{menu.close();setEditing(true)}}>编辑{reply?'回复':'评论'}</button>
    <button className="is-danger" onClick={()=>{menu.close();setConfirm(true)}}>删除{reply?'回复':'评论'}</button>
   </>}
  </div>}
 </div>
 return <div className={'discussion-message'+(reply?' is-reply':'')}>
  <DiscussionAuthor name={m.author} date={m.created} edited={m.edited}>
   {children}
   {onReply&&<button aria-label="回复评论" title="回复" onClick={onReply}><Reply size={15}/></button>}
   <ReactionButton value={m.reactions} onChange={reactions=>onEdit({reactions})}/>
   {actions}
  </DiscussionAuthor>
  {editing?<CommentComposer {...tools} label={reply?'编辑回复':'编辑评论'} submitLabel="保存修改" placeholder="输入内容" initial={m} focus
   onCancel={()=>setEditing(false)} onSend={entry=>{
    if(!onEdit({...entry,edited:true}))return false
    setEditing(false);return true
   }}/>:<>
   {m.content&&<p className="discussion-text">{text}</p>}
   {localImage(m.image)&&<button type="button" className="discussion-image" onClick={()=>setZoom(true)}><CommentPicture src={m.image!} alt="评论图片" regions={m.regions}/></button>}
  </>}
  <Reactions value={m.reactions} onChange={reactions=>onEdit({reactions})}/>
  {zoom&&<WritingDialog label="评论图片" className="discussion-zoom" onClose={()=>setZoom(false)}>
   <button onClick={()=>setZoom(false)} aria-label="关闭图片"><X size={18}/></button><CommentPicture src={m.image!} alt="评论图片" regions={m.regions}/>
  </WritingDialog>}
  {confirm&&<WritingDialog className="writing-tool-panel" label={reply?'删除回复':'删除评论'} onClose={()=>setConfirm(false)}>
   <header><h2>{reply?'删除这条回复？':'删除这条评论及其回复？'}</h2></header>
   <footer><button onClick={()=>setConfirm(false)}>取消</button><button className="writing-primary" onClick={()=>{setConfirm(false);onDelete()}}>确定删除</button></footer>
  </WritingDialog>}
 </div>
}

export function DiscussionReplies({items,onChange,compose,onCancel,...tools}:ComposerTools&{
 items:Message[];onChange:(items:Message[])=>boolean;compose:boolean;onCancel:()=>void
}){
 return <>
  {items.map(m=><DiscussionMessage key={m.id} {...tools} reply message={m}
   onDelete={()=>onChange(items.filter(v=>v.id!==m.id))}
   onEdit={patch=>onChange(items.map(v=>v.id===m.id?{...v,...patch}:v))}/>)}
  {compose&&<CommentComposer {...tools} label="输入回复" placeholder="回复…" submitLabel="发送回复" focus onCancel={onCancel} onSend={entry=>{
   if(!onChange([...items,newMessage(entry)]))return false
   onCancel();return true
  }}/>}
 </>
}

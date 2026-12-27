import {useEffect,useImperativeHandle,useRef,useState,type Ref} from 'react'
import {History,MessageSquareText,X} from 'lucide-react'
import {CommentComposer,newMessage,type ComposerDraft} from '../Discussion'
import {CommentCard} from '../DocumentComments'
import type {CommentAnchor} from '../documentCommentAnchors'
import type {Thread,UpdateThreads} from '../useDocumentComments'
import type {Upload} from './files'
import {screen,world,type View} from './render'
import type {Item,Point} from './model'
import {ToolIcon} from './BoardIcons'

type Pin=NonNullable<Thread['boardPoint']>
export type BoardDiscussionData={
  threads:Thread[];update:UpdateThreads;anchor:()=>CommentAnchor|undefined
}
function position(pin:Pin,nodes:Item[]){
  const item=pin.item&&nodes.find(n=>n.id===pin.item)
  if(item&&Number.isFinite(pin.dx)&&Number.isFinite(pin.dy))
    return {x:item.x+item.w*pin.dx!,y:item.y+item.h*pin.dy!}
  return pin
}
export type PinAction={place:(point:Point,item?:Item)=>void}
type DiscussionProps={
  pinAction?:Ref<PinAction>
  data:BoardDiscussionData;docId:string;view:View;nodes:Item[];upload?:Upload
  mode:'off'|'place'|'list';open:()=>void;close:()=>void;flush:()=>boolean
  feedback:(note:string)=>void;center:(p:Point)=>void
}
export function BoardDiscussion({data,docId,view,nodes,mode,open,close,flush,feedback,center,upload,pinAction}:DiscussionProps){
  const [active,setActive]=useState(''),[history,setHistory]=useState(false)
  const [draft,setDraft]=useState<Pin>()
  const unsent=useRef<ComposerDraft|undefined>(undefined)
  const stream=useRef<HTMLDivElement>(null)
  const update=(fn:Parameters<UpdateThreads>[0])=>{
    const ok=data.update(fn)
    if(!ok)feedback('无法保存评论，请检查本机存储空间')
    return ok
  }
  const focus=(t:Thread,scroll=false)=>{
    setActive(t.id);setHistory(!!t.resolved);open()
    if(t.boardPoint)center(position(t.boardPoint,nodes))
    if(scroll)requestAnimationFrame(()=>Array.from(stream.current?.children||[]).find(el=>el.id==='discussion-'+t.id)?.scrollIntoView({block:'nearest'}))
  }
  const place=(p:Point,n?:Item)=>{
    setDraft(n&&n.kind!=='line'?{...p,item:n.id,dx:(p.x-n.x)/(n.w||1),dy:(p.y-n.y)/(n.h||1)}:p)
    setActive('');setHistory(false);open()
  }
  useImperativeHandle(pinAction,()=>({place}))
  const pending=mode==='place'
  const list=data.threads.filter(t=>!!t.resolved===history)
  useEffect(()=>{if(pending){setHistory(false);setActive('')}},[pending])
  return <>
    {pending&&<button className="wb-place-comment" aria-label="点击画板放置评论" onClick={e=>{
      const pixel=e.detail?{x:e.clientX,y:e.clientY}:{x:innerWidth/2,y:innerHeight/2}
      const p=world(view,pixel)
      const item=Array.from(document.elementsFromPoint(pixel.x,pixel.y)).map(el=>el.closest('[data-node]')?.getAttribute('data-node')).find(Boolean)
      place(p,nodes.find(n=>n.id===item))
    }}><span>点击画板添加评论，按 Esc 取消</span></button>}
    {data.threads.filter(t=>!t.resolved&&t.boardPoint).map(t=>{
      const {x,y}=screen(view,position(t.boardPoint!,nodes))
      return <button key={t.id} className="wb-pin" style={{left:x,top:y}} aria-label={'查看评论 '+t.content} title={t.content}
        aria-pressed={t.id===active&&mode==='list'} onClick={()=>focus(t,true)}><ToolIcon name="comment" size={18}/></button>
    })}
    {draft&&mode==='list'&&!history&&<span className="wb-pin" style={{left:screen(view,draft).x,top:screen(view,draft).y}}><ToolIcon name="comment" size={18}/></span>}
    {mode==='list'&&<aside className="wb-discussion discussion-panel" aria-label="画板内评论">
      <header><strong>{history?'历史评论':'评论'}（{list.length}）</strong>
        <button aria-label={history?'返回画板评论':'画板历史评论'} onClick={()=>setHistory(!history)}><History size={16}/></button>
        <button aria-label="关闭画板评论" onClick={close}><X size={18}/></button>
      </header>
      <div className="discussion-stream" ref={stream}>
        {!list.length&&<div className="discussion-empty"><MessageSquareText size={36} strokeWidth={1.4}/><strong>{history?'暂无已解决的评论':'暂无评论'}</strong></div>}
        {list.map(t=><CommentCard key={t.id} tools={{upload}} active={active===t.id} thread={t} located
          patch={patch=>update(all=>all.map(v=>v.docId===docId&&v.id===t.id?{...v,...patch}:v))}
          remove={()=>update(all=>all.filter(v=>v.docId!==docId||v.id!==t.id))}
          copy={()=>void navigator.clipboard.writeText(location.href.split('#')[0]+'#comment-'+t.id).then(()=>feedback('已复制评论链接'),()=>feedback('复制失败'))}
          jump={()=>focus(t)}/>)}
      </div>
      {!history&&<footer>
        <CommentComposer upload={upload} draft={unsent} label="输入画板评论" placeholder="添加评论…" submitLabel="发送画板评论" focus={!!draft}
          onCancel={()=>{setDraft(undefined);unsent.current=undefined;close()}}
          onSend={entry=>{
            if(!flush())return false
            const anchor=data.anchor()
            if(!anchor){feedback('请先添加画板内容');return false}
            const t:Thread={...newMessage(entry),docId,kind:'inline',quote:anchor.text,anchor,boardPoint:draft}
            if(!update(all=>[t,...all]))return false
            setActive(t.id);setDraft(undefined);stream.current?.scrollTo({top:0})
            return true
          }}>
          {draft&&<div className="discussion-quote"><span>画板中的位置</span><button aria-label="移除画板定位" onClick={()=>setDraft(undefined)}><X size={14}/></button></div>}
        </CommentComposer>
      </footer>}
    </aside>}
  </>
}


import {Check,Eye,Pencil,PenLine} from 'lucide-react'

type Mode='edit'|'review'|'read'
type Props={active:Mode;busy:boolean;select:(value:Mode)=>void}
const choices=[
 ['edit',Pencil,'编辑','可编辑文档'],
 ['review',PenLine,'修订','提出修改建议'],
 ['read',Eye,'阅读','仅查看或评论文档'],
] as const

export function DocumentModeItems({active,busy,select}:Props){
 return <>{choices.map(([id,Icon,label,description])=>
  <button type="button" className="document-mode-choice" key={id} disabled={busy}
   aria-pressed={id===active} aria-label={active==='review'?label:undefined}
   aria-description={active==='review'?description:undefined} onClick={()=>select(id)}>
   <Icon size={16}/><span>{label}<small>{description}</small></span>{id===active&&<Check size={14}/>}
  </button>)}</>
}

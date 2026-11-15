import {useEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import {List,X} from 'lucide-react'
import './documentInfo.css'
// Translated from Quiet.md src/docinfo.rs, including scalar rather than UTF-16 counts.
export function wordCount(text:string){let count=0,inWord=false;for(const c of text){const n=c.codePointAt(0)!,cjk=n>=0x3400&&n<=0x4dbf||n>=0x4e00&&n<=0x9fff||n>=0xf900&&n<=0xfaff||n>=0x20000&&n<=0x2fa1f||n>=0x3040&&n<=0x30ff||n>=0xac00&&n<=0xd7af;const wordy=/[\p{L}\p{N}]/u.test(c)&&!cjk||inWord&&"'’-._".includes(c);if(wordy){if(!inWord)count++;inWord=true;continue}inWord=false;if(/\s/u.test(c)||n<128||c==='\ufffc')continue;count++}return count}
export const charCount=(s:string)=>Array.from(s).filter(c=>!/[\s\ufffc]/u.test(c)).length
const size=(n:number)=>n<1024?`${n} B`:n<1024**2?`${(n/1024).toFixed(2)} KB`:n<1024**3?`${(n/1024**2).toFixed(2)} MB`:`${(n/1024**3).toFixed(2)} GB`
type InfoItem={title:string;text:string;created?:string;updated:string;content?:unknown}
export function DocumentInfo({item,onClose}:{item:InfoItem;onClose:()=>void}){
 const ref=useRef<HTMLDivElement>(null),text=item.title+'\n'+item.text
 useEffect(()=>{const before=document.activeElement as HTMLElement;ref.current?.querySelector<HTMLButtonElement>('button')?.focus();return()=>{if(before?.isConnected)before.focus()}},[])
 const date=(value?:string)=>value?new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—'
 const tile=(label:string,value:string,big=false,tip?:string)=><div className={'info-tile '+(big?'big':'')} title={tip} key={label}><span>{label}</span><strong>{value}</strong></div>
 return createPortal(<div className="info-mask" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section ref={ref} className="info-dialog" role="dialog" aria-modal="true" aria-label="文档信息" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose()}if(e.key==='Tab'){e.preventDefault();ref.current?.querySelector<HTMLButtonElement>('button')?.focus()}}}><header><strong>文档信息</strong><button aria-label="关闭文档信息" onClick={onClose}><X size={16}/></button></header><div className="info-columns"><nav><span><List size={15}/>信息与数据</span></nav><div className="info-data"><h3>概览</h3><div className="info-grid">{tile('创建时间',date(item.created))}{tile('最近修改',date(item.updated))}</div><h3 className="info-stat-heading">文档统计</h3><div className="info-grid">{tile('总字数',String(wordCount(text)),true)}{tile('总字符数',String(charCount(text)),true)}{tile('大小',size(new TextEncoder().encode(JSON.stringify({title:item.title,content:item.content})).length),true,'当前网页文档内容的 JSON 序列化大小；原版使用 XML 文件大小。')}</div></div></div></section></div>,document.body)
}

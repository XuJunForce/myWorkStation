import {useEffect,useRef,useState} from 'react'
import {Check} from 'lucide-react'
import {PanelTitle} from './Controls'
import {Thumbnail} from './render'
import {fitText} from './drawing'
import type {Item} from './model'

type LanguagePair={sourceLanguage:string;targetLanguage:string}
type LocalTranslator={translate:(s:string)=>Promise<string>;destroy:()=>void}
type TranslationAPI={availability:(options:LanguagePair)=>Promise<string>;create:(options:LanguagePair&{signal:AbortSignal})=>Promise<LocalTranslator>}
const languages=[['zh','简体中文'],['en','英语'],['ja','日语'],['ko','韩语'],['fr','法语'],['de','德语'],['es','西班牙语']]

export function BoardTranslation({items,close,onInsert}:{items:Item[];close:()=>void;onInsert?:(n:Item[])=>void}){
  const native=(window as Window&{Translator?:TranslationAPI}).Translator
  const [source,setSource]=useState(items.some(n=>/\p{Script=Han}/u.test(n.text+n.cells?.flat().join('')))?'zh':'en')
  const [result,setResult]=useState<Item[]>(),[message,setMessage]=useState('')
  const [working,setWorking]=useState(false)
  const cancel=useRef(new AbortController())
  useEffect(()=>()=>cancel.current.abort(),[])
  async function translate(target:string){
    if(!native||working)return
    const signal=cancel.current.signal
    let translator:LocalTranslator|undefined
    const cache=new Map<string,string>()
    setWorking(true)
    try{
      const pair={sourceLanguage:source,targetLanguage:target}
      const state=await native.availability(pair)
      if(state==='unavailable')throw Error()
      setMessage(state==='available'?'正在本机翻译…':'正在准备浏览器语言包…')
      translator=await native.create({...pair,signal})
      const text=async (input:string)=>{
        if(signal.aborted)throw Error()
        if(!input.trim())return input
        if(!cache.has(input))cache.set(input,await translator!.translate(input))
        return cache.get(input)!
      }
      const translated:Item[]=[]
      for(const item of items){
        const next={...item,text:await text(item.text)}
        if(item.cells){
          next.cells=[]
          for(const row of item.cells){
            const out:string[]=[]
            for(const source of row)out.push(await text(source))
            next.cells.push(out)
          }
        }
        translated.push(fitText(next))
      }
      if(!signal.aborted)setResult(translated)
    }catch{if(!signal.aborted)setMessage('当前语言包不可用，请检查浏览器的本地翻译设置。')}
    finally{translator?.destroy();if(!signal.aborted)setWorking(false)}
  }
  if(result)return <div className="wb-scrim">
    <div className="wb-library wb-float"><PanelTitle title="翻译预览" close={close}/>
      <div className="wb-template-preview"><Thumbnail items={result}/></div>
      <div className="wb-dialog-actions"><button onClick={close}>返回原图</button>
        {onInsert&&<button className="wb-primary" onClick={()=>onInsert(result)}>插入翻译副本</button>}</div>
    </div>
  </div>
  return <div className="wb-float wb-settings">
    <PanelTitle title="翻译为" close={close}/>
    <label className="wb-row">原文语言<select aria-label="原文语言" value={source} disabled={working} onChange={e=>setSource(e.target.value)}>
      {languages.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    {languages.map(([id,name])=><button key={id} className="wb-row" disabled={!native||!items.length||working||id===source}
      onClick={()=>void translate(id)}>{name}{source===id&&<Check size={15}/>}</button>)}
    <div className="wb-subtitle" role="status">{!native?'当前浏览器不支持本地翻译':!items.length?'请先添加画板内容':message||'仅在本机处理，首次使用可能会下载语言包'}</div>
  </div>
}


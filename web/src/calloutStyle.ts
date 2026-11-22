export const calloutHues=['gray','red','orange','yellow','green','blue','purple']
export const calloutFills=[null,...calloutHues.map(h=>'light-'+h),'medium-gray',...calloutHues] as (string|null)[]
export const calloutFillToken=(value:string)=>'--callout-'+(calloutHues.includes(value)&&value!=='gray'?'medium-':'')+value
export const CALLOUT_EMOJIS=['💡','👍','🌟','🎉','📌','📚','✏️','✍️','❤️','📍','🥖','⚽','🎹','🎼','⛱️','🎨','🥇','🏆','🎁','🌅','🏕️','🏖️','🏝️','🚅','🥛','🌰','🍰','🍞','🦄','🐵'] as const
export type CalloutSetting={bg?:string|null;border?:string|null;emoji?:string|null}
const CALLOUT_SETTING_KEY='qm_callout_setting_v1'
export function loadCalloutSetting():CalloutSetting{
 try{
  const raw=typeof window!=='undefined'?window.localStorage.getItem(CALLOUT_SETTING_KEY):null
  if(raw){const parsed=JSON.parse(raw);if(parsed&&typeof parsed==='object')return parsed}
 }catch{}
 return {}
}
export function saveCalloutSetting(bg?:string|null,border?:string|null,emoji?:string|null){
 const cur=loadCalloutSetting()
 if(bg!==undefined)cur.bg=bg??null
 if(border!==undefined)cur.border=border??null
 if(emoji)cur.emoji=emoji
 try{if(typeof window!=='undefined')window.localStorage.setItem(CALLOUT_SETTING_KEY,JSON.stringify(cur))}catch{}
}
export function newCalloutAttrs(){
 const s=loadCalloutSetting(),hasColor=s.bg!==undefined||s.border!==undefined
 return {
  emoji:s.emoji||CALLOUT_EMOJIS[Math.floor(Math.random()*CALLOUT_EMOJIS.length)],
  calloutBg:hasColor?(s.bg??null):'light-orange',
  calloutBorder:hasColor?(s.border??null):'orange',
  calloutColor:null,
 }
}
export function calloutColorAttribute(kind:'fill'|'border'|'text',fallback:string|null){
 const valid=(value:unknown)=>typeof value==='string'&&(kind==='fill'?/^(?:(?:light-|medium-)?(?:gray|red|orange|yellow|green|blue|purple))$/:/^(gray|red|orange|yellow|green|blue|purple)$/).test(value)
 const key='data-callout-'+kind,property=kind==='fill'?'background-color':kind==='border'?'border-color':'color',prefix=kind==='fill'?'callout':kind==='border'?'border':'color'
 return {default:fallback,parseHTML:(el:HTMLElement)=>{const value=el.getAttribute(key);return value==='none'?null:valid(value)?value:fallback},renderHTML:(attrs:Record<string,unknown>)=>{const value=attrs[kind==='fill'?'calloutBg':kind==='border'?'calloutBorder':'calloutColor'];return {[key]:valid(value)?value:'none',style:`${property}:${valid(value)?kind==='border'?`color-mix(in srgb, var(--${prefix}-${value}) 45%, transparent)`:`var(${kind==='fill'?calloutFillToken(String(value)):`--${prefix}-${value}`})`:kind==='text'?'inherit':'transparent'}`}}}
}

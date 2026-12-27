export const calloutHues=['gray','red','orange','yellow','green','blue','purple']
export const calloutFills=[null,...calloutHues.map(h=>'light-'+h),'medium-gray',...calloutHues] as (string|null)[]
export const calloutFillToken=(value:string)=>'--callout-'+(calloutHues.includes(value)&&value!=='gray'?'medium-':'')+value
export type CalloutColorKind='fill'|'border'|'text'
const literalCalloutColor=/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i
const calloutColorName=(kind:CalloutColorKind,value:string)=>kind==='fill'
 ? /^(?:(?:light-|medium-)?(?:gray|red|orange|yellow|green|blue|purple))$/.test(value)
 : calloutHues.includes(value)

// Imported document swatches carry literal colors. Use theme tokens for the known Feishu palette.
const feishuLightFills=['f5f6f7','fef1f1','fff5eb','fefff0','f0fbef','f0f4ff','f6f1fe']
const feishuFills=['eff0f1','fde2e2','feead2','ffffcc','d9f5d6','e1eaff','ece2fe']
const feishuDarkLightFills=['222324','2a2121','282119','1e1f14','1c241c','21242c','26222c']
const feishuDarkFills=['262727','392526','342512','3c3a0a','1e351d','242a3a','30283d']
const feishuBorders=['eff0f1','fbbfbc','fed4a4','fff67a','b7edb1','bacefd','cdb2fa']
const feishuDarkBorders=['262727','7b4947','7f5b2d','dfd658','6ea068','485881','a68bd0']
const feishuText=['8f959e','d83931','de7802','dc9b04','2ea121','245bdb','6425d0']
// The print frame and downloaded revision are intentionally independent of
// the current screen theme. Resolve named swatches against the paper palette.
export const paperSwatches=calloutHues.map((hue,i)=>{
 const fill=hue==='gray'?'gray':'medium-'+hue
 const light=['f2f3f5','fbbfbc','fed4a4cc','fff67acc','b7edb1cc','bacefdb3','cdb2fab3'][i]
 const strong=['bbbfc4','f76964','ffa53d','ffe928','62d256','4e83fd8c','935af68c'][i]
 return [
  '--color-'+hue+':#'+feishuText[i], '--border-'+hue+':#'+feishuBorders[i],
  '--highlight-light-'+hue+':#'+light, '--highlight-'+hue+':#'+strong,
  ...['background','callout'].flatMap(prefix=>[
   '--'+prefix+'-light-'+hue+':#'+feishuLightFills[i], '--'+prefix+'-'+fill+':#'+feishuFills[i],
  ])
 ].join(';')
}).join(';')+';--background-medium-gray:#f2f3f5;--callout-medium-gray:#f2f3f5;--highlight-medium-gray:#dee0e3cc'
const swatches=(colors:string[],prefix='')=>colors.map((color,index)=>['#'+color,prefix+calloutHues[index]] as const)
const feishuCalloutColors={
 fill:new Map([
  ...swatches(feishuLightFills,'light-'),...swatches(feishuFills),
  ...swatches(feishuDarkLightFills,'light-'),...swatches(feishuDarkFills),
  ['#f2f3f5','medium-gray'],['#242526','medium-gray'],
 ]),
 border:new Map([...swatches(feishuBorders),...swatches(feishuDarkBorders),['#8ee085','green']]),
 text:new Map(swatches(feishuText)),
}

export function importCalloutColor(kind:CalloutColorKind,value:string|null,fallback='none'){
 const input=value?.trim().toLowerCase()
 if(!input)return fallback
 if(input==='none'||calloutColorName(kind,input))return input
 const style=document.createElement('span').style
 style.color=input
 if(style.color==='transparent')return 'none'
 const channels=/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(style.color)
 if(!channels)return fallback
 const alpha=channels[4]===undefined?1:Number(channels[4])
 if(alpha===0)return 'none'
 const bytes=channels.slice(1,4).map(Number)
 if(alpha<1)bytes.push(Math.round(alpha*255))
 const color='#'+bytes.map(byte=>byte.toString(16).padStart(2,'0')).join('')
 return feishuCalloutColors[kind].get(color)??color
}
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
export function calloutColorAttribute(kind:CalloutColorKind,fallback:string|null){
 const valid=(value:unknown):value is string=>typeof value==='string'&&(calloutColorName(kind,value)||literalCalloutColor.test(value))
 const key='data-callout-'+kind,property=kind==='fill'?'background-color':kind==='border'?'border-color':'color',prefix=kind==='fill'?'callout':kind==='border'?'border':'color'
 return {
  default:fallback,
  parseHTML:(el:HTMLElement)=>{const value=el.getAttribute(key);return value==='none'?null:valid(value)?value:fallback},
  renderHTML:(attrs:Record<string,unknown>)=>{
   const value=attrs[kind==='fill'?'calloutBg':kind==='border'?'calloutBorder':'calloutColor']
   if(!valid(value))return {[key]:'none',style:`${property}:${kind==='text'?'inherit':'transparent'}`}
   const token=kind==='fill'?calloutFillToken(value):`--${prefix}-${value}`
   const color=literalCalloutColor.test(value)?value:kind==='border'?`color-mix(in srgb, var(${token}) 45%, transparent)`:`var(${token})`
   return {[key]:value,style:`${property}:${color}`}
  },
 }
}

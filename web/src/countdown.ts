export const countdownColors=[
 ['#F76964','红色'],['#FF8800','橙色'],['#FFC60A','黄色'],['#62D256','绿色'],['#4E83FD','蓝色'],['#935AF6','紫色'],['#BBBFC4','灰色'],
] as const
export const countdownUnits=['天','时','分','秒'] as const
export const countdownFields=['days','hours','minutes','seconds'] as const
export const countdownLimits=[999,23,59,59] as const
export const countdownOptions=[100,24,60,60] as const
export type CountdownUnit=typeof countdownFields[number]
export type CountdownData={duration:number;start:number;notify:boolean;color:string;timing:'date'|'duration';date:string;time:string;key:string|null}&Record<CountdownUnit,number>
export const defaultCountdown:CountdownData={duration:0,start:0,notify:true,color:countdownColors[1][0],timing:'duration',days:0,hours:0,minutes:0,seconds:0,date:'',time:'',key:null}

function finiteValue(value:unknown){const number=Number(value);return Number.isFinite(number)&&number>0?number:0}
export function countdownField(value:unknown,index:number){return Math.min(countdownLimits[index],Math.floor(finiteValue(value)))}
export function countdownData(value:Partial<CountdownData>):CountdownData{
 const color=typeof value.color==='string'?value.color.toUpperCase():''
 return {
  duration:finiteValue(value.duration),start:Math.floor(finiteValue(value.start)),notify:value.notify!==false,
  color:countdownColors.find(([value])=>value===color)?.[0]??defaultCountdown.color,timing:value.timing==='date'?'date':'duration',
  date:typeof value.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value.date)?value.date:'',
  time:typeof value.time==='string'&&/^\d{2}:\d{2}$/.test(value.time)?value.time:'',
  days:countdownField(value.days,0),hours:countdownField(value.hours,1),minutes:countdownField(value.minutes,2),seconds:countdownField(value.seconds,3),
  key:typeof value.key==='string'?value.key:null,
 }
}
export function countdownRemaining(data:CountdownData,now=Date.now()){
 return data.start?Math.max(0,Math.round(data.duration)-Math.ceil(Math.max(0,now-data.start)/1000)):0
}
export function countdownDigits(seconds:number){
 return [Math.floor(seconds/86400),Math.floor(seconds/3600)%24,Math.floor(seconds/60)%60,seconds%60].map(value=>String(value).padStart(2,'0'))
}
export function countdownFromElement(el:Element,html=false){
 const get=(key:string)=>el.getAttribute((html?'data-countdown-':'')+key)
 return countdownData({duration:Number(get('duration')),start:Number(get('start-time')),notify:get('notify')!=='false',color:get('color')||'',timing:get('timing')==='date'?'date':'duration',date:get('date')||'',time:get('time')||'',days:Number(get('days')),hours:Number(get('hours')),minutes:Number(get('minutes')),seconds:Number(get('seconds'))})
}
export function countdownAttributes(data:CountdownData){
 return Object.fromEntries(Object.entries({duration:data.duration,'start-time':data.start,notify:data.notify,color:data.color,timing:data.timing,date:data.date,time:data.time,days:data.days,hours:data.hours,minutes:data.minutes,seconds:data.seconds}).map(([key,value])=>['data-countdown-'+key,String(value)]))
}

// Quiet.md uses the machine's offset as a fixed offset for civil time.
const localOffset=-new Date().getTimezoneOffset()
export const countdownZone=new Intl.DateTimeFormat('en',{timeZoneName:'shortOffset'}).formatToParts(Date.now()).find(part=>part.type==='timeZoneName')?.value??'GMT'
export function countdownDateTime(now:number){
 const civil=new Date(now+localOffset*60_000).toISOString()
 return {date:civil.slice(0,10),time:civil.slice(11,16)}
}
export function countdownDeadline(date:string,time:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))return NaN
 const end=Date.parse(date+'T'+time+':00Z')-localOffset*60_000
 if(!Number.isFinite(end))return NaN
 const civil=countdownDateTime(end)
 return civil.date===date&&civil.time===time?end:NaN
}

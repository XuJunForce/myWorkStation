import {useEffect,useState} from 'react'
export type ThemeId='feishu'|'craft'|'notion'|'obsidian'
export type Preferences={appearance:'system'|'light'|'dark';theme:ThemeId;motion:'low'|'high';uiSize:'small'|'standard'|'large'}
const defaults:Preferences={appearance:localStorage.getItem('mws-dark')===null?'system':localStorage.getItem('mws-dark')==='true'?'dark':'light',theme:'feishu',motion:'high',uiSize:'standard'}
function load():Preferences{try{const data=JSON.parse(localStorage.getItem('mws-preferences')||'{}');return {appearance:['system','light','dark'].includes(data.appearance)?data.appearance:defaults.appearance,theme:['feishu','craft','notion','obsidian'].includes(data.theme)?data.theme:defaults.theme,motion:['low','high'].includes(data.motion)?data.motion:defaults.motion,uiSize:['small','standard','large'].includes(data.uiSize)?data.uiSize:defaults.uiSize}}catch{return defaults}}
export const themeWidths:Record<ThemeId,number>={feishu:820,craft:820,notion:708,obsidian:700}
export const themeLabels:Record<ThemeId,string>={feishu:'飞书',craft:'Craft',notion:'Notion',obsidian:'Obsidian'}
export function usePreferences(){
 const [prefs,setPrefs]=useState(load),[systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches)
 useEffect(()=>{const query=matchMedia('(prefers-color-scheme: dark)'),change=()=>setSystemDark(query.matches);query.addEventListener('change',change);change();return()=>query.removeEventListener('change',change)},[])
 useEffect(()=>{const handler=(event:StorageEvent)=>{if(event.key==='mws-preferences')setPrefs(load())};window.addEventListener('storage',handler);return()=>window.removeEventListener('storage',handler)},[])
 const dark=prefs.appearance==='dark'||prefs.appearance==='system'&&systemDark
 useEffect(()=>{const root=document.documentElement;root.dataset.theme=dark?'dark':'light';const themeColor=document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');if(themeColor)themeColor.content=dark?'#1c1c1c':'#f3f2ef';root.dataset.documentTheme=prefs.theme;root.dataset.motion=prefs.motion;root.dataset.uiSize=prefs.uiSize;root.style.setProperty('--ui-size',prefs.uiSize==='small'?'12px':prefs.uiSize==='large'?'15px':'13px');localStorage.setItem('mws-preferences',JSON.stringify(prefs));localStorage.setItem('mws-dark',String(dark))},[prefs,dark])
 return {prefs,dark,change:(patch:Partial<Preferences>)=>setPrefs(value=>({...value,...patch}))}
}

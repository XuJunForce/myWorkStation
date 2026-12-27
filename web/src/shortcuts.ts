import {isMacLineMovement} from './documentKeys'
import {useEffect,useRef,useSyncExternalStore} from 'react'
export type ShortcutAction=typeof shortcutDefinitions[number]['id']
type Definition={id:string;title:string;en:string;group:number;keys:string[];editor?:boolean}
export const shortcutDefinitions:Definition[]=[
 {id:'NewDoc',title:'新建文档',en:'New document',group:0,keys:['mod+n','mod+alt+n']},{id:'OpenSettings',title:'打开设置',en:'Open settings',group:0,keys:['mod+,']},{id:'GoHome',title:'返回主页',en:'Go home',group:0,keys:['mod+alt+Home']},{id:'ToggleSidebar',title:'展开 / 收起侧栏',en:'Toggle sidebar',group:0,keys:['mod+]','mod+\\']},{id:'FocusSearch',title:'搜索文档',en:'Search documents',group:0,keys:['mod+j']},{id:'ToggleShortcuts',title:'查看快捷键',en:'Show shortcuts',group:0,keys:['mod+/']},
 {id:'AddComment',title:'添加评论',en:'Add comment',group:1,keys:['mod+alt+m']},
 {id:'ReviewMode',title:'修订模式',en:'Suggest changes',group:1,keys:['mod+alt+x']},
 {id:'ImportDoc',title:'导入文档',en:'Import documents',group:1,keys:['mod+shift+i']},{id:'Save',title:'保存文档',en:'Save document',group:1,keys:['mod+s']},{id:'EditMode',title:'编辑模式',en:'Edit mode',group:1,keys:['ctrl+alt+e']},{id:'ReadMode',title:'阅读模式',en:'Reading mode',group:1,keys:['ctrl+alt+v']},{id:'FindInDoc',title:'文档内查找',en:'Find in document',group:1,keys:['mod+f']},{id:'ReplaceInDoc',title:'查找和替换',en:'Find and replace',group:1,keys:['mod+shift+h']},{id:'Print',title:'打印',en:'Print',group:1,keys:['mod+p']},
 ...[['Undo','撤销','Undo',['mod+z']],['Redo','重做','Redo',['mod+shift+z','mod+y']],['CopyMarkdown','复制为 Markdown','Copy as Markdown',/Mac/i.test(navigator.platform)?['mod+shift+c']:['mod+alt+shift+c']],['Link','插入链接','Insert link',['mod+k']]].map(([id,title,en,keys])=>({id,title,en,keys,group:2,editor:true} as Definition)),
 ...[['Bold','加粗','Bold','mod+b'],['Italic','斜体','Italic','mod+i'],['Underline','下划线','Underline','mod+u'],['Strike','删除线','Strikethrough','mod+shift+x'],['InlineCode','行内代码','Inline code',/Mac/i.test(navigator.platform)?'meta+ctrl+c':'ctrl+shift+c']].map(([id,title,en,key])=>({id,title,en,group:3,keys:[key],editor:true})),
 {id:'TurnText',title:'正文',en:'Text',group:4,keys:['mod+alt+0'],editor:true},...[1,2,3,4,5].map(n=>({id:'TurnH'+n,title:n+' 级标题',en:'Heading '+n,group:4,keys:['mod+alt+'+n],editor:true})),
 ...[['TurnOrdered','有序列表','Ordered list','mod+shift+7'],['TurnBullet','无序列表','Bulleted list','mod+shift+8'],['TurnTodo','任务列表','Task list','mod+shift+9'],['TurnCode','代码块','Code block','mod+alt+c'],['TurnQuote','引用','Quote','mod+shift+.'],['InsertDivider','分隔线','Divider',''],['InsertTable','插入表格','Insert table','mod+alt+a']].map(([id,title,en,key])=>({id,title,en,group:4,keys:key?[key]:[],editor:true})),
]
export const shortcutGroups=['应用与窗口','文档','编辑','文字样式','段落与块']
export type ShortcutMap=Record<string,string>
const validSequence=(value:string)=>!value||value.split(' ').length<=4&&/^(meta|ctrl|alt|mod)\+/.test(value)&&value.split(' ').every(stroke=>/^(?:(?:meta|ctrl|alt|shift|mod)\+)*[^+\s]+$/.test(stroke))
const storageKey='mws-shortcuts',listeners=new Set<()=>void>()
function load():ShortcutMap{try{const data=JSON.parse(localStorage.getItem(storageKey)||'{}');return Object.fromEntries(Object.entries(data).filter(([key,value])=>shortcutDefinitions.some(d=>d.id===key)&&typeof value==='string'&&value.length<200&&validSequence(value))) as ShortcutMap}catch{return {}}}
let current=load()
window.addEventListener('storage',e=>{if(e.key===storageKey){current=load();for(const notify of listeners)notify()}})
export function useShortcutMap(){return useSyncExternalStore(notify=>{listeners.add(notify);return()=>{listeners.delete(notify)}},()=>current)}
export function bindings(id:string,map=current){return Object.hasOwn(map,id)?map[id]?[map[id]]:[]:shortcutDefinitions.find(d=>d.id===id)?.keys||[]}
const keys=(stroke:string)=>stroke.split('+').map(s=>s.toLowerCase())
function equalStroke(a:string,b:string){const expand=(s:string)=>s.includes('mod+')?[s.replace('mod+','meta+'),s.replace('mod+','ctrl+')]:[s];return expand(a).some(x=>expand(b).some(y=>keys(x).sort().join('+')===keys(y).sort().join('+')))}
export function overlaps(a:string,b:string){const x=a.split(' '),y=b.split(' ');return !!a&&!!b&&x.slice(0,Math.min(x.length,y.length)).every((v,i)=>equalStroke(v,y[i]))}
export const shortcutConflicts=(id:string,value:string,map=current)=>shortcutDefinitions.filter(d=>d.id!==id&&bindings(d.id,map).some(key=>overlaps(key,value)))
export function setShortcut(id:string,value:string|null){if(value!==null&&!validSequence(value))throw new Error('无效快捷键');const map={...current};if(value===null)delete map[id];else map[id]=value;const targets=value===null?shortcutDefinitions.find(d=>d.id===id)?.keys||[]:value?[value]:[];for(const key of targets)for(const conflict of shortcutConflicts(id,key,map))map[conflict.id]='';publish(map)}
export function resetShortcuts(){publish({})}
function publish(value:ShortcutMap){localStorage.setItem(storageKey,JSON.stringify(value));current=value;for(const notify of listeners)notify()}
export function strokeOf(e:KeyboardEvent){if(['Control','Meta','Alt','Shift','Dead','Process','Unidentified'].includes(e.key)||e.isComposing)return '';const key=e.key===' '?'Space':e.key==='+'?'Plus':e.shiftKey&&(e.metaKey||e.ctrlKey)&&e.code==='Period'?'.':/^Digit[0-9]$/.test(e.code)?e.code.slice(5):/^Key[A-Z]$/.test(e.code)&&(e.metaKey||e.ctrlKey||e.altKey)?e.code.slice(3).toLowerCase():e.key.length===1?e.key.toLowerCase():e.key;return [e.metaKey?'meta':'',e.ctrlKey?'ctrl':'',e.altKey?'alt':'',e.shiftKey?'shift':'',key].filter(Boolean).join('+')}
export function shortcutPretty(value:string){if(!value)return '未设置';const mac=/Mac/i.test(navigator.platform);const names:Record<string,string>={mod:mac?'⌘':'Ctrl',meta:mac?'⌘':'Win',ctrl:mac?'⌃':'Ctrl',alt:mac?'⌥':'Alt',shift:mac?'⇧':'Shift',arrowleft:'←',arrowright:'→',arrowup:'↑',arrowdown:'↓',escape:'Esc',space:'Space',enter:mac?'↩':'Enter',backspace:mac?'⌫':'Backspace',delete:mac?'⌦':'Delete',tab:mac?'⇥':'Tab'};return value.split(' ').map(stroke=>keys(stroke).map(v=>names[v]||(v.length===1?v.toUpperCase():v[0].toUpperCase()+v.slice(1))).join(mac?' ':'+')).join('  →  ')}
export const shortcutHint=(id:string)=>shortcutPretty(bindings(id)[0]||'')
export function useShortcutDispatcher(actions:Record<string,(titleTarget:boolean)=>boolean|void>,enabled=true){
 const actionRef=useRef(actions);actionRef.current=actions;useShortcutMap()
 const enabledRef=useRef(enabled);enabledRef.current=enabled
 useEffect(()=>{let pending:string[]=[],timer:ReturnType<typeof setTimeout>;const clear=()=>{pending=[];clearTimeout(timer)}
 const handler=(e:KeyboardEvent)=>{if(!enabledRef.current){clear();return}if(e.defaultPrevented||e.repeat||e.isComposing||document.documentElement.dataset.shortcutRecording==='true')return;const stroke=strokeOf(e);if(!stroke)return
 const target=e.target as Element|undefined
 if(isMacLineMovement(e)&&target?.closest?.('.doc-title,.writing-area')){clear();return}
 if(target?.closest?.('.writing-board')){clear();return}
 const editorTarget=!!target?.closest?.('.writing-area'),titleTarget=target?.matches?.('textarea.doc-title')===true
 const candidates=shortcutDefinitions.filter(d=>!d.editor||editorTarget||titleTarget&&(d.id==='Undo'||d.id==='Redo'))
 let sequence=[...pending,stroke];let found=candidates.flatMap(d=>bindings(d.id).filter(key=>overlaps(sequence.join(' '),key)).map(key=>({d,key})));if(!found.length&&pending.length){clear();sequence=[stroke];found=candidates.flatMap(d=>bindings(d.id).filter(key=>overlaps(stroke,key)).map(key=>({d,key})))}
 const complete=found.find(x=>x.key.split(' ').length===sequence.length);if(complete){clear();const handled=actionRef.current[complete.d.id]?.(titleTarget);if(handled!==false&&actionRef.current[complete.d.id]){e.preventDefault();e.stopImmediatePropagation();return}}
 else if(found.length){pending=sequence;e.preventDefault();e.stopImmediatePropagation();clearTimeout(timer);timer=setTimeout(clear,1200);return}
 // A removed or rebound command must not fall through to an editor/browser default.
 const removed=candidates.some(d=>Object.hasOwn(current,d.id)&&d.keys.some(key=>equalStroke(key,stroke)));if(removed||editorTarget&&['mod+e','mod+shift+b'].some(key=>equalStroke(key,stroke))){e.preventDefault();e.stopImmediatePropagation()}
 }
 window.addEventListener('keydown',handler,true);window.addEventListener('blur',clear);return()=>{clear();window.removeEventListener('keydown',handler,true);window.removeEventListener('blur',clear)}},[])
}

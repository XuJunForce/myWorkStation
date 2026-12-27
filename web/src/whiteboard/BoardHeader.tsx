import {useEffect,useState,type RefObject} from 'react'
import {useHoverMenu} from './useHoverMenu'
import {
  Check,ChevronDown,ChevronRight,CirclePlus,Download,ExternalLink,Grid2X2,Languages,
  Link,Magnet,MousePointer2,Paintbrush,PanelLeft,PenLine,Scan,Upload,View,
  LayoutTemplate,FolderOpen,Search,Settings2,CircleHelp,MousePointerSquareDashed,Image,
} from 'lucide-react'
import {Btn,Swatches,type Panel} from './Controls'
import {ToolIcon,BoardIcon} from './BoardIcons'
import type {Settings} from './useBoardPointer'
import type {Scene} from './model'

type Props={
  panel:Panel;show:(p:Panel)=>void;source?:string;scene:Scene;status:string
  readOnly:boolean;editable:boolean;changeMode:(reading:boolean)=>void;finish:()=>void
  rename:boolean;startRename:()=>void;nameInput:RefObject<HTMLInputElement|null>;saveName:()=>void
  prefs:Settings;setPrefs:(next:Settings)=>void;paint:(color:string)=>void
  importFile:()=>void;exportFile:()=>void;copyImage:()=>void;find:(replace?:boolean)=>void
  copyLink?:()=>void;comment?:()=>void;count?:number
}
const visibleSettings=[
  ['cursors','协作者光标',MousePointer2],['rapid','快捷创建',CirclePlus],['grid','网格背景',Grid2X2],
  ['precise','精准框选',MousePointerSquareDashed],['size','显示尺寸',Scan],['toolbar','显示工具栏',PanelLeft],
] as const

export function BoardHeader(p:Props){
  const {panel,show,readOnly,scene,prefs,source}=p
  const [paint,setPaint]=useState(false)
  const settings=useHoverMenu(panel,'settings',show)
  useEffect(()=>{if(panel!=='menu')setPaint(false)},[panel])
  function toggle(next:Panel){
    settings.pin()
    show(next===panel?null:next)
  }
  const mode=readOnly?'阅读':'编辑'
  const enabled=!!scene.items.length
  const flip=(key:keyof Settings)=>p.setPrefs({...prefs,[key]:!prefs[key]})
  return <>
    <div className="wb-header">
      <div className="wb-titlebar wb-float">
        <Btn label="退出画板" className="wb-exit" onClick={p.finish}><ToolIcon name="close" size={16}/><span>退出</span></Btn>
        <div className="wb-sep"/>
        <Btn label="画板菜单" className="wb-board-menu" active={panel==='menu'} expanded={panel==='menu'} onClick={()=>toggle('menu')}><BoardIcon/></Btn>
        {p.rename?<input ref={p.nameInput} aria-label="画板名称" defaultValue={scene.title} maxLength={120} onBlur={p.saveName}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.blur()}}}/>:
          <button className="wb-title" title={readOnly?scene.title:'重命名画板'} aria-label={readOnly?scene.title:'重命名画板'}
            onClick={p.startRename} disabled={readOnly}>{scene.title}</button>}
      </div>
      <span className="wb-status" role="status">{p.status}</span>
      <div className="wb-global wb-float">
        {p.copyLink&&<Btn label="分享" className="wb-share" expanded={panel==='share'} onClick={()=>toggle('share')}>
          <ToolIcon name="link" size={14}/><span>分享</span>
        </Btn>}
        {p.editable&&<Btn label={mode} className="wb-mode" expanded={panel==='mode'} active={panel==='mode'} onClick={()=>toggle('mode')}>
          {readOnly?<View size={16}/>:<ToolIcon name="edit" size={16}/>}<span>{mode}</span><ChevronDown size={13}/>
        </Btn>}
        {p.editable&&<div className="wb-sep"/>}
        <Btn label="查找" active={panel==='find'} onClick={()=>panel==='find'?show(null):p.find()}><ToolIcon name="search" size={20}/></Btn>
        {p.comment&&<Btn label="画板评论" className="wb-discussions" active={panel==='comments'||panel==='comment'} onClick={p.comment}>
          <ToolIcon name="threads" size={20}/>{!!p.count&&<b>{p.count>99?'99+':p.count}</b>}
        </Btn>}
        <div {...settings.trigger}>
          <Btn label="画板设置" className="wb-menu-toggle" expanded={panel==='settings'} active={panel==='settings'} onClick={settings.toggle}>
            <ToolIcon name="more" size={20}/>
          </Btn>
        </div>
      </div>
    </div>
    {panel==='mode'&&<div className="wb-mode-menu wb-float" role="menu" aria-label="画板模式">
      <button className="wb-row" aria-label="切换到编辑模式" onClick={()=>p.changeMode(false)}>
        <PenLine size={16}/>编辑{!readOnly&&<Check size={16}/>}
      </button>
      <button className="wb-row" aria-label="切换到阅读模式" onClick={()=>p.changeMode(true)}>
        <View size={16}/>阅读{readOnly&&<Check size={16}/>}
      </button>
    </div>}
    {panel==='settings'&&<div className="wb-settings wb-float" role="region" aria-label="画板更多操作"
      {...settings.content} onPointerDown={settings.pin}>
      {visibleSettings.filter(([key])=>!readOnly||key==='cursors'||key==='grid').map(([key,label,Icon])=>
        <button type="button" className="wb-row" key={key} role="switch" aria-checked={prefs[key]} onClick={()=>flip(key)}>
          <Icon size={16}/>{label}<i className="wb-switch"/>
        </button>)}
      <div className="wb-sep"/>
      <button className="wb-row" onClick={()=>show('translate')}><Languages/>翻译为<ChevronRight/></button>
      {!readOnly&&<button className="wb-row" aria-label="导入画板" onClick={p.importFile}><Upload/>导入</button>}
      <button className="wb-row" disabled={!enabled} onClick={p.exportFile}><Download/>导出<ChevronRight/></button>
    </div>}
    {panel==='share'&&<div role="region" aria-label="分享画板" className="wb-share-menu wb-float">
      <button className="wb-row" disabled={!enabled} onClick={p.copyLink}><Link/>复制画板链接</button>
      <button className="wb-row" disabled={!enabled} onClick={p.copyImage}><Image/>复制为图片</button>
      <button className="wb-row" disabled={!enabled} onClick={p.exportFile}><Download/>导出画板</button>
      <p className="wb-subtitle">链接仅供本机工作站打开</p>
    </div>}
    {panel==='menu'&&<div className="wb-title-menu wb-float" role="menu">
      {!readOnly&&<>
        <button className="wb-row" onClick={p.startRename}><PenLine/>重命名</button>
        <button className="wb-row" onClick={()=>show('templates')}><LayoutTemplate/>模板库</button>
        <button className="wb-row" onClick={p.importFile}><FolderOpen/>导入画板或图片</button>
      </>}
      <button className="wb-row" onClick={()=>p.find(!readOnly)}><Search/>{readOnly?'查找':'查找和替换'}</button>
      <button className="wb-row" disabled={!enabled} onClick={p.exportFile}><Download/>导出画板</button>
      {source&&<a className="wb-row wb-source" href={source} target="_blank" rel="noopener noreferrer" title="查看飞书原图" aria-label="查看飞书原图"><ExternalLink/>查看飞书原图</a>}
      <div className="wb-sep"/>
      {!readOnly&&<>
        <button className="wb-row" role="switch" aria-checked={prefs.snap} onClick={()=>flip('snap')}><Magnet/>智能对齐<i className="wb-switch"/></button>
        <button className="wb-row" onClick={()=>setPaint(!paint)}><Paintbrush/>画布背景<i className={scene.background==='none'?'wb-none':'wb-paint-chip'} style={{backgroundColor:scene.background}}/><ChevronDown/></button>
        {paint&&<Swatches label="画布颜色" value={scene.background} onChange={p.paint}/>}
      </>}
      <button className="wb-row" onClick={()=>show('settings')}><Settings2/>更多设置</button>
      <button className="wb-row" onClick={()=>show('help')}><CircleHelp/>快捷键</button>
      {!!p.status&&<div className="wb-subtitle">{p.status}</div>}
    </div>}
  </>
}


import { ApplicationCenter } from './ApplicationCenter'
import { useState, type ReactNode } from 'react'
import { UsersRound, Bell, Blocks, Check, CircleHelp, Ellipsis, Expand, Inbox, Minimize2, Monitor, Moon, Plus, Settings, ShieldCheck, Sun } from 'lucide-react'
import { DMAvatar, DMMenu } from './DirectMessages'
import { MemberModal } from './MembersView'
import type { Agent } from './agentWorkspaceApi'
import type { Preferences } from './preferences'

type MenuLink = {
  label: string
  icon: ReactNode
  action: () => void
  checked?: boolean
}

function RailMenu({ label, title, icon, items }: {
  label: string
  title?: string
  icon: ReactNode
  items: MenuLink[]
}) {
  const [menu, open] = useState<{ x: number; y: number; trigger: HTMLButtonElement }>()
  return <>
    <button className="raft-rail-icon" type="button" title={label} aria-label={label}
      aria-haspopup="menu" aria-expanded={!!menu} onClick={event => {
        const trigger = event.currentTarget
        const bounds = trigger.getBoundingClientRect()
        open(menu ? undefined : { x: bounds.right + 10, y: bounds.top, trigger })
      }}>
      {icon}
    </button>
    {menu && <DMMenu position={menu} label={label} onClose={() => open(undefined)}>
      {title && <strong className="rc-menu-title">{title}</strong>}
      {items.map(item => <button key={item.label} type="button" className="rc-rail-command"
        role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked}
        onClick={() => {
          open(undefined)
          menu.trigger.focus({ preventScroll: true })
          item.action()
        }}>
        {item.icon}<span>{item.label}</span>{item.checked && <Check/>}
      </button>)}
    </DMMenu>}
  </>
}

export function AgentApplications({ agents, show, create }: {
  agents: Agent[]; show: (id: string) => void; create: () => void
}) {
  const local = agents.filter(agent => !agent.archived && agent.runtime !== 'external')
  const [center,showCenter]=useState(false)
  return <><RailMenu label="应用" title="工作区应用与技能" icon={<Blocks/>}
    items={[{label:'管理应用',icon:<Blocks/>,action:()=>showCenter(true)},...local.map(agent => ({
      label: agent.name, icon: <DMAvatar agent={agent} badge={false}/>, action: () => show(agent.id)
    })), ...(!local.length?[{ label:'新建 Agent 队友', icon:<Plus/>, action:create }]:[])]}/>
    {center&&<ApplicationCenter agents={agents} close={()=>showCenter(false)}/>}</>
}

export function RailMore({ create, inbox, approvals }: {
  create: () => void; inbox: () => void; approvals: () => void
}) {
  return <RailMenu label="更多" icon={<Ellipsis/>} items={[
    { label: '新建 Agent 队友', icon: <Plus/>, action: create },
    { label: '收件箱', icon: <Inbox/>, action: inbox },
    { label: '待审批', icon: <ShieldCheck/>, action: approvals }
  ]}/>
}

export type AppearanceControl = {
  appearance: Preferences['appearance']
  onAppearance: (appearance: Preferences['appearance']) => void
}

export function RailSettings({ appearance, onAppearance, focusMode, toggleFocus, notifications, manage }: AppearanceControl & {
  focusMode: boolean; toggleFocus: () => void; notifications:()=>void; manage:()=>void
}) {
  const [help, showHelp] = useState(false)
  return <>
    <button type="button" className="raft-rail-icon" title="帮助" aria-label="帮助" aria-haspopup="dialog"
      onClick={() => showHelp(true)}><CircleHelp/></button>
    {help && <MemberModal title="多 Agent 帮助" onClose={() => showHelp(false)}>
      <dl className="rc-rail-help">
        <dt>查看运行状态</dt>
        <dd>右上角的头像和数字表示有多少位 Agent 正在处理消息或排队。点击头像查看名单，再点成员可查看用时、定位消息或停止本轮回复。</dd>
        <dt>查看资料和技能</dt>
        <dd>点击消息中的 @名字 打开资料，或用左侧的「应用」按 Agent 查找技能。</dd>
        <dt>更改任务状态</dt>
        <dd>点击状态标签，用方向键选择，回车确认，Esc 取消。手动更改状态不会启动新一轮执行。</dd>
        <dt>调整分栏</dt>
        <dd>拖动分隔线改变宽度，双击恢复默认。点击左下角「设置」切换外观或专注模式。</dd>
      </dl>
    </MemberModal>}
    <RailMenu label="外观设置" title="工作站外观" icon={<Settings/>} items={[
      { label: '跟随系统', icon: <Monitor/>, checked: appearance === 'system', action: () => onAppearance('system') },
      { label: '浅色', icon: <Sun/>, checked: appearance === 'light', action: () => onAppearance('light') },
      { label: '深色', icon: <Moon/>, checked: appearance === 'dark', action: () => onAppearance('dark') },
      { label: '通知设置', icon: <Bell/>, action: notifications },
      { label: '工作区设置', icon:<UsersRound/>,action:manage },
      { label: focusMode ? '退出专注模式' : '专注模式', icon: focusMode ? <Minimize2/> : <Expand/>, action: toggleFocus }
    ]}/>
  </>
}

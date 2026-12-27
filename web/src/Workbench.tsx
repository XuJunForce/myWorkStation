import {createContext, useContext, useLayoutEffect, useRef} from 'react'
import {Activity, ArrowUpRight, BookOpen, BotMessageSquare, LayoutGrid, MessagesSquare, Moon, NotebookPen, Settings, SquareTerminal, Sun} from 'lucide-react'
import {shortcutHint} from './shortcuts'

export const workspaces = {
  writing: {name: '写作空间', icon: NotebookPen, description: '撰写文档，整理笔记与文件夹'},
  monitor: {name: '数据监控', icon: Activity, description: '查看实时指标，追踪异常趋势'},
  agents: {name: '多 Agent', icon: MessagesSquare, description: '与多位 Agent 讨论、分配任务'},
  bots: {name: 'Bots', icon: BotMessageSquare, description: '与个人助手对话，安排自动化'},
  knowledge: {name: '知识问答', icon: BookOpen, description: '基于文档提问，查阅引用来源'},
  dpsk: {name: 'DPSK', icon: SquareTerminal, description: '打开 DeepSeek Harness 编程环境'},
}
export type WorkspaceMode = keyof typeof workspaces
export const ReturnToWorkbench = createContext<() => void>(() => {})

export function WorkbenchButton() {
  const onReturn = useContext(ReturnToWorkbench)
  return (
    <button type="button" className="workbench-back" onClick={onReturn}
      aria-label="返回工作台" title={'返回工作台 · ' + shortcutHint('GoHome')}>
      <LayoutGrid size={17} aria-hidden="true" />
    </button>
  )
}

type ToolsProps = {dark: boolean; onToggleTheme: () => void; onOpenSettings: () => void}

export function WorkbenchTools({dark, onToggleTheme, onOpenSettings}: ToolsProps) {
  return (
    <div className="workbench-tools">
      <button type="button" aria-label="切换深色模式" aria-pressed={dark}
        title={dark ? '切换到浅色模式' : '切换到深色模式'} onClick={onToggleTheme}>
        {dark ? <Sun size={18} /> : <Moon size={18} />}
      </button>
      <button type="button" aria-label="设置" title="设置" onClick={onOpenSettings}><Settings size={18} /></button>
    </div>
  )
}

type WorkbenchProps = ToolsProps & {
  onSelect: (mode: WorkspaceMode) => void
  previous?: WorkspaceMode
  writingHref: string
  alerts: number
}

export function Workbench({onSelect, previous, writingHref, alerts, ...tools}: WorkbenchProps) {
  const returnCard = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => { returnCard.current?.focus() }, [])

  return (
    <div className="workbench">
      <div className="workbench-content">
        <header>
          <h1><img src="/brand/workbench-cat.png" alt="" draggable={false} />myWorkStation</h1>
          <WorkbenchTools {...tools} />
        </header>
        <nav aria-label="工作台主导航">
          {(Object.keys(workspaces) as WorkspaceMode[]).map(mode => {
            const {name, icon: Icon, description} = workspaces[mode]
            return (
              <a key={mode} className="workbench-card" data-workspace={mode}
                ref={previous === mode ? returnCard : undefined}
                href={mode === 'writing' ? writingHref : '/' + mode}
                aria-label={name} aria-describedby={'summary-' + mode}
                onClick={event => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  onSelect(mode)
                }}>
                <span className="workbench-icon"><Icon size={29} strokeWidth={1.8} aria-hidden="true" /></span>
                <ArrowUpRight className="workbench-arrow" size={18} aria-hidden="true" />
                <strong>{name}</strong>
                <span id={'summary-' + mode} className="workbench-summary">
                  {mode === 'monitor' && alerts > 0
                    ? <><span className="workbench-alert" />{alerts} 项指标异常，查看监控详情</>
                    : description}
                </span>
              </a>
            )
          })}
        </nav>
      </div>
    </div>
  )
}

import React from 'react'
import { FileText, Activity, Bot, BookOpen, Sun, Moon, Settings } from 'lucide-react'

export type WorkspaceMode = 'writing' | 'monitor' | 'agents' | 'dpsk' | 'knowledge'

export type ActivityBarProps = {
  workspaceMode: WorkspaceMode
  onSelectMode: (mode: WorkspaceMode) => void
  onBrandClick: () => void
  monitorHasIssue?: boolean
  agentHasNotice?: boolean
  dark: boolean
  onToggleTheme: () => void
  onOpenSettings: () => void
}

export function ActivityBar({
  workspaceMode,
  onSelectMode,
  onBrandClick,
  monitorHasIssue,
  agentHasNotice,
  dark,
  onToggleTheme,
  onOpenSettings
}: ActivityBarProps) {
  return (
    <aside className="activity-bar" aria-label="工作台主导航">
      <div className="activity-bar-top">
        <button
          type="button"
          className="activity-brand"
          onClick={onBrandClick}
          title="myWorkStation 主页"
          aria-label="myWorkStation 主页"
        >
          <img className="activity-brand-icon" src="/brand/workbench-cat.png" alt="" width={36} height={36} draggable={false} />
        </button>

        <div className="activity-tabs" role="tablist" aria-label="工作台能力切换">
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'writing'}
            className={`activity-tab-btn ${workspaceMode === 'writing' ? 'active' : ''}`}
            onClick={() => onSelectMode('writing')}
            title="写作空间"
            aria-label="写作空间"
          >
            <FileText size={18} />
            <span className="activity-tab-label">写作空间</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'monitor'}
            className={`activity-tab-btn ${workspaceMode === 'monitor' ? 'active' : ''}`}
            onClick={() => onSelectMode('monitor')}
            title="数据监控"
            aria-label="数据监控"
          >
            <Activity size={18} />
            <span className="activity-tab-label">数据监控</span>
            {monitorHasIssue && <i className="activity-tab-dot warning" />}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'agents'}
            className={`activity-tab-btn ${workspaceMode === 'agents' ? 'active' : ''}`}
            onClick={() => onSelectMode('agents')}
            title="多 Agent"
            aria-label="多 Agent"
          >
            <Bot size={18} />
            <span className="activity-tab-label">多 Agent</span>
            {agentHasNotice && <i className="activity-tab-dot" />}
          </button>
          <button type="button" role="tab" aria-selected={workspaceMode === 'knowledge'}
            className={`activity-tab-btn ${workspaceMode === 'knowledge' ? 'active' : ''}`}
            onClick={() => onSelectMode('knowledge')} title="知识问答" aria-label="知识问答">
            <BookOpen size={18}/><span className="activity-tab-label">知识问答</span>
          </button>
          <button type="button" role="tab" aria-selected={workspaceMode === 'dpsk'}
            className={`activity-tab-btn ${workspaceMode === 'dpsk' ? 'active' : ''}`}
            onClick={() => onSelectMode('dpsk')} title="DPSK · DeepSeek Harness" aria-label="DPSK">
            <span aria-hidden="true" style={{fontSize: 13, fontWeight: 750}}>DS</span>
            <span className="activity-tab-label">DPSK</span>
          </button>
        </div>
      </div>

      <div className="activity-bar-bottom">
        <button
          type="button"
          className="activity-tool-btn"
          aria-label="切换深色模式"
          title="切换深色模式"
          onClick={onToggleTheme}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>

        <button
          type="button"
          className="activity-tool-btn"
          aria-label="设置"
          title="设置"
          onClick={onOpenSettings}
        >
          <Settings size={17} />
        </button>

        <div className="activity-status-indicator" title="本地工作空间 · 就绪">
          <span className="activity-pulse-dot" />
        </div>
      </div>
    </aside>
  )
}

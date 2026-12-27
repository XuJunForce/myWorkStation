import { type Agent, type AgentTrace, type InboxItem, type TaskStatus } from './agentWorkspaceApi'

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '待办',
  in_progress: '进行中',
  waiting: '等待协作',
  paused: '已暂停',
  blocked: '受阻',
  in_review: '待审核',
  done: '已完成',
  closed: '已关闭'
}

export const STATUS_EN: Record<TaskStatus, string> = {
  todo: 'Todo',
  in_progress: 'In Progress',
  waiting: 'Waiting',
  paused: 'Paused',
  blocked: 'Blocked',
  in_review: 'In Review',
  done: 'Done',
  closed: 'Closed'
}

export const SOURCE_LABEL: Record<InboxItem['source'], string> = {
  doc_comment: '文档评论',
  monitor_alert: '监控告警',
  document: '文档',
  manual: '手动投递'
}

export const ACTION_LABEL: Record<string, string> = {
  receive: '默认接待',
  routing_config: '更新路由',
  subtask: '委派子任务',
  consultation: '请教队友',
  wait_children: '等待子任务',
  resume_parent: '汇总子任务',
  request_takeover: '申请接管',
  accept_takeover: '同意接管',
  reject_takeover: '拒绝接管',
  takeover_rejected: '接管未生效',
  claim_rejected: '认领未生效',
  stale_job: '跳过旧队列任务',
  stale_result: '丢弃旧执行结果',
  dispatch_rejected: '派发未成功',
  interrupted: '执行中断',
  pause_task: '暂停任务',
  resume_task: '继续任务',
  stop_turn: '停止本轮回复',
  recall_message: '撤回消息',
  reminder_fired: '提醒已触发',
  reminder_rejected: '提醒未创建',
  assign: '指派',
  claim: '认领',
  run: '执行',
  silent: '未发言',
  handoff: '交接',
  memory: '写入记忆',
  forget: '删除记忆',
  request_approval: '请求审批',
  approve: '审批通过',
  reject: '驳回',
  complete: '完成',
  close: '关闭',
  reopen: '重新打开',
  status: '调整状态',
  classify: '分拣',
  dismiss: '忽略',
  guard: '循环保护',
  convert_to_task: '转为任务',
  create_task: '新建任务',
  edit_task: '编辑任务',
  delete_task: '删除任务',
  create_agent: '创建 Agent',
  lifecycle: '生命周期',
  archive_agent: '归档 Agent',
  delete_agent: '删除 Agent'
}

export const hhmm = (s?: string) => (s ? new Date(s).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '')

export const dayTime = (s?: string) => (s ? new Date(s).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

// A role is shown next to the model. Keep multi-paragraph instructions in the profile.
export function shortSpecialty(description: string) {
  const role = (description || '').split(/[。！？；\n]|[.!?]\s/, 1)[0].trim()
  const chars = Array.from(role)
  return chars.length > 22 ? chars.slice(0, 21).join('') + '…' : role
}

// Keep unknown provider and user-defined model identifiers intact.
export function modelLabel(model?: string) {
  return (model || '').replace(/^gpt-(\d[\d.]*)-(sol|astra)$/i, (_, version: string, family: string) =>
    'GPT-' + version + '-' + family.charAt(0).toUpperCase() + family.slice(1).toLowerCase())
}

export function executionLabel(t: AgentTrace) {
  if (t.execution==='mock') return '离线模拟'
  const source = t.execution==='custom' ? '自定义命令' : t.execution==='cli' ?
    (t.runtime==='codex'?'Codex CLI':(t.runtime || '')+' CLI') : ''
  return [source, modelLabel(t.model), t.reasoning, t.imageCount && t.imageCount+' 张图片'].filter(Boolean).join(' · ')
}

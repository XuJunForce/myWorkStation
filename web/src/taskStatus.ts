import type { AgentTask, TaskStatus } from './agentWorkspaceApi'
import { STATUS_LABEL } from './agentWorkspaceLabels'

// Only these five states are manual destinations. Waiting for a child,
// reporting a blocker and requesting review remain execution events.
export type BoardStatus = Exclude<TaskStatus, 'waiting' | 'blocked' | 'in_review'>
export const BOARD_COLUMNS: { status: BoardStatus; label: string; states: TaskStatus[] }[] = [
  { status: 'paused', label: '暂缓', states: ['paused', 'waiting', 'blocked'] },
  { status: 'todo', label: '待办', states: ['todo'] },
  { status: 'in_progress', label: '进行中', states: ['in_progress', 'in_review'] },
  { status: 'done', label: '完成', states: ['done'] },
  { status: 'closed', label: '已关闭', states: ['closed'] }
]
export const TASK_STATUSES: TaskStatus[] = BOARD_COLUMNS.flatMap(c => c.states)
export const BOARD_STATUS_LABEL: Record<TaskStatus, string> = {
  ...STATUS_LABEL, paused: '暂缓', in_review: '等你确认', done: '完成'
}
export const stateLabel = (state: TaskStatus) => BOARD_STATUS_LABEL[state]

export function boardColumn(status: TaskStatus): BoardStatus {
  return BOARD_COLUMNS.find(c => c.states.includes(status))?.status ?? 'todo'
}

export function canMoveTask(task: AgentTask, status: BoardStatus) {
  if (task.status === status) return false
  if (status === 'closed') return true
  if (task.status === 'paused' && task.pausedBy && task.pausedBy !== task.id) return false
  if (task.status === 'in_review' && task.approval?.state === 'pending') return false
  return true
}

// Deliberately distinct from "继续任务", which schedules the worker again.
export function taskStatusAction(task: AgentTask, status: BoardStatus) {
  return { action: 'status', status, fromStatus: task.status }
}

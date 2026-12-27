import { useSyncExternalStore } from 'react'

export type AgentDraft = {
  notifyOnce?: string[]
  text: string
  files: File[]
  quoteId: string
  asTask: boolean
  requireApproval: boolean
}

const storageKey = 'mws-agent-drafts-v1'
const emptyDraft: AgentDraft = { notifyOnce: [], text: '', files: [], quoteId: '', asTask: false, requireApproval: false }

// File handles stay in this tab only, across conversation and workspace switches.
// Text survives a reload, without sharing unsent private messages between tabs.
function restoreDrafts() {
  const result = new Map<string, AgentDraft>()
  try {
    const stored = JSON.parse(sessionStorage.getItem(storageKey) || '{}')
    for (const [key, value] of Object.entries(stored)) {
      const draft = value as AgentDraft
      if (typeof draft?.text === 'string') {
        const quoteId = typeof draft.quoteId === 'string' ? draft.quoteId : ''
        result.set(key, {
          text: draft.text,
          notifyOnce: Array.isArray(draft.notifyOnce) ? draft.notifyOnce.filter(id=>typeof id==='string') : [],
          asTask: !!draft.asTask,
          requireApproval: !!draft.requireApproval,
          quoteId,
          files: []
        })
      }
    }
  } catch {}
  return result
}

let drafts = restoreDrafts()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const snapshot = () => drafts

export function useAgentDrafts() {
  return useSyncExternalStore(subscribe, snapshot)
}

export function getDraft(scope: string): AgentDraft {
  return drafts.get(scope) || emptyDraft
}

export function updateDraft(scope: string, patch: Partial<AgentDraft>) {
  if (!scope) return
  const next = { ...getDraft(scope), ...patch }
  if(!next.text) next.notifyOnce=[]
  drafts = new Map(drafts)
  if (next.text || next.files.length || next.asTask || next.requireApproval || next.quoteId) drafts.set(scope, next)
  else drafts.delete(scope)
  try {
    const text = Array.from(drafts, ([id, { files, ...draft }]) => [id, draft])
    if (text.length) sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(text)))
    else sessionStorage.removeItem(storageKey)
  } catch {}
  listeners.forEach((listener) => listener())
}

export function discardDraft(scope: string) {
  updateDraft(scope, emptyDraft)
}

export function clearSentDraft(scope: string, sent: AgentDraft) {
  const current = getDraft(scope)
  if (current === sent) {
    updateDraft(scope, emptyDraft)
    return
  }
  // A late response or save retry must not erase changes made in the meantime.
  const sentFiles = new Set(sent.files)
  updateDraft(scope, {
    // Only consume the one-time recipients of the acknowledged draft.
    notifyOnce: current.notifyOnce?.filter(id => !sent.notifyOnce?.includes(id)),
    files: current.files.filter((file) => !sentFiles.has(file)),
    quoteId: current.quoteId === sent.quoteId ? '' : current.quoteId,
    text: current.text === sent.text ? '' : current.text
  })
}

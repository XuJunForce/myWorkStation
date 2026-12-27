import {
  createStoredWebRuntimeEnvironment,
  readStoredWebRuntimeEnvironment,
  saveStoredWebRuntimeEnvironment,
} from './pairing/web-runtime-environment'
import { parseWebPairingInput } from './pairing/web-pairing'
import { pairingRevisionOf } from './runtime/client/web-runtime-session'
import { SETTINGS_STORAGE_KEY, readJson, writeJson } from './preload-api/web-storage'

const endpoint = new URL('/api/bots/agec/socket', location.origin)
endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'

export function reportError(error: unknown): void {
  const message = error instanceof Error ? error.message : '无法连接 Bots'
  window.parent.postMessage({ type: 'bots:error', message }, location.origin)
}

async function pair(keyless: number | null): Promise<null> {
  const stored = readStoredWebRuntimeEnvironment()
  // The endpoint is local to this origin. Keep the paired device, pinned host and
  // credentials when upgrading an existing browser to the renamed gateway.
  const previous = new URL('/api/bots/orca/socket', endpoint)
  if (stored?.endpoints[0]?.endpoint === previous.href) {
    stored.endpoints[0].endpoint = endpoint.href
    saveStoredWebRuntimeEnvironment(stored)
  }
  const reuse = stored && pairingRevisionOf(stored) !== keyless && stored.endpoints[0]?.endpoint === endpoint.href
  const response = await fetch('/api/bots/agec/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workstation-Bots': '1' },
    cache: 'no-store',
    body: JSON.stringify({ deviceId: reuse ? stored.pairedDeviceId : undefined }),
  })
  if (!response.ok) throw new Error('无法连接本机 Bots 服务')
  const session = await response.json()
  if (reuse && session.reuse) return null
  const offer = parseWebPairingInput(session.offer)
  if (offer?.scope !== 'runtime') throw new Error('本机 Bots 配对失败')
  // Keep Orca's device keys and host identity. The reverse proxy only relays encrypted frames.
  saveStoredWebRuntimeEnvironment(
    createStoredWebRuntimeEnvironment({
      name: session.name,
      offer: { ...offer, endpoint: endpoint.href },
      previousEnvironment: stored,
    })
  )
  return null
}

export async function prepareBrowser(keyless: number | null): Promise<null> {
  const theme = new URLSearchParams(location.search).get('theme')
  // Start with the same sidebar sections as the desktop. Thereafter keep
  // the user's selections (including changes from the sidebar context menu).
  const stored = readJson<Record<string, unknown>>(SETTINGS_STORAGE_KEY, {})
  writeJson(SETTINGS_STORAGE_KEY, {
    uiLanguage: 'zh',
    experimentalAppRail: false,
    experimentalActivityCenter: false,
    showBotsSection: true,
    showProjectsSection: true,
    showThreadsSection: true,
    showMobileButton: true,
    floatingTerminalEnabled: true,
    floatingTerminalTriggerLocation: 'floating-button',
    ...stored,
    ...(theme === 'light' || theme === 'dark' ? { theme } : {}),
  })
  return navigator.locks ? navigator.locks.request('mws-orca-pair', () => pair(keyless)) : pair(keyless)
}

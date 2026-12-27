// A paired web renderer has no desktop IPC account of its own. The same host that
// enforces bots.teamShares.* checks the account flag and the Cloud shares route.
import { teamSharingOn } from '../bots/team-share/team-sharing-switch'
import { sharedBotsCloud, sharesSupported } from '../bots/shared-with-me/shared-bots-cloud'
import type { OrcaServerSignIn } from '../orca-profiles/orca-server-sign-in'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

let last: { owner: string; until: number; result: Promise<boolean> } | undefined

export async function workstationAccountStatus(server: OrcaServerSignIn, runtime: OrcaRuntimeService) {
  const status = server.status()
  const cloud = runtime.getConnectorCloud()
  if (status.state !== 'signed-in' || !status.userId || !cloud || !teamSharingOn()) {
    last = undefined
    return status
  }
  const owner = JSON.stringify([status.userId, status.orgId])
  if (last?.owner !== owner || last.until < Date.now()) {
    const result = sharedBotsCloud(cloud)
      .mine()
      .then(
        (answer) => sharesSupported(answer, null) === true,
        () => false
      )
    last = { owner, until: Date.now() + 60000, result }
  }
  const offered = await last.result
  const current = server.status()
  if (
    !offered ||
    current.state !== 'signed-in' ||
    current.userId !== status.userId ||
    current.orgId !== status.orgId ||
    !teamSharingOn()
  )
    return current
  return { ...current, workstationSharingOffered: true }
}

import { useModelRolesStore, useSessionsStore } from '@/state'
import { resolveRoleModelName, roleShown } from './roleModelText'
import { useCyclingRole, useSessionRoles } from './roleCycleStore'

/** The current and the next-turn values the merged pill, its tooltip and the role switcher all read. */
export function useRoleModelDisplay(sessionId: string) {
  const session = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId))
  const cycling = useCyclingRole(sessionId)
  const roles = useSessionRoles(sessionId)
  const catalog = useModelRolesStore((s) => s.catalogs.chat)
  const pending = session?.pendingSelection
  const lastModel = session?.lastModel
  const currentModelName = lastModel ? lastModel.name?.trim() || lastModel.id : null
  const current = roleShown(session?.currentRole, Boolean(session?.pinned), currentModelName)
  const nextRole = cycling ?? pending?.role ?? null
  let shown = current
  if (nextRole) shown = roleShown(nextRole, false, resolveRoleModelName(nextRole, roles, catalog))
  else if (pending?.model) {
    const match = (catalog ?? []).find((entry) => entry.provider === pending.model!.provider && entry.id === pending.model!.modelId)
    shown = roleShown(null, true, match?.name ?? pending.model.modelId)
  }
  const queued = Boolean(pending?.role || pending?.model)
  return { session, current, shown, queued, nextRole, stopped: session?.status === 'stopped' }
}

// Loads Settings > MCP servers for one scope (the global default, or a Project) and writes one switch at
// a time. A write reloads the view so the rows always show what the store holds, never a guess.
import { useCallback, useEffect, useRef, useState } from 'react'
import { notify, useSettingsStore } from '@/state'
import type { McpPolicySwitch, McpPolicyView } from '../../../shared/mcpPolicy'

export type McpPolicyLoad = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; view: McpPolicyView }

export interface McpPolicyController {
  load: McpPolicyLoad
  /** A Retry is in flight: the failed view stays up, so the Retry button can stay mounted and keep focus. */
  retrying: boolean
  retry(): void
  setSwitch(server: string, name: McpPolicySwitch, value: boolean): Promise<void>
  /** Removes the Project's override; resolves false when nothing was removed (global scope, or the write failed). */
  reset(): Promise<boolean>
}

export function useMcpPolicy(repositoryId: string | null): McpPolicyController {
  const [loaded, setLoaded] = useState<{ scope: string | null; load: McpPolicyLoad } | null>(null)
  const [retrying, setRetrying] = useState(false)
  // A reply for a scope the user has already left must not replace the rows of the scope they chose.
  const latest = useRef(0)
  // A write that finishes after the user switched scope reloads the scope they are on now, not the one it started in:
  // reloading the old scope would bump `latest` and drop the new scope's reply, leaving it loading.
  const currentScope = useRef(repositoryId)

  const fetchScope = useCallback(async (scope: string | null): Promise<void> => {
    const ticket = ++latest.current
    const result = await window.refract.settings.getMcpPolicy(scope ?? undefined)
    if (ticket !== latest.current) return
    setLoaded({ scope, load: result.ok ? { status: 'ready', view: result.value } : { status: 'error', message: result.error.message } })
    setRetrying(false)
  }, [])

  const reload = useCallback((): Promise<void> => fetchScope(currentScope.current), [fetchScope])

  useEffect(() => {
    currentScope.current = repositoryId
    void fetchScope(repositoryId)
    return () => {
      latest.current++
    }
  }, [repositoryId, fetchScope])

  const setSwitch = useCallback(
    async (server: string, name: McpPolicySwitch, value: boolean): Promise<void> => {
      if (repositoryId === null) {
        const result = await window.refract.settings.setMcpPolicy(server, name, value)
        if (result.ok) useSettingsStore.getState().setSettings(result.value)
        else notify(result.error)
      } else {
        const result = await window.refract.settings.setMcpProjectPolicy(repositoryId, server, name, value)
        if (!result.ok) notify(result.error)
      }
      await reload()
    },
    [repositoryId, reload]
  )

  const reset = useCallback(async (): Promise<boolean> => {
    if (repositoryId === null) return false
    const result = await window.refract.settings.clearMcpProjectPolicy(repositoryId)
    if (!result.ok) notify(result.error)
    await reload()
    return result.ok
  }, [repositoryId, reload])

  const retry = useCallback((): void => {
    setRetrying(true)
    void reload()
  }, [reload])

  const load: McpPolicyLoad = loaded !== null && loaded.scope === repositoryId ? loaded.load : { status: 'loading' }
  return { load, retrying, retry, setSwitch, reset }
}

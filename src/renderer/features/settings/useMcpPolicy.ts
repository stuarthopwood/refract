// Loads Settings > MCP servers for one scope (the global default, or a Project) and writes one switch at
// a time. A write reloads the view so the rows always show what the store holds, never a guess.
import { useCallback, useEffect, useRef, useState } from 'react'
import { notify, useSettingsStore } from '@/state'
import type { McpPolicySwitch, McpPolicyView } from '../../../shared/model'

export type McpPolicyLoad = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; view: McpPolicyView }

export interface McpPolicyController {
  load: McpPolicyLoad
  retry(): void
  setSwitch(server: string, name: McpPolicySwitch, value: boolean): Promise<void>
  /** Removes the Project's override; a no-op for the global scope. */
  reset(): Promise<void>
}

export function useMcpPolicy(repositoryId: string | null): McpPolicyController {
  const [loaded, setLoaded] = useState<{ scope: string | null; load: McpPolicyLoad } | null>(null)
  // A reply for a scope the user has already left must not replace the rows of the scope they chose.
  const latest = useRef(0)

  const reload = useCallback(async (): Promise<void> => {
    const ticket = ++latest.current
    const result = await window.refract.settings.getMcpPolicy(repositoryId ?? undefined)
    if (ticket !== latest.current) return
    setLoaded({ scope: repositoryId, load: result.ok ? { status: 'ready', view: result.value } : { status: 'error', message: result.error.message } })
  }, [repositoryId])

  useEffect(() => {
    void reload()
    return () => {
      latest.current++
    }
  }, [reload])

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

  const reset = useCallback(async (): Promise<void> => {
    if (repositoryId === null) return
    const result = await window.refract.settings.clearMcpProjectPolicy(repositoryId)
    if (!result.ok) notify(result.error)
    await reload()
  }, [repositoryId, reload])

  const load: McpPolicyLoad = loaded !== null && loaded.scope === repositoryId ? loaded.load : { status: 'loading' }
  return { load, retry: () => void reload(), setSwitch, reset }
}

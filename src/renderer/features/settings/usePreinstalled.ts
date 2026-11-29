// Loads the pre-installed commands, skills and hooks and runs each edit (#2049). Every IPC call answers
// with the whole list as it now stands, so a change replaces the list rather than patching a row.
import { useCallback, useEffect, useState } from 'react'
import { notify } from '@/state'
import type { Result } from '../../../shared/ipc'
import type { PreinstalledCommand, PreinstalledCommandInput, PreinstalledItem } from '../../../shared/ipc-preinstalled'
import { fromCommand, fromItem } from './preinstalledRows'
import type { PreinstalledRowItem } from './preinstalledRows'

export type PreinstalledLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; commands: PreinstalledRowItem[]; items: PreinstalledRowItem[] }

export interface PreinstalledController {
  load: PreinstalledLoad
  /** True while a Retry is in flight, so the button can stay mounted and keep focus. */
  retrying: boolean
  retry(): void
  /** Resolves the backend's refusal text for the form to show, or null once saved. */
  saveCommand(input: PreinstalledCommandInput): Promise<string | null>
  /** Resolves true when the switch was changed; a refusal leaves the list as it was. */
  setEnabled(item: PreinstalledRowItem, enabled: boolean): Promise<boolean>
  /** Resolves true when the item was restored (or, for a developer's command, removed). */
  reset(item: PreinstalledRowItem): Promise<boolean>
  remove(item: PreinstalledRowItem): Promise<boolean>
  openFile(item: PreinstalledRowItem): Promise<void>
}

type Lists = { commands: PreinstalledRowItem[]; items: PreinstalledRowItem[] }

export function usePreinstalled(): PreinstalledController {
  const [lists, setLists] = useState<Lists | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    const [commands, items] = await Promise.all([window.refract.preinstalled.commands.list(), window.refract.preinstalled.items.list()])
    if (!commands.ok) return setFailure(commands.error.message)
    if (!items.ok) return setFailure(items.error.message)
    setFailure(null)
    setLists({ commands: commands.value.map(fromCommand), items: items.value.map(fromItem) })
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Takes a list reply: a success replaces that list, a refusal is announced and the list stays as it was.
  const takeCommands = (result: Result<PreinstalledCommand[]>): boolean => {
    if (!result.ok) {
      notify(result.error)
      return false
    }
    setLists((current) => (current === null ? current : { ...current, commands: result.value.map(fromCommand) }))
    return true
  }
  const takeItems = (result: Result<PreinstalledItem[]>): boolean => {
    if (!result.ok) {
      notify(result.error)
      return false
    }
    setLists((current) => (current === null ? current : { ...current, items: result.value.map(fromItem) }))
    return true
  }

  const saveCommand = async (input: PreinstalledCommandInput): Promise<string | null> => {
    const result = await window.refract.preinstalled.commands.save(input)
    if (!result.ok) return result.error.message
    setLists((current) => (current === null ? current : { ...current, commands: result.value.map(fromCommand) }))
    return null
  }

  const setEnabled = async (item: PreinstalledRowItem, enabled: boolean): Promise<boolean> => {
    const { commands, items } = window.refract.preinstalled
    return item.kind === 'command' ? takeCommands(await commands.setEnabled(item.name, enabled)) : takeItems(await items.setEnabled(item.kind, item.name, enabled))
  }

  const reset = async (item: PreinstalledRowItem): Promise<boolean> => {
    const { commands, items } = window.refract.preinstalled
    return item.kind === 'command' ? takeCommands(await commands.reset(item.name)) : takeItems(await items.reset(item.kind, item.name))
  }

  const remove = async (item: PreinstalledRowItem): Promise<boolean> => takeCommands(await window.refract.preinstalled.commands.remove(item.name))

  const openFile = async (item: PreinstalledRowItem): Promise<void> => {
    if (item.kind === 'command') return
    const result = await window.refract.preinstalled.items.open(item.kind, item.origin, item.name)
    if (!result.ok) notify(result.error)
  }

  // The failure stays on screen until a reply replaces it, so the Retry button is never unmounted under the user's focus.
  const retry = useCallback((): void => {
    setRetrying(true)
    void refresh().finally(() => setRetrying(false))
  }, [refresh])

  const load: PreinstalledLoad = failure !== null ? { status: 'error', message: failure } : lists === null ? { status: 'loading' } : { status: 'ready', ...lists }
  return { load, retrying, retry, saveCommand, setEnabled, reset, remove, openFile }
}

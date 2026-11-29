// Pure row model for Settings > Commands, skills and hooks (#2049, FR-314 to FR-317): one shape for a
// command, skill or hook, and `rowState` decides every text and control a row shows so the markup holds no logic.
import type { PreinstalledCommand, PreinstalledItem } from '../../../shared/ipc-preinstalled'

export type PreinstalledKind = 'command' | 'skill' | 'hook'

export interface PreinstalledRowItem {
  kind: PreinstalledKind
  name: string
  description: string
  origin: 'default' | 'user'
  /** Absent for a developer's own skill or hook: Refract does not switch those. */
  enabled?: boolean
  edited: boolean
  /** Why the item is not offered as written (a command a builtin shadows, a skill another one shadows). */
  clash: string | null
  /** The file to open; commands have none. */
  path?: string
  /** A command's prompt, which the inline form edits. */
  prompt?: string
}

export const APPLIES_NEXT_SESSION_TEXT = 'Applies the next time a Session starts'

export function fromCommand(command: PreinstalledCommand): PreinstalledRowItem {
  return {
    kind: 'command',
    name: command.name,
    description: command.description,
    origin: command.origin,
    enabled: command.enabled,
    edited: command.edited,
    clash: command.hiddenReason,
    prompt: command.prompt
  }
}

export function fromItem(item: PreinstalledItem): PreinstalledRowItem {
  return {
    kind: item.kind,
    name: item.name,
    description: item.description,
    origin: item.origin,
    enabled: item.enabled,
    edited: item.edited,
    clash: item.clash,
    path: item.path
  }
}

export const rowKey = (item: Pick<PreinstalledRowItem, 'kind' | 'name'>): string => `${item.kind}:${item.name}`

export interface RowState {
  originText: 'Default' | 'Added by you'
  /** Null for a developer's own skill or hook, which has no switch. */
  enabledText: 'Enabled' | 'Disabled' | null
  editedText: 'Edited' | null
  clashText: string | null
  /** Shown while a Session runs, because a skill or hook change reaches only a later launch. */
  applyText: string | null
  path: string | null
  /** The switch button's visible text; null when the row has no switch. */
  toggleText: 'Disable' | 'Enable' | null
  toggleLabel: string | null
  editLabel: string
  resetLabel: string | null
  deleteLabel: string | null
}

/** Whether any Session has a live agent: only then does a skill or hook change wait for a launch. */
export function hasLiveSession(sessions: ReadonlyArray<{ status: string }>): boolean {
  return sessions.some((session) => session.status !== 'stopped')
}

export function rowState(item: PreinstalledRowItem, liveSession: boolean): RowState {
  const named = `${item.name} ${item.kind}`
  const hasSwitch = item.enabled !== undefined
  const isDefault = item.origin === 'default'
  const fileKind = item.kind !== 'command'
  const toggleText = !hasSwitch ? null : item.enabled ? 'Disable' : 'Enable'
  return {
    originText: isDefault ? 'Default' : 'Added by you',
    enabledText: !hasSwitch ? null : item.enabled ? 'Enabled' : 'Disabled',
    editedText: isDefault && item.edited ? 'Edited' : null,
    clashText: item.clash,
    applyText: fileKind && isDefault && liveSession ? APPLIES_NEXT_SESSION_TEXT : null,
    path: item.path ?? null,
    toggleText,
    toggleLabel: toggleText === null ? null : `${toggleText} ${named}`,
    editLabel: `Edit ${named}`,
    resetLabel: isDefault && item.edited ? `Reset ${named} to default` : null,
    deleteLabel: item.kind === 'command' && !isDefault ? `Delete ${named}` : null
  }
}

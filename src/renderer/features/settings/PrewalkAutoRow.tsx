// #2563: the Auto-prewalk row in Settings > Models, beside the Advisor row. It writes OMP's `prewalk.auto`
// through the token guard store, so a change applies to Sessions started afterwards.
import { useEffect } from 'react'
import { SaveStatus } from '@/components/SaveStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTokenGuardStore } from '@/state/token-guard-store'
import type { KeySave } from '@/state/token-guard-store'
import { PREWALK_AUTO_CHOICES, PREWALK_AUTO_KEY, toPrewalkAuto } from '../../../shared/tokenGuard'
import type { PrewalkAutoValue } from '../../../shared/tokenGuard'
import { deriveRowSave } from './advisorRowSave'

const ROW_ID = 'prewalk-auto'

/** The message announced after a write, or null when it failed: the row's own alert already says so. */
export function prewalkSaveAnnouncement(rejected: boolean, outcome: KeySave | undefined, next: PrewalkAutoValue): string | null {
  if (rejected || outcome?.state === 'error') return null
  const label = PREWALK_AUTO_CHOICES.find((choice) => choice.value === next)?.label ?? next
  return `Auto-prewalk ${label} saved; applies to new Sessions`
}

/** Writes one choice; the store records a failure on the row, so a rejection is swallowed here rather than left unhandled. */
export async function commitPrewalkAuto(
  set: (key: string, value: unknown) => Promise<boolean>,
  readSave: () => KeySave | undefined,
  announcePolite: (message: string) => void,
  next: PrewalkAutoValue
): Promise<void> {
  let rejected = false
  try {
    await set(PREWALK_AUTO_KEY, next)
  } catch {
    rejected = true
  }
  const message = prewalkSaveAnnouncement(rejected, readSave(), next)
  if (message) announcePolite(message)
}

interface PrewalkAutoControlProps {
  value: PrewalkAutoValue
  disabled: boolean
  saveState: 'idle' | 'saving' | 'saved' | 'error'
  saveError?: string
  onPick(next: PrewalkAutoValue): void
}

/** The row's markup, free of the store so a render test can drive it. */
export function PrewalkAutoControl({ value, disabled, saveState, saveError, onPick }: PrewalkAutoControlProps) {
  const escalate = value === 'escalate'
  const choice = PREWALK_AUTO_CHOICES.find((entry) => entry.value === value)
  const choiceLine = escalate ? 'Plans on a model OMP picks. Set outside Refract; pick another choice to replace it.' : choice?.description
  const errorId = `${ROW_ID}-save-error`
  const describedBy = [`${ROW_ID}-description`, `${ROW_ID}-choice`, saveError ? errorId : null].filter(Boolean).join(' ')
  return (
    <SettingRow
      id={ROW_ID}
      label="Auto-prewalk"
      labelAsText
      description="Before each prompt, a quick check decides whether to plan first and hand the build to a cheaper model."
      note={
        <>
          <span id={`${ROW_ID}-choice`} className="text-xs text-muted-foreground">
            {choiceLine} Applies to new Sessions.
          </span>
          {saveError && <SaveStatus id={errorId} state="error" error={saveError} />}
        </>
      }
    >
      <div className="flex items-center gap-2">
        <ToggleGroup
          type="single"
          value={value}
          onValueChange={(next) => {
            // Radix emits '' when the selected segment is clicked again; keep one selected.
            const picked = PREWALK_AUTO_CHOICES.find((entry) => entry.value === next)
            if (picked && !disabled) onPick(picked.value)
          }}
          aria-disabled={disabled || undefined}
          size="sm"
          aria-labelledby={`${ROW_ID}-label`}
          aria-describedby={describedBy}
        >
          {PREWALK_AUTO_CHOICES.map((entry) => (
            <ToggleGroupItem key={entry.value} value={entry.value} aria-disabled={disabled || undefined}>
              {entry.label}
            </ToggleGroupItem>
          ))}
          {escalate && (
            <ToggleGroupItem value="escalate" disabled>
              Escalate (set outside Refract)
            </ToggleGroupItem>
          )}
        </ToggleGroup>
        {!saveError && <SaveStatus state={saveState === 'error' ? 'idle' : saveState} />}
      </div>
    </SettingRow>
  )
}

export function PrewalkAutoRow({ announcePolite }: { announcePolite(message: string): void }) {
  const values = useTokenGuardStore((state) => state.values)
  const loaded = useTokenGuardStore((state) => state.loaded)
  const load = useTokenGuardStore((state) => state.load)
  const set = useTokenGuardStore((state) => state.set)
  const save = useTokenGuardStore((state) => state.saves[PREWALK_AUTO_KEY])

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  // While the write is in flight the row shows the value being saved; an unset value reads as On.
  const rowSave = deriveRowSave(loaded, save)
  const stored = rowSave.state === 'saving' ? rowSave.pendingValue : values[PREWALK_AUTO_KEY]
  const value = toPrewalkAuto(typeof stored === 'string' ? stored : undefined)

  return (
    <PrewalkAutoControl
      value={value}
      disabled={rowSave.disabled}
      saveState={rowSave.state}
      saveError={rowSave.error}
      onPick={(next) => void commitPrewalkAuto(set, () => useTokenGuardStore.getState().saves[PREWALK_AUTO_KEY], announcePolite, next)}
    />
  )
}

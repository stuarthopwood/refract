import { ModePill } from '@/components/ModePill'
import { useSessionsStore, useSettingsStore } from '@/state'
import type { WorkingMode } from '../../../shared/workingMode'
import { MODE_ITEMS, modeItemsFor, modeTriggerLabel } from './WorkingModeMenu.model'

/** Per-Session working-mode picker; Approval mode stays app-wide in its own pill. */
export function WorkingModeMenu({ sessionId }: { sessionId: string }) {
  const session = useSessionsStore((state) => state.sessions.find((candidate) => candidate.id === sessionId))
  const currentMode = session?.workingMode ?? 'interactive'
  const directorStrict = useSettingsStore((state) => state.settings.directorStrict === true)
  const pendingMode = session?.workingModePending ?? null
  const pendingItem = pendingMode ? MODE_ITEMS.find((item) => item.value === pendingMode) : undefined

  function handleSelect(mode: WorkingMode): void {
    if (mode === currentMode && !pendingMode) return
    window.refract.workingMode.set(sessionId, mode).catch((error: unknown) => {
      console.error('working mode change failed', error)
    })
  }

  return (
    <ModePill
      scope={sessionId}
      noun="working mode"
      items={modeItemsFor(session)}
      value={currentMode}
      pendingLabel={pendingItem ? `${pendingItem.label} after this turn` : null}
      triggerLabel={modeTriggerLabel(currentMode, directorStrict)}
      onSelect={handleSelect}
    />
  )
}

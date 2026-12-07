// Settings > Sessions > Session cleanup (#476, FR-269, FR-277, SC-059): the two periods, the manual
// "Clean up now" and the last run. Choosing a period applies at once, like the other Settings selects.
import { useEffect, useRef, useState } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CleanupDetailList } from '@/features/session-cleanup/CleanupDetailList'
import { usePersonalAgentName } from '@/features/personal-agent/usePersonalAgentName'
import { SessionCleanupDialog } from '@/features/session-cleanup/SessionCleanupDialog'
import {
  ARCHIVE_PERIOD_DAYS,
  DELETE_CONSENT_NOTE,
  DELETE_PERIOD_DAYS,
  lastCleanupDetails,
  lastCleanupLine,
  periodChange,
  periodLabel,
  periodToValue,
  valueToPeriod,
  type CleanupPeriodField
} from '@/features/session-cleanup/session-cleanup-model'
import { useSettingsStore } from '@/state/settings-store'
import { useSessionCleanupStore } from '@/state/session-cleanup-store'
import { DEFAULT_SESSION_CLEANUP } from '../../../shared/model'

function PeriodRow({ field, id, label, description, choices }: { field: CleanupPeriodField; id: string; label: string; description: string; choices: readonly (number | null)[] }) {
  const stored = useSettingsStore((state) => state.settings.sessionCleanup ?? DEFAULT_SESSION_CLEANUP)
  const setSessionCleanup = useSettingsStore((state) => state.setSessionCleanup)
  return (
    <SettingRow id={id} controlId={`${id}-select`} label={label} description={description}>
      <Select value={periodToValue(stored[field])} onValueChange={(value) => void setSessionCleanup(periodChange(stored, field, valueToPeriod(value)))}>
        <SelectTrigger id={`${id}-select`} aria-describedby={`${id}-description`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((days) => (
            <SelectItem key={periodToValue(days)} value={periodToValue(days)}>
              {periodLabel(days)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  )
}

export function SessionCleanupGroup() {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const last = useSessionCleanupStore((state) => state.last)
  const loaded = useSessionCleanupStore((state) => state.loaded)
  useEffect(() => {
    void useSessionCleanupStore.getState().load()
  }, [])
  const details = lastCleanupDetails(last, usePersonalAgentName())
  const deleteAfterDays = useSettingsStore((state) => (state.settings.sessionCleanup ?? DEFAULT_SESSION_CLEANUP).deleteAfterDays)
  const baseDelete = 'Deletes a Session Refract archived itself, this long after. Sessions you archived are never deleted.'
  const deleteDescription = deleteAfterDays === null ? baseDelete : `${baseDelete} ${DELETE_CONSENT_NOTE}`

  return (
    <SettingsGroup title="Session cleanup">
      <PeriodRow
        field="archiveAfterDays"
        id="session-cleanup-archive"
        label="Archive merged Sessions"
        description="Archives a Session this long after its pull request merged. Archiving keeps the conversation and is reversible. Checked automatically while Refract is open."
        choices={ARCHIVE_PERIOD_DAYS}
      />
      <PeriodRow
        field="deleteAfterDays"
        id="session-cleanup-delete"
        label="Delete archived Sessions"
        description={deleteDescription}
        choices={DELETE_PERIOD_DAYS}
      />
      <SettingRow
        id="session-cleanup-run"
        label="Clean up now"
        description="Lists what would be archived or deleted, then applies it when you confirm."
        labelAsText
        note={
          loaded && (
            <div id="session-cleanup-last" className="flex flex-col gap-1 text-xs text-muted-foreground">
              <div>{lastCleanupLine(last)}</div>
              <CleanupDetailList details={details} />
            </div>
          )
        }
      >
        <Button id="session-cleanup-run-button" ref={buttonRef} variant="outline" size="sm" aria-haspopup="dialog" aria-describedby="session-cleanup-run-description" onClick={() => setOpen(true)}>
          Clean up now…
        </Button>
      </SettingRow>
      <SessionCleanupDialog open={open} onClose={() => setOpen(false)} returnFocusRef={buttonRef} />
    </SettingsGroup>
  )
}

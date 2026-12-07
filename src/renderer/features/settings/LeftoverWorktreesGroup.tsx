// Settings > Sessions > Leftover worktrees: worktree folders and generated-name branches no Session owns.
// Remove always confirms first, and a leftover holding work says exactly what would be lost.
import { useEffect, useRef } from 'react'
import { PencilLineIcon, UploadIcon } from 'lucide-react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { InlineStatus } from '@/components/InlineStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import { useLeftoverWorktreesStore } from '@/state/leftover-worktrees-store'
import type { LeftoverWorktree } from '../../../shared/ipc-worktree-hygiene'
import { leftoverDetail, leftoverKey, leftoverMarkers, leftoverTitle, removeConfirmCopy, type LeftoverWorkMarker } from './leftover-worktrees-model'

const MARKER_ICONS: Record<LeftoverWorkMarker, typeof PencilLineIcon> = { uncommitted: PencilLineIcon, unpushed: UploadIcon }

function WorkMarkers({ id, leftover }: { id: string; leftover: LeftoverWorktree }) {
  const markers = leftoverMarkers(leftover)
  if (markers.length === 0) return null
  return (
    <ul id={`${id}-markers`} className="flex flex-col gap-1 text-xs font-medium text-foreground">
      {markers.map(({ marker, text }) => {
        const Icon = MARKER_ICONS[marker]
        return (
          <li key={marker} className="flex items-center gap-1">
            <Icon aria-hidden className="size-3.5 shrink-0" />
            {text}
          </li>
        )
      })}
    </ul>
  )
}

export function LeftoverWorktreesGroup() {
  const { items, failedProjects, loaded, loading, loadError, pending, removing, notice, status } = useLeftoverWorktreesStore()
  const refreshRef = useRef<HTMLButtonElement>(null)
  const removeButtonRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    void useLeftoverWorktreesStore.getState().load(true)
  }, [])
  const copy = pending ? removeConfirmCopy(pending) : null
  const noneLeft = loaded && items.length === 0 && !loadError && failedProjects.length === 0

  return (
    <SettingsGroup title="Leftover worktrees">
      <SettingRow
        id="leftover-worktrees-refresh"
        label="Worktrees no Session uses"
        description="Folders in Refract's worktrees folder and branches with a generated name that no Session owns, for example after a crash. Nothing is removed until you confirm."
        labelAsText
      >
        <Button
          id="leftover-worktrees-refresh-button"
          ref={refreshRef}
          variant="outline"
          size="sm"
          loading={loading}
          aria-describedby="leftover-worktrees-refresh-description"
          onClick={() => void useLeftoverWorktreesStore.getState().load(true)}
        >
          Refresh
        </Button>
      </SettingRow>
      {notice && <InlineStatus tone="error" className="px-0">{notice}</InlineStatus>}
      {loadError && <InlineStatus tone="error" className="px-0">Couldn't list leftover worktrees: {loadError}</InlineStatus>}
      {!loaded && !loadError && <InlineStatus tone="loading" className="px-0">Looking for leftover worktrees…</InlineStatus>}
      {failedProjects.length > 0 && (
        <InlineStatus tone="error" className="px-0">
          Couldn't scan {failedProjects.map(({ projectId, message }) => `${projectId} (${message})`).join(', ')}. Leftovers there are not listed.
        </InlineStatus>
      )}
      <div role="status" aria-live="polite">
        {status && <InlineStatus className="px-0">{status}</InlineStatus>}
        {noneLeft && <InlineStatus className="px-0">No leftover worktrees. Every worktree folder and generated-name branch belongs to a Session.</InlineStatus>}
      </div>
      {items.length > 0 && (
        <ul role="list" aria-label="Leftover worktrees" className="list-none">
          {items.map((leftover, index) => {
            const id = `leftover-worktree-${index}`
            const hasMarkers = leftoverMarkers(leftover).length > 0
            return (
              <SettingRow
                key={leftoverKey(leftover)}
                as="li"
                id={id}
                label={leftoverTitle(leftover)}
                renderLabel={(text) => <span className="font-code [overflow-wrap:anywhere]">{text}</span>}
                description={leftoverDetail(leftover)}
                note={<WorkMarkers id={id} leftover={leftover} />}
                labelAsText
              >
                <Button
                  id={`${id}-remove`}
                  variant="outline"
                  size="sm"
                  aria-label={`Remove ${leftoverTitle(leftover)}`}
                  aria-describedby={hasMarkers ? `${id}-description ${id}-markers` : `${id}-description`}
                  onClick={(event) => {
                    removeButtonRef.current = event.currentTarget
                    useLeftoverWorktreesStore.getState().askRemove(leftover)
                  }}
                >
                  Remove…
                </Button>
              </SettingRow>
            )
          })}
        </ul>
      )}
      <ConfirmAlertDialog
        open={pending !== null}
        busy={removing}
        tone="destructive"
        size="md"
        title={copy?.title ?? ''}
        description={copy?.description ?? ''}
        confirmLabel="Remove"
        busyLabel="Removing…"
        onCancel={() => useLeftoverWorktreesStore.getState().cancelRemove()}
        onConfirm={() => void useLeftoverWorktreesStore.getState().confirmRemove()}
        onCloseAutoFocus={() => {
          // The row is gone after a Remove, so focus falls back to the group's Refresh button.
          const button = removeButtonRef.current
          ;(button?.isConnected ? button : refreshRef.current)?.focus()
        }}
      >
        {copy && copy.losses.length > 0 && (
          <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
            {copy.losses.map((loss) => (
              <li key={loss}>{loss}</li>
            ))}
          </ul>
        )}
      </ConfirmAlertDialog>
    </SettingsGroup>
  )
}

// #691: Settings > Agent. The agent's own feature switches, one row per catalogue entry, grouped by
// area. Values come from the installed agent's live config and are written to its global config, so a
// change here and one made in a terminal agree. Rows say "Applies to new Sessions" unless the entry
// is recorded as taking effect in a running one.
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { TriangleAlertIcon } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { InlineStatus } from '@/components/InlineStatus'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { useDefaultRepositoryId } from '@/lib/defaultRepository'
import { useOmpSettingsStore } from '@/state/omp-settings-store'
import type { OmpSettingInfo } from '../../../shared/ompSettings'
import { CuratedSettingRow } from './agent/CuratedSettingRow'

interface AgentSectionProps {
  catalogue?: readonly OmpSettingInfo[]
  /** Extra controls by `adornmentId`, rendered beside the matching row's value. */
  adornments?: Readonly<Record<string, ReactNode>>
}

/** The catalogue's groups in first-seen order, each with its entries. */
export function groupCatalogue(catalogue: readonly OmpSettingInfo[]): { group: string; entries: OmpSettingInfo[] }[] {
  const groups = new Map<string, OmpSettingInfo[]>()
  for (const info of catalogue) groups.set(info.group, [...(groups.get(info.group) ?? []), info])
  return [...groups].map(([group, entries]) => ({ group, entries }))
}

export function AgentSection({ catalogue = [], adornments = {} }: AgentSectionProps) {
  const { rows, projectOverrides, warnings, loaded, error, saves, load, set, reset } = useOmpSettingsStore()
  const repositoryId = useDefaultRepositoryId()
  const hasAnyRow = catalogue.some((info) => rows[info.key] !== undefined)

  useEffect(() => {
    void load(repositoryId)
  }, [load, repositoryId])

  return (
    <SettingsPage title="Agent features" intro="Switches for the agent's own features. Refract writes them to the agent's global config, so they apply to every Session you start from Refract. Rows marked 'Applies to new Sessions' do not change a running Session.">
      {error && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {warnings.length > 0 && (
        <Alert variant="warning" className="mb-6">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>
            <ul>
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {!loaded && !error && <InlineStatus tone="loading">Loading agent features…</InlineStatus>}
      {loaded && !hasAnyRow && <InlineStatus>No agent features to show for the installed agent.</InlineStatus>}
      {loaded &&
        groupCatalogue(catalogue).map(({ group, entries }) => (
          // A group whose keys the installed agent does not list would be an empty card.
          <SettingsGroupIfAny key={group} group={group} entries={entries} hasRow={(key) => rows[key] !== undefined}>
            {entries.map((info) => (
              <CuratedSettingRow
                key={info.key}
                info={info}
                row={rows[info.key]}
                projectOverride={projectOverrides[info.key]}
                save={saves[info.key]}
                adornment={info.adornmentId === undefined ? undefined : adornments[info.adornmentId]}
                onChange={(next) => set(info.key, next)}
                onReset={() => reset(info.key)}
              />
            ))}
          </SettingsGroupIfAny>
        ))}
    </SettingsPage>
  )
}

function SettingsGroupIfAny({ group, entries, hasRow, children }: { group: string; entries: OmpSettingInfo[]; hasRow: (key: string) => boolean; children: ReactNode }) {
  return entries.some((info) => hasRow(info.key)) ? <SettingsGroup title={group}>{children}</SettingsGroup> : null
}

// Settings > Projects > Restricted folders (#2525, FR-534): the folders omp always asks about for
// one Project's Sessions. The list is stored on the Project and written into each Session's launch
// overlay, so a change reaches Sessions launched afterwards, never one already running.
import { useState } from 'react'
import { StringListEditor } from '@/components/StringListEditor'
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { notify, useRepositoriesStore } from '@/state'

export const RESTRICTED_APPLIES_LINE = 'Changes apply to Sessions launched afterwards, not to Sessions already running.'

export function RestrictedFoldersGroup() {
  const repositories = useRepositoriesStore((state) => state.repositories)
  const setRestrictedFolders = useRepositoriesStore((state) => state.setRestrictedFolders)
  const [picked, setPicked] = useState<string | null>(null)
  // A Project removed while picked falls back to none rather than writing to a stale id.
  const repository = repositories.find((candidate) => candidate.id === picked) ?? null

  async function pickFolder(): Promise<string | null> {
    const result = await window.refract.repositories.pickFolder()
    if (result.ok) return result.value
    notify(result.error)
    return null
  }

  return (
    <SettingsGroup title="Restricted folders" description={`Refract asks before any tool touches these folders, whatever the approval mode. ${RESTRICTED_APPLIES_LINE}`}>
      {repositories.length === 0 ? (
        <InlineStatus density="compact">Add a Project to restrict folders.</InlineStatus>
      ) : (
        <SettingRow id="restricted-folders-project" label="Project" description="Each Project keeps its own list." labelAsText>
          <div role="group" aria-labelledby="restricted-folders-project-label" className="flex min-w-0 items-center gap-2">
            <OptionSelect
              label="Project"
              anyLabel="Choose a Project"
              value={repository?.id ?? null}
              options={repositories.map((candidate) => candidate.id)}
              optionLabel={(id) => repositories.find((candidate) => candidate.id === id)?.name ?? ''}
              onChange={setPicked}
            />
          </div>
        </SettingRow>
      )}
      {repository !== null && (
        <div className="py-4">
          <StringListEditor
            key={repository.id}
            label={`Restricted folders for ${repository.name}`}
            items={repository.restrictedFolders ?? []}
            onChange={(next) => setRestrictedFolders(repository.id, next)}
            placeholder="Folder path"
            pickFolder={pickFolder}
            emptyText="No restricted folders for this Project."
          />
        </div>
      )}
    </SettingsGroup>
  )
}

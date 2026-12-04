// Settings > Projects > Project trust (FR-606): one switch per Project for whether its own agent
// configuration may load when a Session starts. Off is the default for a new Project; a change
// reaches Sessions launched afterwards, never one already running.
import { InlineStatus } from '@/components/InlineStatus'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { TRUST_APPLIES_LINE, TRUST_RISK_LINE, isProjectTrusted } from '@/lib/project-trust'
import { notifyPersistentError, useRepositoriesStore } from '@/state'

export function ProjectTrustGroup() {
  const repositories = useRepositoriesStore((state) => state.repositories)
  const setTrusted = useRepositoriesStore((state) => state.setTrusted)

  async function change(id: string, name: string, trusted: boolean): Promise<void> {
    const failure = await setTrusted(id, trusted)
    if (failure) notifyPersistentError(`Couldn't change trust for ${name}: ${failure}`)
  }

  return (
    <SettingsGroup title="Project trust" description={`${TRUST_RISK_LINE} ${TRUST_APPLIES_LINE}`}>
      {repositories.length === 0 ? (
        <InlineStatus density="compact">Add a Project to choose whether to trust it.</InlineStatus>
      ) : (
        repositories.map((repository) => (
          <SettingSwitchRow
            key={repository.id}
            id={`project-trust-${repository.id}`}
            label={`Trust ${repository.name}`}
            description="Load this project's agent configuration when a Session starts."
            checked={isProjectTrusted(repository)}
            onCheckedChange={(checked) => void change(repository.id, repository.name, checked)}
          />
        ))
      )}
    </SettingsGroup>
  )
}

import { Button } from '@/components/ui/button'
import { TRUST_FORK_LINE, TRUST_NOTICE, projectConfigNoticeFor } from '@/lib/project-trust'
import { notifyPersistentError, useRepositoriesStore } from '@/state'
import type { Session } from '../../../../shared/model'

/**
 * Says a Session did not load Project config (FR-609) and, unless its branch is from a fork,
 * offers Trust this Project. Trusting only affects Sessions launched afterwards.
 */
export function ProjectConfigNotice({ session }: { session: Session }) {
  const repository = useRepositoriesStore((state) =>
    session.kind === 'personal' ? undefined : state.repositories.find((candidate) => candidate.id === session.repositoryId)
  )
  const notice = projectConfigNoticeFor(session, repository)
  if (!notice || !repository) return null
  const { id, name } = repository

  async function trust(): Promise<void> {
    const failure = await useRepositoriesStore.getState().setTrusted(id, true)
    if (failure) notifyPersistentError(`Couldn't trust ${name}: ${failure}`)
  }

  return (
    <>
      <span className="min-w-0 truncate text-xs text-muted-foreground" title={notice.canTrust ? undefined : TRUST_FORK_LINE}>
        {TRUST_NOTICE}
      </span>
      {notice.canTrust && (
        <Button type="button" variant="link" size="sm" className="h-6 shrink-0 px-1 text-xs" onClick={() => void trust()}>
          Trust this Project
        </Button>
      )}
    </>
  )
}

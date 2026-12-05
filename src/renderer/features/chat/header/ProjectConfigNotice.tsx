import { Button } from '@/components/ui/button'
import { TRUST_FORK_LINE, TRUST_FORK_REASON, TRUST_NOTICE, projectConfigNoticeFor } from '@/lib/project-trust'
import { saveProjectTrust } from '@/lib/save-project-trust'
import { useRepositoriesStore } from '@/state'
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

  return (
    <>
      {/* Wraps rather than truncates, so the whole notice stays readable at a narrow width. */}
      <span className="min-w-0 break-words text-xs text-muted-foreground" title={notice.canTrust ? undefined : TRUST_FORK_LINE}>
        {TRUST_NOTICE}
        {!notice.canTrust && `. ${TRUST_FORK_REASON}`}
      </span>
      {notice.canTrust && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="min-h-8 shrink-0 px-1 text-xs"
          onClick={() => void saveProjectTrust(id, true, `Couldn't trust ${name}`)}
        >
          Trust this Project
        </Button>
      )}
    </>
  )
}

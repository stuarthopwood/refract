import type { Repository } from '../../shared/model'
import { useRepositoriesStore, useSessionsStore } from '@/state'

/**
 * The Project a Session belongs to. An explicit `repositoryId` (a view with no Session of its own,
 * such as Pull requests or Issues) wins over the Session's.
 */
export function useSessionRepository(
  sessionId: string | null | undefined,
  repositoryId?: string
): { repositoryId: string | undefined; repository: Repository | undefined } {
  const sessionRepositoryId = useSessionsStore((state) => state.sessions.find((session) => session.id === sessionId)?.repositoryId)
  const resolvedId = repositoryId ?? sessionRepositoryId ?? undefined
  const repository = useRepositoriesStore((state) => state.repositories.find((candidate) => candidate.id === resolvedId))
  return { repositoryId: resolvedId, repository }
}

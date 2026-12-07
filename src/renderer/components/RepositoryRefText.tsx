// `RefText` for a surface that knows only a repository id (a Pull request or Issue row, detail title or
// commit headline, #1864): the lookup lives here so a view that returns early before its hooks can still use it.
import { useRepositoriesStore } from '@/state'
import { RefText, type RefTextProps } from './RefText'

export function RepositoryRefText({ repositoryId, ...props }: Omit<RefTextProps, 'repository'> & { repositoryId: string }) {
  const repository = useRepositoriesStore((state) => state.repositories.find((candidate) => candidate.id === repositoryId))
  return <RefText {...props} repository={repository} />
}

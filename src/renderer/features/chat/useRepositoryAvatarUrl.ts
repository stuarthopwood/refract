import { useAccountsStore, useRepositoriesStore } from '@/state'
import { activeGithubAccount } from '@/state/accounts'

// #505: the cached photo of the account that stands for the developer on a message. A primitive string, so every
// row shares one value and a transcript re-renders only when the photo changes. Without a matching repository host
// (Personal Agent, no GitHub remote, no active account on the host) it is the profile menu's account.
export function useRepositoryAvatarUrl(repositoryId: string | null): string | undefined {
  const host = useRepositoriesStore((state) => {
    const remote = repositoryId ? state.repositories.find((repository) => repository.id === repositoryId)?.remote : undefined
    return remote?.kind === 'has' ? remote.host.toLowerCase() : undefined
  })
  return useAccountsStore((state) => {
    const hostAccount = host ? state.github.find((account) => account.active && account.host.toLowerCase() === host) : undefined
    return (hostAccount ?? activeGithubAccount(state.github))?.avatarDataUrl ?? undefined
  })
}

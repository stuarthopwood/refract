import type { HeadCommit } from '../../../../shared/ipc-git-changes'

/** An amend rewrites HEAD, so it needs the developer's say-so only once the remote already has that commit. */
export function amendNeedsConfirmation(amending: boolean, head: Pick<HeadCommit, 'pushed'> | undefined): boolean {
  return amending && head?.pushed === true
}

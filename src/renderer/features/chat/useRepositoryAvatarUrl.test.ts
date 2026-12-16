// The avatar must come from the account that stands for the developer on the repository's host, never a stranger's photo.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAccountsStore as accounts } from '@/state/accounts'
import { useRepositoriesStore as repositories } from '@/state/repositories-store'
import type { GitHubAccount } from '../../../shared/accounts'
import type { Repository } from '../../../shared/model'
import { useRepositoryAvatarUrl } from './useRepositoryAvatarUrl'

// The `@/state` barrel touches `window` on import, and a server render reads a zustand store's initial state,
// so the hook's selectors run over the real stores' current state instead.
const selectors: Array<(state: unknown) => unknown> = []
vi.mock('@/state', () => ({
  useAccountsStore: (select: (state: unknown) => unknown) => {
    selectors.push(select)
    return select(accounts.getState())
  },
  useRepositoriesStore: (select: (state: unknown) => unknown) => {
    selectors.push(select)
    return select(repositories.getState())
  }
}))

const account = (host: string, login: string, active: boolean, avatarDataUrl: string | null): GitHubAccount => ({
  host,
  login,
  active,
  state: 'success',
  displayName: null,
  avatarDataUrl
})

const repository = (id: string, remote: Repository['remote']): Repository => ({ id, name: id, remote }) as Repository

function avatarFor(repositoryId: string | null): string {
  const Probe = () => createElement('i', null, useRepositoryAvatarUrl(repositoryId) ?? 'none')
  return renderToStaticMarkup(createElement(Probe)).replace(/<\/?i>/g, '')
}

beforeEach(() => {
  accounts.setState({ github: [account('github.com', 'me', true, 'photo-me')] })
  repositories.setState({
    repositories: [
      repository('on-github', { kind: 'has', host: 'GitHub.com', hasOriginRemote: true }),
      repository('on-enterprise', { kind: 'has', host: 'ghe.example.com', hasOriginRemote: true }),
      repository('no-remote', { kind: 'unknown' })
    ]
  })
})

describe('useRepositoryAvatarUrl', () => {
  it('shows_the_profile_account_photo_for_the_personal_agent_which_has_no_repository', () => {
    expect(avatarFor(null)).toBe('photo-me')
  })

  it('shows_the_profile_account_photo_for_a_repository_without_a_github_remote', () => {
    expect(avatarFor('no-remote')).toBe('photo-me')
    expect(avatarFor('unknown-id')).toBe('photo-me')
  })

  it('prefers_the_active_account_on_the_repository_host_over_the_profile_account', () => {
    accounts.setState({
      github: [account('github.com', 'me', true, 'photo-me'), account('ghe.example.com', 'work', true, 'photo-work')]
    })
    expect(avatarFor('on-enterprise')).toBe('photo-work')
    expect(avatarFor('on-github')).toBe('photo-me')
  })

  it('falls_back_to_the_profile_account_when_no_account_is_active_on_the_repository_host', () => {
    expect(avatarFor('on-enterprise')).toBe('photo-me')
    accounts.setState({
      github: [account('github.com', 'me', true, 'photo-me'), account('ghe.example.com', 'work', false, 'photo-work')]
    })
    expect(avatarFor('on-enterprise')).toBe('photo-me')
  })

  it('shows_initials_when_signed_out_or_the_account_has_no_cached_photo', () => {
    accounts.setState({ github: [] })
    expect(avatarFor(null)).toBe('none')
    expect(avatarFor('on-github')).toBe('none')
    accounts.setState({ github: [account('github.com', 'me', true, null), account('github.com', 'other', false, 'photo-other')] })
    expect(avatarFor(null)).toBe('none')
    expect(avatarFor('on-github')).toBe('none')
  })

  it('shows_initials_when_the_host_account_has_no_photo_even_if_the_profile_account_has_one', () => {
    accounts.setState({
      github: [account('github.com', 'me', true, 'photo-me'), account('ghe.example.com', 'work', true, null)]
    })
    expect(avatarFor('on-enterprise')).toBe('none')
  })

  it('selects_a_primitive_that_is_identical_across_equal_but_distinct_store_states', () => {
    selectors.length = 0
    accounts.setState({
      github: [account('github.com', 'me', true, 'photo-me'), account('ghe.example.com', 'work', true, 'photo-work')]
    })
    avatarFor('on-enterprise')
    expect(selectors).toHaveLength(2)
    const states: object[] = [repositories.getState(), accounts.getState()]
    for (const [index, original] of states.entries()) {
      const select = selectors[index] as (state: unknown) => unknown
      const first = select(original)
      const copy = Object.fromEntries(Object.entries(original).map(([key, value]) => [key, typeof value === 'function' ? value : structuredClone(value)]))
      const second = select(copy)
      expect(['string', 'undefined']).toContain(typeof first)
      expect(Object.is(first, second)).toBe(true)
    }
  })
})

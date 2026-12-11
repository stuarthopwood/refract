// `setTrusted` changes which Sessions load Project config, so a saved change must refresh the Session
// list (FR-617), and a refused one must leave the Project as it was (FR-616).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repository } from '../../shared/model'

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), setTrusted: vi.fn() }))

vi.mock('./notify', () => ({ notify: vi.fn() }))
vi.mock('./session-list-store', () => ({ useSessionListStore: { getState: () => ({ pruneRepositories: vi.fn() }) } }))
vi.mock('./sessions-store', () => ({ useSessionsStore: { getState: () => ({ refresh: mocks.refresh }) } }))

import { useRepositoriesStore } from './repositories-store'

const remote = { kind: 'has', host: 'github.com' } as const
const repo = (id: string, trusted: boolean): Repository => ({ id, name: id, trusted, remote }) as Repository

beforeEach(() => {
  mocks.refresh.mockReset()
  mocks.setTrusted.mockReset()
  vi.stubGlobal('window', { refract: { repositories: { setTrusted: mocks.setTrusted } } })
  useRepositoriesStore.setState({ repositories: [repo('a', false), repo('b', false)] })
})

describe('useRepositoriesStore.setTrusted', () => {
  it('Given the save succeeds, When trusted, Then only that Project changes and the Session list refreshes', async () => {
    mocks.setTrusted.mockResolvedValue({ ok: true, value: { ...repo('a', true), remote: undefined } })
    const failure = await useRepositoriesStore.getState().setTrusted('a', true)
    expect(failure).toBeNull()
    expect(mocks.setTrusted).toHaveBeenCalledWith('a', true)
    const [a, b] = useRepositoriesStore.getState().repositories
    expect(a?.trusted).toBe(true)
    expect(b?.trusted).toBe(false)
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
  })

  it('Given the result carries no remote, When trusted, Then the Project keeps the remote it already had', async () => {
    mocks.setTrusted.mockResolvedValue({ ok: true, value: { ...repo('a', true), remote: undefined } })
    await useRepositoriesStore.getState().setTrusted('a', true)
    expect(useRepositoriesStore.getState().repositories[0]?.remote).toEqual(remote)
  })

  it('Given a trusted Project, When untrusted, Then the new value is stored', async () => {
    useRepositoriesStore.setState({ repositories: [repo('a', true)] })
    mocks.setTrusted.mockResolvedValue({ ok: true, value: repo('a', false) })
    await useRepositoriesStore.getState().setTrusted('a', false)
    expect(useRepositoriesStore.getState().repositories[0]?.trusted).toBe(false)
  })

  it('Given the save fails, When trusted, Then the message is returned, the Project is unchanged and no refresh runs', async () => {
    mocks.setTrusted.mockResolvedValue({ ok: false, error: { code: 'internal', message: 'disk full' } })
    const before = useRepositoriesStore.getState().repositories
    const failure = await useRepositoriesStore.getState().setTrusted('a', true)
    expect(failure).toBe('disk full')
    expect(useRepositoriesStore.getState().repositories).toBe(before)
    expect(useRepositoriesStore.getState().repositories[0]?.trusted).toBe(false)
    expect(mocks.refresh).not.toHaveBeenCalled()
  })
})

describe('useRepositoriesStore.setRemotes', () => {
  const hasRemote = (hasOriginRemote: boolean) => ({ kind: 'has', host: 'github.com', hasOriginRemote }) as const
  const withRemote = (hasOriginRemote: boolean) => [{ ...repo('a', false), remote: hasRemote(hasOriginRemote) }] as Repository[]

  it('Given the origin remote appears, When remotes refresh, Then the Project gains it', () => {
    useRepositoriesStore.setState({ repositories: withRemote(false) })
    useRepositoriesStore.getState().setRemotes({ a: hasRemote(true) })
    expect(useRepositoriesStore.getState().repositories[0]?.remote).toEqual(hasRemote(true))
  })

  it('Given the origin remote is removed, When remotes refresh, Then the Project loses it', () => {
    useRepositoriesStore.setState({ repositories: withRemote(true) })
    useRepositoriesStore.getState().setRemotes({ a: hasRemote(false) })
    expect(useRepositoriesStore.getState().repositories[0]?.remote).toEqual(hasRemote(false))
  })

  it('Given an unchanged remote, When remotes refresh, Then the repositories are left as they were', () => {
    useRepositoriesStore.setState({ repositories: withRemote(true) })
    const before = useRepositoriesStore.getState().repositories
    useRepositoriesStore.getState().setRemotes({ a: hasRemote(true) })
    expect(useRepositoriesStore.getState().repositories).toBe(before)
  })
})

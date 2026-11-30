// #1839 FR-321/FR-322: Stage and Unstage from a selection bar or folder header go to the matching store action, announce once, and only
// move focus after a success. The store, announcer and focus helper are the boundary.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ stage: vi.fn(), unstage: vi.fn(), announce: vi.fn(), focusNearestGroupTrigger: vi.fn() }))
vi.mock('@/state', () => ({ useGitChangesStore: { getState: () => ({ stage: mocks.stage, unstage: mocks.unstage }) } }))
vi.mock('@/features/chat/chatAreaAnnouncer', () => ({ useChatAreaAnnouncer: { getState: () => ({ announce: mocks.announce }) } }))
vi.mock('./focus', () => ({ focusNearestGroupTrigger: mocks.focusNearestGroupTrigger }))

import { runPathAction } from './git-path-actions'

const OK = { ok: true, value: undefined }
const FAILED = { ok: false, error: { code: 'git', message: 'locked' } }

describe('runPathAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.stage.mockResolvedValue(OK)
    mocks.unstage.mockResolvedValue(OK)
  })

  it('Given stage, When run, Then it stages the paths and never unstages', async () => {
    await runPathAction('s1', 'stage', ['a.ts', 'b.ts'], 'changes')
    expect(mocks.stage).toHaveBeenCalledExactlyOnceWith('s1', ['a.ts', 'b.ts'])
    expect(mocks.unstage).not.toHaveBeenCalled()
  })

  it('Given unstage, When run, Then it unstages the paths and never stages', async () => {
    await runPathAction('s1', 'unstage', ['a.ts'], 'staged')
    expect(mocks.unstage).toHaveBeenCalledExactlyOnceWith('s1', ['a.ts'])
    expect(mocks.stage).not.toHaveBeenCalled()
  })

  it('Given no paths, When run, Then it does nothing and reports false', async () => {
    expect(await runPathAction('s1', 'stage', [], 'changes')).toBe(false)
    expect(mocks.stage).not.toHaveBeenCalled()
    expect(mocks.announce).not.toHaveBeenCalled()
    expect(mocks.focusNearestGroupTrigger).not.toHaveBeenCalled()
  })

  it('Given a success, When run, Then it announces the start and result once each, moves focus off the group and reports true', async () => {
    expect(await runPathAction('s1', 'stage', ['a.ts', 'b.ts'], 'changes')).toBe(true)
    expect(mocks.announce.mock.calls).toEqual([['Staging 2 files…'], ['Staged 2 files']])
    expect(mocks.focusNearestGroupTrigger).toHaveBeenCalledExactlyOnceWith('s1', 'changes')
  })

  it('Given one file unstaged, When run, Then the announcements are singular and past tense', async () => {
    await runPathAction('s1', 'unstage', ['a.ts'], 'staged')
    expect(mocks.announce.mock.calls).toEqual([['Unstaging 1 file…'], ['Unstaged 1 file']])
  })

  it.each(['stage', 'unstage'] as const)('Given %s fails, When run, Then it reports false, never announces success and leaves focus alone', async (action) => {
    mocks[action].mockResolvedValueOnce(FAILED)
    expect(await runPathAction('s1', action, ['a.ts'], 'changes')).toBe(false)
    expect(mocks.announce).toHaveBeenCalledTimes(1)
    expect(mocks.focusNearestGroupTrigger).not.toHaveBeenCalled()
  })
})

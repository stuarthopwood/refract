import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Result } from '../../shared/ipc'
import type { GenerateCommitMessageResult } from '../../shared/ipc-git-changes'
import { useGitChangesStore } from './git-changes-store'

const notify = vi.hoisted(() => vi.fn())
vi.mock('./notify', () => ({ notify }))

const generate = vi.fn()
const cancel = vi.fn()

const success: GenerateCommitMessageResult = {
  subject: 'feat: add thing',
  body: 'Because.',
  model: 'Claude Sonnet',
  bytesSent: 2048,
  skipped: ['.env'],
  truncated: false
}

// The lib target predates Promise.withResolvers.
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const draftOf = (id: string) => useGitChangesStore.getState().commitDraftsBySession[id]
const generationOf = (id: string) => useGitChangesStore.getState().commitGenerationBySession[id]

beforeEach(() => {
  notify.mockReset()
  generate.mockReset()
  cancel.mockReset().mockResolvedValue({ ok: true, value: undefined })
  useGitChangesStore.setState({ commitDraftsBySession: {}, commitGenerationBySession: {} })
  ;(globalThis as unknown as { window: unknown }).window = { refract: { gitChanges: { generateCommitMessage: generate, cancelCommitMessage: cancel } } }
})

describe('useGitChangesStore.generateCommitMessage', () => {
  it('Given a running run, When it succeeds, Then subject and body are filled and the notice is kept', async () => {
    const run = deferred<Result<GenerateCommitMessageResult>>()
    generate.mockReturnValue(run.promise)
    const pending = useGitChangesStore.getState().generateCommitMessage('ok', 'Claude Sonnet')
    expect(generationOf('ok')).toEqual({ status: 'running', model: 'Claude Sonnet' })
    run.resolve({ ok: true, value: success })
    await pending
    expect(draftOf('ok')).toEqual({ subject: 'feat: add thing', body: 'Because.' })
    expect(generationOf('ok')).toEqual({ status: 'done', model: 'Claude Sonnet', bytesSent: 2048, skipped: ['.env'], truncated: false })
    expect(notify).not.toHaveBeenCalled()
  })

  it('Given typed fields, When the run fails, Then they are untouched and an error toast shows', async () => {
    useGitChangesStore.getState().setCommitDraft('fail', { subject: 'mine', body: 'also mine' })
    const error = { code: 'commit-message-failed', message: 'No usable message' } as const
    generate.mockResolvedValue({ ok: false, error })
    const result = await useGitChangesStore.getState().generateCommitMessage('fail', null)
    expect(result.ok).toBe(false)
    expect(draftOf('fail')).toEqual({ subject: 'mine', body: 'also mine' })
    expect(generationOf('fail')).toBeUndefined()
    expect(notify).toHaveBeenCalledExactlyOnceWith(error, 'fail')
  })

  it('Given the bridge throws, When the run ends, Then it is a toast, not an unhandled rejection', async () => {
    generate.mockRejectedValue(new Error('boom'))
    const result = await useGitChangesStore.getState().generateCommitMessage('throws', null)
    expect(result.ok).toBe(false)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(generationOf('throws')).toBeUndefined()
  })

  it('Given a run is going, When Generate is pressed again, Then no second call starts', async () => {
    generate.mockReturnValue(new Promise(() => {}))
    void useGitChangesStore.getState().generateCommitMessage('twice', null)
    const second = await useGitChangesStore.getState().generateCommitMessage('twice', null)
    expect(second.ok).toBe(false)
    expect(generate).toHaveBeenCalledTimes(1)
  })
})

describe('useGitChangesStore.cancelCommitMessage', () => {
  it('Given a running run, When cancelled, Then even a late success never fills the fields and no toast shows', async () => {
    const run = deferred<Result<GenerateCommitMessageResult>>()
    generate.mockReturnValue(run.promise)
    useGitChangesStore.getState().setCommitDraft('cancel', { subject: 'keep', body: '' })
    const pending = useGitChangesStore.getState().generateCommitMessage('cancel', null)
    await useGitChangesStore.getState().cancelCommitMessage('cancel')
    expect(cancel).toHaveBeenCalledExactlyOnceWith('cancel')
    run.resolve({ ok: true, value: success })
    const result = await pending
    expect(result.ok).toBe(false)
    expect(draftOf('cancel')).toEqual({ subject: 'keep', body: '' })
    expect(generationOf('cancel')).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()
  })

  it('Given nothing is running, When cancelled, Then the bridge is not called', async () => {
    await useGitChangesStore.getState().cancelCommitMessage('idle')
    expect(cancel).not.toHaveBeenCalled()
  })

  it('Given the cancel is refused, When the run then succeeds, Then the message is kept and the refusal toasts', async () => {
    const run = deferred<Result<GenerateCommitMessageResult>>()
    generate.mockReturnValue(run.promise)
    cancel.mockResolvedValue({ ok: false, error: { code: 'git-failed', message: 'cannot stop' } })
    const pending = useGitChangesStore.getState().generateCommitMessage('refused', null)
    await useGitChangesStore.getState().cancelCommitMessage('refused')
    run.resolve({ ok: true, value: success })
    await pending
    expect(draftOf('refused')?.subject).toBe('feat: add thing')
    expect(notify).toHaveBeenCalledTimes(1)
  })
})

describe('useGitChangesStore.dismissCommitGeneration', () => {
  it('Given a done notice, When dismissed, Then it clears; a running run is left alone', () => {
    useGitChangesStore.setState({ commitGenerationBySession: { a: { status: 'done', model: 'm', bytesSent: 1, skipped: [], truncated: false }, b: { status: 'running', model: null } } })
    useGitChangesStore.getState().dismissCommitGeneration('a')
    useGitChangesStore.getState().dismissCommitGeneration('b')
    expect(generationOf('a')).toBeUndefined()
    expect(generationOf('b')).toEqual({ status: 'running', model: null })
  })
})

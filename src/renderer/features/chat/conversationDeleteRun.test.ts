import { describe, expect, it } from 'vitest'
import type { Result } from '../../../shared/ipc'
import { runConversationDelete } from './conversationDeleteRun'

const failed = (message: string): Result<{ bytesFreed: number }> => ({ ok: false, error: { code: 'delete-failed', message } })
const freed = (bytesFreed: number): Result<{ bytesFreed: number }> => ({ ok: true, value: { bytesFreed } })

function run(result: Result<{ bytesFreed: number }>) {
  const calls: string[] = []
  const done = runConversationDelete({
    title: 'Plan',
    remove: async () => result,
    onRemoved: () => calls.push('removed'),
    onFailure: (message) => calls.push(`failure:${message}`),
    onFreed: (message) => calls.push(`freed:${message}`)
  })
  return { calls, done }
}

describe('runConversationDelete', () => {
  it('reports a failure through onFailure from its own branch, without removing the row', async () => {
    const { calls, done } = run(failed('disk is read-only'))
    expect(await done).toEqual({ tone: 'error', text: 'disk is read-only' })
    expect(calls).toEqual(['failure:disk is read-only'])
  })

  it('removes the row before reporting the freed size', async () => {
    const { calls, done } = run(freed(2048))
    const notice = await done
    expect(notice.tone).toBe('notice')
    expect(calls).toEqual(['removed', `freed:${notice.text}`])
    expect(notice.text).toContain('Plan')
  })

  it('works without the optional reports', async () => {
    const calls: string[] = []
    const notice = await runConversationDelete({ title: 'Plan', remove: async () => freed(1), onRemoved: () => calls.push('removed') })
    expect(notice.tone).toBe('notice')
    expect(calls).toEqual(['removed'])
  })
})

// `entry.ts` is not imported here: the bridge object is built over a mocked `invoke`, so the test sees the exact Tauri command.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))

import { refract } from './index'

describe('conversations bridge', () => {
  beforeEach(() => {
    invoke.mockReset()
    invoke.mockResolvedValue({ ok: true, value: { entries: [] } })
  })

  it('treeOf invokes the Rust request command on the tree-of channel with the Session id and the file name', async () => {
    const result = await refract.conversations.treeOf('s1', '2026-12-08T10-00-00-000Z_abc.jsonl')

    expect(invoke).toHaveBeenCalledExactlyOnceWith('refract_request', {
      channel: 'conversations.treeOf',
      args: ['s1', '2026-12-08T10-00-00-000Z_abc.jsonl']
    })
    expect(result).toEqual({ ok: true, value: { entries: [] } })
  })

  it('tree sends the Session id alone, so the live read cannot be pointed at a file', async () => {
    await refract.conversations.tree('s1')

    expect(invoke).toHaveBeenCalledExactlyOnceWith('refract_request', { channel: 'conversations.tree', args: ['s1'] })
  })
})

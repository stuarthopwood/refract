import { describe, expect, it, vi } from 'vitest'
import { managerSessionsBridge, managerSettingsBridge } from './managers'

describe('manager bridges', () => {
  it('tellDirector sends the Manager id and the text, never a Director id', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: { outcome: 'queued' } })

    const result = await managerSessionsBridge(request as never).tellDirector('m1', 'use the new API')

    expect(request).toHaveBeenCalledWith('sessions.tellDirector', 'm1', 'use the new API')
    expect(result).toEqual({ ok: true, value: { outcome: 'queued' } })
  })

  it('setUseManagers sends the one boolean on its own channel', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: {} })

    await managerSettingsBridge(request as never).setUseManagers(false)

    expect(request).toHaveBeenCalledWith('settings.setUseManagers', false)
  })
})

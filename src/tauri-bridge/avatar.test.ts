import { describe, expect, it, vi } from 'vitest'
import { avatarBridge } from './avatar'

function setup() {
  const request = vi.fn().mockResolvedValue({ ok: true, value: null })
  const off = vi.fn()
  const on = vi.fn().mockReturnValue(off)
  return { request, on, off, bridge: avatarBridge(request as never, on as never) }
}

describe('avatarBridge', () => {
  it('forwards_the_session_id_and_flag_on_the_matching_request_names', async () => {
    const { request, bridge } = setup()
    await bridge.getManifest()
    await bridge.getState('s1')
    await bridge.userActive('s1', true)
    expect(request.mock.calls).toEqual([['avatar.getManifest'], ['avatar.getState', 's1'], ['avatar.userActive', 's1', true]])
  })

  it('hands_the_camelCase_payload_of_avatar_state_to_the_handler_and_returns_the_unsubscribe', () => {
    const { on, off, bridge } = setup()
    const handler = vi.fn()
    const unsubscribe = bridge.onState(handler)
    expect(on).toHaveBeenCalledWith('avatar:state', handler)
    expect(unsubscribe).toBe(off)
  })
})

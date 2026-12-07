import { describe, expect, it, vi } from 'vitest'
import { goalBridge } from './goal'

function setup() {
  const request = vi.fn().mockResolvedValue({ ok: true, value: null })
  const on = vi.fn().mockReturnValue(() => {})
  return { request, on, bridge: goalBridge(request as never, on as never) }
}

describe('goalBridge', () => {
  it('create_sends_the_channel_objective_and_budget', async () => {
    const { request, bridge } = setup()

    await bridge.create('s1', 'ship it', 5000)

    expect(request).toHaveBeenCalledWith('goal.create', 's1', 'ship it', 5000)
  })

  it('create_without_a_budget_sends_no_third_argument', async () => {
    const { request, bridge } = setup()

    await bridge.create('s1', 'ship it')

    expect(request).toHaveBeenCalledWith('goal.create', 's1', 'ship it')
  })

  it.each([
    ['pause', 'goal.pause'],
    ['resume', 'goal.resume'],
    ['drop', 'goal.drop']
  ] as const)('%s_sends_only_the_session_id', async (method, channel) => {
    const { request, bridge } = setup()

    await bridge[method]('s1')

    expect(request).toHaveBeenCalledWith(channel, 's1')
  })

  it('subscribes_to_the_goal_and_prewalk_failure_events', () => {
    const { on, bridge } = setup()
    const handler = vi.fn()

    bridge.onUpdate(handler)
    bridge.onPrewalkFailed(handler)

    expect(on).toHaveBeenCalledWith('goal:update', handler)
    expect(on).toHaveBeenCalledWith('prewalk:failed', handler)
  })
})

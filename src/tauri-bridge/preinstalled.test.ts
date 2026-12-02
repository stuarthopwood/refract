import { describe, expect, it, vi } from 'vitest'
import { preinstalledBridge } from './preinstalled'

describe('preinstalledBridge', () => {
  const bridgeWith = () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: [] })
    return { request, bridge: preinstalledBridge(request as never) }
  }

  it('list_sends_the_list_channel_with_no_arguments', async () => {
    const { request, bridge } = bridgeWith()

    await bridge.commands.list()

    expect(request).toHaveBeenCalledWith('preinstalled.commands.list')
  })

  it('save_sends_the_input_object', async () => {
    const { request, bridge } = bridgeWith()
    const input = { name: 'ship', description: 'Ship it', prompt: 'Ship the branch.' }

    await bridge.commands.save(input)

    expect(request).toHaveBeenCalledWith('preinstalled.commands.save', input)
  })

  it('set_enabled_sends_the_name_and_flag', async () => {
    const { request, bridge } = bridgeWith()

    await bridge.commands.setEnabled('ship', false)

    expect(request).toHaveBeenCalledWith('preinstalled.commands.setEnabled', 'ship', false)
  })

  it('reset_and_remove_send_the_name', async () => {
    const { request, bridge } = bridgeWith()

    await bridge.commands.reset('readme')
    await bridge.commands.remove('ship')

    expect(request).toHaveBeenCalledWith('preinstalled.commands.reset', 'readme')
    expect(request).toHaveBeenCalledWith('preinstalled.commands.remove', 'ship')
  })

  it('items_list_set_enabled_and_reset_send_their_channels', async () => {
    const { request, bridge } = bridgeWith()

    await bridge.items.list()
    await bridge.items.setEnabled('skill', 'refract-handoff', false)
    await bridge.items.reset('hook', 'refract-safe-delete')

    expect(request).toHaveBeenCalledWith('preinstalled.items.list')
    expect(request).toHaveBeenCalledWith('preinstalled.items.setEnabled', 'skill', 'refract-handoff', false)
    expect(request).toHaveBeenCalledWith('preinstalled.items.reset', 'hook', 'refract-safe-delete')
  })

  it('items_open_sends_kind_origin_and_name', async () => {
    const { request, bridge } = bridgeWith()

    await bridge.items.open('skill', 'user', 'refract-handoff')

    expect(request).toHaveBeenCalledWith('preinstalled.items.open', 'skill', 'user', 'refract-handoff')
  })
})

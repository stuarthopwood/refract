import { describe, expect, it, vi } from 'vitest'
import { avatarBridge, avatarSettingsBridge } from './avatar'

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

  it('asks_avatar_getCharacters_for_the_catalog_and_returns_the_result_untouched', async () => {
    const catalog = { defaultCharacterId: 'bot-1', characters: [] }
    const { request, bridge } = setup()
    request.mockResolvedValueOnce({ ok: true, value: catalog })
    await expect(bridge.getCharacters()).resolves.toEqual({ ok: true, value: catalog })
    expect(request.mock.calls).toEqual([['avatar.getCharacters']])
  })

  it('asks_avatar_getFrame_for_one_frame_of_one_character_and_returns_the_data_url_untouched', async () => {
    const frame = { dataUrl: 'data:image/png;base64,AAAA' }
    const { request, bridge } = setup()
    request.mockResolvedValueOnce({ ok: true, value: frame })
    await expect(bridge.getFrame('rivet-9', 'idle')).resolves.toEqual({ ok: true, value: frame })
    expect(request.mock.calls).toEqual([['avatar.getFrame', 'rivet-9', 'idle']])
  })

  it('passes_a_getFrame_rejection_code_through_so_the_caller_can_tell_a_missing_pack_from_a_bad_one', async () => {
    const failed = { ok: false, error: { code: 'character-invalid', message: 'idle.png is larger than 2 MiB' } }
    const { request, bridge } = setup()
    request.mockResolvedValueOnce(failed)
    await expect(bridge.getFrame('rivet-9', 'working')).resolves.toEqual(failed)
  })

  it('asks_avatar_showCharactersFolder_with_no_arguments', async () => {
    const { request, bridge } = setup()
    await expect(bridge.showCharactersFolder()).resolves.toEqual({ ok: true, value: null })
    expect(request.mock.calls).toEqual([['avatar.showCharactersFolder']])
  })

  it('asks_avatar_importPack_with_the_kind_only_so_the_renderer_never_names_a_path', async () => {
    const { request, bridge } = setup()
    await bridge.importPack('zip')
    await bridge.importPack('folder')
    expect(request.mock.calls).toEqual([['avatar.importPack', 'zip'], ['avatar.importPack', 'folder']])
  })

  it('returns_a_cancelled_import_as_null_and_passes_a_refusal_code_through', async () => {
    const refused = { ok: false, error: { code: 'character-import-exists', message: 'rivet-9 is already installed.' } }
    const { request, bridge } = setup()
    request.mockResolvedValueOnce({ ok: true, value: null })
    request.mockResolvedValueOnce(refused)
    await expect(bridge.importPack('folder')).resolves.toEqual({ ok: true, value: null })
    await expect(bridge.importPack('zip')).resolves.toEqual(refused)
  })

  it('hands_the_camelCase_payload_of_avatar_state_to_the_handler_and_returns_the_unsubscribe', () => {
    const { on, off, bridge } = setup()
    const handler = vi.fn()
    const unsubscribe = bridge.onState(handler)
    expect(on).toHaveBeenCalledWith('avatar:state', handler)
    expect(unsubscribe).toBe(off)
  })
})

describe('avatarSettingsBridge', () => {
  it('sends_the_character_switch_and_the_character_id_on_their_own_channels', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: {} })
    const bridge = avatarSettingsBridge(request as never)
    await bridge.setPersonalAgentCharacter(false)
    await bridge.setPersonalAgentCharacterId('holo-1')
    expect(request.mock.calls).toEqual([['settings.setPersonalAgentCharacter', false], ['settings.setPersonalAgentCharacterId', 'holo-1']])
  })

  it('sends_the_placement_switch_and_the_size_on_their_own_channels', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: {} })
    const bridge = avatarSettingsBridge(request as never)
    await bridge.setPersonalAgentCharacterPlacement('footer', true)
    await bridge.setPersonalAgentCharacterSize('row', 'large')
    expect(request.mock.calls).toEqual([
      ['settings.setPersonalAgentCharacterPlacement', 'footer', true],
      ['settings.setPersonalAgentCharacterSize', 'row', 'large']
    ])
  })

  it('passes_the_extra_large_corner_size_through_unchanged', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: {} })
    const bridge = avatarSettingsBridge(request as never)
    await bridge.setPersonalAgentCharacterSize('corner', 'xlarge')
    expect(request.mock.calls).toEqual([['settings.setPersonalAgentCharacterSize', 'corner', 'xlarge']])
  })
})

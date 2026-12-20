import { describe, expect, it, vi } from 'vitest'
import type { AvatarApi } from '../../../shared/ipc-avatar'
import { fetchDefaultCharacterId } from './defaultCharacterId'

const apiWith = (getCharacters: () => Promise<unknown>): Pick<AvatarApi, 'getCharacters'> => ({ getCharacters }) as never

describe('fetchDefaultCharacterId', () => {
  it('Given the catalogue, When asked, Then it is the catalogue’s default character id', async () => {
    const getCharacters = vi.fn(() => Promise.resolve({ ok: true, value: { defaultCharacterId: 'bot-9', characters: [] } }))
    expect(await fetchDefaultCharacterId(apiWith(getCharacters))).toBe('bot-9')
  })

  it('Given a catalogue already read, When asked again, Then it is not read twice', async () => {
    const getCharacters = vi.fn(() => Promise.resolve({ ok: true, value: { defaultCharacterId: 'bot-9', characters: [] } }))
    const api = apiWith(getCharacters)
    await fetchDefaultCharacterId(api)
    await fetchDefaultCharacterId(api)
    expect(getCharacters).toHaveBeenCalledTimes(1)
  })

  it('Given a catalogue that cannot be read, When asked, Then it rejects and the next ask retries', async () => {
    const getCharacters = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'internal' } })
      .mockResolvedValueOnce({ ok: true, value: { defaultCharacterId: 'bot-2', characters: [] } })
    const api = apiWith(getCharacters)
    await expect(fetchDefaultCharacterId(api)).rejects.toThrow()
    expect(await fetchDefaultCharacterId(api)).toBe('bot-2')
  })
})

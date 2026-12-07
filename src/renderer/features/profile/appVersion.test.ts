// The version the profile menu shows comes straight from the app channel: a good result is used as-is, anything else draws no row.
import { describe, expect, it } from 'vitest'
import { fetchAppVersion } from './appVersion'

describe('fetchAppVersion', () => {
  it('returns_the_version_the_app_reports_unchanged', async () => {
    expect(await fetchAppVersion({ getVersion: async () => ({ ok: true, value: '0.39.0' }) })).toBe('0.39.0')
  })

  it('returns_nothing_for_an_error_result_an_empty_version_or_a_rejected_call', async () => {
    const error = { code: 'clipboard-failed', message: 'no' } as const
    expect(await fetchAppVersion({ getVersion: async () => ({ ok: false, error }) })).toBeUndefined()
    expect(await fetchAppVersion({ getVersion: async () => ({ ok: true, value: '' }) })).toBeUndefined()
    expect(
      await fetchAppVersion({
        getVersion: async () => {
          throw new Error('bridge down')
        }
      })
    ).toBeUndefined()
  })
})

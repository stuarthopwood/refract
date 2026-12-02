// copyText writes the exact (sanitised) string, falls back to the main-process clipboard when the web API rejects, and reports a failure instead of throwing.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './copy-text'

function stubClipboards({ web, ipc }: { web: () => Promise<void>; ipc: () => Promise<unknown> }) {
  const webWrite = vi.fn(web)
  const ipcWrite = vi.fn(ipc)
  vi.stubGlobal('navigator', { clipboard: { writeText: webWrite } })
  vi.stubGlobal('window', { refract: { clipboard: { writeText: ipcWrite } } })
  return { webWrite, ipcWrite }
}

afterEach(() => vi.unstubAllGlobals())

describe('copyText', () => {
  it('writes_the_exact_text_through_the_web_clipboard_and_skips_the_fallback', async () => {
    const { webWrite, ipcWrite } = stubClipboards({ web: async () => {}, ipc: async () => ({ ok: true, value: undefined }) })
    expect(await copyText('0.39.0')).toEqual({ kind: 'copied' })
    expect(webWrite).toHaveBeenCalledExactlyOnceWith('0.39.0')
    expect(ipcWrite).not.toHaveBeenCalled()
  })

  it('falls_back_to_the_main_process_clipboard_when_the_web_api_rejects', async () => {
    const { ipcWrite } = stubClipboards({
      web: async () => {
        throw new Error('NotAllowedError')
      },
      ipc: async () => ({ ok: true, value: undefined })
    })
    expect(await copyText('0.39.0')).toEqual({ kind: 'copied' })
    expect(ipcWrite).toHaveBeenCalledExactlyOnceWith('0.39.0')
  })

  it('reports_the_ipc_error_when_both_writes_fail', async () => {
    const error = { code: 'clipboard-failed', message: 'denied' }
    stubClipboards({
      web: async () => {
        throw new Error('NotAllowedError')
      },
      ipc: async () => ({ ok: false, error })
    })
    expect(await copyText('0.39.0')).toEqual({ kind: 'failed', error })
  })

  it('reports_a_rejected_ipc_call_as_a_failure', async () => {
    stubClipboards({
      web: async () => {
        throw new Error('NotAllowedError')
      },
      ipc: async () => {
        throw new Error('channel gone')
      }
    })
    expect(await copyText('0.39.0')).toEqual({ kind: 'failed', error: { code: 'clipboard-failed', message: 'channel gone' } })
  })

  it('copies_nothing_when_only_hidden_characters_remain', async () => {
    const { webWrite, ipcWrite } = stubClipboards({ web: async () => {}, ipc: async () => ({ ok: true, value: undefined }) })
    expect(await copyText('\u202E\u0007')).toEqual({ kind: 'nothing' })
    expect(webWrite).not.toHaveBeenCalled()
    expect(ipcWrite).not.toHaveBeenCalled()
  })
})

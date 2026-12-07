import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const tauriDir = new URL('../../src-tauri/', import.meta.url)

interface TauriConf {
  app: { security: { csp: string } }
  bundle: { externalBin: string[]; resources: Record<string, string> }
}
const conf = JSON.parse(readFileSync(new URL('tauri.conf.json', tauriDir), 'utf8')) as TauriConf

type Permission = string | { identifier: string }
const capabilityPermissions = readdirSync(new URL('capabilities/', tauriDir))
  .filter((name) => name.endsWith('.json'))
  .flatMap((name) => {
    const capability = JSON.parse(readFileSync(new URL(`capabilities/${name}`, tauriDir), 'utf8')) as { permissions: Permission[] }
    return capability.permissions.map((permission) => (typeof permission === 'string' ? permission : permission.identifier))
  })

describe('voice input packaging', () => {
  it('bundles_the_speech_sidecar_as_an_external_binary', () => {
    expect(conf.bundle.externalBin).toContain('binaries/refract-voice')
  })

  it('installs_the_sherpa_onnx_libraries_beside_the_executable', () => {
    expect(conf.bundle.resources['binaries/sherpa-onnx-c-api.dll']).toBe('sherpa-onnx-c-api.dll')
    expect(conf.bundle.resources['binaries/onnxruntime.dll']).toBe('onnxruntime.dll')
  })

  it('keeps_the_microphone_out_of_the_webview_csp', () => {
    const { csp } = conf.app.security

    expect(csp).not.toContain('media-src')
    expect(csp).not.toContain('blob:')
    expect(csp).not.toContain('mediastream:')
  })

  it('grants_the_webview_no_voice_shell_or_microphone_permission', () => {
    expect(capabilityPermissions.length).toBeGreaterThan(0)
    for (const identifier of capabilityPermissions) {
      expect(identifier, identifier).not.toMatch(/voice|shell|microphone|audio|media/i)
    }
  })
})

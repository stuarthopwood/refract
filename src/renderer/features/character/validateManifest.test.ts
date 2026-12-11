import { describe, expect, it } from 'vitest'
import { validManifest } from './manifest.fixture.spec'
import { manifestProblem } from './validateManifest'

const withChange = (change: (manifest: Record<string, unknown>) => void): unknown => {
  const manifest = JSON.parse(JSON.stringify(validManifest())) as Record<string, unknown>
  change(manifest)
  return manifest
}

describe('manifestProblem', () => {
  it('Given the bundled manifest, When validated, Then it has no problem', () => {
    expect(manifestProblem(validManifest())).toBeNull()
  })

  it.each([
    ['null', null],
    ['an array', []],
    ['a wrong schemaVersion', withChange((m) => (m.schemaVersion = '2.0.0'))],
    ['a wrong canvasResolution', withChange((m) => (m.canvasResolution = 1024))],
    ['a malformed accent', withChange((m) => (m.accentHex = 'blue'))],
    ['a frame file the bundle does not have', withChange((m) => ((m.frames as Record<string, string>).idle = '../secret.png'))],
    ['a missing frame', withChange((m) => delete (m.frames as Record<string, string>).working)],
    ['an emotion mapped to an unknown frame', withChange((m) => ((m.emotionToFrame as Record<string, string>).happy = 'angry'))],
    ['an emotion with no mapping', withChange((m) => delete (m.emotionToFrame as Record<string, string>).sleepy)],
    ['a UV outside [0, 1]', withChange((m) => ((m.landmarks as Record<string, unknown>).mouthUV = [0.5, 1.5]))],
    ['a UV that is not a pair', withChange((m) => ((m.landmarks as Record<string, unknown>).leftEyeUV = [0.5]))],
    ['a non-numeric crop', withChange((m) => (m.chatCrop = { scale: '1.3', focusY: 0.5 }))]
  ])('Given %s, When validated, Then the character is refused', (_name, manifest) => {
    expect(manifestProblem(manifest)).not.toBeNull()
  })
})

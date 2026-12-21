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
    ['a non-numeric crop', withChange((m) => (m.chatCrop = { scale: '1.3', focusY: 0.5 }))],
    ['a source that is neither bundled nor user', withChange((m) => (m.source = 'remote'))],
    ['no source', withChange((m) => delete m.source)],
    ['a motion block that is not an object', withChange((m) => (m.motion = 'float'))],
    ['an unknown idle motion', withChange((m) => (m.motion = { idle: 'spin', blink: true }))],
    ['a blink that is not a boolean', withChange((m) => (m.motion = { idle: 'float', blink: 'yes' }))],
    ['an unknown key in the motion block', withChange((m) => (m.motion = { idle: 'float', blink: true, speed: 2 }))],
    ['a user pack frame name outside the bundled six', validManifest({ source: 'user', frames: { ...validManifest().frames, idle: 'mine.png' } })]
  ])('Given %s, When validated, Then the character is refused', (_name, manifest) => {
    expect(manifestProblem(manifest)).not.toBeNull()
  })
})

describe('manifestProblem for a user pack', () => {
  it('Given a user pack view with its own id and the bundled six frame names, When validated, Then it has no problem', () => {
    expect(manifestProblem(validManifest({ source: 'user', id: 'rivet-9', name: 'Rivet the Robot', shortName: 'Rivet' }))).toBeNull()
  })
})

describe('manifestProblem for display names', () => {
  it.each([
    ['a newline', 'Rivet\nthe Robot'],
    ['a NUL', 'Rivet\u0000'],
    ['a DEL', 'Rivet\u007f'],
    ['a C1 control', 'Rivet\u0085'],
    ['a zero-width space', 'Riv\u200bet'],
    ['a right-to-left mark', 'Rivet\u200f'],
    ['a bidi override', '\u202eteviR'],
    ['a line separator', 'Riv\u2028et'],
    ['a paragraph separator', 'Riv\u2029et'],
    ['a word joiner', 'Riv\u2060et'],
    ['a bidi isolate', 'Rivet\u2066'],
    ['a byte order mark', '\ufeffRivet'],
    ['a soft hyphen', 'Riv\u00adet'],
    ['an arabic letter mark', 'Riv\u061cet'],
    ['the first deprecated format character', 'Riv\u206aet'],
    ['the last deprecated format character', 'Riv\u206fet'],
    ['the first tag character', 'Riv\u{e0000}et'],
    ['the last tag character', 'Riv\u{e007f}et']
  ])('Given a name or short name with %s, When validated, Then the character is refused', (_label, bad) => {
    expect(manifestProblem(validManifest({ source: 'user', id: 'rivet-9', name: bad, shortName: 'Rivet' }))).not.toBeNull()
    expect(manifestProblem(validManifest({ source: 'user', id: 'rivet-9', name: 'Rivet', shortName: bad }))).not.toBeNull()
  })

  it('Given names with spaces, accents and emoji, When validated, Then they are accepted', () => {
    expect(manifestProblem(validManifest({ source: 'user', id: 'rivet-9', name: 'Zoë the Robot 🤖', shortName: 'Zoë' }))).toBeNull()
  })

  it.each([
    ['just before the soft hyphen', '\u00ac'],
    ['just after the soft hyphen', '\u00ae'],
    ['just before the arabic letter mark', '\u061b'],
    ['just after the arabic letter mark', '\u061d'],
    ['just after the deprecated format characters', '\u2070'],
    ['just after the deprecated invisible operators', '\u2065'],
    ['just before the zero-width space', '\u200a'],
    ['just after the right-to-left override', '\u202f'],
    ['just after the tag characters', '\u{e0080}']
  ])('Given a name with a visible character %s, When validated, Then it is accepted', (_label, ok) => {
    expect(manifestProblem(validManifest({ source: 'user', id: 'rivet-9', name: `Riv${ok}et`, shortName: 'Rivet' }))).toBeNull()
  })
})

describe('manifestProblem for the motion block', () => {
  it.each(['none', 'breathe', 'float', 'sway'])('Given an idle motion of %s, When validated, Then it has no problem', (idle) => {
    expect(manifestProblem(withChange((m) => (m.motion = { idle, blink: false })))).toBeNull()
  })

  it.each([
    ['no motion block', withChange((m) => delete m.motion)],
    ['an empty motion block', withChange((m) => (m.motion = {}))],
    ['only idle', withChange((m) => (m.motion = { idle: 'sway' }))],
    ['only blink', withChange((m) => (m.motion = { blink: false }))]
  ])('Given %s, When validated, Then the defaults apply and it has no problem', (_name, manifest) => {
    expect(manifestProblem(manifest)).toBeNull()
  })

  it('Given a user pack whose id is not in the bundled catalogue, When validated, Then no allow-list refuses it', () => {
    expect(manifestProblem(validManifest({ source: 'user', id: 'not-in-any-catalogue' }))).toBeNull()
  })
})

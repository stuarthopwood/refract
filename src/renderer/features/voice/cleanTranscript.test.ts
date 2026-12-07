import { describe, expect, it } from 'vitest'
import { cleanTranscript } from './cleanTranscript'

describe('cleanTranscript', () => {
  it.each([
    ['removes every filler', 'um so uh I think erm it works', 'So I think it works'],
    ['is case-insensitive and restores the capital', 'Um, hello', 'Hello'],
    ['handles the long forms', 'Uhm, ERM, Er and UH okay', 'And okay'],
    ['takes a trailing comma with the filler', 'I think, um, it works', 'I think, it works'],
    ['drops the comma stranded before a final stop', 'It works, um.', 'It works.'],
    ['capitalises after a sentence-initial filler mid-text', 'Hello. Um, it works.', 'Hello. It works.'],
    ['collapses double spaces and trims', '  so   it   works  ', 'so it works'],
    ['returns empty when only fillers remain', 'Um, uh.', ''],
    ['returns empty for whitespace', '   ', '']
  ])('%s', (_name, input, expected) => {
    expect(cleanTranscript(input)).toBe(expected)
  })

  it.each(['The umbrella is her interesting merge', 'Say uh-huh to the berm', "Her number's low"])('leaves whole words alone: %s', (input) => {
    expect(cleanTranscript(input)).toBe(input)
  })

  it('does not capitalise a digit-led sentence after a removed filler', () => {
    expect(cleanTranscript('Um, 3 tests pass')).toBe('3 tests pass')
  })
})

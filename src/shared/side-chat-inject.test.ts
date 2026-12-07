import { describe, expect, it } from 'vitest'
import { splitInject, startsAsSlashCommand, stripSteerInstruction, withSteerInstruction } from './side-chat-inject'

describe('steer instruction', () => {
  it('appends once and strips back to the typed question', () => {
    const once = withSteerInstruction('why?')
    expect(withSteerInstruction(once)).toBe(once)
    expect(stripSteerInstruction(once)).toBe('why?')
  })

  it('leaves a question without the instruction alone', () => {
    expect(stripSteerInstruction('why?')).toBe('why?')
  })
})

describe('splitInject', () => {
  it('returns null when the answer has no block', () => {
    expect(splitInject('plain answer')).toBeNull()
  })

  it('splits around a closed block and trims it', () => {
    expect(splitInject('Here:\n<inject>\n  do it  \n</inject>\nbye')).toEqual({ before: 'Here:\n', block: 'do it', closed: true, after: '\nbye' })
  })

  it('shows a still-streaming block as open', () => {
    expect(splitInject('Here <inject>do')).toEqual({ before: 'Here ', block: 'do', closed: false, after: '' })
  })

  it('uses only the first block', () => {
    const split = splitInject('<inject>a</inject> and <inject>b</inject>')
    expect(split?.block).toBe('a')
    expect(split?.after).toContain('<inject>b</inject>')
  })
})

describe('splitInject edge cases', () => {
  it('gives an empty block for empty tags', () => {
    expect(splitInject('<inject></inject>')).toEqual({ before: '', block: '', closed: true, after: '' })
  })

  it('gives an empty block for whitespace-only tags', () => {
    expect(splitInject('a<inject> \n\t </inject>b')).toEqual({ before: 'a', block: '', closed: true, after: 'b' })
  })

  it('ignores a lone close tag', () => {
    expect(splitInject('stray </inject> tag')).toBeNull()
  })

  it('treats a trailing open tag as a still-empty open block', () => {
    expect(splitInject('Here: <inject>')).toEqual({ before: 'Here: ', block: '', closed: false, after: '' })
  })

  it('does not close on a close tag that precedes the open tag', () => {
    expect(splitInject('</inject><inject>do')).toEqual({ before: '</inject>', block: 'do', closed: false, after: '' })
  })
})

describe('startsAsSlashCommand', () => {
  it('is true for a leading slash, even after whitespace', () => {
    expect(startsAsSlashCommand('  /compact')).toBe(true)
    expect(startsAsSlashCommand('run /compact')).toBe(false)
  })

  it('is false for empty and whitespace-only input', () => {
    expect(startsAsSlashCommand('')).toBe(false)
    expect(startsAsSlashCommand('  \n\t')).toBe(false)
  })
})

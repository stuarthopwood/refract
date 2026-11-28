import { describe, expect, it } from 'vitest'
import { gitEntry } from '../right-pane/git-changes/git-changes-test-fixtures'
import { gitSnapshot as snapshot } from './documents-test-fixtures'
import { fileChangeSignature } from './file-reload'

describe('fileChangeSignature', () => {
  it('reads the same for an untouched file with or without a snapshot, and differs once the file is changed', () => {
    const untouched = fileChangeSignature(null, 'a.ts')
    expect(fileChangeSignature(snapshot({ changes: [gitEntry('b.ts')] }), 'a.ts')).toBe(untouched)
    expect(fileChangeSignature(snapshot({ changes: [gitEntry('a.ts')] }), 'a.ts')).not.toBe(untouched)
  })

  it('changes when the file is edited, staged or stops being changed', () => {
    const edited = fileChangeSignature(snapshot({ changes: [gitEntry('a.ts')] }), 'a.ts')
    expect(fileChangeSignature(snapshot({ changes: [gitEntry('a.ts', { additions: 9 })] }), 'a.ts')).not.toBe(edited)
    expect(fileChangeSignature(snapshot({ staged: [gitEntry('a.ts')] }), 'a.ts')).not.toBe(edited)
    expect(fileChangeSignature(snapshot({}), 'a.ts')).not.toBe(edited)
  })

  it('is stable while the snapshot says nothing new about the file', () => {
    const entry = gitEntry('a.ts')
    expect(fileChangeSignature(snapshot({ changes: [entry] }), 'a.ts')).toBe(fileChangeSignature(snapshot({ changes: [{ ...entry }, gitEntry('b.ts')] }), 'a.ts'))
  })

  // The signature is mark and add/delete counts, so an agent edit with the same counts as the last one leaves it unchanged: a dirty tab
  // must still re-read on every new snapshot, or the disk-change bar never rises for it (live check #878, second external write).
  it('gives a dirty tab a new key for each snapshot even when the file reads the same', () => {
    const entry = gitEntry('a.ts')
    const first = snapshot({ changes: [entry] })
    const second = snapshot({ changes: [{ ...entry }] })
    expect(fileChangeSignature(first, 'a.ts', true)).not.toBe(fileChangeSignature(second, 'a.ts', true))
    expect(fileChangeSignature(first, 'a.ts', true)).toBe(fileChangeSignature(first, 'a.ts', true))
    expect(fileChangeSignature(first, 'a.ts', false)).toBe(fileChangeSignature(second, 'a.ts', false))
  })
})

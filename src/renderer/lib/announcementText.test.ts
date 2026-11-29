import { describe, expect, it } from 'vitest'
import { ANNOUNCEMENT_PART_MAX, sanitizeAnnouncementPart } from './announcementText'

describe('sanitizeAnnouncementPart (#71)', () => {
  it('leaves an ordinary name untouched', () => {
    expect(sanitizeAnnouncementPart('Fix the login bug')).toBe('Fix the login bug')
  })

  it('turns newlines, tabs and other control characters into single spaces', () => {
    // Mutation: strip them without a space, which glues words together.
    expect(sanitizeAnnouncementPart('line one\r\nline\ttwo\u0007three')).toBe('line one line two three')
  })

  it('cuts a long name to the cap with an ellipsis', () => {
    const result = sanitizeAnnouncementPart('x'.repeat(500))
    expect(Array.from(result)).toHaveLength(ANNOUNCEMENT_PART_MAX)
    expect(result.endsWith('…')).toBe(true)
  })

  it('keeps a name at exactly the cap whole', () => {
    expect(sanitizeAnnouncementPart('y'.repeat(ANNOUNCEMENT_PART_MAX))).toBe('y'.repeat(ANNOUNCEMENT_PART_MAX))
  })

  it('does not split a surrogate pair at the cut', () => {
    const result = sanitizeAnnouncementPart('😀'.repeat(200))
    expect(Array.from(result)).toHaveLength(ANNOUNCEMENT_PART_MAX)
    expect(result).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
  })

  it('returns an empty string for control characters only', () => {
    expect(sanitizeAnnouncementPart('\n\t\u0000')).toBe('')
  })
})

import { describe, expect, it } from 'vitest'
import { doneText, formatApproxSize, generateDisabledReason, generatedAnnouncement, runningText, skippedText } from './commit-message-text'

const done = { status: 'done' as const, model: 'Claude Sonnet', bytesSent: 12_800, skipped: [] as string[], truncated: false }

describe('formatApproxSize', () => {
  it('Given small and large byte counts, When formatted, Then it picks B, KB or MB', () => {
    expect(formatApproxSize(512)).toBe('512 B')
    expect(formatApproxSize(1536)).toBe('1.5 KB')
    expect(formatApproxSize(12_800)).toBe('13 KB')
    expect(formatApproxSize(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})

describe('commit message wording', () => {
  it('Given no resolved model, When running, Then it names the default model', () => {
    expect(runningText(null)).toBe('Generating with the default model…')
    expect(runningText('Claude Sonnet')).toBe('Generating with Claude Sonnet…')
  })

  it('Given a cut diff, When the notice is built, Then it says so', () => {
    expect(doneText(done)).toBe('Generated with Claude Sonnet, about 13 KB sent.')
    expect(doneText({ ...done, truncated: true })).toContain('cut')
  })

  it('Given skipped files, When worded, Then every path is listed', () => {
    expect(skippedText(['.env', 'keys/id_rsa'])).toBe('Left out because they look like secrets: .env, keys/id_rsa')
  })

  it('Given skipped files, When announced, Then the count is spoken', () => {
    expect(generatedAnnouncement({ ...done, skipped: ['.env'] })).toContain('1 secret file was left out.')
    expect(generatedAnnouncement({ ...done, skipped: ['a', 'b'] })).toContain('2 secret files were left out.')
    expect(generatedAnnouncement(done)).not.toContain('secret')
  })
})

describe('generateDisabledReason', () => {
  it('Given each blocked state, When checked, Then the reason is specific, and null when free', () => {
    expect(generateDisabledReason({ hasSnapshot: false, changeCount: 0, committing: false })).toBe('Git status unavailable')
    expect(generateDisabledReason({ hasSnapshot: true, changeCount: 0, committing: false })).toBe('No changes to describe')
    expect(generateDisabledReason({ hasSnapshot: true, changeCount: 2, committing: true })).toBe('Committing')
    expect(generateDisabledReason({ hasSnapshot: true, changeCount: 2, committing: false })).toBeNull()
  })
})

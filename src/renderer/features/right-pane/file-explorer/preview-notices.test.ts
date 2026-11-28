import { describe, expect, it } from 'vitest'
import { INVALID_UTF8_NOTICE } from './preview-notices'
import source from './FilePreviewPane.tsx?raw'

describe('invalid UTF-8 preview notice (FR-035)', () => {
  it('tells the developer the file opened read-only and why', () => {
    expect(INVALID_UTF8_NOTICE.title).toBe('Opened read-only')
    expect(INVALID_UTF8_NOTICE.description).toContain('valid UTF-8')
    expect(INVALID_UTF8_NOTICE.description).toContain("can't be edited")
  })

  it('is rendered for the invalid-utf8 kind rather than falling through to the empty text pane', () => {
    expect(source).toMatch(/preview\.kind === 'invalid-utf8'[\s\S]*INVALID_UTF8_NOTICE\.title[\s\S]*INVALID_UTF8_NOTICE\.description/)
  })
})

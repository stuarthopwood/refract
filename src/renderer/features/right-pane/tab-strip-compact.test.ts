import { describe, expect, it } from 'vitest'
import { isStripCompact } from './tab-strip-compact'

describe('isStripCompact', () => {
  // Widths are the literal pixel budgets (130 px a panel, 124 px for the document group) so a retuned constant fails here.
  it.each([
    [1, false, 130],
    [2, false, 260],
    [3, false, 390],
    [8, false, 1040],
    [1, true, 254],
    [3, true, 514]
  ])('keeps labels at exactly the width %i panels (documents: %s) need, and goes icon-only one pixel under', (panelCount, hasDocuments, needed) => {
    expect(isStripCompact({ widthPx: needed, panelCount, hasDocuments })).toBe(false)
    expect(isStripCompact({ widthPx: needed - 1, panelCount, hasDocuments })).toBe(true)
  })

  it('breaks where the old fixed 24rem container query did when two panels share the strip with document tabs', () => {
    expect(isStripCompact({ widthPx: 384, panelCount: 2, hasDocuments: true })).toBe(false)
    expect(isStripCompact({ widthPx: 383, panelCount: 2, hasDocuments: true })).toBe(true)
  })

  it('breaks earlier as panels are added, so a label never shrinks to a stub', () => {
    expect(isStripCompact({ widthPx: 300, panelCount: 2, hasDocuments: false })).toBe(false)
    expect(isStripCompact({ widthPx: 300, panelCount: 3, hasDocuments: false })).toBe(true)
  })

  it('reserves the document group its floor, so the same width is compact only when documents exist', () => {
    expect(isStripCompact({ widthPx: 300, panelCount: 2, hasDocuments: false })).toBe(false)
    expect(isStripCompact({ widthPx: 300, panelCount: 2, hasDocuments: true })).toBe(true)
  })

  it.each([0, -1])('never reads a width of %i as compact, however many panels and documents there are', (widthPx) => {
    expect(isStripCompact({ widthPx, panelCount: 8, hasDocuments: true })).toBe(false)
  })
})

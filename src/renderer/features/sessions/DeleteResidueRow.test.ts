import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DeleteResidueLine, DeleteResidueRetry, residueStatusText } from './DeleteResidueRow'

describe('DeleteResidueRow', () => {
  it('names what is left in words next to an icon', () => {
    const html = renderToStaticMarkup(createElement(DeleteResidueLine, { residue: ['worktree', 'branch'] }))
    expect(html).toContain('Delete incomplete: worktree folder, branch')
    expect(html).toContain('aria-hidden="true"')
  })

  it('offers Retry named for its Session', () => {
    const html = renderToStaticMarkup(createElement(DeleteResidueRetry, { sessionId: 's1', sessionName: 'Fix login', onRetry: vi.fn() }))
    expect(html).toContain('aria-label="Retry deleting Fix login"')
    expect(html).toContain('Retry</button>')
    expect(html).not.toContain('aria-disabled="')
  })

  it('keeps Retry focusable but aria-disabled and busy while it runs', () => {
    const html = renderToStaticMarkup(createElement(DeleteResidueRetry, { sessionId: 's1', sessionName: 'Fix login', retrying: true, onRetry: vi.fn() }))
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('aria-busy="true"')
    expect(html).not.toContain(' disabled=""')
  })

  it('announces the retry, then that it failed again', () => {
    expect(residueStatusText('X', { incomplete: false, retrying: true, failedAgain: false })).toBe('Retrying delete of X')
    expect(residueStatusText('X', { incomplete: true, retrying: false, failedAgain: true })).toBe('Delete failed again for X')
    expect(residueStatusText('X', { incomplete: true, retrying: false, failedAgain: false })).toBe('Delete incomplete for X')
    expect(residueStatusText('X', { incomplete: false, retrying: false, failedAgain: false })).toBeNull()
  })
})

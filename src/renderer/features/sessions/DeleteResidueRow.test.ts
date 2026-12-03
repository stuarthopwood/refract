import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DeleteResidueLine, DeleteResidueRetry } from './DeleteResidueRow'

describe('DeleteResidueRow', () => {
  it('names what is left in words next to an icon', () => {
    const html = renderToStaticMarkup(createElement(DeleteResidueLine, { residue: ['worktree', 'branch'] }))
    expect(html).toContain('Delete incomplete: worktree folder, branch')
    expect(html).toContain('aria-hidden="true"')
  })

  it('offers Retry named for its Session', () => {
    const html = renderToStaticMarkup(createElement(DeleteResidueRetry, { sessionName: 'Fix login', onRetry: vi.fn() }))
    expect(html).toContain('aria-label="Retry deleting Fix login"')
    expect(html).toContain('>Retry<')
  })
})

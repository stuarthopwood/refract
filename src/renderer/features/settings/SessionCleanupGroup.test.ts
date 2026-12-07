// SSR-renders the group with the real cleanup and settings stores: effects do not run, which is enough to check
// what a screen reader is given. Select behaviour is covered by periodChange and the "Last cleanup" wording by the
// model tests. The `@/state` barrel (read for the Personal Agent's name) registers dev globals on `window`, so it is stubbed.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({ useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [] }) }))

import { SessionCleanupGroup } from './SessionCleanupGroup'

const html = (): string => renderToStaticMarkup(createElement(SessionCleanupGroup))

describe('SessionCleanupGroup', () => {
  it('should be a Session cleanup group with both selects labelled', () => {
    const markup = html()
    expect(markup).toContain('Session cleanup')
    expect(markup).toContain('Archive merged Sessions')
    expect(markup).toContain('Delete archived Sessions')
    expect(markup).toContain('for="session-cleanup-archive-select"')
    expect(markup).toContain('for="session-cleanup-delete-select"')
  })

  it('should describe what each rule does and its limits', () => {
    const markup = html()
    expect(markup).toContain('reversible')
    expect(markup).toContain('Checked automatically while Refract is open.')
    expect(markup).toContain('Sessions you archived are never deleted')
    expect(markup).not.toContain('cannot be undone')
  })

  it('should offer Clean up now as a button described by the last run line', () => {
    const markup = html()
    expect(markup).toContain('Clean up now…')
    expect(markup).toContain('aria-haspopup="dialog"')
    expect(markup).toContain('aria-describedby="session-cleanup-run-description"')
    expect(markup).not.toContain('aria-describedby="session-cleanup-run-description session-cleanup-last"')
  })

  it('should not claim none yet before the first load settles', () => {
    expect(html()).not.toContain('Last cleanup')
  })
})

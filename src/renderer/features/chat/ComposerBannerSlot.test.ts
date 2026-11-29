// The repo has no jsdom, so the slot renders to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { COMPOSER_PANEL_MAX_HEIGHT_CLASS } from '@/components/ComposerPanel'
import { ComposerBannerSlot } from './ComposerBannerSlot'
import type { ComposerBanner } from './composerBanners'

const entry = (id: string, severity: ComposerBanner['severity'], extra: Partial<ComposerBanner> = {}): ComposerBanner => ({ id, severity, title: `Title ${id}`, ...extra })
const render = (entries: ComposerBanner[]): string => renderToStaticMarkup(createElement(ComposerBannerSlot, { sessionId: 's1', entries }))

describe('ComposerBannerSlot', () => {
  it('renders nothing for no entries', () => {
    expect(render([])).toBe('')
  })

  it('has no toggle for a single banner', () => {
    const html = render([entry('a', 'warning')])
    expect(html).toContain('Title a')
    expect(html).not.toContain('aria-expanded')
    expect(html).not.toContain('more')
  })

  it('shows the most severe banner and a collapsed "+1 more" toggle for two', () => {
    const html = render([entry('info', 'info'), entry('err', 'error')])
    expect(html).toContain('Title err')
    expect(html).not.toContain('Title info')
    expect(html).toContain('+1 more')
    expect(html).toContain('aria-label="+1 more notices"')
    expect(html).toContain('aria-expanded="false"')
  })

  it('points the toggle at the banner list', () => {
    const html = render([entry('a', 'warning'), entry('b', 'info')])
    const listId = /aria-controls="([^"]+)"/.exec(html)?.[1]
    expect(listId).toBeDefined()
    expect(html).toContain(`id="${listId}"`)
  })

  it('puts the shared height cap on the scrolling list', () => {
    const html = render([entry('a', 'warning')])
    expect(html).toContain(COMPOSER_PANEL_MAX_HEIGHT_CLASS)
    expect(html).toContain('overflow-y-auto')
  })

  it('frames each banner and keeps an explicit role, label and slot', () => {
    const html = render([entry('a', 'warning', { role: 'region', label: 'Retrying', slot: 'retry-banner', testId: 'retry-line' })])
    expect(html).toContain('bg-severity-warning-bg')
    expect(html).toContain('role="region"')
    expect(html).toContain('aria-label="Retrying"')
    expect(html).toContain('data-slot="retry-banner"')
    expect(html).toContain('data-testid="retry-line"')
  })

  it('renders each action as a button, with aria-disabled and its description kept', () => {
    const html = render([
      entry('a', 'info', {
        detail: createElement('span', { id: 'why-id' }, 'why'),
        actions: [
          { label: 'Dismiss', onClick: () => {} },
          { label: 'Hand off', variant: 'default', ariaDisabled: true, describedBy: 'why-id', onClick: () => {} }
        ]
      })
    ])
    expect(html).toContain('Dismiss')
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('aria-describedby="why-id"')
    expect(html).toContain('id="why-id"')
  })
})

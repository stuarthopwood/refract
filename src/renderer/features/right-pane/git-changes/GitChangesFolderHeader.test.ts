// #1839 FR-322: a folder header's Stage, Unstage and Discard act on its files only, and Conflicts rows get none. Renders to a string (no jsdom).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { GitChangesGroupKind } from '../../../../shared/model'

vi.mock('./git-path-actions', () => ({ runPathAction: vi.fn() }))
// `GroupHeader` reaches the store barrel through the session display helpers; the header itself needs none of it.
vi.mock('@/state', () => ({}))
vi.mock('./focus', () => ({ focusNearestGroupTrigger: vi.fn() }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { GitChangesFolderHeader } from './GitChangesFolderHeader'
import { gitEntry } from './git-changes-test-fixtures'

const render = (group: GitChangesGroupKind): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(GitChangesFolderHeader, {
        sessionId: 's1',
        group,
        folder: 'src/app',
        entries: [gitEntry('src/app/a.ts'), gitEntry('src/app/b.ts')],
        open: true,
        onOpenChange: () => undefined,
        onDiscard: () => undefined,
        children: createElement('span', null, 'rows')
      })
    )
  )

describe('GitChangesFolderHeader', () => {
  it.each(['changes', 'untracked'] as const)('Given a %s folder, When rendered, Then it offers Stage folder and Discard folder changes', (group) => {
    const html = render(group)
    expect(html).toContain('aria-label="Stage folder src/app"')
    expect(html).toContain('aria-label="Discard folder changes in src/app"')
    expect(html).not.toContain('Unstage')
  })

  it('Given a Staged folder, When rendered, Then Stage becomes Unstage folder', () => {
    const html = render('staged')
    expect(html).toContain('aria-label="Unstage folder src/app"')
    expect(html).not.toContain('aria-label="Stage folder')
  })

  it('Given a Conflicts folder, When rendered, Then no folder action is offered but the rows still render', () => {
    const html = render('conflicts')
    expect(html).not.toContain('aria-label="Stage folder')
    expect(html).not.toContain('aria-label="Unstage folder')
    expect(html).not.toContain('Discard folder changes')
    expect(html).toContain('rows')
    expect(html).toContain('src/app')
  })
})

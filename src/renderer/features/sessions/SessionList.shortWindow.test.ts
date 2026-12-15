// No jsdom: the list renders to static markup over mocked stores and child rows; the contract is the classes that decide what a short sidebar does.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// `vi.mock` factories are hoisted above the imports, so `react` can only be loaded dynamically inside one.
const stubModule = vi.hoisted(() => (exportName: string, name: string) => async () => {
  const { createElement } = await import('react')
  return { [exportName]: () => createElement('div', { 'data-stub': name }) }
})

vi.mock('@/state', () => {
  const sessionList = {
    restored: true,
    query: '',
    setQuery: () => undefined,
    showHidden: false,
    isGroupOpen: () => true,
    isArchivedGroupOpen: () => true
  }
  return {
    useRepositoriesStore: (select: (state: object) => unknown) => select({ repositories: [] }),
    useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [] }),
    useSessionListStore: (select: (state: object) => unknown) => select(sessionList)
  }
})
vi.mock('@/features/chat/chatAreaAnnouncer', () => ({ useChatAreaAnnouncer: { getState: () => ({ announce: () => undefined }) } }))
vi.mock('@/components/FilterToggleButton', stubModule('FilterToggleButton', 'filter'))
vi.mock('@/components/SearchField', stubModule('SearchField', 'search'))
vi.mock('@/features/sessions/AddProjectMenu', stubModule('AddProjectMenu', 'add-project'))
vi.mock('./ViewsNavGroup', stubModule('ViewsNavGroup', 'views'))
vi.mock('./PersonalAgentRow', stubModule('PersonalAgentRow', 'personal-agent'))
vi.mock('./CharacterSlot', stubModule('CharacterSlot', 'character'))
vi.mock('./ArchivedGroup', stubModule('ArchivedGroup', 'archived'))
vi.mock('./RepositoryGroup', stubModule('RepositoryGroup', 'repository'))
vi.mock('./ShowHiddenToggle', stubModule('ShowHiddenToggle', 'show-hidden'))
vi.mock('./SessionSortMenu', stubModule('SessionSortMenu', 'sort'))

import { TooltipProvider } from '@/components/ui/tooltip'
import { SessionList } from './SessionList'

const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionList)))

function classesOf(opening: RegExp): string[] {
  const tag = html.match(opening)?.[0] ?? ''
  return (tag.match(/class="([^"]*)"/)?.[1] ?? '').split(/\s+/)
}

describe('SessionList on a short sidebar', () => {
  it('Given a short window, When the sidebar is shorter than its chrome, Then the nav scrolls instead of clipping the footer', () => {
    const nav = classesOf(/<nav aria-label="Sessions"[^>]*>/)
    expect(nav).toContain('overflow-y-auto')
    expect(nav).toContain('overflow-x-hidden')
    expect(nav).not.toContain('overflow-hidden')
  })

  it('Given a short window, When the pinned rows take the height, Then the Session list viewport keeps a minimum height', () => {
    const scrollArea = classesOf(/<div[^>]*data-slot="scroll-area"[^>]*>/)
    expect(scrollArea).not.toContain('min-h-0')
    expect(scrollArea.some((token) => /^min-h-/.test(token))).toBe(true)
  })

  it('Given a short window, When the nav scrolls, Then the footer is still the last child so it is reachable', () => {
    expect(html.lastIndexOf('data-stub="add-project"')).toBeGreaterThan(html.indexOf('data-slot="scroll-area"'))
  })
})

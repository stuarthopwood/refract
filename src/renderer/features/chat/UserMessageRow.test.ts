// The repo has no jsdom: the row is rendered to a string, the pure line is called as a function.
// `@/state` is mocked so the sessions list the row reads is controllable (zustand's server snapshot
// would otherwise always be the empty initial state).
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { MessageSource } from '../../../shared/model'

const mocks = vi.hoisted(() => {
  const state = {
    sessions: [] as { id: string; name?: string }[],
    repositories: [] as unknown[],
    open: undefined as unknown as (id: string, userAction?: boolean) => Promise<null>,
    replaceFocused: undefined as unknown as (id: string) => void
  }
  const select = vi.fn()
  const useSessionsStore = Object.assign(
    (selector: (s: typeof state) => unknown) => {
      select()
      return selector(state)
    },
    { getState: () => state }
  )
  const useSplitStore = { getState: () => state }
  const useRepositoriesStore = (selector: (s: typeof state) => unknown) => selector(state)
  return { state, select, useSessionsStore, useSplitStore, useRepositoriesStore, focusSessionPane: vi.fn(), focusSessionsNav: vi.fn(), menuText: vi.fn(), lineProps: vi.fn() }
})
vi.mock('@/state', () => ({
  useSessionsStore: mocks.useSessionsStore,
  useSplitStore: mocks.useSplitStore,
  useRepositoriesStore: mocks.useRepositoriesStore,
  usePinnedPanelsStore: { getState: () => ({}) }
}))
vi.mock('@/lib/focus', () => ({ focusSessionPane: mocks.focusSessionPane, focusSessionsNav: mocks.focusSessionsNav }))

// The menu and the checklist line are seen only through the props the row hands them.
vi.mock('./MessageMenu', () => ({
  MessageMenu: ({ text, children }: { text: string; children: ReactNode }) => {
    mocks.menuText(text)
    return children
  }
}))
vi.mock('./ChecklistItemSourceLine', () => ({
  ChecklistItemSourceLine: (props: { id: string }) => {
    mocks.lineProps(props)
    return createElement('div', { id: props.id }, 'Checklist item')
  }
}))

import { ComposerMarkdownMirror, composerMarkdownSegments } from './composerMarkdownMirror'
import { SessionSourceLine } from './SessionSourceLine'
import { UserMessageRow, type UserItem } from './UserMessageRow'

const SOURCE: Extract<MessageSource, { kind: 'session' }> = { kind: 'session', sessionId: 'sess-1', name: 'Alpha' }
const base: UserItem = { kind: 'user', id: 'u1', text: 'hello there', at: 0 }

function findAll(node: ReactNode, match: (el: ReactElement<Record<string, any>>) => boolean, out: ReactElement<Record<string, any>>[] = []) {
  if (Array.isArray(node)) node.forEach((child) => findAll(child, match, out))
  else if (isValidElement<Record<string, any>>(node)) {
    if (match(node)) out.push(node)
    findAll(node.props.children as ReactNode, match, out)
  }
  return out
}

const render = (item: UserItem, userAvatarUrl?: string, sessionId: string | null = 'pane-a') =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(UserMessageRow, { item, sessionId, userName: 'Stuart', userAvatarUrl })))

beforeEach(() => {
  mocks.state.sessions = [{ id: 'sess-1' }]
  mocks.state.open = vi.fn(() => Promise.resolve(null))
  mocks.state.replaceFocused = vi.fn()
  mocks.select.mockClear()
  mocks.menuText.mockClear()
  mocks.lineProps.mockClear()
  mocks.focusSessionPane.mockReset().mockReturnValue(true)
  mocks.focusSessionsNav.mockReset()
  // The focus hop waits a frame for the new pane to mount; run it synchronously here.
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => cb())
})

describe('SessionSourceLine', () => {
  it('gives the SourceTag a name action that opens the sender with the user-initiated flag', () => {
    const tree = SessionSourceLine({ source: SOURCE, id: 'line-1' })
    const [tag] = findAll(tree, (el) => typeof el.type !== 'string' && el.props.label !== undefined)
    expect(tag!.props.label).toBe('From Session')
    expect(tag!.props.action.label).toBe('Alpha')
    expect(tag!.props.action.ariaLabel).toBeUndefined()
    tag!.props.action.onActivate()
    expect(mocks.state.open).toHaveBeenCalledTimes(1)
    expect(mocks.state.open).toHaveBeenCalledWith('sess-1', true)
    expect(mocks.state.replaceFocused).toHaveBeenCalledWith('sess-1')
  })

  it('moves focus to the newly shown pane after the switch', () => {
    const tree = SessionSourceLine({ source: SOURCE, id: 'line-1' })
    const [tag] = findAll(tree, (el) => typeof el.type !== 'string' && el.props.label !== undefined)
    tag!.props.action.onActivate()
    expect(mocks.focusSessionPane).toHaveBeenCalledWith('sess-1')
    expect(mocks.focusSessionsNav).not.toHaveBeenCalled()
  })

  it('falls back to the Sessions nav when the sender pane is not there to take focus', () => {
    mocks.focusSessionPane.mockReturnValue(false)
    const tree = SessionSourceLine({ source: SOURCE, id: 'line-1' })
    const [tag] = findAll(tree, (el) => typeof el.type !== 'string' && el.props.label !== undefined)
    tag!.props.action.onActivate()
    expect(mocks.focusSessionsNav).toHaveBeenCalledTimes(1)
  })

  it('shows the sender name marked deleted, with no action, once the sender is gone', () => {
    mocks.state.sessions = []
    const tree = SessionSourceLine({ source: SOURCE, id: 'line-1' })
    const [tag] = findAll(tree, (el) => typeof el.type !== 'string' && el.props.label !== undefined)
    expect(tag!.props.label).toBe('From Session Alpha (deleted)')
    expect(tag!.props.action).toBeUndefined()
    expect(mocks.state.open).not.toHaveBeenCalled()
  })
})

describe('UserMessageRow session source', () => {
  it('shows a From Session line with the sender name as a button, above the bubble', () => {
    const html = render({ ...base, source: SOURCE })
    expect(html).toMatch(/From Session <button[^>]*type="button"[^>]*>Alpha<\/button>/)
    expect(html).not.toContain('Open Session')
    expect(html.indexOf('From Session')).toBeLessThan(html.indexOf('hello there'))
  })

  it('names the bubble after the line so a screen reader hears the sender first', () => {
    const html = render({ ...base, source: SOURCE })
    const lineId = /<div id="([^"]+)" class="mb-1 flex justify-end text-xs">/.exec(html)?.[1]
    expect(lineId).toBeDefined()
    expect(html).toContain(`role="group" aria-labelledby="${lineId}"`)
    const line = new RegExp(`<div id="${lineId}"[^>]*>(.*?)</div>`).exec(html)?.[1] ?? ''
    const text = [...line.matchAll(/>([^<]*)</g)].map((m) => m[1]).join('')
    expect(text).toBe('From Session Alpha')
  })

  it('authors a sourced turn as the Session: its name and glyph, never the user name or initials', () => {
    const html = render({ ...base, source: SOURCE }, 'https://example.test/me.png')
    expect(html).not.toContain('Stuart')
    expect(html).not.toContain('me.png')
    expect(html).not.toContain('>S<')
    expect(html).toMatch(/data-slot="message-header"[^>]*>Alpha<\/div>/)
    expect(/data-slot="message-avatar".*?data-slot="message-content"/.exec(html)?.[0]).toContain('<svg')
  })

  it('keeps the user name and avatar on an ordinary user item', () => {
    const html = render(base)
    expect(html).toMatch(/data-slot="message-header"[^>]*>Stuart<\/div>/)
    expect(html).toContain('>S<')
  })

  it('shows the sender name marked deleted, with no button, when the sender Session is gone', () => {
    mocks.state.sessions = []
    const html = render({ ...base, source: SOURCE })
    expect(html).toContain('From Session Alpha (deleted)')
    expect(html).not.toContain('sess-1')
    expect(/<span data-slot="source-tag".*?<\/span>/.exec(html)?.[0]).not.toContain('<button')
  })

  it('adds no line, group role, button or sessions-store lookup to an ordinary user item', () => {
    const html = render(base)
    expect(html).not.toContain('From Session')
    expect(html).not.toContain('aria-labelledby')
    expect(html).not.toContain('role="group"')
    expect(html).toContain('hello there')
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it('labels a handoff note, keeps the user name, and does not read the sessions store', () => {
    const html = render({ ...base, source: { kind: 'handoff' } })
    expect(html).toContain('Handoff note from the previous Conversation')
    expect(html).not.toContain('From Session')
    expect(html).toMatch(/data-slot="message-header"[^>]*>Stuart<\/div>/)
    expect(mocks.select).not.toHaveBeenCalled()
  })
})

describe('UserMessageRow parent source (#2062)', () => {
  const PARENT: MessageSource = { kind: 'parent', sessionId: 'sess-1' }

  it('shows a From parent Session chip with the parent current name, above the unwrapped prompt', () => {
    mocks.state.sessions = [{ id: 'sess-1', name: 'Alpha' }]
    const html = render({ ...base, source: PARENT })
    expect(html).toMatch(/From parent Session <button[^>]*type="button"[^>]*>Alpha<\/button>/)
    expect(html).toContain('<svg')
    expect(html).not.toContain('[Parent Session')
    expect(html.indexOf('From parent Session')).toBeLessThan(html.indexOf('hello there'))
  })

  it('opens the parent with the user-initiated flag', () => {
    mocks.state.sessions = [{ id: 'sess-1', name: 'Alpha' }]
    const tree = SessionSourceLine({ source: PARENT as Extract<MessageSource, { kind: 'parent' }>, id: 'line-1' })
    const [tag] = findAll(tree, (el) => typeof el.type !== 'string' && el.props.label !== undefined)
    tag!.props.action.onActivate()
    expect(mocks.state.open).toHaveBeenCalledWith('sess-1', true)
    expect(mocks.state.replaceFocused).toHaveBeenCalledWith('sess-1')
  })

  it('marks the parent deleted, with no button, once it is gone', () => {
    mocks.state.sessions = []
    const html = render({ ...base, source: PARENT })
    expect(html).toContain('From parent Session (deleted)')
    expect(/<span data-slot="source-tag".*?<\/span>/.exec(html)?.[0]).not.toContain('<button')
  })

  it('authors the turn as the parent Session, never the user name or initials', () => {
    mocks.state.sessions = [{ id: 'sess-1', name: 'Alpha' }]
    const html = render({ ...base, source: PARENT }, 'https://example.test/me.png')
    expect(html).not.toContain('Stuart')
    expect(html).not.toContain('me.png')
    expect(html).toMatch(/data-slot="message-header"[^>]*>Parent Session<\/div>/)
    expect(/data-slot="message-avatar".*?data-slot="message-content"/.exec(html)?.[0]).toContain('<svg')
  })
})

describe('UserMessageRow checklist source', () => {
  const ask: MessageSource = { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'ask' }
  const complete: MessageSource = { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'complete' }

  it('checklist_source_renders_line_and_group_name', () => {
    const html = render({ ...base, text: 'Is this safe?', source: ask })
    const lineId = /<div id="([^"]+)">Checklist item<\/div>/.exec(html)?.[1]
    expect(lineId).toBeDefined()
    expect(html).toContain(`role="group" aria-labelledby="${lineId}"`)
    expect(html.indexOf('Checklist item')).toBeLessThan(html.indexOf('Is this safe?'))
    expect(html).toMatch(/data-slot="message-header"[^>]*>Stuart<\/div>/)
  })

  it('complete_shows_fixed_phrase', () => {
    // The real stored text is the agent-facing envelope, quoted step included; the bubble must not show it.
    const envelope = 'The developer asks you to do this step yourself.\n> Run the migration'
    const html = render({ ...base, text: envelope, source: complete })
    expect(html).toContain('Asked the agent to complete this step')
    expect(html).not.toContain('Run the migration')
    expect(html).not.toContain('Image attached')
    expect(mocks.menuText).toHaveBeenCalledWith('Asked the agent to complete this step')
  })

  it('ask_keeps_the_developers_words', () => {
    const html = render({ ...base, text: 'Is this safe?', source: ask })
    expect(html).toContain('Is this safe?')
    expect(html).not.toContain('complete this step')
    expect(mocks.menuText).toHaveBeenCalledWith('Is this safe?')
  })

  it('hands_the_line_the_pane_session_not_the_focused_one', () => {
    mocks.state.sessions = [{ id: 'pane-a' }, { id: 'pane-b' }]
    render({ ...base, source: ask }, undefined, 'pane-b')
    expect(mocks.lineProps).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'pane-b', source: ask }))
  })

  it('ordinary_user_turn_unchanged', () => {
    const html = render(base)
    expect(html).not.toContain('Checklist item')
    expect(mocks.lineProps).not.toHaveBeenCalled()
    expect(mocks.menuText).toHaveBeenCalledWith('hello there')
  })
})

describe('UserMessageRow Refract context lines (#2320)', () => {
  const AWAY = '[Automatic, Away mode] Answered by Away Mode: the user is away. Proceed on your best judgement.'
  const HINT = '[Refract] Checklist p1 changed by the developer after rev 11: tick i9. Call refract_checklist get.'

  it('shows_an_away_reply_as_a_notice_with_no_bubble_avatar_name_or_prefix', () => {
    const html = render({ ...base, text: AWAY })
    expect(html).toContain('Answered by Away Mode: the user is away.')
    expect(html).not.toContain('[Automatic, Away mode]')
    expect(html).toContain('Away Mode:')
    expect(html).toContain('lucide-bell-off')
    expect(html).not.toContain('data-slot="message-avatar"')
    expect(html).not.toContain('Stuart')
  })

  it('keeps_the_original_text_for_copy_on_a_notice', () => {
    render({ ...base, text: AWAY })
    expect(mocks.menuText).toHaveBeenCalledWith(AWAY)
  })

  it('shows_a_refract_only_message_as_a_notice', () => {
    const html = render({ ...base, text: HINT })
    expect(html).not.toContain('data-slot="message-avatar"')
    expect(html).toContain('lucide-list-checks')
    expect(html).toContain('Refract:')
  })

  it('splits_leading_refract_lines_into_a_strip_above_the_typed_text', () => {
    const text = `${HINT}\n\nPlease carry on`
    const html = render({ ...base, text })
    expect(html).toMatch(/data-slot="message-header"[^>]*>Stuart<\/div>/)
    expect(html).toContain('data-slot="context-line-strip"')
    expect(html).toContain('lucide-list-checks')
    expect(html).not.toContain('[Refract]')
    expect(html.indexOf('data-slot="context-line-strip"')).toBeLessThan(html.indexOf('Please carry on'))
    expect(mocks.menuText).toHaveBeenCalledWith(text)
  })

  it('does_not_restyle_a_prefix_in_the_middle_of_a_message', () => {
    const html = render({ ...base, text: 'Why does\n[Refract] Checklist p1 appear?' })
    expect(html).not.toContain('data-slot="context-line-strip"')
    expect(html).toContain('[Refract]')
    expect(html).toMatch(/data-slot="message-header"[^>]*>Stuart<\/div>/)
  })

  it('renders_an_unknown_prefix_as_normal_text', () => {
    const html = render({ ...base, text: '[Unknown] hello' })
    expect(html).not.toContain('data-slot="context-line-strip"')
    expect(html).toContain('[Unknown] hello')
  })

  it('leaves_a_sourced_turn_alone', () => {
    const html = render({ ...base, text: HINT, source: SOURCE })
    expect(html).not.toContain('data-slot="context-line-strip"')
    expect(html).toContain('[Refract]')
  })
})

describe('UserMessageRow references (#1864, FR-255)', () => {
  const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } }

  beforeEach(() => {
    mocks.state.sessions = [{ id: 'pane-a', repositoryId: 'repo-1' } as { id: string }, { id: 'pane-b', repositoryId: 'repo-2' } as { id: string }]
    mocks.state.repositories = [REPOSITORY, { id: 'repo-2', remote: { kind: 'has', owner: 'other', repo: 'lib' } }]
  })

  it('links_a_typed_reference_in_the_sent_message', () => {
    const html = render({ ...base, text: 'Please fix #12 first' })
    expect(html).toMatch(/<button[^>]*>.*<span class="sr-only">#<\/span>12<\/span><\/button>/)
    expect(html).toContain('Please fix ')
  })

  it('links_owner_repo_references_too', () => {
    expect(render({ ...base, text: 'see other/lib#7' })).toMatch(/<button[^>]*>.*other\/lib#7<\/button>/)
  })

  it('resolves_against_the_pane_session_project_not_the_focused_one', () => {
    // Without a Project a bare #12 stays text; with this row's own Session it links.
    expect(render({ ...base, text: 'fix #12' }, undefined, 'pane-b')).toMatch(/<button[^>]*>.*<span class="sr-only">#<\/span>12<\/span><\/button>/)
    expect(render({ ...base, text: 'fix #12' }, undefined, null)).not.toContain('<button')
  })

  it('leaves_a_reference_in_code_as_plain_text', () => {
    const html = render({ ...base, text: 'run `git revert #12` now' })
    expect(html).toContain('git revert #12')
    expect(html).not.toMatch(/<button[^>]*>.*#12<\/button>/)
  })

  it('keeps_the_copy_text_as_typed', () => {
    render({ ...base, text: 'Please fix #12 first' })
    expect(mocks.menuText).toHaveBeenCalledWith('Please fix #12 first')
  })
})

describe('composer stays plain (#1864, FR-256)', () => {
  it('should draw a #123 in the draft as plain text, with no link or hover card', () => {
    const text = '**fix** #12 and other/lib#7'
    const segments = composerMarkdownSegments(text, true) ?? []
    const html = renderToStaticMarkup(createElement(ComposerMarkdownMirror, { segments, text, mirrorRef: { current: null } }))
    expect(html).toContain('#12')
    expect(html).not.toMatch(/<button|<a[ >]|data-item-type|tabindex/i)
  })
})

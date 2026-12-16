// #1862: the tree parts of a Session row are plain functions and small components, so their markup is
// checked with `renderToStaticMarkup` (the repo has no DOM test library).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// sessionDisplay.tsx imports the store barrel, whose dev hook needs `window`.
vi.mock('@/state', () => ({ useSettingsStore: () => undefined }))
import { TooltipProvider } from '@/components/ui/tooltip'
import { markupText } from '../settings/markupText'
import type { SessionSummary } from '../../../shared/ipc'
import { buildSessionTree, fromLabel, type FromLabel, type SessionTreeNode } from './sessionTree'
import type { SessionRail } from './sessionRail'
import { hasConversationList } from './conversationTreeFocus'
import {
  TreeChildGlyph,
  TreeLineTwo,
  TreeToggle,
  treeDescription,
  treeGroupId,
  treeIndentPx,
  treeItemAttributes,
  treeNamePart,
  treeRollUpIcon,
  treeOpenButtonId,
  type SessionRowTreeProps
} from './SessionRowTree'

function session(id: string, over: Partial<SessionSummary> = {}): SessionSummary {
  return {
    kind: 'project',
    id,
    name: `Session ${id}`,
    repositoryId: 'r1',
    branch: `b-${id}`,
    baseBranch: 'main',
    worktreePath: `/w/${id}`,
    sessionDir: null,
    currentConversation: null,
    lastMessageCount: null,
    createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z',
    archivedAt: null,
    status: 'idle',
    unread: false,
    launchedMode: 'ask',
    pendingMode: null,
    ...over
  } as SessionSummary
}

function node(sessions: SessionSummary[], id: string): SessionTreeNode {
  const find = (nodes: readonly SessionTreeNode[]): SessionTreeNode | undefined => {
    for (const n of nodes) {
      const hit = n.session.id === id ? n : find(n.children)
      if (hit) return hit
    }
    return undefined
  }
  const found = find(buildSessionTree(sessions))
  if (!found) throw new Error(`no node ${id}`)
  return found
}

function props(sessions: SessionSummary[], id: string, over: Partial<SessionRowTreeProps> = {}): SessionRowTreeProps {
  const found = node(sessions, id)
  return { node: found, roots: [found], from: null, open: true, selectedBelow: false, ...over }
}

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, element))

const family = [
  session('p'),
  session('c1', { parentSessionId: 'p', status: 'needs-you' }),
  session('c2', { parentSessionId: 'p' })
]

describe('treeIndentPx', () => {
  it('steps 12 px a level and stops at level 4 (36 px)', () => {
    expect([1, 2, 3, 4].map(treeIndentPx)).toEqual([0, 12, 24, 36])
  })
})

describe('treeItemAttributes', () => {
  it('names a parent by its open button and carries level, size, position and expanded', () => {
    const attrs = treeItemAttributes(props(family, 'p'), 'p')
    expect(attrs).toMatchObject({
      role: 'treeitem',
      'aria-level': 1,
      'aria-setsize': 1,
      'aria-posinset': 1,
      'aria-labelledby': treeOpenButtonId('p'),
      'aria-expanded': true
    })
    expect(attrs.style).toMatchObject({ '--tree-indent': '0px' })
  })

  it('reports a collapsed parent as aria-expanded false and leaves a leaf without the attribute', () => {
    expect(treeItemAttributes(props(family, 'p', { open: false }), 'p')['aria-expanded']).toBe(false)
    const leaf = treeItemAttributes(props(family, 'c2'), 'c2')
    expect(leaf['aria-expanded']).toBeUndefined()
    expect(leaf).toMatchObject({ 'aria-level': 2, 'aria-setsize': 2, 'aria-posinset': 2 })
    expect(leaf.style).toMatchObject({ '--tree-indent': '12px' })
  })

  it('keeps the true level in aria-level while the indent is clamped', () => {
    const deep = [session('a'), session('b', { parentSessionId: 'a' }), session('c', { parentSessionId: 'b' }), session('d', { parentSessionId: 'c' }), session('e', { parentSessionId: 'd' }), session('f', { parentSessionId: 'e' })]
    const attrs = treeItemAttributes(props(deep, 'f'), 'f')
    expect(attrs['aria-level']).toBe(6)
    expect(attrs.style).toMatchObject({ '--tree-indent': '36px' })
  })
})

describe('treeNamePart and treeDescription', () => {
  it('puts the roll-up in a collapsed parent name only', () => {
    expect(treeNamePart(props(family, 'p', { open: false }))).toBe('1 needs you, 2 children')
    expect(treeNamePart(props(family, 'p', { open: true }))).toBeNull()
    expect(treeNamePart(props(family, 'c1'))).toBeNull()
  })

  it('carries working in the name too, and nothing when nothing waits or works', () => {
    const busy = [session('p'), session('c1', { parentSessionId: 'p', status: 'working' }), session('c2', { parentSessionId: 'p', status: 'working' })]
    expect(treeNamePart(props(busy, 'p', { open: false }))).toBe('2 working, 2 children')
    expect(treeNamePart(props(busy, 'p', { open: true }))).toBeNull()
    const idle = [session('p'), session('c', { parentSessionId: 'p' })]
    expect(treeNamePart(props(idle, 'p', { open: false }))).toBeNull()
  })

  it('describes the count and the from line, and nothing for a plain root', () => {
    const from: FromLabel = { name: 'Session p', suffix: '(archived)' }
    expect(treeDescription(props(family, 'p'))).toBe('2 children')
    expect(treeDescription(props(family, 'c2', { from }))).toBe('from Session p (archived)')
    expect(treeDescription(props([session('solo')], 'solo'))).toBeNull()
    expect(treeDescription(props(family, 'p'), true)).toBeNull()
    expect(treeDescription(props(family, 'c2', { from }), true)).toBe('from Session p (archived)')
  })

  it('leaves the count out of the description while the name already carries it', () => {
    expect(treeDescription(props(family, 'p', { open: false }))).toBeNull()
    const idle = [session('p'), session('c', { parentSessionId: 'p' })]
    expect(treeDescription(props(idle, 'p', { open: false }))).toBe('1 child')
  })
})

describe('treeRollUpIcon', () => {
  const working = [session('p'), session('g', { parentSessionId: 'c', status: 'working' }), session('c', { parentSessionId: 'p' })]
  const mixed = [...working, session('n', { parentSessionId: 'p', status: 'needs-you' })]

  it('borrows the working icon from a grandchild while collapsed', () => {
    expect(treeRollUpIcon(props(working, 'p', { open: false }), 'idle')).toBe('working')
  })

  it('puts needs-you ahead of working', () => {
    expect(treeRollUpIcon(props(mixed, 'p', { open: false }), 'idle')).toBe('needs-you')
  })

  it('lets an idle parent follow its descendants', () => {
    expect(treeRollUpIcon(props(working, 'p', { open: false }), 'idle')).toBe('working')
  })

  it('keeps a parent that is itself working or needing you', () => {
    expect(treeRollUpIcon(props(mixed, 'p', { open: false }), 'working')).toBeNull()
    expect(treeRollUpIcon(props(working, 'p', { open: false }), 'needs-you')).toBeNull()
  })

  it('keeps a parent that is terminated unexpectedly, unread, or paused', () => {
    expect(treeRollUpIcon(props(working, 'p', { open: false }), 'unread-response')).toBeNull()
    expect(treeRollUpIcon(props(working, 'p', { open: false }), 'paused')).toBeNull()
    const dead = [session('p', { status: 'stopped', terminatedUnexpectedly: true } as Partial<SessionSummary>), session('c', { parentSessionId: 'p', status: 'working' })]
    expect(treeRollUpIcon(props(dead, 'p', { open: false }), 'stopped')).toBeNull()
  })

  it('still follows the descendants for a stopped parent that did not die unexpectedly', () => {
    const stopped = [session('p', { status: 'stopped' }), session('c', { parentSessionId: 'p', status: 'working' })]
    expect(treeRollUpIcon(props(stopped, 'p', { open: false }), 'stopped')).toBe('working')
  })

  it('does nothing for an open parent, a leaf, or a parent with only idle descendants', () => {
    expect(treeRollUpIcon(props(mixed, 'p', { open: true }), 'idle')).toBeNull()
    expect(treeRollUpIcon(props(working, 'g'), 'idle')).toBeNull()
    const idle = [session('p'), session('c', { parentSessionId: 'p' })]
    expect(treeRollUpIcon(props(idle, 'p', { open: false }), 'idle')).toBeNull()
  })
})

describe('TreeToggle', () => {
  const toggle = (open: boolean) =>
    render(createElement(TreeToggle, { name: 'Alpha', sessionId: 'p', open, onToggle: () => undefined, onKeyDown: () => undefined }))

  it('says Collapse while open and wires aria-controls to the rendered group', () => {
    const html = toggle(true)
    expect(html).toContain('aria-label="Collapse Alpha"')
    expect(html).toContain(`aria-controls="${treeGroupId('p')}"`)
  })

  it('says Expand while collapsed and drops aria-controls because no group is rendered', () => {
    const html = toggle(false)
    expect(html).toContain('aria-label="Expand Alpha"')
    expect(html).not.toContain('aria-controls')
  })
})

describe('TreeLineTwo', () => {
  const slot = createElement('span', null, 'b-p')
  const line = (tree: SessionRowTreeProps, rollUpWins = true, rail: SessionRail | null = null) =>
    render(createElement(TreeLineTwo, { tree, metaFg: 'meta', slot, rollUpWins, rail }))
  const rail = (text: string | null, counts: string | null): SessionRail => ({ text, counts, subagents: null })

  it('leads with the count in a non-shrinking segment, then the existing slot', () => {
    const html = line(props(family, 'p'))
    expect(html).toMatch(/shrink-0 whitespace-nowrap tabular-nums[^>]*>.*<\/svg><\/span>2 children</)
    expect(html).not.toContain('title=')
    expect(html.indexOf('2 children')).toBeLessThan(html.indexOf('b-p'))
  })

  it('shows the roll-up alone for a collapsed parent with something waiting, in a truncating text segment', () => {
    const html = line(props(family, 'p', { open: false }))
    expect(html).toMatch(/min-w-0 truncate[^>]*>1 needs you · 2 children</)
    expect(html).not.toContain('shrink-0 whitespace-nowrap')
    expect(html).not.toContain('lucide-list-tree')
    expect(html).not.toContain('b-p')
  })

  it('shows working and needs-you together on one line, and still one line', () => {
    const mixed = [session('p'), session('a', { parentSessionId: 'p', status: 'needs-you' }), session('b', { parentSessionId: 'p', status: 'working' }), session('c', { parentSessionId: 'p', status: 'working' }), session('d', { parentSessionId: 'p' })]
    const html = line(props(mixed, 'p', { open: false }))
    expect(html).toContain('1 needs you · 2 working · 4 children')
    expect(html).not.toContain('b-p')
    expect(html.match(/session-tree-count/g)).toHaveLength(1)
  })

  it('shows only working and the count when nothing needs you', () => {
    const busy = [session('p'), session('a', { parentSessionId: 'p', status: 'working' }), session('b', { parentSessionId: 'p' })]
    expect(line(props(busy, 'p', { open: false }))).toContain('1 working · 2 children')
  })

  it('keeps the slot for a collapsed parent when nothing waits or works', () => {
    const idle = [session('p'), session('c', { parentSessionId: 'p' })]
    const html = line(props(idle, 'p', { open: false }))
    expect(html).toContain('1 child<')
    expect(html).toContain('b-p')
  })

  it('keeps the plain count and the slot for an open parent whatever its children do', () => {
    const html = line(props(family, 'p', { open: true }))
    expect(html).toContain('2 children<')
    expect(html).toContain('b-p')
  })

  it('lets the rail stand for the plain count: text may truncate, the lane count never does, and the slot follows', () => {
    const html = line(props(family, 'p', { open: true }), true, rail('Priya Shah · Test lead', '2 lanes'))
    expect(html).toMatch(/min-w-0 truncate[^>]*>Priya Shah · Test lead</)
    expect(html).toMatch(/shrink-0 whitespace-nowrap tabular-nums[^>]*>.*<\/svg><\/span>2 lanes</)
    expect(html).not.toContain('2 children')
    expect(html.indexOf('Priya Shah')).toBeLessThan(html.indexOf('2 lanes'))
    expect(html.indexOf('2 lanes')).toBeLessThan(html.indexOf('b-p'))
    expect(html.match(/session-tree-count/g)).toHaveLength(1)
  })

  it('keeps the roll-up alone over the rail while a collapsed parent has something waiting', () => {
    const html = line(props(family, 'p', { open: false }), true, rail('Priya Shah', '2 lanes'))
    expect(html).toContain('1 needs you · 2 children')
    expect(html).not.toContain('Priya Shah')
    expect(html).not.toContain('b-p')
  })

  it('shows the rail when the roll-up may not replace line 2', () => {
    const html = line(props(family, 'p', { open: false }), false, rail(null, '2 lanes'))
    expect(html).toContain('2 lanes')
    expect(html).not.toContain('needs you')
  })

  it('draws no trailing dot when no slot follows the rail', () => {
    const noSlot = render(createElement(TreeLineTwo, { tree: props(family, 'p'), metaFg: 'meta', slot: null, rollUpWins: true, rail: rail(null, '2 lanes') }))
    expect(noSlot).toContain('2 lanes')
    expect(noSlot).not.toContain('·')
  })

  it('draws a plain count with the list-tree icon: no border, no fill, and the text is the only accessible content', () => {
    const html = line(props(family, 'p'))
    expect(html).toContain('lucide-list-tree')
    expect(html).not.toMatch(/\b(border|bg-|rounded)/)
    expect(markupText(html)).toBe('2 children·b-p')
  })

  it('draws the icon before a rail that counts only lanes, which are the tree children', () => {
    expect(line(props(family, 'p'), true, rail(null, '2 lanes'))).toContain('lucide-list-tree')
  })

  it('leaves the icon off a rail that also counts subagents, which are not tree children', () => {
    const html = line(props(family, 'p'), true, { text: null, counts: '1 subagent · 2 lanes', subagents: '1 subagent' })
    expect(html).toContain('1 subagent · 2 lanes')
    expect(html).not.toContain('lucide-list-tree')
  })

  it('keeps its own line, such as an error, beside the plain count while collapsed when the roll-up does not win', () => {
    const html = line(props(family, 'p', { open: false }), false)
    expect(html).toMatch(/shrink-0 whitespace-nowrap tabular-nums[^>]*>.*<\/svg><\/span>2 children</)
    expect(html).not.toContain('needs you')
    expect(html).not.toContain('title=')
    expect(html).toContain('b-p')
  })
})

describe('a filtered tree', () => {
  const all = [session('p', { archivedAt: null }), session('c', { parentSessionId: 'p' }), session('g', { parentSessionId: 'c' })]
  const byId = new Map(all.map((s) => [s.id, s]))
  const matches = all.filter((s) => s.id !== 'p')

  it('describes an orphaned match by its parent, and counts only the matching children', () => {
    const from = fromLabel(matches[0]!, byId)
    expect(from).toEqual({ name: 'Session p', suffix: null })
    expect(treeDescription(props(matches, 'c', { from }))).toBe('1 child. from Session p')
  })

  it('shows an orphaned match at level 1 with no indent', () => {
    expect(treeItemAttributes(props(matches, 'c'), 'c')).toMatchObject({ 'aria-level': 1, 'aria-setsize': 1, 'aria-posinset': 1 })
    expect(treeItemAttributes(props(matches, 'c'), 'c').style).toMatchObject({ '--tree-indent': '0px' })
  })

  it('draws no from line for an orphaned match, and names its glyph by the parent', () => {
    const html = render(createElement(TreeChildGlyph, { from: fromLabel(matches[0]!, byId)! }))
    expect(html).toContain('aria-label="from Session p"')
    expect(html).not.toContain('session-from-line')
  })
})

describe('TreeChildGlyph', () => {
  const glyph = (from: FromLabel) => render(createElement(TreeChildGlyph, { from }))

  it('is a non-focusable image named and titled "from <parent>", in the secondary accent, with a hidden 12 px icon', () => {
    const html = glyph({ name: 'Parent', suffix: null })
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-label="from Parent"')
    expect(html).toContain('title="from Parent"')
    expect(html).toContain('text-accent-secondary')
    expect(html).toMatch(/<svg[^>]*size-3[^>]*>/)
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(html).toContain('lucide-corner-down-right')
    expect(html).not.toContain('tabindex')
    expect(html).not.toContain('<button')
  })

  it('adds the archived or hidden suffix to its name and title', () => {
    expect(glyph({ name: 'Parent', suffix: '(archived)' })).toContain('aria-label="from Parent (archived)"')
    expect(glyph({ name: 'Parent', suffix: '(hidden)' })).toContain('title="from Parent (hidden)"')
  })

  it('keeps the same text as the sr-only description, so the glyph and the description agree', () => {
    const from: FromLabel = { name: 'Session p', suffix: '(hidden)' }
    expect(glyph(from)).toContain(`aria-label="${treeDescription(props(family, 'c2', { from }))}"`)
  })
})

describe('which Sessions have a Conversation list', () => {
  it('Given Archived Sessions and the Personal Agent, When asked, Then they have no Conversation list', () => {
    expect(hasConversationList(session('a'))).toBe(true)
    expect(hasConversationList(session('a', { archivedAt: '2026-01-02T00:00:00Z' }))).toBe(false)
    expect(hasConversationList({ kind: 'personal', archivedAt: null })).toBe(false)
  })
})

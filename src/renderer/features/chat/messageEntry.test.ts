import { describe, expect, it } from 'vitest'
import type { ConversationTree, ConversationTreeEntry, TranscriptItem } from '../../../shared/model'
import { entryForTurn, turnEntries } from './messageEntry'

function entry(id: string, parentId: string | null, role: string, text: string): ConversationTreeEntry {
  return { id, parentId, role, text, timestamp: null, label: null }
}

function user(id: string, text: string, over: Partial<Extract<TranscriptItem, { kind: 'user' }>> = {}): TranscriptItem {
  return { kind: 'user', id, text, at: 0, ...over }
}

function reply(id: string, text: string, streaming = false): TranscriptItem {
  return { kind: 'assistant-text', id, text, streaming }
}

function tool(id: string): TranscriptItem {
  return { kind: 'tool', id, toolCallId: id, tool: 'bash', target: 'pnpm test', status: 'done', args: {} }
}

// Three user turns and two agent replies, as `get_messages` and `get_tree` report them for one fake-omp run. The first
// reply is preceded by a tool-call-only assistant message, which has an entry and no text row.
const ENTRIES = [
  entry('e1', null, 'user', 'Fix the build'),
  entry('e2', 'e1', 'assistant', ''),
  entry('e3', 'e2', 'toolResult', 'ok'),
  entry('e4', 'e3', 'assistant', 'The build is fixed.'),
  entry('e5', 'e4', 'user', 'Now add a test'),
  entry('e6', 'e5', 'assistant', 'Added the test.'),
  entry('e7', 'e6', 'user', 'Thanks')
]
const TREE: ConversationTree = { leafId: 'e7', entries: ENTRIES }
const ITEMS: TranscriptItem[] = [
  user('h0', 'Fix the build'),
  tool('h2'),
  reply('h3', 'The build is fixed.'),
  user('h4', 'Now add a test'),
  reply('h5', 'Added the test.'),
  user('h6', 'Thanks')
]

function ids(tree: ConversationTree | null, items: TranscriptItem[]): Record<string, string> {
  return Object.fromEntries([...turnEntries(tree, items)].map(([row, e]) => [row, e.id]))
}

describe('Row to entry match (FR-580)', () => {
  it('Given a Conversation that matches its tree, When rows are matched, Then each user turn and reply gets its own entry', () => {
    expect(ids(TREE, ITEMS)).toEqual({ h0: 'e1', h3: 'e4', h4: 'e5', h5: 'e6', h6: 'e7' })
  })

  it('Given a turn, When its entry is asked for, Then the entry is returned and an unmatched row gives null', () => {
    expect(entryForTurn(TREE, ITEMS, user('h4', 'Now add a test'))?.id).toBe('e5')
    expect(entryForTurn(TREE, ITEMS, tool('h2'))).toBeNull()
  })

  it('Given a tree holding an abandoned branch after a Rewind, When rows are matched, Then the current branch is used', () => {
    // Rewound to e4 and sent a new message: e5..e7 are the abandoned branch, e8 and e9 the live one.
    const tree: ConversationTree = { leafId: 'e9', entries: [...ENTRIES, entry('e8', 'e4', 'user', 'Add a lint rule'), entry('e9', 'e8', 'assistant', 'Added the rule.')] }
    const items = [user('h0', 'Fix the build'), tool('h2'), reply('h3', 'The build is fixed.'), user('h4', 'Add a lint rule'), reply('h5', 'Added the rule.')]
    expect(ids(tree, items)).toEqual({ h0: 'e1', h3: 'e4', h4: 'e8', h5: 'e9' })
  })

  it('Given a Rewind that ended at an earlier message, When rows are matched, Then the later entries are not matched', () => {
    const tree: ConversationTree = { leafId: 'e4', entries: ENTRIES }
    expect(ids(tree, ITEMS.slice(0, 3))).toEqual({ h0: 'e1', h3: 'e4' })
  })

  it('Given a Fork, When rows are matched against the new Conversation tree, Then the copied messages match', () => {
    const forked: ConversationTree = { leafId: 'f4', entries: [entry('f1', null, 'user', 'Fix the build'), entry('f2', 'f1', 'assistant', ''), entry('f3', 'f2', 'toolResult', 'ok'), entry('f4', 'f3', 'assistant', 'The build is fixed.')] }
    expect(ids(forked, ITEMS.slice(0, 3))).toEqual({ h0: 'f1', h3: 'f4' })
  })

  it('Given a live turn after the tree was read, When rows are matched, Then the user rows are not guessed', () => {
    const items = [...ITEMS, user('live-1', 'One more thing')]
    expect(ids(TREE, items)).toEqual({})
  })

  it('Given a tree that is ahead of the transcript, When rows are matched, Then nothing is matched', () => {
    expect(ids(TREE, ITEMS.slice(0, 3))).toEqual({})
  })

  it('Given user text that differs from the entry at the same position, When rows are matched, Then nothing is matched', () => {
    const items = [...ITEMS.slice(0, 3), user('h4', 'Something else entirely'), ...ITEMS.slice(4)]
    expect(ids(TREE, items)).toEqual({})
  })

  it('Given a long message, When rows are matched, Then the entry preview still matches its start', () => {
    const long = `${'word '.repeat(80)}\n\n   tail`
    const preview = long.split(/\s+/).join(' ').slice(0, 200)
    const tree: ConversationTree = { leafId: 'a', entries: [entry('a', null, 'user', preview)] }
    expect(ids(tree, [user('h0', long)])).toEqual({ h0: 'a' })
  })

  it('Given a sourced or attachment turn, When rows are matched, Then its position matches though its text differs', () => {
    const tree: ConversationTree = { leafId: 'a', entries: [entry('a', null, 'user', '<session-message from="s2">Hi</session-message>')] }
    const items = [user('h0', 'Hi', { source: { kind: 'session', sessionId: 's2', name: 'Other' } })]
    expect(ids(tree, items)).toEqual({ h0: 'a' })
  })

  it('Given an agent reply that differs from the entry text, When rows are matched, Then only that reply is left unmatched', () => {
    const items = [...ITEMS.slice(0, 2), reply('h3', 'A different reply'), ...ITEMS.slice(3)]
    expect(ids(TREE, items)).toEqual({ h0: 'e1', h4: 'e5', h5: 'e6', h6: 'e7' })
  })

  it('Given a message whose text a tool call split into two rows, When rows are matched, Then neither row is matched', () => {
    const items = [user('h0', 'Fix the build'), reply('h1', 'The build'), tool('h2'), reply('h3', 'is fixed.'), ...ITEMS.slice(3)]
    expect(ids(TREE, items)).toEqual({ h0: 'e1', h4: 'e5', h5: 'e6', h6: 'e7' })
  })

  it('Given a reply still streaming, When rows are matched, Then it is not matched', () => {
    const items = [...ITEMS.slice(0, 2), reply('h3', 'The build is', true), ...ITEMS.slice(3)]
    expect(ids(TREE, items)).not.toHaveProperty('h3')
  })

  it('Given a Session with no tree, no leaf or no rows, When rows are matched, Then nothing is matched', () => {
    expect(ids(null, ITEMS)).toEqual({})
    expect(ids({ leafId: null, entries: [] }, ITEMS)).toEqual({})
    expect(ids(TREE, [])).toEqual({})
    expect(ids({ leafId: 'missing', entries: ENTRIES }, ITEMS)).toEqual({})
  })

  it('Given a transcript with no user turn and a tree with no entries, When rows are matched, Then nothing is matched', () => {
    expect(ids({ leafId: null, entries: [] }, [])).toEqual({})
  })
})

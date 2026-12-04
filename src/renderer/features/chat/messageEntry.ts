// Matches transcript rows to Conversation tree entries. Row ids are `h<index>` or a live message id, never an
// entry id, so a row is matched by position among the current branch's message entries. Any doubt returns no match.
import type { ConversationTree, ConversationTreeEntry, TranscriptItem } from '../../../shared/model'

type UserItem = Extract<TranscriptItem, { kind: 'user' }>
type ReplyItem = Extract<TranscriptItem, { kind: 'assistant-text' }>

interface Turn<User, Reply> {
  user: User | null
  replies: Reply[]
}

// Enough raw text to cover the tree preview (200 words-collapsed characters) even with generous whitespace.
const COMPARE_SLICE = 1000

function collapse(text: string): string {
  return text.slice(0, COMPARE_SLICE).split(/\s+/).filter(Boolean).join(' ')
}

/** Both are prefixes of the same message: the tree keeps only the first 200 characters. */
function sameStart(rowText: string, entryText: string): boolean {
  const row = collapse(rowText)
  return row.startsWith(entryText) || entryText.startsWith(row)
}

/** The entries from the root to the leaf, or none when the tree has no leaf or the leaf is unknown. */
function branchOf(tree: ConversationTree | null): ConversationTreeEntry[] {
  if (!tree || tree.leafId === null) return []
  const byId = new Map(tree.entries.map((entry) => [entry.id, entry]))
  const path: ConversationTreeEntry[] = []
  const seen = new Set<string>()
  let current = byId.get(tree.leafId)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.push(current)
    current = current.parentId === null ? undefined : byId.get(current.parentId)
  }
  return path.reverse()
}

/** Groups a list into turns: slot 0 holds replies before any user turn, each later slot one user turn and the replies after it. */
function intoTurns<T, User extends T, Reply extends T>(list: readonly T[], isUser: (x: T) => x is User, isReply: (x: T) => x is Reply): Turn<User, Reply>[] {
  const lead: Turn<User, Reply> = { user: null, replies: [] }
  const turns = [lead]
  let current = lead
  for (const x of list) {
    if (isUser(x)) {
      current = { user: x, replies: [] }
      turns.push(current)
    } else if (isReply(x)) current.replies.push(x)
  }
  return turns
}

const isUserItem = (item: TranscriptItem): item is UserItem => item.kind === 'user'
// A reply with no text is a tool-call-only message on the tree side, so neither side counts it.
const isReplyItem = (item: TranscriptItem): item is ReplyItem => item.kind === 'assistant-text' && collapse(item.text) !== ''
const isUserEntry = (entry: ConversationTreeEntry): entry is ConversationTreeEntry => entry.role === 'user'
const isReplyEntry = (entry: ConversationTreeEntry): entry is ConversationTreeEntry => entry.role === 'assistant' && entry.text !== ''

/**
 * Row id to tree entry, for the user turns and agent replies that line up with the current branch. User turns match
 * by order, and only when the transcript and the branch hold the same number of them. A reply matches within its
 * turn, only when the turn holds as many replies as the branch does and each pair opens with the same text. Computed
 * once per render, so every row reads it instead of rescanning.
 */
export function turnEntries(tree: ConversationTree | null, items: readonly TranscriptItem[]): ReadonlyMap<string, ConversationTreeEntry> {
  const matched = new Map<string, ConversationTreeEntry>()
  const entryTurns = intoTurns(branchOf(tree), isUserEntry, isReplyEntry)
  const itemTurns = intoTurns(items, isUserItem, isReplyItem)
  if (entryTurns.length !== itemTurns.length) return matched
  for (const [i, itemTurn] of itemTurns.entries()) {
    const entryTurn = entryTurns[i]
    const { user: item } = itemTurn
    // Slot 0 holds the replies before any user turn and has no user on either side.
    if (!item || !entryTurn?.user) continue
    // Source and attachment rows show text that is not the raw prompt, so only their position vouches for them.
    const plain = !item.source && !item.fileAttachments?.length
    if (plain && !sameStart(item.text, entryTurn.user.text)) return new Map()
    matched.set(item.id, entryTurn.user)
  }
  for (const [i, itemTurn] of itemTurns.entries()) {
    const replies = entryTurns[i]?.replies ?? []
    if (itemTurn.replies.length !== replies.length || itemTurn.replies.some((reply) => reply.streaming)) continue
    const pairs = itemTurn.replies.map((reply, k) => [reply, replies[k]] as const)
    if (!pairs.every(([reply, replyEntry]) => replyEntry && sameStart(reply.text, replyEntry.text))) continue
    for (const [reply, replyEntry] of pairs) if (replyEntry) matched.set(reply.id, replyEntry)
  }
  return matched
}

/** The tree entry a user turn or agent reply stands for, or null when it cannot be matched without guessing. */
export function entryForTurn(tree: ConversationTree | null, items: readonly TranscriptItem[], item: TranscriptItem): ConversationTreeEntry | null {
  return turnEntries(tree, items).get(item.id) ?? null
}

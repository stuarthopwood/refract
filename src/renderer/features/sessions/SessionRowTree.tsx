// The parts a Session row adds when its Project group is a tree (#1862). Kept out of `SessionRow.tsx`
// so that file stays one row; each piece is a plain function or component so it renders to markup on its own.
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { ChevronRightIcon, CornerDownRightIcon, ListTreeIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { MetaRail } from '@/components/MetaRail'
import { COMPOSER_BUTTON_FOCUS_CLASS } from '@/components/ui/composerFocus'
import { cn } from '@/lib/utils'
import type { SessionDisplayStatus } from './sessionDisplay'
import { isTerminatedUnexpectedly } from './SessionRowLineTwo'
import type { SessionRail } from './sessionRail'
import { childCountLabel, fromLabelText, rollUp, rollUpHasAttention, rollUpLabel, rollUpSegments, type FromLabel, type SessionTreeNode } from './sessionTree'

/** What `SessionTree` hands a row: its place in the tree and the state of its own disclosure. */
export interface SessionRowTreeProps {
  node: SessionTreeNode
  /** The group's top-level nodes: the keyboard handler flattens them to find the next visible row. */
  roots: readonly SessionTreeNode[]
  /** Null for a root Session or a parent unknown to the store. */
  from: FromLabel | null
  /** Whether this parent shows its children; meaningless for a leaf. */
  open: boolean
  /** A collapsed parent takes the open-Session state while a hidden descendant is the selected Session. */
  selectedBelow: boolean
}

/** One level is 12 px, and the indent stops at level 4 (36 px) so a bad file never overflows the row. */
export const TREE_INDENT_STEP_PX = 12

export function treeIndentPx(indentLevel: number): number {
  return (indentLevel - 1) * TREE_INDENT_STEP_PX
}

export function treeOpenButtonId(sessionId: string): string {
  return `${sessionId}-open`
}

export function treeGroupId(sessionId: string): string {
  return `${sessionId}-children`
}

export function hasTreeChildren(tree: SessionRowTreeProps): boolean {
  return tree.node.children.length > 0
}

/** The `<li role="treeitem">` attributes. `aria-labelledby` names the item by its open button, so the nested group is not read into the name. */
export function treeItemAttributes(tree: SessionRowTreeProps, sessionId: string) {
  const { node, open } = tree
  return {
    role: 'treeitem' as const,
    'aria-level': node.level,
    'aria-setsize': node.setSize,
    'aria-posinset': node.posInSet,
    'aria-labelledby': treeOpenButtonId(sessionId),
    'aria-expanded': hasTreeChildren(tree) ? open : undefined,
    'data-session-id': sessionId,
    style: { '--tree-indent': `${treeIndentPx(node.indentLevel)}px` } as CSSProperties
  }
}

/** Own display statuses the row's icon keeps while collapsed: they already say something the descendants must not hide. */
const OWN_ICON_STATUSES: Partial<Record<SessionDisplayStatus, true>> = {
  working: true,
  'needs-you': true,
  'unread-response': true,
  paused: true
}

/** The icon a collapsed parent borrows from its descendants: needs you over working; null when open or when the parent's own icon (working, needs you, unread, paused, terminated unexpectedly) must stay. */
export function treeRollUpIcon(tree: SessionRowTreeProps, ownStatus: SessionDisplayStatus): 'needs-you' | 'working' | null {
  if (!hasTreeChildren(tree) || tree.open || OWN_ICON_STATUSES[ownStatus] || isTerminatedUnexpectedly(tree.node.session)) return null
  const roll = rollUp(tree.node)
  return roll.needsYou > 0 ? 'needs-you' : roll.working > 0 ? 'working' : null
}

/** A collapsed parent puts what waits or works inside its name, comma-separated for screen readers; an open parent's child says so itself. */
export function treeNamePart(tree: SessionRowTreeProps): string | null {
  if (!hasTreeChildren(tree)) return null
  const roll = rollUp(tree.node)
  const collapsed = !tree.open
  return rollUpHasAttention(roll, collapsed) ? rollUpSegments(roll, collapsed).join(', ') : null
}

/** The count and the "from" line, which the sr-only description and the details card carry instead of the name; the count moves into the name while a roll-up shows, and into the rail while the rail's lane count stands for it. */
export function treeDescription(tree: SessionRowTreeProps, railCountsLanes = false): string | null {
  const count = hasTreeChildren(tree) && !railCountsLanes && treeNamePart(tree) === null ? childCountLabel(tree.node.children.length) : null
  const text = [count, tree.from ? fromLabelText(tree.from) : null].filter((part): part is string => Boolean(part)).join('. ')
  return text || null
}

export function TreeToggle({
  name,
  sessionId,
  open,
  onToggle,
  onKeyDown
}: {
  name: string
  sessionId: string
  open: boolean
  onToggle: () => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}) {
  return (
    <IconButton
      size="icon-xs"
      label={`${open ? 'Collapse' : 'Expand'} ${name}`}
      // Set only while the group is rendered: a collapsed parent has no element to control.
      aria-controls={open ? treeGroupId(sessionId) : undefined}
      onClick={onToggle}
      onKeyDown={onKeyDown}
      // Sits in the row's existing 24 px gutter, at the row's own indent, so the status icon never moves.
      className={cn(
        'absolute left-(--tree-indent) top-1 z-10 text-muted-foreground hover:bg-sidebar-border hover:text-foreground dark:hover:bg-sidebar-border',
        COMPOSER_BUTTON_FOCUS_CLASS
      )}
    >
      <ChevronRightIcon aria-hidden className={cn('transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
    </IconButton>
  )
}

/**
 * A parent's second line: the count first, then whatever the row shows today in the slot. A collapsed parent with
 * something waiting shows the roll-up alone (`rollUpWins`), in a text segment that truncates. Otherwise the rail
 * (which carries the lane count) stands for the plain count; its counts and the plain count never shrink.
 */
export function TreeLineTwo({
  tree,
  metaFg,
  slot,
  rollUpWins,
  rail
}: {
  tree: SessionRowTreeProps
  metaFg: string
  slot: ReactNode
  rollUpWins: boolean
  rail: SessionRail | null
}) {
  const roll = rollUp(tree.node)
  const rollShowing = rollUpWins && rollUpHasAttention(roll, !tree.open)
  const railShowing = !rollShowing && rail !== null
  // The icon names the tree's child count, so it stays off a rail that also counts something else (subagents).
  const countIsTreeCount = !railShowing || rail.subagents === null
  return (
    <MetaRail
      testId="session-tree-count"
      className={cn('pl-6', metaFg)}
      text={rollShowing ? rollUpLabel(roll, true) : railShowing ? rail.text : null}
      counts={rollShowing ? null : railShowing ? rail.counts : rollUpLabel(roll, false)}
      countsIcon={countIsTreeCount ? <ListTreeIcon /> : undefined}
      trailing={rollShowing ? null : slot}
    />
  )
}

/** The child marker in the toggle slot: a shape plus a name, never focusable, so it adds no tab stop. */
export function TreeChildGlyph({ from }: { from: FromLabel }) {
  const text = fromLabelText(from)
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      data-testid="session-child-glyph"
      // Same gutter slot and top offset as the parent's chevron; a flat list has no indent variable, so it falls back to 0.
      className="absolute left-[var(--tree-indent,0px)] top-1 z-10 flex size-6 items-center justify-center text-accent-secondary"
    >
      <CornerDownRightIcon aria-hidden className="size-3" />
    </span>
  )
}

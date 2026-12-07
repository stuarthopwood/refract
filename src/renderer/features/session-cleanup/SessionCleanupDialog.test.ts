// The repo has no jsdom, so the view (a function holding no hooks) is called and its element tree walked.
// `PlanBody` and `PlanSection` are pure function components of the same file, so the walk expands them too.
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

// The `@/state` barrel registers dev globals on `window`, which this DOM-free test has none of.
vi.mock('@/state', () => ({ useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [] }) }))
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { InlineStatus } from '@/components/InlineStatus'
import { RetryButton } from '@/components/RetryButton'
import { SortableTable } from '@/components/SortableTable'
import { CheckboxItem } from '@/components/ui/checkbox'
import type { CleanupPlan, CleanupSummary } from '../../../shared/session-cleanup'
import { CleanupDetailList } from './CleanupDetailList'
import { SessionCleanupDialogView, type SessionCleanupDialogViewProps } from './SessionCleanupDialog'
import type { CleanupDialogState } from './session-cleanup-dialog-state'
import { DELETE_CONSENT_NOTE } from './session-cleanup-model'

type Props = Record<string, unknown>
type Element = ReactElement<Props>

const plan: CleanupPlan = {
  generatedAt: 'now',
  archive: [
    { sessionId: 'a1', title: 'Fix login', branch: 'fix/login', prNumber: 12, prMergedAt: '2026-11-01T00:00:00Z', lastActivityAt: '2026-11-02T00:00:00Z' },
    { sessionId: 'a2', title: 'Add search', branch: 'feat/search', prNumber: 13, prMergedAt: '2026-11-01T00:00:00Z', lastActivityAt: '2026-11-02T00:00:00Z' }
  ],
  delete: [{ sessionId: 'd1', title: 'Old work', branch: 'feat/old', archivedAt: '2026-10-01T00:00:00Z' }],
  skipped: [{ sessionId: 's1', title: 'Dirty one', action: 'delete', reason: 'uncommitted' }],
  deleteCapped: 0
}

const ready = (over: { plan?: CleanupPlan; unticked?: string[]; error?: string | null } = {}): CleanupDialogState => ({ phase: 'ready', plan, unticked: [], error: null, ...over })

function view(state: CleanupDialogState, over: Partial<SessionCleanupDialogViewProps> = {}): Element {
  return SessionCleanupDialogView({
    state,
    cancelRef: { current: null },
    personalAgentName: 'My Agent',
    onToggle: () => undefined,
    onRetry: () => undefined,
    onConfirm: () => undefined,
    onCancel: () => undefined,
    onCloseAutoFocus: () => undefined,
    ...over
  }) as Element
}

const EXPANDED: Record<string, true> = { PlanBody: true, PlanSection: true }

/** Every element of the tree whose type is `type`, in DOM order, looking through the plan components. */
function find(node: ReactNode, type: unknown, found: Element[] = []): Element[] {
  Children.forEach(node, (child) => {
    if (!isValidElement<Props>(child)) return
    if (child.type === type) found.push(child)
    if (typeof child.type === 'function' && EXPANDED[child.type.name]) find((child.type as (props: Props) => ReactNode)(child.props), type, found)
    else find(child.props.children as ReactNode, type, found)
  })
  return found
}

const childrenOf = (root: Element): ReactNode => root.props.children as ReactNode
const tables = (state: CleanupDialogState): Element[] => find(childrenOf(view(state)), SortableTable)
const cell = (table: Element | undefined, columnKey: string, row: unknown): ReactNode => (table?.props.columns as { key: string; render(row: unknown): ReactNode }[]).find((c) => c.key === columnKey)?.render(row)
const textOf = (element: Element): string => Children.toArray(element.props.children as ReactNode).filter((child) => typeof child === 'string').join('')
const archiveRow = { id: 'a2', action: 'archive', title: 'Add search', branch: 'feat/search', dateLabel: 'd' }
const summaryDone: CleanupSummary = { finishedAt: 'now', trigger: 'manual', archived: 2, deleted: 0, freedBytes: null, readyToDelete: 0, skipped: [], failed: [] }

describe('SessionCleanupDialogView', () => {
  it('should be the Clean up now dialog while closed or loading, open in every phase but closed', () => {
    expect(view({ phase: 'closed' }).type).toBe(ConfirmAlertDialog)
    expect(view({ phase: 'closed' }).props.open).toBe(false)
    expect(view({ phase: 'loading' }).props).toMatchObject({ open: true, title: 'Clean up now', size: 'md' })
  })

  it('should name both actions in the title once a delete is ticked', () => {
    expect(view(ready()).props.title).toBe('Archive and delete Sessions?')
    expect(view(ready({ unticked: ['d1'] })).props.title).toBe('Clean up now')
  })

  it('should name the counts on the confirm button and announce them politely', () => {
    const root = view(ready())
    expect(root.props.confirmLabel).toBe('Archive 2 and delete 1')
    expect(root.props.tone).toBe('destructive')
    const [status] = find(childrenOf(root), 'p')
    expect(status?.props).toMatchObject({ role: 'status', 'aria-live': 'polite', children: '2 Sessions to archive, 1 Session to delete, 1 skipped.' })
  })

  it('should count only the ticked rows and not be destructive when no delete is left ticked', () => {
    const root = view(ready({ unticked: ['a1', 'd1'] }))
    expect(root.props.confirmLabel).toBe('Archive 1')
    expect(root.props.tone).toBe('default')
  })

  it('should keep a disabled Clean up button when every row is unticked', () => {
    const root = view(ready({ unticked: ['a1', 'a2', 'd1'] }))
    expect(root.props).toMatchObject({ confirmDisabled: true, confirmLabel: 'Clean up' })
    expect(view(ready()).props.confirmDisabled).toBe(false)
  })

  it('should split the rows into an archive table and a destructive delete table', () => {
    const [archive, remove] = tables(ready())
    expect(archive?.props.caption).toBe('Sessions to archive')
    expect(remove?.props.caption).toBe('Sessions to delete')
    expect((archive?.props.rows as { title: string }[]).map((row) => row.title)).toEqual(['Fix login', 'Add search'])
    expect((remove?.props.rows as { title: string }[]).map((row) => row.title)).toEqual(['Old work'])
    expect((archive?.props.columns as { header: string }[]).map((column) => column.header)).toEqual(['Include', 'Session', 'When'])
    const [archiveHeading, deleteHeading] = find(childrenOf(view(ready())), 'h3')
    expect(textOf(archiveHeading as Element)).toBe('Archive (2)')
    expect(textOf(deleteHeading as Element)).toBe('Delete (1), cannot be undone')
    expect(String(deleteHeading?.props.className)).toContain('text-destructive')
    expect(String(archiveHeading?.props.className)).not.toContain('text-destructive')
  })

  it('should omit the delete section when nothing is waiting to be deleted', () => {
    const state = ready({ plan: { ...plan, delete: [], skipped: [] } })
    expect(tables(state).map((table) => table.props.caption)).toEqual(['Sessions to archive'])
  })

  it('should hold the listing in a bounded, focusable, labelled scroll region', () => {
    const [region] = find(childrenOf(view(ready())), 'div')
    expect(region?.props).toMatchObject({ role: 'region', 'aria-label': 'Sessions to clean up', tabIndex: 0 })
    expect(String(region?.props.className)).toContain('max-h-60')
    expect(String(region?.props.className)).toContain('overflow-y-auto')
  })

  it('should put the branch under the title in the Session cell', () => {
    const [table] = tables(ready())
    const text = JSON.stringify(cell(table, 'title', archiveRow))
    expect(text).toContain('Add search')
    expect(text).toContain('feat/search')
  })

  it('should give each row checkbox an accessible name and its ticked state', () => {
    const [table] = tables(ready({ unticked: ['a2'] }))
    const checkbox = cell(table, 'include', archiveRow) as Element
    expect(checkbox.type).toBe(CheckboxItem)
    expect(checkbox.props).toMatchObject({ 'aria-label': 'Archive Add search', checked: false, 'aria-disabled': false })
  })

  it('should send the toggled row through onToggle', () => {
    const onToggle = vi.fn()
    const [table] = find(childrenOf(view(ready(), { onToggle })), SortableTable)
    ;((cell(table, 'include', archiveRow) as Element).props.onCheckedChange as (next: boolean) => void)(false)
    expect(onToggle).toHaveBeenCalledWith('a2')
  })

  it('should show a skipped Session with its plain-text reason in a separate table', () => {
    const skipped = tables(ready())[2]
    expect(skipped?.props.caption).toBe('Skipped Sessions')
    expect(cell(skipped, 'reason', (skipped?.props.rows as unknown[])[0])).toBe('Has uncommitted changes')
  })

  it('should say how many deletions and ticked rows wait for the next cleanup', () => {
    const notes = (state: CleanupDialogState) => find(childrenOf(view(state)), InlineStatus).map((status) => status.props.children)
    expect(notes(ready({ plan: { ...plan, deleteCapped: 3 } })).join(' ')).toContain('3 more archived Sessions are ready to delete')
    const many = Array.from({ length: 205 }, (_, n) => ({ ...plan.archive[0]!, sessionId: `m${n}` }))
    expect(notes(ready({ plan: { ...plan, archive: many } })).join(' ')).toContain('5 more ticked Sessions wait for the next cleanup.')
  })

  it('should state the delete consent only when the plan has delete rows', () => {
    const consent = (withDelete: boolean) => find(childrenOf(view(ready({ plan: { ...plan, delete: withDelete ? plan.delete : [] } }))), 'p').some((paragraph) => paragraph.props.children === DELETE_CONSENT_NOTE)
    expect(consent(true)).toBe(true)
    expect(consent(false)).toBe(false)
  })

  it('should show only Close for an empty plan', () => {
    const root = view(ready({ plan: { ...plan, archive: [], delete: [], skipped: [] } }))
    expect(find(childrenOf(root), InlineStatus).map((status) => status.props.children)).toContain('Nothing to clean up')
    expect(root.props.confirmLabel).toBeUndefined()
  })

  it('should show a loading line and no confirm while the listing loads', () => {
    const root = view({ phase: 'loading' })
    expect(find(childrenOf(root), InlineStatus)[0]?.props).toMatchObject({ tone: 'loading', children: 'Loading Sessions…' })
    expect(root.props.confirmLabel).toBeUndefined()
  })

  it('should show a listing failure as text with a Retry that reloads', () => {
    const onRetry = vi.fn()
    const root = view({ phase: 'error', message: 'gh is signed out' }, { onRetry })
    expect(root.props.error).toBe('gh is signed out')
    const [retry] = find(childrenOf(root), RetryButton)
    expect(retry?.props.onRetry).toBe(onRetry)
  })

  it('should show a run failure as text and keep the rows', () => {
    const state = ready({ error: 'A cleanup is already running. Try again when it finishes.' })
    expect(view(state).props.error).toBe('A cleanup is already running. Try again when it finishes.')
    expect(tables(state)).toHaveLength(3)
  })

  it('should be busy while running and ignore a click on a checkbox', () => {
    const onToggle = vi.fn()
    const state: CleanupDialogState = { phase: 'running', plan, unticked: [] }
    const root = view(state, { onToggle })
    expect(root.props).toMatchObject({ busy: true, busyLabel: 'Cleaning up…' })
    const checkbox = cell(find(childrenOf(root), SortableTable)[0], 'include', archiveRow) as Element
    expect(checkbox.props['aria-disabled']).toBe(true)
    ;(checkbox.props.onCheckedChange as (next: boolean) => void)(false)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('should report the result and offer Close once done', () => {
    const root = view({ phase: 'done', summary: summaryDone })
    expect(root.props.cancelLabel).toBe('Close')
    expect(root.props.confirmLabel).toBeUndefined()
    expect(find(childrenOf(root), InlineStatus)[0]?.props.children).toBe('Archived 2 Sessions whose pull requests merged.')
  })

  it('should list the skipped Sessions of a finished run keyed by Session', () => {
    const skipped: CleanupSummary['skipped'] = [{ sessionId: 's1', title: 'Same', action: 'archive', reason: 'running' }, { sessionId: 's2', title: 'Same', action: 'archive', reason: 'running' }]
    const root = view({ phase: 'done', summary: { ...summaryDone, skipped } })
    const [list] = find(childrenOf(root), CleanupDetailList)
    expect((list?.props.details as { key: string }[]).map((detail) => detail.key)).toEqual(['skipped:archive:s1', 'skipped:archive:s2'])
  })

  it('should wire cancel and the focus hand-back', () => {
    const onCancel = vi.fn()
    const onCloseAutoFocus = vi.fn()
    const root = view(ready(), { onCancel, onCloseAutoFocus })
    expect(root.props.onCancel).toBe(onCancel)
    expect(root.props.onCloseAutoFocus).toBe(onCloseAutoFocus)
  })
})

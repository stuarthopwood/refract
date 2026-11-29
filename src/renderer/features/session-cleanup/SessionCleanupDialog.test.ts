// The repo has no jsdom, so the view (a function holding no hooks) is called and its element tree walked.
// `PlanBody` is a pure function component of the same file, so the walk expands it too.
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { InlineStatus } from '@/components/InlineStatus'
import { RetryButton } from '@/components/RetryButton'
import { SortableTable } from '@/components/SortableTable'
import { CheckboxItem } from '@/components/ui/checkbox'
import type { CleanupPlan } from '../../../shared/session-cleanup'
import { SessionCleanupDialogView, type SessionCleanupDialogViewProps } from './SessionCleanupDialog'
import type { CleanupDialogState } from './session-cleanup-dialog-state'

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
    onToggle: () => undefined,
    onRetry: () => undefined,
    onConfirm: () => undefined,
    onCancel: () => undefined,
    onCloseAutoFocus: () => undefined,
    ...over
  }) as Element
}

/** Every element of the tree whose type is `type`, in DOM order, looking through `PlanBody`. */
function find(node: ReactNode, type: unknown, found: Element[] = []): Element[] {
  Children.forEach(node, (child) => {
    if (!isValidElement<Props>(child)) return
    if (child.type === type) found.push(child)
    if (typeof child.type === 'function' && child.type.name === 'PlanBody') find((child.type as (props: Props) => ReactNode)(child.props), type, found)
    else find(child.props.children as ReactNode, type, found)
  })
  return found
}

const childrenOf = (root: Element): ReactNode => root.props.children as ReactNode
const tables = (state: CleanupDialogState): Element[] => find(childrenOf(view(state)), SortableTable)
const cell = (table: Element | undefined, columnKey: string, row: unknown): ReactNode => (table?.props.columns as { key: string; render(row: unknown): ReactNode }[]).find((c) => c.key === columnKey)?.render(row)
const archiveRow = { id: 'a2', action: 'archive', title: 'Add search', branch: 'feat/search', dateLabel: 'd' }

describe('SessionCleanupDialogView', () => {
  it('should be the Clean up now dialog, open in every phase but closed', () => {
    expect(view({ phase: 'closed' }).type).toBe(ConfirmAlertDialog)
    expect(view({ phase: 'closed' }).props.open).toBe(false)
    expect(view(ready()).props).toMatchObject({ open: true, title: 'Clean up now', size: 'md' })
  })

  it('should name the counts on the confirm button and announce them politely', () => {
    const root = view(ready())
    expect(root.props.confirmLabel).toBe('Archive 2 and delete 1')
    expect(root.props.tone).toBe('destructive')
    const [status] = find(childrenOf(root), 'p')
    expect(status?.props).toMatchObject({ role: 'status', 'aria-live': 'polite', children: '2 sessions to archive, 1 session to delete, 1 skipped.' })
  })

  it('should count only the ticked rows and not be destructive when no delete is left ticked', () => {
    const root = view(ready({ unticked: ['a1', 'd1'] }))
    expect(root.props.confirmLabel).toBe('Archive 1')
    expect(root.props.tone).toBe('default')
  })

  it('should disable the confirm when every row is unticked', () => {
    expect(view(ready({ unticked: ['a1', 'a2', 'd1'] })).props.confirmDisabled).toBe(true)
    expect(view(ready()).props.confirmDisabled).toBe(false)
  })

  it('should list one row per Session under a named table with its columns', () => {
    const [table] = tables(ready())
    expect(table?.props.caption).toBe('Sessions to archive or delete')
    expect((table?.props.rows as { action: string; title: string }[]).map((row) => `${row.action}:${row.title}`)).toEqual(['archive:Fix login', 'archive:Add search', 'delete:Old work'])
    expect((table?.props.columns as { header: string }[]).map((column) => column.header)).toEqual(['Include', 'Action', 'Session', 'Branch', 'Date'])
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
    const skipped = tables(ready())[1]
    expect(skipped?.props.caption).toBe('Skipped sessions')
    expect(cell(skipped, 'reason', (skipped?.props.rows as unknown[])[0])).toBe('Has uncommitted changes')
  })

  it('should show Nothing to clean up and disable the confirm for an empty plan', () => {
    const root = view(ready({ plan: { ...plan, archive: [], delete: [], skipped: [] } }))
    expect(find(childrenOf(root), InlineStatus).map((status) => status.props.children)).toContain('Nothing to clean up')
    expect(root.props.confirmDisabled).toBe(true)
  })

  it('should show a loading line and no confirm while the listing loads', () => {
    const root = view({ phase: 'loading' })
    expect(find(childrenOf(root), InlineStatus)[0]?.props).toMatchObject({ tone: 'loading', children: 'Loading sessions…' })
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
    expect(tables(state)).toHaveLength(2)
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
    const root = view({ phase: 'done', summary: { finishedAt: 'now', trigger: 'manual', archived: 2, deleted: 0, freedBytes: null, readyToDelete: 0, skipped: [], failed: [] } })
    expect(root.props.cancelLabel).toBe('Close')
    expect(root.props.confirmLabel).toBeUndefined()
    expect(find(childrenOf(root), InlineStatus)[0]?.props.children).toBe('Archived 2 sessions whose pull requests merged')
  })

  it('should wire cancel and the focus hand-back', () => {
    const onCancel = vi.fn()
    const onCloseAutoFocus = vi.fn()
    const root = view(ready(), { onCancel, onCloseAutoFocus })
    expect(root.props.onCancel).toBe(onCancel)
    expect(root.props.onCloseAutoFocus).toBe(onCloseAutoFocus)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { FileDiffIcon, FileIcon } from 'lucide-react'
import type { DocumentTab } from '@/state/document-tabs-store'
import { ALL_PANELS, HOSTED_PANELS, documentTabIcon, getPanelDescriptor, isPinnedPanelId, railCountLabel, tabItemIcon, tabItemName, usePanelCount } from './panel-registry'
import panelContract from '../../../../specs/124-tool-channel-1193/contracts/panel-actions.json'
import { buildTabItems } from './tab-items'

// The registry pulls the whole store barrel, which needs a browser `window`; the name and icon lookups need none of it.
// The agents store is a plain selector over a settable snapshot so `usePanelCount` can run outside React.
const agentGroups = vi.hoisted(() => ({ value: [] as Array<{ subagents: Array<{ status: string }> }> }))
const gitSnapshot = vi.hoisted(() => ({ value: null as { groups: Record<string, Array<{ additions: number; deletions: number }>> } | null }))
vi.mock('@/state', () => ({
  useGitChangesStore: (select: (s: { bySession: Record<string, unknown> }) => unknown) => select({ bySession: { s1: { snapshot: gitSnapshot.value } } }),
  useAgentsStore: (select: (s: { groups: unknown }) => unknown) => select({ groups: agentGroups.value }),
  totalRunningAgents: (groups: typeof agentGroups.value) => groups.flatMap((g) => g.subagents).filter((a) => a.status === 'running').length
}))
// The checklist and clock stores are zustand hooks; selectors over settable snapshots let `usePanelCount` run outside React too.
const checklistItems = vi.hoisted(() => ({ value: undefined as unknown[] | undefined }))
const clockNow = vi.hoisted(() => ({ value: 0 }))
vi.mock('@/state/checklist-store', () => ({
  selectSessionChecklist: (s: { items: unknown[] | undefined }) => ({ checklist: s.items ? { items: s.items } : null }),
  useChecklistStore: (select: (s: { items: unknown[] | undefined }) => unknown) => select({ items: checklistItems.value })
}))
vi.mock('@/state/checklist-clock', () => ({
  useChecklistClockStore: (select: (s: { now: number }) => unknown) => select({ now: clockNow.value })
}))

const file: DocumentTab = { kind: 'file', path: 'src/a.ts', id: 'file:src/a.ts', dead: false }
const diff: DocumentTab = { kind: 'diff', group: 'staged', path: 'src/a.ts', id: 'diff:staged:src/a.ts', dead: false }
const [panel, fileItem, diffItem] = buildTabItems(['outline'], [file, diff])

describe('tabItemName', () => {
  it('names a panel from its descriptor', () => {
    expect(tabItemName(panel!, {})).toBe('Outline')
  })

  it('names a document from its label, falling back to its path', () => {
    expect(tabItemName(fileItem!, { [file.id]: 'a.ts' })).toBe('a.ts')
    expect(tabItemName(diffItem!, {})).toBe('src/a.ts')
  })
})

describe('tabItemIcon', () => {
  it('picks the panel icon, the file icon or the diff icon by kind', () => {
    expect(tabItemIcon(panel!)).toBe(getPanelDescriptor('outline')?.icon)
    expect(tabItemIcon(fileItem!)).toBe(FileIcon)
    expect(tabItemIcon(diffItem!)).toBe(FileDiffIcon)
    expect(documentTabIcon('diff')).toBe(FileDiffIcon)
  })
})

describe('checklist panel registration', () => {
  it('checklist_is_hosted_not_pinned', () => {
    expect(HOSTED_PANELS.some((p) => p.id === 'checklist')).toBe(true)
    expect(isPinnedPanelId('checklist')).toBe(false)
    expect(getPanelDescriptor('checklist')).toMatchObject({ name: 'Checklist', hasCount: true, actions: [] })
  })

  it('every_registered_panel_is_declared_in_the_agent_contract', () => {
    const declared = panelContract.panels.map((p) => p.id).sort()
    expect(ALL_PANELS.map((p) => p.id).sort()).toEqual(declared)
  })
})

describe('terminal panel registration', () => {
  it('terminal_is_hosted_with_no_agent_actions', () => {
    expect(HOSTED_PANELS.some((p) => p.id === 'terminal')).toBe(true)
    expect(isPinnedPanelId('terminal')).toBe(false)
    expect(getPanelDescriptor('terminal')).toMatchObject({ name: 'Terminal', hasCount: false, actions: [] })
  })
})

describe('agents panel registration', () => {
  it('is_always_listed_in_the_rail_whatever_the_session', () => {
    expect(HOSTED_PANELS.some((p) => p.id === 'subagents')).toBe(true)
    expect(isPinnedPanelId('subagents')).toBe(false)
  })

  it('keeps_its_rail_position_between_file_explorer_and_side_chat', () => {
    const ids = HOSTED_PANELS.map((p) => p.id)
    expect(ids.slice(ids.indexOf('file-explorer'), ids.indexOf('side-chat') + 1)).toEqual(['file-explorer', 'subagents', 'side-chat'])
  })

  it('counts_running_agents_across_all_sessions_with_or_without_a_session', () => {
    agentGroups.value = [{ subagents: [{ status: 'running' }] }, { subagents: [{ status: 'running' }, { status: 'failed' }] }]
    expect(usePanelCount('subagents', null)).toEqual({ kind: 'running', value: 2 })
    expect(usePanelCount('subagents', 's1')).toEqual({ kind: 'running', value: 2 })
  })

  it('shows_no_count_when_nothing_is_running', () => {
    agentGroups.value = [{ subagents: [{ status: 'failed' }] }]
    expect(usePanelCount('subagents', 's1')).toBeNull()
  })
})

describe('git changes rail badge', () => {
  it('counts_changed_files_across_groups_from_the_snapshot', () => {
    gitSnapshot.value = { groups: { conflicts: [], staged: [{ additions: 2, deletions: 1 }], changes: [{ additions: 3, deletions: 0 }], untracked: [{ additions: 4, deletions: 0 }] } }
    expect(usePanelCount('git-changes', 's1')).toEqual({ kind: 'additions-deletions', files: 3, additions: 9, deletions: 1 })
  })

  it('hides_at_zero_files_and_before_any_snapshot', () => {
    gitSnapshot.value = { groups: { conflicts: [], staged: [], changes: [], untracked: [] } }
    expect(usePanelCount('git-changes', 's1')).toBeNull()
    gitSnapshot.value = null
    expect(usePanelCount('git-changes', 's1')).toBeNull()
  })

  it('announces_only_through_the_button_name_so_a_refresh_adds_no_live_region', () => {
    expect(railCountLabel({ kind: 'additions-deletions', files: 1, additions: 1, deletions: 0 })).toEqual({ value: 1, phrase: '1 file changed' })
  })
})

describe('checklist rail badge', () => {
  const NOW = Date.parse('2026-12-04T12:00:00Z')
  const due = (id: string, at: string, status = 'upcoming') => ({ id, status, timeBox: { kind: 'due', at } })

  it('counts_only_unfinished_steps_past_their_box_in_the_active_session', () => {
    checklistItems.value = [due('late', '2026-12-04T11:00:00Z'), due('soon', '2026-12-04T13:00:00Z'), due('done', '2026-12-04T10:00:00Z', 'complete'), { id: 'plain', status: 'upcoming' }]
    clockNow.value = NOW
    expect(usePanelCount('checklist', 's1')).toEqual({ kind: 'overdue', value: 1 })
  })

  it('moves_with_the_shared_clock', () => {
    checklistItems.value = [due('soon', '2026-12-04T12:30:00Z')]
    clockNow.value = NOW
    expect(usePanelCount('checklist', 's1')).toBeNull()
    clockNow.value = NOW + 31 * 60_000
    expect(usePanelCount('checklist', 's1')).toEqual({ kind: 'overdue', value: 1 })
  })

  it('is_hidden_with_no_checklist', () => {
    checklistItems.value = undefined
    expect(usePanelCount('checklist', 's1')).toBeNull()
  })

  it('names_the_count_as_overdue_and_asks_for_the_red_tone', () => {
    expect(railCountLabel({ kind: 'overdue', value: 2 })).toEqual({ value: 2, phrase: '2 overdue', tone: 'danger' })
  })
})

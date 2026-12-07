import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeChecklist, makeItem } from '../features/right-pane/checklist/checklist-fixtures'
import { selectSessionChecklist, useChecklistStore } from './checklist-store'

const mutate = vi.fn()
const read = (sessionId: string) => selectSessionChecklist(useChecklistStore.getState(), sessionId)

beforeEach(() => {
  useChecklistStore.setState({ bySession: {}, revealRequest: null })
  mutate.mockReset()
  vi.stubGlobal('window', { refract: { checklist: { get: vi.fn(), mutate } } })
  useChecklistStore.getState().applyUpdate({
    sessionId: 's1',
    checklist: makeChecklist({ rev: 4, items: [makeItem({ id: 'i1' }), makeItem({ id: 'i2' })] }),
    by: 'agent'
  })
})

describe('useChecklistStore.setDependencies', () => {
  it('sends_an_edit_with_the_whole_new_list_at_the_rendered_rev', async () => {
    mutate.mockResolvedValue({ ok: true, value: makeChecklist({ rev: 5 }) })
    await useChecklistStore.getState().setDependencies('s1', 'i2', ['i1'])
    expect(mutate).toHaveBeenCalledWith('s1', 'p1', 4, null, { op: 'edit', id: 'i2', dependsOn: ['i1'] })
  })

  it('sends_an_empty_list_to_clear_every_dependency', async () => {
    mutate.mockResolvedValue({ ok: true, value: makeChecklist({ rev: 5 }) })
    await useChecklistStore.getState().setDependencies('s1', 'i2', [])
    expect(mutate).toHaveBeenCalledWith('s1', 'p1', 4, null, { op: 'edit', id: 'i2', dependsOn: [] })
  })

  it('shows_a_refused_loop_on_the_row_as_a_dependencies_refusal', async () => {
    mutate.mockResolvedValue({ ok: true, value: { error: { code: 'dependency_cycle', message: 'Item i1 would depend on itself.' }, checklist: null } })
    await useChecklistStore.getState().setDependencies('s1', 'i1', ['i2'])
    expect(read('s1').refusals.i1).toEqual({ code: 'dependency_cycle', message: 'Item i1 would depend on itself.', op: 'dependencies', status: undefined })
    expect(read('s1').pending).toEqual({})
  })

  it('a_later_edit_clears_the_earlier_refusal', async () => {
    mutate.mockResolvedValueOnce({ ok: false, error: { code: 'x', message: 'no' } })
    await useChecklistStore.getState().setDependencies('s1', 'i2', ['i1'])
    expect(read('s1').refusals.i2?.op).toBe('dependencies')
    mutate.mockResolvedValue({ ok: true, value: makeChecklist({ rev: 5 }) })
    await useChecklistStore.getState().setDependencies('s1', 'i2', [])
    expect(read('s1').refusals).toEqual({})
  })

  it('ignores_an_unknown_item', async () => {
    await useChecklistStore.getState().setDependencies('s1', 'i9', ['i1'])
    expect(mutate).not.toHaveBeenCalled()
  })
})

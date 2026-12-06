import { describe, expect, it } from 'vitest'
import { assigneeLabel, ENDED_MANAGER_LABEL } from './checklist-assignee'

const persona = { displayName: 'Priya Shah', title: 'Test lead' }

describe('assigneeLabel', () => {
  it.each([
    ['uses_the_persona_name_over_the_session_name', [{ id: 'm1', name: 'Manager: tests', persona }], 'm1', 'Priya Shah'],
    ['uses_the_session_name_when_personas_are_off', [{ id: 'm1', name: 'Manager: tests', persona: null }], 'm1', 'Manager: tests'],
    ['uses_the_session_name_when_the_field_is_absent', [{ id: 'm1', name: 'Manager: tests' }], 'm1', 'Manager: tests'],
    ['says_ended_for_an_unknown_session', [{ id: 'm1', name: 'Manager: tests', persona }], 'gone', ENDED_MANAGER_LABEL],
    ['says_ended_for_an_archived_session_even_with_a_persona', [{ id: 'm1', name: 'Manager: tests', persona, archivedAt: '2026-12-01T00:00:00Z' }], 'm1', ENDED_MANAGER_LABEL],
    ['picks_the_matching_session_among_several', [{ id: 'm1', name: 'One' }, { id: 'm2', name: 'Two', persona }], 'm2', 'Priya Shah'],
    ['says_ended_when_no_sessions_are_loaded', [], 'm1', ENDED_MANAGER_LABEL]
  ])('%s', (_name, sessions, assignee, expected) => {
    expect(assigneeLabel(assignee, sessions)).toBe(expected)
  })
})

// #2787: the line-2 metadata rail keeps persona and role apart from the counts, so the counts can refuse to shrink.
import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '../../../shared/ipc'
import { runningSubagentCount, sessionRail } from './sessionRail'

function session(over: Record<string, unknown> = {}): SessionSummary {
  return { kind: 'project', id: 's1', name: 'Alpha', status: 'idle', branch: null, ...over } as unknown as SessionSummary
}

const persona = { displayName: 'Priya Shah', title: 'Test lead' }
const withAgents = (runningSubagents: number, over: Record<string, unknown> = {}) => session({ activity: { runningSubagents }, ...over })

describe('sessionRail', () => {
  it('has no rail when no segment has a value', () => {
    expect(sessionRail(session(), 0)).toBeNull()
    expect(sessionRail(session({ persona: null }), 0)).toBeNull()
  })

  it('keeps persona and role in the text and the counts apart, each joined with a middle dot in order', () => {
    expect(sessionRail(withAgents(2, { persona }), 3)).toEqual({ text: 'Priya Shah · Test lead', counts: '2 subagents · 3 lanes', subagents: '2 subagents' })
  })

  it('uses the singular for exactly one', () => {
    expect(sessionRail(withAgents(1), 1)).toMatchObject({ counts: '1 subagent · 1 lane', subagents: '1 subagent' })
  })

  it('omits each empty segment without leaving a separator behind', () => {
    expect(sessionRail(session({ persona }), 0)).toEqual({ text: 'Priya Shah · Test lead', counts: null, subagents: null })
    expect(sessionRail(session({ persona }), 2)).toMatchObject({ text: 'Priya Shah · Test lead', counts: '2 lanes' })
    expect(sessionRail(withAgents(2), 0)).toEqual({ text: null, counts: '2 subagents', subagents: '2 subagents' })
    expect(sessionRail(session(), 4)).toEqual({ text: null, counts: '4 lanes', subagents: null })
  })

  it('keeps the persona name when the title is blank, and the other way round', () => {
    expect(sessionRail(session({ persona: { displayName: 'Priya Shah', title: '  ' } }), 0)?.text).toBe('Priya Shah')
    expect(sessionRail(session({ persona: { displayName: '', title: 'Test lead' } }), 0)?.text).toBe('Test lead')
  })

  it('has no rail for a whitespace-only persona, and no text beside counts', () => {
    expect(sessionRail(session({ persona: { displayName: ' ', title: '\t' } }), 0)).toBeNull()
    expect(sessionRail(session({ persona: { displayName: ' ', title: ' ' } }), 2)).toEqual({ text: null, counts: '2 lanes', subagents: null })
  })

  it('shows no text while personas are off, and the counts stay', () => {
    expect(sessionRail(withAgents(2, { persona: null }), 1)).toEqual({ text: null, counts: '2 subagents · 1 lane', subagents: '2 subagents' })
  })

  it('counts no subagents for a stopped Session', () => {
    expect(runningSubagentCount(withAgents(3, { status: 'stopped' }))).toBe(0)
    expect(sessionRail(withAgents(3, { status: 'stopped' }), 0)).toBeNull()
    expect(runningSubagentCount(withAgents(3))).toBe(3)
    expect(runningSubagentCount(session())).toBe(0)
  })
})

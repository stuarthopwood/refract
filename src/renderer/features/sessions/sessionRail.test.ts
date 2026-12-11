// #2787: the line-2 metadata rail joins whichever of persona, role, subagents and lanes have a value.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '../../../shared/ipc'
import { runningSubagentCount, sessionRail } from './sessionRail'
import { BranchRailSlot } from './SessionRowRail'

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

  it('joins every segment with a middle dot, in order', () => {
    const rail = sessionRail(withAgents(2, { persona }), 3)
    expect(rail?.label).toBe('Priya Shah · Test lead · 2 subagents · 3 lanes')
    expect(rail?.counts).toBe('2 subagents · 3 lanes')
  })

  it('uses the singular for exactly one', () => {
    expect(sessionRail(withAgents(1), 1)?.label).toBe('1 subagent · 1 lane')
  })

  it('omits each empty segment without leaving a separator behind', () => {
    expect(sessionRail(session({ persona }), 0)?.label).toBe('Priya Shah · Test lead')
    expect(sessionRail(session({ persona }), 2)?.label).toBe('Priya Shah · Test lead · 2 lanes')
    expect(sessionRail(withAgents(2), 0)?.label).toBe('2 subagents')
    expect(sessionRail(session(), 4)?.label).toBe('4 lanes')
    expect(sessionRail(withAgents(2, { persona }), 0)?.label).toBe('Priya Shah · Test lead · 2 subagents')
  })

  it('keeps the persona name when the title is blank, and the other way round', () => {
    expect(sessionRail(session({ persona: { displayName: 'Priya Shah', title: '  ' } }), 0)?.label).toBe('Priya Shah')
    expect(sessionRail(session({ persona: { displayName: '', title: 'Test lead' } }), 0)?.label).toBe('Test lead')
  })

  it('shows no persona segments when personas are off', () => {
    expect(sessionRail(withAgents(2, { persona: null }), 1)?.label).toBe('2 subagents · 1 lane')
  })

  it('carries no counts in the description part for a persona-only rail', () => {
    expect(sessionRail(session({ persona }), 0)?.counts).toBeNull()
  })

  it('counts no subagents for a stopped Session', () => {
    expect(runningSubagentCount(withAgents(3, { status: 'stopped' }))).toBe(0)
    expect(sessionRail(withAgents(3, { status: 'stopped' }), 0)).toBeNull()
    expect(runningSubagentCount(withAgents(3))).toBe(3)
    expect(runningSubagentCount(session())).toBe(0)
  })
})

describe('BranchRailSlot', () => {
  const rail = { label: 'Priya Shah · 2 subagents', counts: '2 subagents' }
  const draw = (r: typeof rail | null, branch: string | null) => renderToStaticMarkup(createElement(BranchRailSlot, { rail: r, metaFg: 'meta', linePad: 'pl-6', children: branch }))

  it('draws nothing when there is neither a rail nor a branch', () => {
    expect(draw(null, null)).toBe('')
  })

  it('draws the branch alone, as before, when there is no rail', () => {
    const html = draw(null, 'feat/x')
    expect(html).toContain('truncate font-code')
    expect(html).toContain('feat/x')
    expect(html).not.toContain('session-rail')
  })

  it('draws the rail ahead of the branch on one truncating line, with the full rail as title', () => {
    const html = draw(rail, 'feat/x')
    expect(html).toContain('title="Priya Shah · 2 subagents"')
    expect(html).toContain('max-w-[70%]')
    expect(html.indexOf('Priya Shah')).toBeLessThan(html.indexOf('feat/x'))
    expect(html).toContain('aria-hidden')
  })

  it('gives the rail the whole line, with no trailing separator, when there is no branch', () => {
    const html = draw(rail, null)
    expect(html).not.toContain('max-w-[70%]')
    expect(html).not.toContain('aria-hidden')
  })
})

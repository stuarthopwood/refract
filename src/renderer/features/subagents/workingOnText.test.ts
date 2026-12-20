import { describe, expect, it } from 'vitest'
import { STARTING_TEXT, workingOnText } from './workingOnText'
import type { SubAgentItem } from './viewModel'

type Input = Pick<SubAgentItem, 'status' | 'liveDetail' | 'whatItDid' | 'subSteps'>
const agent = (overrides: Partial<Input> & Pick<Input, 'status'>): Input => overrides
const step = (label: string) => ({ label, status: 'done' as const })

describe('workingOnText', () => {
  describe('running', () => {
    it('shows the live step', () => {
      expect(workingOnText(agent({ status: 'running', liveDetail: 'Searching the repo' }))).toBe('Searching the repo')
    })

    it.each([undefined, '', '   '])('says it is starting while the live step is %j', (liveDetail) => {
      expect(workingOnText(agent({ status: 'running', liveDetail }))).toBe(STARTING_TEXT)
    })

    it('prefers the live step over an earlier outcome or step list', () => {
      expect(workingOnText(agent({ status: 'running', liveDetail: 'Live', whatItDid: 'Old outcome', subSteps: [step('Old step')] }))).toBe('Live')
    })
  })

  describe('finished', () => {
    it('shows the outcome, trimmed', () => {
      expect(workingOnText(agent({ status: 'finished', whatItDid: '  Fixed the login bug \n' }))).toBe('Fixed the login bug')
    })

    it.each([undefined, '', '  \n '])('has no line when the outcome is %j', (whatItDid) => {
      expect(workingOnText(agent({ status: 'finished', whatItDid, liveDetail: 'Stale live step', subSteps: [step('A step')] }))).toBeNull()
    })
  })

  describe('failed', () => {
    it('shows the last step, not the first, trimmed', () => {
      expect(workingOnText(agent({ status: 'failed', subSteps: [step('Reading a.ts'), step('  Running the tests ')] }))).toBe('Running the tests')
    })

    it('does not borrow the outcome or live step', () => {
      expect(workingOnText(agent({ status: 'failed', whatItDid: 'An outcome', liveDetail: 'A live step', subSteps: [step('Last step')] }))).toBe('Last step')
    })

    it.each([[undefined], [[]], [[step('  ')]]])('has no line without a usable step (%j)', (subSteps) => {
      expect(workingOnText(agent({ status: 'failed', whatItDid: 'An outcome', liveDetail: 'A live step', subSteps }))).toBeNull()
    })
  })

  it.each(['parked', 'cancelled', 'exited'] as const)('has nothing to say for a %s agent, whatever else it carries', (status) => {
    expect(workingOnText(agent({ status, liveDetail: 'A live step', whatItDid: 'An outcome', subSteps: [step('A step')] }))).toBeNull()
  })
})

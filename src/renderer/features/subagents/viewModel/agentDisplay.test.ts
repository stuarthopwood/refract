import { describe, expect, it } from 'vitest'
import { agentDisplay } from './agentDisplay'

const persona = { taskName: 'PriyaShah', displayName: 'Priya Shah', title: 'Test lead' }

describe('agentDisplay', () => {
  describe('given a persona', () => {
    it('shows its display name and title, and keeps the OMP name for the hover', () => {
      expect(agentDisplay({ persona, ompId: 'reviewer-1' }, 'reviewer-1')).toEqual({
        displayName: 'Priya Shah',
        title: 'Test lead',
        ompId: 'reviewer-1'
      })
    })
  })

  describe('given no persona but an OMP id', () => {
    it('shows the agent name with no title, and keeps the OMP id', () => {
      const display = agentDisplay({ persona: null, ompId: 'reviewer-1' }, 'Reviewer')
      expect(display).toEqual({ displayName: 'Reviewer', ompId: 'reviewer-1' })
      expect('title' in display).toBe(false)
    })
  })

  describe('given neither', () => {
    it('shows the agent name alone', () => {
      expect(agentDisplay({}, 'Reviewer')).toEqual({ displayName: 'Reviewer' })
    })
  })
})

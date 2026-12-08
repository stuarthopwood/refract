import { describe, expect, it } from 'vitest'
import { cleanTitle } from './cleanTitle'

describe('cleanTitle', () => {
  describe('given a synthesised stage title', () => {
    it('wins over the agent names', () => {
      expect(cleanTitle({ stageTitle: ' Audit the login flow ', names: ['A', 'B'] })).toBe('Audit the login flow')
    })

    it('is ignored when blank, so the names show', () => {
      expect(cleanTitle({ stageTitle: '   ', names: ['A', 'B'] })).toBe('A, B')
    })
  })

  describe('given no stage title', () => {
    it('joins the agent names with a comma, and shows one name alone', () => {
      expect(cleanTitle({ names: ['GateA', 'GateB'] })).toBe('GateA, GateB')
      expect(cleanTitle({ names: ['Solo'] })).toBe('Solo')
    })

    it('is null when there are no names', () => {
      expect(cleanTitle({ names: [] })).toBeNull()
    })

    it('skips blank or whitespace-only names, and is null when none are left', () => {
      // Mutation: join the names without filtering, so a blank one leaves a stray comma.
      expect(cleanTitle({ names: ['GateA', '', '  ', 'GateB'] })).toBe('GateA, GateB')
      expect(cleanTitle({ names: ['', '   '] })).toBeNull()
    })

    it('never shows a prefix the names share', () => {
      expect(cleanTitle({ names: ['Alpha', 'Alpine'] })).toBe('Alpha, Alpine')
    })
  })

  it('takes no shared context, so its first line (a path or Rules boilerplate) can never be the title', () => {
    // Mutation: read the context's first line again as a fallback.
    const input = { context: 'Repo C:\\Users\\me\\worktrees\\daring-plover\n## Rules (HARD)', names: ['A', 'B'] }
    expect(cleanTitle(input)).toBe('A, B')
  })
})

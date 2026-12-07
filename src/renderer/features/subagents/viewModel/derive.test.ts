import { describe, expect, it } from 'vitest'
import { deriveAgent, deriveScenario, type AgentInput } from './derive'

const input = (overrides: Partial<AgentInput> = {}): AgentInput => ({
  id: 'c1:0',
  toolCallId: 'c1',
  specIndex: 0,
  name: 'A',
  status: 'running',
  ...overrides
})

describe('deriveAgent', () => {
  describe('given a running agent with recent steps', () => {
    const agent = deriveAgent(
      input({
        recentSteps: [
          { tool: 'read', target: 'a.ts', endMs: 2 },
          { tool: 'edit', intent: 'Fix the bug', target: 'b.ts' }
        ]
      }),
      undefined
    )

    it('keeps each sub-step status from whether it has ended', () => {
      expect(agent.subSteps?.map((s) => s.status)).toEqual(['done', 'running'])
    })

    it('shows the newest step as live detail', () => {
      expect(agent.liveDetail).toBe('Fix the bug b.ts')
    })

    it('labels a step by its intent, falling back to the tool', () => {
      expect(agent.subSteps?.map((s) => s.label)).toEqual(['read a.ts', 'Fix the bug b.ts'])
    })
  })

  describe('given an agent that is no longer running', () => {
    const agent = deriveAgent(input({ status: 'finished', recentSteps: [{ tool: 'edit', target: 'b.ts' }] }), undefined)

    it('forces every sub-step done even when its step never recorded an end', () => {
      expect(agent.subSteps).toEqual([{ label: 'edit b.ts', status: 'done' }])
    })

    it('omits live detail', () => {
      expect(agent).not.toHaveProperty('liveDetail')
    })
  })

  it('carries an error step flag through', () => {
    const agent = deriveAgent(input({ recentSteps: [{ tool: 'bash', endMs: 2, isError: true }] }), undefined)
    expect(agent.subSteps?.[0]).toMatchObject({ label: 'bash', isError: true })
  })

  it('omits an empty filesTouched and keeps a populated one', () => {
    expect(deriveAgent(input({ filesTouched: [] }), undefined)).not.toHaveProperty('filesTouched')
    expect(deriveAgent(input({ filesTouched: ['a.ts'] }), undefined).filesTouched).toEqual(['a.ts'])
  })

  it('omits sub-steps when there are no recent steps', () => {
    expect(deriveAgent(input(), undefined)).not.toHaveProperty('subSteps')
  })

  it('prefers the card summary over the result and task summaries', () => {
    const agent = deriveAgent(input({ cardSummary: 'Card', resultSummary: 'Result', taskSummary: 'Task' }), undefined)
    expect(agent.whatItDid).toBe('Card')
  })

  it('falls back to the result summary without a card summary', () => {
    expect(deriveAgent(input({ resultSummary: 'Result', taskSummary: 'Task' }), undefined).whatItDid).toBe('Result')
  })

  it('prefers the result summary over the task summary for what it did', () => {
    expect(deriveAgent(input({ resultSummary: 'Done it', taskSummary: 'Was asked' }), undefined).whatItDid).toBe('Done it')
    expect(deriveAgent(input({ taskSummary: 'Was asked' }), undefined).whatItDid).toBe('Was asked')
  })
})

describe('deriveAgent shell step labels (FR-177)', () => {
  const raw = 'cd C:/Repos/x/worktrees/lane-1 && export GIT_TERMINAL_PROMPT=0 && pnpm ci:local'
  const agent = deriveAgent(input({ recentSteps: [{ tool: 'bash', target: raw, endMs: 2 }, { tool: 'bash', target: raw }] }), undefined)

  it('labels a shell step by its command, without the cd and export setup', () => {
    expect(agent.subSteps?.map((s) => s.label)).toEqual(['bash pnpm ci:local', 'bash pnpm ci:local'])
    expect(agent.liveDetail).toBe('bash pnpm ci:local')
  })

  it('keeps the raw command for the tooltip', () => {
    expect(agent.subSteps?.[0]?.rawLabel).toBe(`bash ${raw}`)
  })

  it('sets no raw label when nothing was stripped', () => {
    const plain = deriveAgent(input({ recentSteps: [{ tool: 'read', target: 'a.ts', endMs: 2 }] }), undefined)
    expect(plain.subSteps?.[0]).not.toHaveProperty('rawLabel')
  })
})

describe('deriveScenario Stage title (FR-833)', () => {
  const stage = (agents: AgentInput[]) => deriveScenario([{ id: 'stage:c1', stageKey: 'c1', agentRefs: [], agents }]).stages[0]!

  it('takes the title from the first agent that carries one and keeps the names otherwise', () => {
    expect(stage([input({ name: 'A' }), input({ name: 'B', specIndex: 1, stageTitle: 'Audit the login flow' })]).cleanTitle).toBe('Audit the login flow')
    expect(stage([input({ name: 'A' }), input({ name: 'B', specIndex: 1 })]).cleanTitle).toBe('A, B')
  })

  it('puts no raw label on the Stage while a step keeps its own', () => {
    const raw = 'cd C:/Repos/x/worktrees/lane-1 && pnpm ci:local'
    const derived = stage([input({ stageTitle: 'Run CI', recentSteps: [{ tool: 'bash', target: raw, endMs: 2 }] })])
    expect(derived).not.toHaveProperty('rawLabel')
    expect(derived.agents[0]!.subSteps?.[0]?.rawLabel).toBe(`bash ${raw}`)
  })
})

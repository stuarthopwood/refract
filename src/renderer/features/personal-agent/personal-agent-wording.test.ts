import { describe, expect, it } from 'vitest'
import {
  PERSONAL_AGENT_ROLE,
  composerMessageLabel,
  messageableSwitchLabel,
  notLinkedToProjectText,
  personalAgentProtectedReason,
  startingPersonalAgentAnnouncement
} from './personal-agent-wording'

describe('Personal Agent wording', () => {
  it.each(['My Agent', 'Skippy'])('Given the name %s, Then every sentence uses it', (name) => {
    expect(startingPersonalAgentAnnouncement(name)).toBe(`Starting ${name}`)
    expect(composerMessageLabel(name)).toBe(`Message ${name}`)
    expect(notLinkedToProjectText(name)).toBe(`${name} isn't linked to a Project, so there are no changes, files, or pull requests to show.`)
    expect(messageableSwitchLabel(name)).toBe(`Let other Sessions message ${name}`)
  })

  it('Given a Project Session, Then the composer prompt keeps saying "the agent"', () => {
    expect(composerMessageLabel(null)).toBe('Message the agent')
  })

  it('Then the role says what the pinned row is', () => {
    expect(PERSONAL_AGENT_ROLE).toBe('Personal Agent')
  })

  it('Then the refusal copy matches the contract, with the default and a custom name and each verb', () => {
    expect(personalAgentProtectedReason('My Agent')).toBe("My Agent (your Personal Agent) can't be archived or deleted.")
    expect(personalAgentProtectedReason('Skippy', 'stopped')).toBe("Skippy (your Personal Agent) can't be stopped.")
    expect(personalAgentProtectedReason('Skippy', 'paused')).toBe("Skippy (your Personal Agent) can't be paused.")
    expect(personalAgentProtectedReason('Skippy', 'changed with this tool')).toBe("Skippy (your Personal Agent) can't be changed with this tool.")
  })
})

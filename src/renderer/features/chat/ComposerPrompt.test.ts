// No jsdom: the component renders to static markup against a stubbed Session list, like the other store-backed renders.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sessions: [] as { id: string; kind: string; name: string }[] }))
vi.mock('@/state', () => ({ useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }) }))

import { ComposerPrompt, composerPromptText } from './ComposerPrompt'
import { SIDE_QUESTION_LABEL } from './composer-mode'

const render = (sessionId: string, over: { sideQuestion?: boolean; enterQueuedFollowUp?: boolean } = {}): string =>
  renderToStaticMarkup(createElement(ComposerPrompt, { sessionId, sideQuestion: false, enterQueuedFollowUp: false, ...over }))

describe('composerPromptText', () => {
  it('Given a Project Session, Then it says "the agent"', () => {
    expect(composerPromptText({ sideQuestion: false, enterQueuedFollowUp: false, personalAgentName: null })).toBe('Message the agent')
  })

  it('Given the Personal Agent, Then it names the agent', () => {
    expect(composerPromptText({ sideQuestion: false, enterQueuedFollowUp: false, personalAgentName: 'Skippy' })).toBe('Message Skippy')
  })

  it('Given a side question or a queued follow-up, Then the mode wins over the name', () => {
    expect(composerPromptText({ sideQuestion: true, enterQueuedFollowUp: true, personalAgentName: 'Skippy' })).toBe(SIDE_QUESTION_LABEL)
    expect(composerPromptText({ sideQuestion: false, enterQueuedFollowUp: true, personalAgentName: 'Skippy' })).toBe('Enter: send next queued')
  })
})

describe('ComposerPrompt', () => {
  it('Given the Personal Agent is renamed, Then its composer shows the new name and a Project composer does not', () => {
    mocks.sessions = [
      { id: 'p', kind: 'personal', name: 'My Agent' },
      { id: 'a', kind: 'project', name: 'Fix login' }
    ]
    expect(render('p')).toContain('Message My Agent')
    mocks.sessions = [
      { id: 'p', kind: 'personal', name: 'Skippy' },
      { id: 'a', kind: 'project', name: 'Fix login' }
    ]
    expect(render('p')).toContain('Message Skippy')
    expect(render('a')).toContain('Message the agent')
  })
})

// No jsdom: each placement is rendered to a string over mocked stores. Covers the Personal-only gate and the
// per-placement switch for the chat, composer and Session row placements (#2061, FR-236, FR-237).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantMessageOrb } from '../chat/AssistantMessageOrb'
import { ComposerOrb } from '../chat/ComposerOrb'
import { AgentOrb } from './AgentOrb'
import { orbPlacementEnabled, useAgentOrb, usePersonalAgentSession } from './useAgentOrb'

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; kind: string; status: string }[],
  settings: {} as Record<string, unknown>,
  items: [] as { id: string; kind: string }[]
}))

vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings }),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: { s1: { items: mocks.items } } })
}))

const PERSONAL = { id: 's1', kind: 'personal', status: 'working' }
const PROJECT = { id: 's1', kind: 'default', status: 'working' }

function setup(session: { id: string; kind: string; status: string }, settings: Record<string, unknown> = {}, items: { id: string; kind: string }[] = []) {
  mocks.sessions = [session]
  mocks.settings = settings
  mocks.items = items
}

function RowProbe({ session }: { session: { id: string; kind: string; status: 'working' | 'idle' } }) {
  const orb = useAgentOrb(session as never, 'row')
  return orb ? createElement(AgentOrb, { state: orb }) : null
}

describe('orb placements (#2061)', () => {
  beforeEach(() => setup(PERSONAL))

  it('reads_a_missing_setting_as_on', () => {
    expect(orbPlacementEnabled({}, 'chat')).toBe(true)
    expect(orbPlacementEnabled({ personalAgentOrbChat: false }, 'chat')).toBe(false)
  })

  it('shows_the_composer_orb_for_the_personal_agent_in_its_working_state', () => {
    expect(renderToStaticMarkup(createElement(ComposerOrb, { sessionId: 's1' }))).toContain('data-agent-orb="working"')
  })

  it('shows_the_composer_orb_as_thinking_when_the_latest_item_is_a_thinking_item', () => {
    setup(PERSONAL, {}, [{ id: 't', kind: 'thinking' }])
    expect(renderToStaticMarkup(createElement(ComposerOrb, { sessionId: 's1' }))).toContain('data-agent-orb="thinking"')
  })

  it('shows_nothing_in_the_composer_for_a_project_session_or_with_the_switch_off', () => {
    setup(PROJECT)
    expect(renderToStaticMarkup(createElement(ComposerOrb, { sessionId: 's1' }))).toBe('')
    setup(PERSONAL, { personalAgentOrbComposer: false })
    expect(renderToStaticMarkup(createElement(ComposerOrb, { sessionId: 's1' }))).toBe('')
  })

  it('puts_the_chat_orb_on_the_newest_assistant_reply_only', () => {
    setup(PERSONAL, {}, [
      { id: 'a1', kind: 'assistant-text' },
      { id: 'a2', kind: 'assistant-text' }
    ])
    expect(renderToStaticMarkup(createElement(AssistantMessageOrb, { itemId: 'a2', sessionId: 's1' }))).toContain('data-agent-orb')
    expect(renderToStaticMarkup(createElement(AssistantMessageOrb, { itemId: 'a1', sessionId: 's1' }))).toBe('')
  })

  it('shows_no_chat_orb_for_a_project_session_or_with_the_switch_off', () => {
    const items = [{ id: 'a1', kind: 'assistant-text' }]
    setup(PROJECT, {}, items)
    expect(renderToStaticMarkup(createElement(AssistantMessageOrb, { itemId: 'a1', sessionId: 's1' }))).toBe('')
    setup(PERSONAL, { personalAgentOrbChat: false }, items)
    expect(renderToStaticMarkup(createElement(AssistantMessageOrb, { itemId: 'a1', sessionId: 's1' }))).toBe('')
  })

  it('gates_the_row_orb_on_the_personal_kind_and_its_own_switch', () => {
    const personal = { ...PERSONAL, status: 'working' as const }
    expect(renderToStaticMarkup(createElement(RowProbe, { session: personal }))).toContain('data-agent-orb="working"')
    setup(PERSONAL, { personalAgentOrbRow: false })
    expect(renderToStaticMarkup(createElement(RowProbe, { session: personal }))).toBe('')
    setup(PROJECT)
    expect(renderToStaticMarkup(createElement(RowProbe, { session: { ...PROJECT, status: 'working' as const } }))).toBe('')
  })

  it('keeps_the_row_switch_independent_of_the_chat_and_composer_switches', () => {
    setup(PERSONAL, { personalAgentOrbChat: false, personalAgentOrbComposer: false })
    expect(renderToStaticMarkup(createElement(RowProbe, { session: { ...PERSONAL, status: 'working' as const } }))).toContain('data-agent-orb')
  })

  it('shows_the_error_state_when_an_idle_personal_agent_ends_on_a_turn_error', () => {
    setup({ ...PERSONAL, status: 'idle' }, {}, [{ id: 'e', kind: 'turn-error' }])
    expect(renderToStaticMarkup(createElement(RowProbe, { session: { ...PERSONAL, status: 'idle' as const } }))).toContain('data-agent-orb="error"')
  })

  it('finds_the_personal_agent_session_only_for_a_known_personal_id', () => {
    setup(PERSONAL)
    expect(usePersonalAgentSession('s1')).toEqual(PERSONAL)
    expect(usePersonalAgentSession(null)).toBeUndefined()
    expect(usePersonalAgentSession('missing')).toBeUndefined()
    setup(PROJECT)
    expect(usePersonalAgentSession('s1')).toBeUndefined()
  })

  it('shows_no_chat_orb_without_a_session_id', () => {
    setup(PERSONAL, {}, [{ id: 'a1', kind: 'assistant-text' }])
    expect(renderToStaticMarkup(createElement(AssistantMessageOrb, { itemId: 'a1', sessionId: null }))).toBe('')
  })

  it('keeps_the_chat_orb_on_the_newest_reply_when_a_non_assistant_item_follows_it', () => {
    setup(PERSONAL, {}, [
      { id: 'a1', kind: 'assistant-text' },
      { id: 'a2', kind: 'assistant-text' },
      { id: 'u1', kind: 'user-text' }
    ])
    expect(renderToStaticMarkup(createElement(AssistantMessageOrb, { itemId: 'a2', sessionId: 's1' }))).toContain('data-agent-orb')
    expect(renderToStaticMarkup(createElement(AssistantMessageOrb, { itemId: 'a1', sessionId: 's1' }))).toBe('')
  })
})

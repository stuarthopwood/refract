import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AgentOrb } from './AgentOrb'
import type { AgentOrbState } from './agentOrbState'

const STATES: AgentOrbState[] = ['idle', 'thinking', 'working', 'waiting', 'error']

// The component is a pure function of `state`, so its attributes are read off the returned element, not off markup text.
const props = (state: AgentOrbState) => (AgentOrb({ state }) as ReactElement<Record<string, unknown>>).props

const mark = (state: AgentOrbState) => renderToStaticMarkup(props(state).children as ReactElement)

describe('AgentOrb (#2061, FR-234, FR-238)', () => {
  it.each(STATES)('hides_the_%s_mark_from_assistive_tech', (state) => {
    expect(props(state)).toMatchObject({ 'aria-hidden': true, 'data-agent-orb': state, focusable: 'false' })
  })

  it('draws_every_state_with_a_different_shape_not_just_a_different_colour', () => {
    const shapes = STATES.map((state) => mark(state).replace(/class="[^"]*"/g, ''))
    expect(new Set(shapes).size).toBe(STATES.length)
  })

  it('marks_only_the_two_running_states_as_animated', () => {
    const animated = STATES.filter((state) => props(state)['data-animated'] === true)
    expect(animated).toEqual(['thinking', 'working'])
  })

  it('puts_the_motion_class_only_on_the_states_that_animate', () => {
    expect(mark('thinking')).toContain('agent-orb-spin')
    expect(mark('working')).toContain('agent-orb-pulse')
    for (const state of ['idle', 'waiting', 'error'] as const) {
      expect(mark(state)).not.toMatch(/agent-orb-(spin|pulse)/)
    }
  })

  it('falls_back_to_the_system_text_colour_in_forced_colors', () => {
    for (const state of STATES) expect(props(state).className).toContain('forced-colors:text-[CanvasText]')
  })
})

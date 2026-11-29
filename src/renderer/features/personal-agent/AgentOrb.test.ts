import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AgentOrb } from './AgentOrb'
import type { AgentOrbState } from './agentOrbState'

const STATES: AgentOrbState[] = ['idle', 'thinking', 'working', 'waiting', 'error']

const render = (state: AgentOrbState) => renderToStaticMarkup(createElement(AgentOrb, { state }))
const shape = (html: string) => html.replace(/<svg[^>]*>/, '').replace(/class="[^"]*"/g, '')

describe('AgentOrb (#2061, FR-234, FR-238)', () => {
  it.each(STATES)('hides_the_%s_mark_from_assistive_tech', (state) => {
    const html = render(state)
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain(`data-agent-orb="${state}"`)
    expect(html).toContain('focusable="false"')
  })

  it('draws_every_state_with_a_different_shape_not_just_a_different_colour', () => {
    const shapes = STATES.map((state) => shape(render(state)))
    expect(new Set(shapes).size).toBe(STATES.length)
  })

  it('marks_only_the_two_running_states_as_animated', () => {
    const animated = STATES.filter((state) => render(state).includes('data-animated="true"'))
    expect(animated).toEqual(['thinking', 'working'])
  })

  it('puts_the_motion_class_only_on_the_states_that_animate', () => {
    expect(render('thinking')).toContain('agent-orb-spin')
    expect(render('working')).toContain('agent-orb-pulse')
    for (const state of ['idle', 'waiting', 'error'] as const) {
      expect(render(state)).not.toMatch(/agent-orb-(spin|pulse)/)
    }
  })

  it('falls_back_to_the_system_text_colour_in_forced_colors', () => {
    for (const state of STATES) expect(render(state)).toContain('forced-colors:text-[CanvasText]')
  })
})

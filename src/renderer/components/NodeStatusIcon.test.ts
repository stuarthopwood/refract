import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NodeStatusIcon, nodeStateWord, type NodeState } from './NodeStatusIcon'

const STATES: NodeState[] = ['complete', 'blocked', 'awaiting_you', 'agent_working', 'in_progress', 'open']
const render = (state: NodeState, props: Record<string, unknown> = {}): string => renderToStaticMarkup(createElement(NodeStatusIcon, { state, ...props }))
const shapeOf = (html: string): string => html.match(/<svg[^>]*class="[^"]*lucide-([a-z-]+)/)?.[1] ?? ''

describe('NodeStatusIcon', () => {
  it('gives_every_state_its_own_shape', () => {
    const shapes = STATES.map((state) => shapeOf(render(state)))
    expect(shapes.every((shape) => shape !== '')).toBe(true)
    expect(new Set(shapes).size).toBe(STATES.length)
  })

  it('draws_a_complete_step_green_with_the_circle_check_the_list_tick_shares', () => {
    expect(render('complete')).toContain('text-severity-success')
    for (const state of STATES.filter((state) => state !== 'complete')) expect(render(state)).not.toContain('text-severity-success')
  })

  it('says_the_word_for_assistive_tech_and_hides_the_icon', () => {
    const html = render('awaiting_you')
    expect(html).toContain('<span class="sr-only">Waiting on you</span>')
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('leaves_out_the_word_when_the_caller_says_it', () => {
    expect(render('complete', { decorative: true })).not.toContain('sr-only')
  })

  it('lets_a_caller_dim_the_icon_with_its_own_colour', () => {
    const html = render('open', { className: 'text-border-strong' })
    expect(html).toContain('text-border-strong')
    expect(html).not.toContain('text-muted-foreground')
  })
})

describe('NodeStatusIcon muted', () => {
  it('keeps_the_shape_but_drops_the_state_colour', () => {
    const html = render('blocked', { muted: true })
    expect(shapeOf(html)).toBe(shapeOf(render('blocked')))
    expect(html).toContain('text-muted-foreground')
    expect(html).not.toContain('text-severity-warning')
  })
})

describe('nodeStateWord', () => {
  it('names_each_state_in_words_that_differ', () => {
    expect(STATES.map(nodeStateWord)).toEqual(['Complete', 'Blocked', 'Waiting on you', 'Agent working', 'In progress', 'Open'])
  })
})

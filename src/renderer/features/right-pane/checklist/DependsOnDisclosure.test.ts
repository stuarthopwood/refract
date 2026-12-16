// The repo has no jsdom, so the trigger renders to a string and the assertions read that markup.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ChecklistItem } from '../../../../shared/checklist'
import { DependenciesTrigger, dependsOnLabel } from './DependsOnDisclosure'
import { makeItem } from './checklist-fixtures'
import type { DrawerTrigger } from './row-drawers'

const closed: DrawerTrigger = { id: 'deps-a', expanded: false, controls: undefined, onOpen: () => {} }
const open: DrawerTrigger = { id: 'deps-a', expanded: true, controls: 'checklist-drawer-deps-a', onOpen: () => {} }

const trigger = (item: ChecklistItem, state: DrawerTrigger): string => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DependenciesTrigger, { item, trigger: state })))

describe('dependsOnLabel', () => {
  it('says_the_plain_action_at_zero_and_the_count_after', () => {
    expect(dependsOnLabel(0)).toBe('Depends on')
    expect(dependsOnLabel(1)).toBe('1 dep')
    expect(dependsOnLabel(4)).toBe('4 deps')
  })
})

describe('DependenciesTrigger', () => {
  it('an_item_with_no_dependencies_gets_the_icon_button_named_for_its_step', () => {
    const html = trigger(makeItem({ id: 'a', text: 'Write' }), closed)
    expect(html).toContain('aria-label="Depends on for Write"')
    expect(html).toContain('id="deps-a"')
  })

  it('an_item_with_dependencies_shows_the_count_and_a_name_that_says_who_it_waits_on', () => {
    const html = trigger(makeItem({ id: 'a', text: 'Write', dependsOn: ['i2', 'i3'], waitingOn: [] }), closed)
    expect(html).toContain('>2 deps<')
    expect(html).toContain('aria-label="2 deps for Write"')
  })

  it('a_waiting_item_shows_waiting_on_the_first_open_dependency_with_plus_n_for_the_rest', () => {
    const one = trigger(makeItem({ id: 'a', text: 'Write', dependsOn: ['i2'], waitingOn: ['i2'] }), closed)
    expect(one).toContain('>Waiting on #i2</button>')
    expect(one).toContain('aria-label="Waiting on #i2. 1 dep for Write"')
    const two = trigger(makeItem({ id: 'a', text: 'Write', dependsOn: ['i2', 'i3'], waitingOn: ['i2', 'i3'] }), closed)
    expect(two).toContain('>Waiting on #i2 +1</button>')
    expect(two).toContain('aria-label="Waiting on #i2 +1. 2 deps for Write; Waiting on #i2, #i3"')
    const many = trigger(makeItem({ id: 'a', text: 'Write', dependsOn: ['i2', 'i3', 'i4'], waitingOn: ['i2', 'i3', 'i4'] }), closed)
    expect(many).toContain('>Waiting on #i2 +2</button>')
    expect(many).toContain('aria-label="Waiting on #i2 +2. 3 deps for Write; Waiting on #i2, #i3, #i4"')
  })

  it('the_accessible_name_starts_with_the_exact_visible_text_for_one_and_several_waits', () => {
    // Mutation: lead the name with the count again, so a voice user saying the chip's words misses the control (WCAG 2.5.3).
    for (const waitingOn of [['i2'], ['i2', 'i3'], ['i2', 'i3', 'i4']]) {
      const html = trigger(makeItem({ id: 'a', text: 'Write', dependsOn: waitingOn, waitingOn }), closed)
      const visible = />(Waiting on [^<]*)<\/button>/.exec(html)?.[1]
      const name = /aria-label="([^"]*)"/.exec(html)?.[1]
      expect(visible).toBeDefined()
      expect(name?.startsWith(visible ?? 'missing')).toBe(true)
    }
  })

  it('every_dependencies_trigger_uses_the_muted_ghost_variant', () => {
    expect(trigger(makeItem({ id: 'a', dependsOn: ['i2'], waitingOn: ['i2'] }), closed)).toContain('data-variant="ghost-muted"')
    expect(trigger(makeItem({ id: 'a' }), closed)).toContain('data-variant="ghost-muted"')
  })

  it('an_item_that_waits_on_nothing_keeps_the_plain_count_name', () => {
    const html = trigger(makeItem({ id: 'a', text: 'Write', dependsOn: ['i2'], waitingOn: [] }), closed)
    expect(html).toContain('aria-label="1 dep for Write"')
  })

  it('expanded_and_controls_follow_the_drawer_state_the_trigger_was_given', () => {
    for (const item of [makeItem({ id: 'a' }), makeItem({ id: 'a', dependsOn: ['i2'] })]) {
      const shut = trigger(item, closed)
      expect(shut).toContain('aria-expanded="false"')
      expect(shut).not.toContain('aria-controls')
      const shown = trigger(item, open)
      expect(shown).toContain('aria-expanded="true"')
      expect(shown).toContain('aria-controls="checklist-drawer-deps-a"')
    }
  })
})

// No jsdom: the row is rendered to a string and its switch attributes are asserted.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SettingSwitchRow, switchNoteId } from './SettingSwitchRow'

function render(props: Partial<Parameters<typeof SettingSwitchRow>[0]> = {}): string {
  return renderToStaticMarkup(createElement(SettingSwitchRow, { id: 'row', label: 'Row', description: 'About the row', checked: true, onCheckedChange: vi.fn(), ...props }))
}

describe('SettingSwitchRow', () => {
  it('leaves_the_switch_enabled_by_default_and_describes_it_by_the_description', () => {
    const html = render()
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('aria-describedby="row-description"')
  })

  it('disables_the_switch_when_the_disabled_prop_is_set', () => {
    expect(render({ disabled: true })).toContain('disabled=""')
  })

  it('shows_the_note_undimmed_and_adds_its_id_to_the_describing_ids', () => {
    const html = render({ disabled: true, note: 'Tracked in this repository' })
    expect(html).toContain('Tracked in this repository</span>')
    expect(html).toContain('aria-describedby="row-description row-note"')
    // The description dims with the disabled row; the note sits outside the dimmed wrapper.
    const classOf = (id: string): string[] => (html.match(new RegExp(`id="${id}" class="([^"]*)"`))?.[1] ?? '').split(' ')
    expect(classOf('row-description')).toContain('opacity-50')
    expect(html).toContain(`id="${switchNoteId('row')}"`)
    expect(classOf(switchNoteId('row'))).not.toContain('opacity-50')
  })

  it('describes_the_switch_by_another_rows_note_when_given_its_id', () => {
    expect(render({ disabled: true, describedBy: 'other-note' })).toContain('aria-describedby="row-description other-note"')
  })
})

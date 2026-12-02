// The repo has no jsdom, so rows render to a string (see `AdvancedRow.test.ts`).
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { OmpSettingInfo, OmpSettingRow } from '../../../../shared/ompSettings'
import { markupText } from '../markupText'
import { CuratedSettingRow, projectOverrideNote } from './CuratedSettingRow'

const noop = vi.fn(async () => true)
const TOGGLE: OmpSettingInfo = { key: 'task.eager', label: 'Eager tasks', group: 'Tasks', kind: 'toggle', description: 'Delegates early.' }
const ROW: OmpSettingRow = { value: true, default: false, guarded: false }

function render(props: { info?: OmpSettingInfo; row?: OmpSettingRow; projectOverride?: string | null; adornment?: ReactNode }): string {
  return renderToStaticMarkup(createElement(CuratedSettingRow, { info: props.info ?? TOGGLE, row: props.row, projectOverride: props.projectOverride, adornment: props.adornment, onChange: noop, onReset: async () => {} }))
}

describe('CuratedSettingRow', () => {
  it('renders nothing for a key the installed agent does not list', () => {
    expect(render({ row: undefined })).toBe('')
  })

  it('says a change applies to new Sessions unless the entry is recorded as live', () => {
    expect(markupText(render({ row: ROW }))).toContain('Applies to new Sessions')
    expect(markupText(render({ info: { ...TOGGLE, appliesNow: true }, row: ROW }))).not.toContain('Applies to new Sessions')
  })

  it('names the Project override as On or Off for a toggle and wires it into the description', () => {
    const html = render({ row: ROW, projectOverride: 'false' })
    expect(markupText(html)).toContain('This Project sets it to Off')
    expect(html).toMatch(/aria-describedby="[^"]*agent-task\.eager-status-project/)
  })

  it('shows an enum override by its option label and a non-scalar override honestly', () => {
    const info: OmpSettingInfo = { ...TOGGLE, kind: 'enum', options: [{ value: 'a', label: 'Alpha' }] }
    expect(projectOverrideNote(info, 'a')).toContain('sets it to Alpha')
    expect(projectOverrideNote(info, null)).toContain('a value Refract cannot show here')
  })

  it('tags a guarded row and leaves an unguarded one untagged', () => {
    expect(markupText(render({ row: { ...ROW, guarded: true } }))).toContain('Guarded')
    expect(markupText(render({ row: ROW }))).not.toContain('Guarded')
  })

  it('shows the default only when the value differs and renders the adornment', () => {
    const differing = markupText(render({ row: ROW, adornment: createElement('span', null, 'ADORN') }))
    expect(differing).toContain('Default: Off.')
    expect(differing).toContain('ADORN')
    expect(markupText(render({ row: { ...ROW, value: false } }))).not.toContain('Default:')
  })
})

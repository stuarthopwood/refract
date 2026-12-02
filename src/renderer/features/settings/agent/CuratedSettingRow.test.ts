// The repo has no jsdom, so rows render to a string (see `AdvancedRow.test.ts`).
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { OmpSettingInfo, OmpSettingRow } from '../../../../shared/ompSettings'
import type { KeySave } from '@/state/token-guard-store'
import { markupText } from '../markupText'
import { CuratedSettingRow, describeSettingValue, projectOverrideNote } from './CuratedSettingRow'

const noop = vi.fn(async () => true)
const TOGGLE: OmpSettingInfo = { key: 'task.eager', label: 'Eager tasks', group: 'Tasks', kind: 'toggle', description: 'Delegates early.' }
const COUNT: OmpSettingInfo = { key: 'task.max', label: 'Task limit', group: 'Tasks', kind: 'count', description: 'How many.', unit: 'tasks' }
const ROW: OmpSettingRow = { value: true, default: false, guarded: false }

function render(props: { info?: OmpSettingInfo; row?: OmpSettingRow; projectOverride?: string | null; save?: KeySave; adornment?: ReactNode }): string {
  return renderToStaticMarkup(createElement(CuratedSettingRow, { info: props.info ?? TOGGLE, row: props.row, projectOverride: props.projectOverride, save: props.save, adornment: props.adornment, onChange: noop, onReset: async () => {} }))
}

// Utility classes such as `disabled:opacity-50` also contain "disabled", so match the attribute itself.
const DISABLED = ' disabled=""'

/** The opening tag of the first element whose tag matches `pattern`. */
function tag(html: string, pattern: RegExp): string {
  const found = html.match(pattern)?.[0]
  if (found === undefined) throw new Error(`no element matching ${String(pattern)} in ${html}`)
  return found
}

const resetButton = (html: string): string => tag(html, /<button[^>]*data-reset[^>]*>/)
const switchTag = (html: string): string => tag(html, /<button[^>]*role="switch"[^>]*>/)
const editableControls = (html: string): number => (html.match(/<input|role="switch"|role="radio"|<select|<textarea/g) ?? []).length

describe('CuratedSettingRow', () => {
  it('renders nothing for a key the installed agent does not list', () => {
    expect(render({ row: undefined })).toBe('')
  })

  it('says a change applies to new Sessions unless the entry is recorded as live', () => {
    expect(markupText(render({ row: ROW }))).toContain('Applies to new Sessions')
    expect(markupText(render({ info: { ...TOGGLE, appliesNow: true }, row: ROW }))).not.toContain('Applies to new Sessions')
  })

  it('leaves the status note out of the description for a live row and keeps it for the rest', () => {
    expect(switchTag(render({ row: ROW }))).toMatch(/aria-describedby="[^"]*agent-task\.eager-status/)
    const live = switchTag(render({ info: { ...TOGGLE, appliesNow: true }, row: ROW }))
    expect(live).toContain('aria-describedby="agent-task.eager-description"')
    expect(live).not.toContain('-status')
  })

  it('names the Project override as On or Off for a toggle and wires it into the description', () => {
    const html = render({ row: ROW, projectOverride: 'false' })
    expect(markupText(html)).toContain('This Project sets it to Off')
    expect(html).toMatch(/aria-describedby="[^"]*agent-task\.eager-status-project/)
  })

  it('adds no editable control for a Project override, which Refract never edits', () => {
    expect(editableControls(render({ row: ROW, projectOverride: 'false' }))).toBe(editableControls(render({ row: ROW })))
  })

  it('shows an enum override by its option label and a non-scalar override honestly', () => {
    const info: OmpSettingInfo = { ...TOGGLE, kind: 'enum', options: [{ value: 'a', label: 'Alpha' }] }
    expect(projectOverrideNote(info, 'a')).toContain('sets it to Alpha')
    expect(projectOverrideNote(info, null)).toContain('a value Refract cannot show here')
  })

  it('tags a guarded row with a spoken hint and leaves an unguarded one untagged', () => {
    const guarded = markupText(render({ row: { ...ROW, guarded: true } }))
    expect(guarded).toContain('Guarded')
    expect(guarded).toContain('set through a safety check')
    expect(markupText(render({ row: ROW }))).not.toContain('Guarded')
  })

  it('shows the default only when the value differs and renders the adornment', () => {
    const differing = markupText(render({ row: ROW, adornment: createElement('span', null, 'ADORN') }))
    expect(differing).toContain('Default: Off.')
    expect(differing).toContain('ADORN')
    expect(markupText(render({ row: { ...ROW, value: false } }))).not.toContain('Default:')
  })

  it('shows the pending value while saving and disables the control and Reset', () => {
    const html = render({ row: ROW, save: { state: 'saving', pendingValue: false } })
    expect(switchTag(html)).toContain('aria-checked="false"')
    expect(switchTag(html)).toContain(DISABLED)
    expect(markupText(html)).toContain('Saving…')
    expect(resetButton(render({ row: { ...ROW, value: false }, save: { state: 'saving', pendingValue: true } }))).toContain(DISABLED)
  })

  it('shows the error text a failed write left on the key', () => {
    const text = markupText(render({ row: ROW, save: { state: 'error', error: 'Could not save omp config.' } }))
    expect(text).toContain('Could not save this setting. Try again.')
    expect(text).not.toMatch(/omp/i)
    expect(text).not.toContain('Could not save:')
  })

  it('disables Reset at the default and enables it when the value differs', () => {
    expect(resetButton(render({ row: { ...ROW, value: false } }))).toContain(DISABLED)
    expect(resetButton(render({ row: ROW }))).not.toContain(DISABLED)
  })

  it('edits a numeric count in an input', () => {
    expect(render({ info: COUNT, row: { value: 4, default: 4, guarded: false } })).toContain('<input')
  })

  it('shows a count that is not a number as text with no control, so a commit cannot write a made-up value', () => {
    const html = render({ info: COUNT, row: { value: 'lots', default: 4, guarded: false } })
    expect(markupText(html)).toContain('lots')
    expect(markupText(html)).not.toMatch(/(^|\D)0(\D|$)/)
    expect(html).not.toContain('<input')
  })
})

describe('describeSettingValue', () => {
  const ENUM: OmpSettingInfo = { ...TOGGLE, kind: 'enum', options: [{ value: 'a', label: 'Alpha' }] }
  const TEXT: OmpSettingInfo = { ...TOGGLE, kind: 'text' }
  it.each([
    ['a count with its unit', COUNT, 4, '4 tasks'],
    ['a count without a unit', { ...COUNT, unit: undefined }, 4, '4'],
    ['an empty text', TEXT, '', 'empty'],
    ['a text', TEXT, 'hello', 'hello'],
    ['the string true as On', TOGGLE, 'true', 'On'],
    ['the boolean false as Off', TOGGLE, false, 'Off'],
    ['an enum by its option label', ENUM, 'a', 'Alpha'],
    ['an enum value with no option as itself', ENUM, 'zzz', 'zzz']
  ])('speaks %s', (_name, info, value, expected) => {
    expect(describeSettingValue(info, value)).toBe(expected)
  })
})

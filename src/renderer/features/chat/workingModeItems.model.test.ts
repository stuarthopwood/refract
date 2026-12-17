import { describe, expect, it } from 'vitest'
import { WORKING_MODES } from '../../../shared/workingMode'
import { MODE_ITEMS, modeItemsFor, modeTriggerLabel } from './workingModeItems.model'

describe('Director in the working-mode picker (FR-680, FR-698)', () => {
  it('lists every working mode once, with Director last', () => {
    expect(MODE_ITEMS.map((item) => item.value)).toEqual([...WORKING_MODES])
    expect(MODE_ITEMS.at(-1)?.value).toBe('director')
  })

  it('gives Director its own icon, label and hint', () => {
    const director = MODE_ITEMS.find((item) => item.value === 'director')
    expect(director?.label).toBe('Director mode')
    expect(director?.hint).toBe('Delegates to Staff; cannot edit files or run commands.')
    const others = MODE_ITEMS.filter((item) => item.value !== 'director').map((item) => item.icon)
    expect(others).not.toContain(director?.icon)
  })

  it('Given Strict is on, When the mode is Director, Then the pill says Strict in words', () => {
    expect(modeTriggerLabel('director', true)).toBe('Director mode · Strict')
  })

  it('Given Strict is off, Then the pill keeps the item label', () => {
    expect(modeTriggerLabel('director', false)).toBeUndefined()
  })

  it('Given Strict is on, When the mode is not Director, Then the pill is untouched', () => {
    for (const mode of WORKING_MODES.filter((candidate) => candidate !== 'director')) {
      expect(modeTriggerLabel(mode, true)).toBeUndefined()
    }
  })

  it('Given a Manager, Then the picker offers every mode except Director (FR-707)', () => {
    const values = modeItemsFor({ manager: true }).map((item) => item.value)
    expect(values).toEqual(WORKING_MODES.filter((mode) => mode !== 'director'))
  })

  it('Given a Session that is not a Manager, Then the picker still offers Director', () => {
    expect(modeItemsFor({ manager: false })).toBe(MODE_ITEMS)
    expect(modeItemsFor(undefined)).toBe(MODE_ITEMS)
  })
})

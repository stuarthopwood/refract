import { describe, expect, it } from 'vitest'
import { changedRows } from './changedRows'

describe('changedRows for Auto-prewalk', () => {
  it('lists a stored choice that differs from the default, so Optimise token usage can restore it', () => {
    expect(changedRows({ 'prewalk.auto': 'off' }, { 'prewalk.auto': 'on' }, null)).toEqual([
      { key: 'prewalk.auto', label: 'Auto-prewalk', from: 'Off', to: 'On' }
    ])
  })

  it('lists nothing for the default, or for a value that was never written', () => {
    expect(changedRows({ 'prewalk.auto': 'on' }, { 'prewalk.auto': 'on' }, null)).toEqual([])
    expect(changedRows({}, { 'prewalk.auto': 'on' }, null)).toEqual([])
  })

  it('names a stored escalate', () => {
    expect(changedRows({ 'prewalk.auto': 'escalate' }, { 'prewalk.auto': 'on' }, null)).toEqual([
      { key: 'prewalk.auto', label: 'Auto-prewalk', from: 'Escalate', to: 'On' }
    ])
  })
})

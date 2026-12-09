import { describe, expect, it } from 'vitest'
import { nameReserveClass } from './sessionRowReserve'

describe('nameReserveClass', () => {
  it.each([
    [{ history: false, resume: false, agents: false }, 'pr-7 [@media(hover:none)]:pr-14'],
    [{ history: true, resume: false, agents: false }, 'pr-14 [@media(hover:none)]:pr-21'],
    [{ history: false, resume: true, agents: false }, 'pr-14 [@media(hover:none)]:pr-21'],
    [{ history: true, resume: true, agents: false }, 'pr-21 [@media(hover:none)]:pr-28'],
    [{ history: false, resume: false, agents: true }, 'pr-17 [@media(hover:none)]:pr-17'],
    [{ history: true, resume: false, agents: true }, 'pr-24 [@media(hover:none)]:pr-24'],
    [{ history: true, resume: true, agents: true }, 'pr-31 [@media(hover:none)]:pr-31']
  ])('Given %j, When the reserve is read, Then the name keeps clear of exactly those buttons (%s)', (parts, expected) => {
    expect(nameReserveClass(parts)).toBe(expected)
  })

  it('Given a row with the History button, When compared with one without, Then it reserves one more button of width', () => {
    expect(nameReserveClass({ history: true, resume: false, agents: false })).not.toBe(
      nameReserveClass({ history: false, resume: false, agents: false })
    )
  })
})

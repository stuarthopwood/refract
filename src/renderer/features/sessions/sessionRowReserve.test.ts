import { describe, expect, it } from 'vitest'
import { nameReserveClass, reservePx } from './sessionRowReserve'

const COMBINATIONS = [false, true].flatMap((history) =>
  [false, true].flatMap((resume) => [false, true].map((agents) => ({ history, resume, agents })))
)
// The widest the trailing cluster gets: time/menu (24) + each present button + the 4px breathing gap.
const exactCluster = (p: { history: boolean; resume: boolean; agents: boolean }, touch: boolean): number =>
  (touch && !p.agents ? 52 : 24) + (p.history ? 28 : 0) + (p.resume ? 28 : 0) + (p.agents ? 40 : 0) + 4

describe('nameReserveClass', () => {
  it.each([
    [{ history: false, resume: false, agents: false }, 'pr-8 [@media(hover:none)]:pr-14'],
    [{ history: true, resume: false, agents: false }, 'pr-14 [@media(hover:none)]:pr-22'],
    [{ history: false, resume: true, agents: false }, 'pr-14 [@media(hover:none)]:pr-22'],
    [{ history: true, resume: true, agents: false }, 'pr-22 [@media(hover:none)]:pr-28'],
    [{ history: false, resume: false, agents: true }, 'pr-18 [@media(hover:none)]:pr-18'],
    [{ history: true, resume: false, agents: true }, 'pr-24 [@media(hover:none)]:pr-24'],
    [{ history: true, resume: true, agents: true }, 'pr-32 [@media(hover:none)]:pr-32']
  ])('Given %j, When the reserve is read, Then the name keeps clear of exactly those buttons (%s)', (parts, expected) => {
    expect(nameReserveClass(parts)).toBe(expected)
  })

  it('Given a row with the History button, When compared with one without, Then it reserves one more button of width', () => {
    expect(nameReserveClass({ history: true, resume: false, agents: false })).not.toBe(
      nameReserveClass({ history: false, resume: false, agents: false })
    )
  })

  it.each(COMBINATIONS)(
    'Given %j, When the reserve is rounded to the grid, Then it never undercuts the cluster and stays on the 8px grid',
    (parts) => {
      for (const touch of [false, true]) {
        const px = reservePx(parts, touch)
        expect(px).toBeGreaterThanOrEqual(exactCluster(parts, touch))
        expect(px - exactCluster(parts, touch)).toBeLessThan(8)
        expect(px % 8).toBe(0)
      }
    }
  )

  it.each(COMBINATIONS)('Given %j, When the classes are read, Then both breakpoints resolve to a class', (parts) => {
    expect(nameReserveClass(parts)).not.toContain('undefined')
  })
})

import { describe, expect, it } from 'vitest'
import { orderBanners, splitBanners, type ComposerBanner } from './composerBanners'

const banner = (id: string, severity: ComposerBanner['severity']): ComposerBanner => ({ id, severity, title: id })
const ids = (entries: ComposerBanner[]) => entries.map((entry) => entry.id)

describe('orderBanners', () => {
  it('puts error before warning before paused before info', () => {
    const ordered = orderBanners([banner('i', 'info'), banner('p', 'paused'), banner('w', 'warning'), banner('e', 'error')])
    expect(ids(ordered)).toEqual(['e', 'w', 'p', 'i'])
  })

  it('keeps the given order for entries of the same severity', () => {
    const ordered = orderBanners([banner('retry', 'warning'), banner('stopped', 'warning'), banner('failed', 'error'), banner('other', 'warning')])
    expect(ids(ordered)).toEqual(['failed', 'retry', 'stopped', 'other'])
  })

  it('does not mutate the input', () => {
    const input = [banner('i', 'info'), banner('e', 'error')]
    orderBanners(input)
    expect(ids(input)).toEqual(['i', 'e'])
  })
})

describe('splitBanners', () => {
  const three = [banner('i', 'info'), banner('w', 'warning'), banner('e', 'error')]

  it('shows nothing and hides nothing for no entries', () => {
    expect(splitBanners([], false)).toEqual({ shown: [], more: 0 })
  })

  it('has no hidden count for one entry, expanded or not', () => {
    expect(splitBanners([banner('w', 'warning')], false).more).toBe(0)
    expect(splitBanners([banner('w', 'warning')], true).more).toBe(0)
  })

  it('shows only the most severe entry while collapsed, with the rest counted', () => {
    const { shown, more } = splitBanners(three, false)
    expect(ids(shown)).toEqual(['e'])
    expect(more).toBe(2)
  })

  it('shows every entry in severity order when expanded', () => {
    const { shown, more } = splitBanners(three, true)
    expect(ids(shown)).toEqual(['e', 'w', 'i'])
    expect(more).toBe(2)
  })
})

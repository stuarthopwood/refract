import { describe, expect, it } from 'vitest'
import { collectBanners, demotedBanners, focusHandoffTarget, isSlotOpen, moreToggleName, orderBanners, paneBannerProps, scrollDeltaToReveal, splitBanners, type ComposerBanner } from './composerBanners'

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

describe('collectBanners', () => {
  it('orders retry, cost cap, stopped, pause, then the long conversation entries', () => {
    const collected = collectBanners({
      retry: banner('retry', 'warning'),
      costCap: banner('cost-cap', 'warning'),
      stopped: banner('stopped', 'warning'),
      pause: banner('pause', 'paused'),
      longConversation: [banner('failed', 'error'), banner('long', 'info')]
    })
    expect(ids(collected)).toEqual(['retry', 'cost-cap', 'stopped', 'pause', 'failed', 'long'])
  })

  it('drops the absent hooks', () => {
    expect(ids(collectBanners({ retry: null, costCap: null, stopped: banner('stopped', 'warning'), pause: null, longConversation: [] }))).toEqual(['stopped'])
    expect(collectBanners({ retry: null, costCap: null, stopped: null, pause: null, longConversation: [] })).toEqual([])
  })
})

describe('isSlotOpen', () => {
  it('is open only while expanded and something sits behind the toggle', () => {
    expect(isSlotOpen(true, 2)).toBe(true)
    expect(isSlotOpen(false, 2)).toBe(false)
    expect(isSlotOpen(true, 0)).toBe(false)
  })
})

describe('moreToggleName', () => {
  it('uses the singular for one notice and the plural otherwise', () => {
    expect(moreToggleName(1)).toBe('+1 more notice')
    expect(moreToggleName(2)).toBe('+2 more notices')
  })
})

describe('focusHandoffTarget', () => {
  it('prefers the toggle, then the first banner button, then the Session pane', () => {
    expect(focusHandoffTarget({ toggle: true, bannerButton: true })).toBe('toggle')
    expect(focusHandoffTarget({ toggle: true, bannerButton: false })).toBe('toggle')
    expect(focusHandoffTarget({ toggle: false, bannerButton: true })).toBe('banner-button')
    expect(focusHandoffTarget({ toggle: false, bannerButton: false })).toBe('pane')
  })
})

describe('scrollDeltaToReveal', () => {
  const container = { top: 100, bottom: 200 }

  it('is zero for an element already inside the container', () => {
    expect(scrollDeltaToReveal(container, { top: 120, bottom: 180 })).toBe(0)
  })

  it('scrolls up by the amount an element sticks out above', () => {
    expect(scrollDeltaToReveal(container, { top: 80, bottom: 130 })).toBe(-20)
  })

  it('scrolls down by the amount an element sticks out below', () => {
    expect(scrollDeltaToReveal(container, { top: 150, bottom: 230 })).toBe(30)
  })

  it('keeps the top of an element taller than the container in view', () => {
    expect(scrollDeltaToReveal(container, { top: 120, bottom: 400 })).toBe(20)
  })
})

describe('demotedBanners', () => {
  const a = banner('a', 'warning')
  const b = banner('b', 'error')

  it('lists a live banner that was shown and is now hidden', () => {
    expect(ids(demotedBanners([a], [a, b], [b]))).toEqual(['a'])
  })

  it('ignores a banner that ended, one that was never shown, and one still shown', () => {
    expect(demotedBanners([a], [b], [b])).toEqual([])
    expect(demotedBanners([], [a, b], [b])).toEqual([])
    expect(demotedBanners([a], [a], [a])).toEqual([])
  })
})

describe('paneBannerProps', () => {
  it('frames the banner and forwards role, label, slot, test id and focus handlers', () => {
    const onFocus = () => {}
    const onBlur = () => {}
    const props = paneBannerProps({ ...banner('r', 'warning'), role: 'region', label: 'Retrying', slot: 'retry-banner', testId: 'retry-line', onFocus, onBlur })
    expect(props).toMatchObject({
      framed: true,
      severity: 'warning',
      role: 'region',
      'aria-label': 'Retrying',
      'data-slot': 'retry-banner',
      'data-testid': 'retry-line'
    })
    expect(props.onFocus).toBe(onFocus)
    expect(props.onBlur).toBe(onBlur)
  })

  it('falls back to the pane-banner slot', () => {
    expect(paneBannerProps(banner('x', 'info'))['data-slot']).toBe('pane-banner')
  })
})

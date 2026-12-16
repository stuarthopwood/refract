import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { liveEndedNotice } from './liveEndedNotice'

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} })
}))

import { NoticeRow } from './NoticeRow'

describe('liveEndedNotice', () => {
  it('Given an idle close, Then it is an info notice starting "Live conversation ended:"', () => {
    const item = liveEndedNotice({ sessionId: 's1', kind: 'idle-timeout', message: 'Stopped after silence.' }, 5)
    expect(item).toMatchObject({ kind: 'notice', level: 'info', text: 'Live conversation ended: Stopped after silence.' })
  })

  it('Given a limit, Then it is a warning notice', () => {
    expect(liveEndedNotice({ sessionId: 's1', kind: 'limit', message: 'Time limit reached.' }, 5).level).toBe('warning')
  })

  it('Given two ended events, Then each gets its own id and a repeated event keeps the same id', () => {
    const notice = { sessionId: 's1', kind: 'limit', message: 'x' } as const
    expect(liveEndedNotice(notice, 1).id).not.toBe(liveEndedNotice(notice, 2).id)
    expect(liveEndedNotice(notice, 1).id).toBe(liveEndedNotice(notice, 1).id)
  })

  it('Given the notice rendered, Then it carries the severity label and no button', () => {
    const item = liveEndedNotice({ sessionId: 's1', kind: 'limit', message: 'Time limit reached.' }, 5)
    const html = renderToStaticMarkup(createElement(NoticeRow, { level: item.level, text: item.text }))
    expect(html).toContain('Warning:')
    expect(html).toContain('Live conversation ended: Time limit reached.')
    expect(html).not.toContain('<button')
  })
})

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { liveEndedNotice, liveNoticeItem } from './liveEndedNotice'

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

  it('Given the ended row in the transcript, Then it is a quiet live region so only the composer announces', () => {
    const item = liveEndedNotice({ sessionId: 's1', kind: 'idle-timeout', message: 'Stopped after silence.' }, 5)
    const html = renderToStaticMarkup(createElement(NoticeRow, { level: item.level, text: item.text, itemId: item.id }))
    expect(html).toContain('aria-live="off"')
  })

  it('Given a dropped-audio row, Then it is left as a normal row', () => {
    const item = liveNoticeItem({ sessionId: 's1', kind: 'playback-dropped', message: '' }, 7)
    const html = renderToStaticMarkup(createElement(NoticeRow, { level: item.level, text: item.text, itemId: item.id }))
    expect(html).not.toContain('aria-live')
  })
})

describe('liveNoticeItem', () => {
  it('Given dropped audio, Then it is a fixed warning that does not claim the conversation ended', () => {
    const item = liveNoticeItem({ sessionId: 's1', kind: 'playback-dropped', message: 'ignored' }, 7)
    expect(item).toEqual({ kind: 'notice', id: 'live-dropped:s1:7', level: 'warning', text: 'Some Live audio was dropped.' })
  })

  it('Given a close, Then it is the ended notice', () => {
    const notice = { sessionId: 's1', kind: 'idle-timeout', message: 'Stopped after silence.' } as const
    expect(liveNoticeItem(notice, 7)).toEqual(liveEndedNotice(notice, 7))
  })
})

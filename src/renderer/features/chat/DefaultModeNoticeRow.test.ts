// The repo has no jsdom, so the click handler is read off the rendered element rather than dispatched.
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useViewStore } from '@/state/view-store'

// The real `@/state` wires stores to `window` at import time, which this node-environment suite lacks.
vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} })
}))
import { DefaultModeNoticeRow } from './DefaultModeNoticeRow'
import { isConversationStarted } from './isConversationStarted'

const TEXT = 'New Sessions start in Director mode. Change it in Settings > Sessions.'

function linkOf(): React.ReactElement<{ onClick: () => void }> {
  const row = DefaultModeNoticeRow({ icon: null, text: TEXT, toneClass: '' }) as React.ReactElement<{ summary: React.ReactElement<{ children: React.ReactNode[] }> }>
  const link = row.props.summary.props.children.find((child) => React.isValidElement(child))
  return link as React.ReactElement<{ onClick: () => void }>
}

describe('DefaultModeNoticeRow', () => {
  beforeEach(() => {
    useViewStore.setState({ view: 'chat', settingsSection: 'appearance' })
  })

  it('opens Settings > Sessions, where the Default mode picker lives', () => {
    linkOf().props.onClick()
    expect(useViewStore.getState().view).toBe('settings')
    expect(useViewStore.getState().settingsSection).toBe('sessions')
  })

  it('shows the notice text with a named link button', () => {
    const html = renderToStaticMarkup(React.createElement(DefaultModeNoticeRow, { icon: null, text: TEXT, toneClass: 'text-notice-info-fg' }))
    expect(html).toContain(TEXT.replace('>', '&gt;'))
    expect(html).toMatch(/<button[^>]*>Open Default mode<\/button>/)
  })
})

describe('the Director default notice and the empty chat state', () => {
  it('counts a startup notice with the default-mode source as conversation output so it is not hidden', () => {
    expect(isConversationStarted([{ kind: 'notice', id: 'startup-notice:0', level: 'info', text: TEXT, source: 'default-mode' }])).toBe(true)
  })
})

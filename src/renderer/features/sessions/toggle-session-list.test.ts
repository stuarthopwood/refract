// Spec 001 FR-400 (#453): the Session list toggle's focus rule and its no-list case; no DOM is needed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { useAgentAnnouncementStore } from '@/state/agent-announcement-store'

const mocks = vi.hoisted(() => ({ focusFrontComposer: vi.fn() }))
vi.mock('@/features/right-pane/toggle-chat-pane', () => ({ focusFrontComposer: mocks.focusFrontComposer }))

import { canToggleSessionList, sessionListRef, sessionListToggleFocus, toggleSessionList } from './toggle-session-list'

const inList = { id: 'in-list' }
const composer = { id: 'composer' }
let collapsed: boolean
let frames: (() => void)[]
let handle: { isCollapsed: () => boolean; collapse: () => void; expand: () => void }

function setHandle(value: typeof handle | null): void {
  // The real handle belongs to react-resizable-panels; the toggle only calls these three methods.
  const fake = value as unknown as PanelImperativeHandle | null
  sessionListRef.current = fake
}

beforeEach(() => {
  collapsed = false
  frames = []
  handle = {
    isCollapsed: () => collapsed,
    collapse: vi.fn(() => {
      collapsed = true
    }),
    expand: vi.fn(() => {
      collapsed = false
    })
  }
  setHandle(handle)
  mocks.focusFrontComposer.mockClear()
  useAgentAnnouncementStore.setState({ message: '', serial: 0 })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
  // The announcement store clears its message through `window` timers, which the node test runtime lacks.
  vi.stubGlobal('window', { setTimeout, clearTimeout })
})

afterEach(() => {
  setHandle(null)
  vi.unstubAllGlobals()
})

function stubFocus(active: object): void {
  vi.stubGlobal('document', { activeElement: active, getElementById: () => ({ contains: (node: object) => node === inList }) })
}

describe('sessionListToggleFocus', () => {
  it.each([
    [true, true, 'composer'],
    [true, false, 'none'],
    [false, true, 'none'],
    [false, false, 'none']
  ] as const)('collapsing=%s focusInList=%s moves focus to %s', (collapsing, focusInList, expected) => {
    expect(sessionListToggleFocus({ collapsing, focusInList })).toBe(expected)
  })
})

describe('toggleSessionList', () => {
  it('moves focus to the composer when the list collapses with focus inside it', () => {
    stubFocus(inList)
    toggleSessionList()
    expect(collapsed).toBe(true)
    expect(mocks.focusFrontComposer).not.toHaveBeenCalled()
    frames[0]?.()
    expect(mocks.focusFrontComposer).toHaveBeenCalledOnce()
  })

  it('leaves focus alone when the list collapses with focus in the composer', () => {
    stubFocus(composer)
    toggleSessionList()
    expect(collapsed).toBe(true)
    expect(frames).toHaveLength(0)
  })

  it('does not move focus when the list expands, even with focus inside it', () => {
    collapsed = true
    stubFocus(inList)
    toggleSessionList()
    expect(collapsed).toBe(false)
    expect(frames).toHaveLength(0)
  })

  it('announces each change politely', () => {
    stubFocus(composer)
    toggleSessionList()
    expect(useAgentAnnouncementStore.getState().message).toBe('Session list hidden')
    toggleSessionList()
    expect(useAgentAnnouncementStore.getState().message).toBe('Session list shown')
  })

  it('does nothing while the panel group is unmounted', () => {
    setHandle(null)
    expect(canToggleSessionList()).toBe(false)
    expect(() => toggleSessionList()).not.toThrow()
    expect(useAgentAnnouncementStore.getState().serial).toBe(0)
  })
})

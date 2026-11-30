// Spec 001 FR-400 (#453): the Session list toggle's focus rule and its no-list case; no DOM is needed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { SESSION_LIST_DOM_ID } from '@/features/right-pane/pane-width-model'
import { SESSION_LIST_RESIZE_HANDLE_SELECTOR } from '@/lib/right-pane-selectors'
import { useAgentAnnouncementStore } from '@/state/agent-announcement-store'

const mocks = vi.hoisted(() => ({ focusFrontComposer: vi.fn(() => true), focusRightPane: vi.fn(() => true) }))
vi.mock('@/features/right-pane/toggle-chat-pane', () => ({ focusFrontComposer: mocks.focusFrontComposer, focusRightPane: mocks.focusRightPane }))

import { canToggleSessionList, focusOutsideSessionList, sessionListRef, sessionListToggleFocus, toggleSessionList } from './toggle-session-list'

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
  mocks.focusFrontComposer.mockReset().mockReturnValue(true)
  mocks.focusRightPane.mockReset().mockReturnValue(true)
  resizeHandle.focus.mockClear()
  useAgentAnnouncementStore.setState({ message: '', serial: 0 })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
  // The announcement store clears its message through `window` timers, which the node test runtime lacks.
  vi.stubGlobal('window', { setTimeout, clearTimeout })
})

afterEach(() => {
  setHandle(null)
  vi.unstubAllGlobals()
})

const resizeHandle = { focus: vi.fn() }

function stubFocus(active: object): void {
  vi.stubGlobal('document', {
    activeElement: active,
    // The id is asserted so a wrong `SESSION_LIST_DOM_ID` cannot pass by coincidence.
    getElementById: (id: string) => {
      expect(id).toBe(SESSION_LIST_DOM_ID)
      return { contains: (node: object) => node === inList }
    },
    querySelector: (selector: string) => (selector === SESSION_LIST_RESIZE_HANDLE_SELECTOR ? resizeHandle : null)
  })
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

  it('falls back to the right pane when chat is hidden and the composer cannot take focus', () => {
    mocks.focusFrontComposer.mockReturnValue(false)
    stubFocus(inList)
    toggleSessionList()
    frames[0]?.()
    expect(mocks.focusRightPane).toHaveBeenCalledOnce()
    expect(resizeHandle.focus).not.toHaveBeenCalled()
  })

  it('falls back to the list resize handle when neither the composer nor the right pane can take focus', () => {
    mocks.focusFrontComposer.mockReturnValue(false)
    mocks.focusRightPane.mockReturnValue(false)
    stubFocus(inList)
    toggleSessionList()
    frames[0]?.()
    expect(resizeHandle.focus).toHaveBeenCalledOnce()
  })

  it('does not move focus when the composer took it', () => {
    stubFocus(inList)
    toggleSessionList()
    frames[0]?.()
    expect(mocks.focusRightPane).not.toHaveBeenCalled()
  })

  it('skips the focus move when the list is shown again before the frame fires', () => {
    stubFocus(inList)
    toggleSessionList()
    toggleSessionList()
    expect(collapsed).toBe(false)
    frames[0]?.()
    expect(mocks.focusFrontComposer).not.toHaveBeenCalled()
    expect(mocks.focusRightPane).not.toHaveBeenCalled()
  })

  it('skips the focus move when the panel group unmounts before the frame fires', () => {
    stubFocus(inList)
    toggleSessionList()
    setHandle(null)
    frames[0]?.()
    expect(mocks.focusFrontComposer).not.toHaveBeenCalled()
  })

  it('focusOutsideSessionList leaves the handle alone when the composer takes focus', () => {
    stubFocus(composer)
    focusOutsideSessionList()
    expect(resizeHandle.focus).not.toHaveBeenCalled()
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

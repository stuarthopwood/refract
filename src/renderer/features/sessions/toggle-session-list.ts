// Spec 001 FR-400 (#453): the one collapse/expand action for the left pane (the Session list), run by Ctrl+B.
import { createRef } from 'react'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { animatePanelToggle } from '@/features/right-pane/panel-toggle-motion'
import { SESSION_LIST_DOM_ID } from '@/features/right-pane/pane-width-model'
import { focusFrontComposer, focusRightPane } from '@/features/right-pane/toggle-chat-pane'
import { SESSION_LIST_RESIZE_HANDLE_SELECTOR } from '@/lib/right-pane-selectors'
import { useAgentAnnouncementStore } from '@/state/agent-announcement-store'

// The Session list `ResizablePanel`'s imperative handle (App.tsx attaches it); null while the panel group is
// unmounted, for example on the Settings screen. A module singleton so the chord needs no prop chain through App.tsx.
export const sessionListRef = createRef<PanelImperativeHandle>()

export type SessionListFocusTarget = 'none' | 'composer'

/** Collapsing hides the list from the accessibility tree, so focus inside it must leave; expanding never moves focus. */
export function sessionListToggleFocus(input: { collapsing: boolean; focusInList: boolean }): SessionListFocusTarget {
  return input.collapsing && input.focusInList ? 'composer' : 'none'
}

/** False while the panel group is not mounted: there is no list to hide or show. */
export function canToggleSessionList(): boolean {
  return sessionListRef.current !== null
}

// The composer is inert while chat is hidden (the right pane is then open) and absent on Home, so focus walks down to
// a target that is always visible instead of dropping to <body>.
export function focusOutsideSessionList(): void {
  if (focusFrontComposer() || focusRightPane()) return
  document.querySelector<HTMLElement>(SESSION_LIST_RESIZE_HANDLE_SELECTOR)?.focus()
}

// Skipped after a re-expand within the frame: focus then still belongs in the list.
function moveFocusOutOfCollapsedList(): void {
  if (sessionListRef.current?.isCollapsed() === true) focusOutsideSessionList()
}

export function toggleSessionList(): void {
  const handle = sessionListRef.current
  if (!handle) return
  animatePanelToggle()
  if (handle.isCollapsed()) {
    handle.expand()
    useAgentAnnouncementStore.getState().announce('Session list shown')
    return
  }
  const active = document.activeElement
  const target = sessionListToggleFocus({
    collapsing: true,
    focusInList: Boolean(active && document.getElementById(SESSION_LIST_DOM_ID)?.contains(active))
  })
  handle.collapse()
  useAgentAnnouncementStore.getState().announce('Session list hidden')
  if (target === 'composer') requestAnimationFrame(moveFocusOutOfCollapsedList)
}

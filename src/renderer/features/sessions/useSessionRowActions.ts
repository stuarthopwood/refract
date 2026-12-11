import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { isOpening, notify, notifyPersistentError, useSessionListStore, useSessionsStore, useSplitStore } from '@/state'
import type { SessionSummary } from '../../../shared/ipc'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { buildSessionRowActions } from './sessionActions'
import type { SessionRowAction } from './sessionActions'
import { useWorktreeActions } from './useWorktreeActions'
import { useSessionResume } from './useSessionResume'
import { focusSessionPane, focusSessionRow, focusSessionsNav } from '@/lib/focus'
import { useFocusSearchOnStrandedUnmount } from './useFocusSearchOnStrandedUnmount'
import { useHideSession } from './useHideSession'
import { useSurfaceArchiveActions } from './sessionRowSurface'
import { useArchiveSession } from './useArchiveSession'
import { flattenVisible } from './sessionTree'
import { decideTreeKey } from './treeKeyDecision'
import type { SessionRowTreeProps } from './SessionRowTree'
import type { SessionRowSurface } from './sessionRowSurface'
import { setSessionPaused } from '@/features/chat/pauseActions'
import { setPrewalk } from './prewalkActions'
import { startNewConversation } from '@/features/chat/conversationActions'
import { newConversationBlockedReason, newConversationFinish, runNewConversation } from './sessionConversationsModel'
import { usePrewalkStore } from '@/state/prewalk-store'

export function useSessionRowActions(
  session: SessionSummary,
  surface?: SessionRowSurface,
  tree?: SessionRowTreeProps
) {
  const isVisible = useSplitStore((state) => state.paneSessionIds.includes(session.id))
  const isFocusedPane = useSplitStore((state) => {
    const index = state.paneSessionIds.indexOf(session.id)
    return index !== -1 && (state.paneSessionIds.length < 2 || state.focusedIndex === index)
  })
  // Lets assistive tech tell which of the two aria-current rows a plain click targets.
  const isSplitOpen = useSplitStore((state) => state.paneSessionIds.length === 2)
  const replaceFocused = useSplitStore((state) => state.replaceFocused)
  const openInSplit = useSplitStore((state) => state.openInSplit)
  const open = useSessionsStore((state) => state.open)
  const opening = useSessionsStore((state) => isOpening(state, session.id))
  const [startingConversation, setStartingConversation] = useState(false)
  const rename = useSessionsStore((state) => state.rename)
  const archive = useSessionsStore((state) => state.archive)
  const restore = useSessionsStore((state) => state.restore)
  const stopAgent = useSessionsStore((state) => state.stopAgent)
  // A derived boolean, not the whole Set, so one deleting Session doesn't re-render every row.
  const deleting = useSessionsStore((state) => state.deletingIds.has(session.id))
  const prewalkState = usePrewalkStore((s) => s.bySession[session.id] ?? 'unknown')
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(session.name)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const { copyPath, reveal } = useWorktreeActions(session)
  const worktreeMissing = session.stopReason === 'worktree-missing'
  const rowRef = useRef<HTMLLIElement>(null)
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const renameRequestedRef = useRef(false)
  const restoreFocusRef = useRef(false)
  // Set when the "New conversation" item is chosen, so menu-close focus skips Radix's return-to-trigger;
  // the start's own finish decides where focus goes.
  const conversationRequestedRef = useRef(false)
  // Held for the whole start: the blocked reason only updates after a render, so it cannot stop a fast double activation.
  const startingConversationRef = useRef(false)
  // Set when either menu opens, not at close: a fast start can settle before the close animation ends.
  const menuOriginRef = useRef<'dropdown' | 'context' | null>(null)
  // The in-row element focused when a context menu opened (e.g. Shift+F10 on the "..." trigger).
  const contextMenuOpenerRef = useRef<HTMLElement | null>(null)
  // A start that settles mid close-animation stashes its finish here; `handleMenuCloseAutoFocus` runs it after unmount.
  const settledConversationRef = useRef<(() => void) | null>(null)
  // Same pattern for a restore that settles while `restoreRequestedRef` is still true (#527).
  const settledRestoreRef = useRef<(() => void) | null>(null)
  // Archive/restore/delete unmount the row (sometimes its whole group) asynchronously, so focus
  // targets are captured while mounted as a chain of fallback elements resolved lazily by
  // `isConnected`, ending at the Sessions nav root, which outlives every row.
  // Set in `onRestore`'s `onSelect` so menu close parks focus on the fallback; `restoreParkedRef`
  // records where, so the later `.then` can tell a deliberate user move from focus still parked.
  const restoreRequestedRef = useRef(false)
  const restoreParkedRef = useRef<HTMLElement | null>(null)
  const fallbackFocus = surface?.fallbackFocus ?? focusSessionsNav
  const focusFallbackRef = useRef<() => void>(fallbackFocus)

  // Captures the next still-connected place for focus to land after this row unmounts.
  function captureFocusFallback(): void {
    const li = rowRef.current
    const nextButton =
      (li?.nextElementSibling as HTMLElement | null)?.querySelector<HTMLButtonElement>('.session-open-button, .manage-session-open-button') ?? null
    const prevButton =
      (li?.previousElementSibling as HTMLElement | null)?.querySelector<HTMLButtonElement>('.session-open-button, .manage-session-open-button') ??
      null
    const groupRoot = li?.closest<HTMLElement>('[data-repository-id], [data-archived-group]') ?? null
    const trigger = groupRoot?.querySelector<HTMLButtonElement>('[data-slot="collapsible-trigger"]') ?? null
    focusFallbackRef.current = () => {
      if (nextButton?.isConnected) nextButton.focus()
      else if (prevButton?.isConnected) prevButton.focus()
      else if (trigger?.isConnected) trigger.focus()
      else fallbackFocus()
    }
  }

  // After a row unmounts (archive/restore/delete), focus must not fall back to <body>
  // (WCAG 2.1 AA focus-visibility): send it to the captured fallback.
  function focusListContainer(): void {
    focusFallbackRef.current()
  }

  function startRenaming(): void {
    setDraftName(session.name)
    setRenaming(true)
  }

  const { resuming, resumeButtonRef, canResume, handleResume } = useSessionResume(session, openButtonRef, focusListContainer)

  async function commitRename(): Promise<void> {
    const name = draftName.trim()
    setRenaming(false)
    if (name && name !== session.name) await rename(session.id, name)
    else setDraftName(session.name)
  }

  function handleNameKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    event.stopPropagation()
    if (event.key === 'Enter') {
      restoreFocusRef.current = true
      void commitRename()
    }
    if (event.key === 'Escape') {
      restoreFocusRef.current = true
      setDraftName(session.name)
      setRenaming(false)
    }
  }

  function handleOpenButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (handleTreeKeyDown(event)) return
    // Only F2 is claimed; every other key (Tab, arrows) must keep navigating while the row is deleting.
    if (event.key !== 'F2') return
    event.preventDefault()
    if (!deleting) startRenaming()
  }

  // Down, Up, Home, End, Right and Left in a tree group (FR-009). Bound to the open button and the toggle
  // only, not the `<li>`: the Radix menus portal but React events bubble, so a row-level handler would take
  // submenu arrows. Returns whether the key was handled.
  function handleTreeKeyDown(event: KeyboardEvent<HTMLElement>): boolean {
    if (!tree) return false
    const listState = useSessionListStore.getState()
    const decision = decideTreeKey(flattenVisible(tree.roots, listState.isParentOpen), session.id, event, listState.isParentOpen)
    if (!decision.prevent) return false
    event.preventDefault()
    if (decision.toggleId) listState.toggleParent(decision.toggleId)
    if (decision.focusId) document.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(decision.focusId)}"] .session-open-button`)?.focus()
    return true
  }

  // The row's actions unmount when it starts deleting. Subscribing (not an effect on `deleting`) lets
  // this run before that commit, while the focused control is still in the DOM.
  useEffect(
    () =>
      useSessionsStore.subscribe((state, prev) => {
        if (state.deletingIds === prev.deletingIds) return
        if (!state.deletingIds.has(session.id) || prev.deletingIds.has(session.id)) return
        const active = document.activeElement
        if (active && active !== openButtonRef.current && rowRef.current?.contains(active)) openButtonRef.current?.focus()
      }),
    [session.id]
  )

  // `autoFocus` alone loses to Radix's post-paint dropdown-close focus restore (lands on <body>);
  // deferring one frame makes this the last mover (WCAG 2.1 AA).
  useEffect(() => {
    if (!renaming) return
    const raf = requestAnimationFrame(() => renameInputRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [renaming])

  // Enter/Escape swap the focused rename input for the open button; refocus only when armed, so
  // a blur-triggered commit doesn't steal focus back.
  useEffect(() => {
    if (renaming) return
    if (!restoreFocusRef.current) return
    restoreFocusRef.current = false
    openButtonRef.current?.focus()
  }, [renaming])

  // Shared with `RepositoryGroup.tsx`; skips its redirect while this row's restore is in flight (`onRestore` has its own fallback).
  useFocusSearchOnStrandedUnmount(rowRef, restoreRequestedRef, !surface)

  // A row on another screen (`surface`) has no sidebar search to fall back to: when this
  // instance is torn down (archive, restore and delete only sometimes unmount it) with focus
  // stranded, send it to the fallback captured while the row was still mounted (WCAG 2.4.3).
  useEffect(() => {
    if (!surface) return
    return () => {
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) focusFallbackRef.current()
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Where focus belongs after the menu that was open: its origin, else the row's own controls.
  function focusMenuOrigin(): void {
    const origin = menuOriginRef.current === 'context' ? (contextMenuOpenerRef.current ?? openButtonRef.current) : menuTriggerRef.current
    if (origin?.isConnected) origin.focus()
    else if (menuTriggerRef.current?.isConnected) menuTriggerRef.current.focus()
    else if (openButtonRef.current?.isConnected) openButtonRef.current.focus()
    else focusListContainer()
  }

  // Makes this Session the focused pane's, as the Conversations popover does after a switch.
  function selectSession(): void {
    if (surface) {
      surface.open({ ctrlKey: false })
      return
    }
    replaceFocused(session.id)
    if (isFocusedPane) void open(session.id)
  }

  // The same start the Conversations popover runs; on success the Session is selected and its pane focused,
  // unless the user moved on while it was in flight. A refusal is already reported by `startNewConversation`.
  async function handleNewConversation(): Promise<void> {
    const row = rowRef.current
    const outcome = await runNewConversation(startingConversationRef, () => startNewConversation(session.id), {
      onBegin: () => {
        conversationRequestedRef.current = true
      },
      setStarting: setStartingConversation,
      notifyError: notifyPersistentError
    })
    if (!outcome) return
    const finish = () => {
      const active = document.activeElement
      const focusMovedOn = !!active && active !== document.body && active.isConnected && !(row?.contains(active) ?? false)
      const next = newConversationFinish({ started: outcome.started, focusMovedOn })
      if (next === 'leave') return
      if (next === 'menu-origin') {
        focusMenuOrigin()
        return
      }
      selectSession()
      requestAnimationFrame(() => {
        if (!focusSessionPane(session.id)) focusMenuOrigin()
      })
    }
    // The menu may still be closing: `handleMenuCloseAutoFocus` runs the finish after unmount.
    if (conversationRequestedRef.current) settledConversationRef.current = finish
    else finish()
  }

  // The "..." menu and right-click context menu share one action list (sessionActions.ts, shared
  // with ManageSessionRow.tsx); only the side effects below stay local.
  const hideSession = useHideSession(session, {
    captureFocusFallback,
    focusRow: () => menuTriggerRef.current?.focus(),
    ...(surface ? { onAnnounce: surface.announce, focusAfterUnhide: () => openButtonRef.current?.focus() } : {})
  })
  // Where the archive dialog was opened from, so Escape and Cancel can return focus there (`null`: the
  // always-visible quick action, whose button Radix restores itself).
  const archiveOriginRef = useRef<'dropdown' | 'context' | null>(null)
  const archiveParent = useArchiveSession(session.id, {
    announce: surface ? surface.announce : (message) => useChatAreaAnnouncer.getState().announce(message),
    onClosed: (archived) => {
      if (archived) {
        const active = document.activeElement
        if (!active || active === document.body || !active.isConnected || rowRef.current?.contains(active)) focusListContainer()
        return true
      }
      const origin =
        archiveOriginRef.current === 'context'
          ? (contextMenuOpenerRef.current ?? openButtonRef.current)
          : archiveOriginRef.current === 'dropdown'
            ? menuTriggerRef.current
            : null
      if (!origin) return false
      if (origin.isConnected) origin.focus()
      else if (openButtonRef.current?.isConnected) openButtonRef.current.focus()
      else focusListContainer()
      return true
    }
  })
  // Opens the dialog when the Session has live descendants; false means archive it directly, as before.
  function requestParentArchive(viaMenu: boolean): boolean {
    archiveOriginRef.current = viaMenu ? menuOriginRef.current : null
    return archiveParent.request()
  }
  const surfaceArchive = useSurfaceArchiveActions(session, surface, captureFocusFallback, requestParentArchive)
  const newConversationBlockedReasonText = newConversationBlockedReason({ status: session.status, opening, starting: startingConversation })
  const actions: SessionRowAction[] = buildSessionRowActions(
    session,
    {
      newConversation: { blockedReason: newConversationBlockedReasonText, onSelect: () => void handleNewConversation() },
      onRename: () => {
        renameRequestedRef.current = true
        startRenaming()
      },
      onOpenInSplit: surface ? () => surface.open({ ctrlKey: true }) : () => openInSplit(session.id),
      onCopyPath: () => void copyPath(),
      onReveal: () => void reveal(),
      // Focus moves to the list only on archive success: a refused archive keeps the row, and
      // `archive()` can take seconds, so only move focus if it is stranded or still inside this row.
      // A parent with live descendants opens the confirm dialog instead (#1862).
      onArchive: surface ? surfaceArchive.onArchive : () => {
        captureFocusFallback()
        if (requestParentArchive(true)) return
        const row = rowRef.current
        void archive(session.id)
          .then((ok) => {
            if (!ok) return
            const active = document.activeElement
            if (!active || active === document.body || !active.isConnected || row?.contains(active)) focusListContainer()
          })
          .catch((err) => notify({ code: 'reattach-failed', message: err instanceof Error ? err.message : String(err) }))
      },
      // On success, focus the restored row (#621) unless the user has moved on meanwhile.
      onRestore: surface ? surfaceArchive.onRestore : () => {
        restoreRequestedRef.current = true
        // Clear a stale value from an earlier restore; `isStillHere` reads it.
        restoreParkedRef.current = null
        captureFocusFallback()
        const row = rowRef.current
        const origin = menuOriginRef.current === 'context' ? (contextMenuOpenerRef.current ?? openButtonRef.current) : menuTriggerRef.current
        function isStillHere(): boolean {
          const active = document.activeElement
          return (
            !active ||
            active === document.body ||
            !active.isConnected ||
            active === origin ||
            active === restoreParkedRef.current ||
            (row?.contains(active) ?? false)
          )
        }
        void restore(session.id)
          .then((ok) => {
            if (!ok) {
              // A refusal can settle before focus was parked, so use the broad `isStillHere()`
              // check rather than an exact match against the parked element.
              const finish = () => {
                if (!isStillHere()) return
                if (origin?.isConnected) origin.focus()
                else focusListContainer()
              }
              if (restoreRequestedRef.current) settledRestoreRef.current = finish
              else finish()
              return
            }
            const finish = () => {
              requestAnimationFrame(() => {
                if (!isStillHere()) return
                if (focusSessionRow(session.id)) return
                // The restored row's group may be collapsed: fall back to its header trigger,
                // then the generic fallback, and announce since nothing visibly got focus.
                const groupTrigger = document.querySelector<HTMLElement>(
                  `[data-repository-id="${CSS.escape(session.repositoryId ?? '')}"] [data-slot="collapsible-trigger"]`
                )
                if (groupTrigger?.isConnected) groupTrigger.focus()
                else focusListContainer()
                useChatAreaAnnouncer.getState().announce(`Restored ${session.name}`)
              })
            }
            function settleOrRun(): void {
              if (restoreRequestedRef.current) settledRestoreRef.current = finish
              else finish()
            }
            // restore() resolving only means main wrote the registry; wait for the sessions store's
            // own refresh to show the Session unarchived before moving focus.
            if (!useSessionsStore.getState().sessions.find((s) => s.id === session.id)?.archivedAt) {
              settleOrRun()
              return
            }
            const unsubscribe = useSessionsStore.subscribe((state) => {
              if (state.sessions.find((s) => s.id === session.id)?.archivedAt) return
              unsubscribe()
              settleOrRun()
            })
            // Stop waiting if the store never reflects the restore (missed event, deleted or re-archived).
            window.setTimeout(unsubscribe, 5000)
          })
          .catch((err) => notify({ code: 'reattach-failed', message: err instanceof Error ? err.message : String(err) }))
      },
      onHide: hideSession.hide,
      onUnhide: hideSession.unhide,
      onStopAgent: () => void stopAgent(session.id),
      // Starts in place like the Agent stopped bar; the shown Session and focus stay put.
      onStartAgent: () => {
        useSplitStore.getState().markOpened(session.id)
        void useSessionsStore.getState().open(session.id, true)
      },
      onTogglePause: () => void setSessionPaused(session.id, !session.pause),
      prewalk: { state: prewalkState, onToggle: () => void setPrewalk(session.id, prewalkState !== 'armed') },
      onDelete: () => {
        captureFocusFallback()
        setDeleteOpen(true)
      }
    },
    deleting
  )

  // `isContextMenu`: the context menu opens from the row's open button, so close-autofocus returns there, not to "...".
  function handleMenuCloseAutoFocus(event: Event, isContextMenu = false): void {
    surfaceArchive.flushPendingAnnouncement()
    if (renameRequestedRef.current) {
      event.preventDefault()
      renameRequestedRef.current = false
    } else if (restoreRequestedRef.current) {
      event.preventDefault()
      restoreRequestedRef.current = false
      const settledRestore = settledRestoreRef.current
      settledRestoreRef.current = null
      if (settledRestore) {
        settledRestore()
      } else {
        const origin = isContextMenu ? (contextMenuOpenerRef.current ?? openButtonRef.current) : menuTriggerRef.current
        if (origin?.isConnected) origin.focus()
        else if (menuTriggerRef.current?.isConnected) menuTriggerRef.current.focus()
        else if (openButtonRef.current?.isConnected) openButtonRef.current.focus()
        else focusListContainer()
        restoreParkedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      }
    } else if (conversationRequestedRef.current) {
      // The new Conversation's pane takes focus once it exists; until then park focus on the menu's origin (WCAG 2.4.3).
      event.preventDefault()
      conversationRequestedRef.current = false
      const settled = settledConversationRef.current
      settledConversationRef.current = null
      if (settled) settled()
      else focusMenuOrigin()
    } else {
      // The context menu's trigger is the non-focusable row <div>, so Radix cannot return focus
      // there and it would fall to <body> (WCAG 2.1 AA); redirect to the row's focusable elements.
      event.preventDefault()
      if (isContextMenu) {
        const target = contextMenuOpenerRef.current?.isConnected ? contextMenuOpenerRef.current : openButtonRef.current
        if (target?.isConnected) target.focus()
        else if (menuTriggerRef.current?.isConnected) menuTriggerRef.current.focus()
        else focusListContainer()
      } else if (menuTriggerRef.current?.isConnected) menuTriggerRef.current.focus()
      else if (openButtonRef.current?.isConnected) openButtonRef.current.focus()
      else focusListContainer()
    }
  }

  return {
    isVisible, isFocusedPane, isSplitOpen, replaceFocused, openInSplit, open, deleting,
    renaming, draftName, setDraftName, deleteOpen, setDeleteOpen, resuming,
    resumeButtonRef, worktreeMissing, rowRef, openButtonRef, menuTriggerRef, renameInputRef,
    conversationRequestedRef, menuOriginRef, contextMenuOpenerRef,
    settledConversationRef, settledRestoreRef, restoreRequestedRef,
    focusListContainer, startRenaming, canResume, handleResume,
    commitRename, handleNameKeyDown, handleOpenButtonKeyDown, handleTreeKeyDown,
    actions, handleMenuCloseAutoFocus,
    archiveDialog: archiveParent.controls,
    quickActionPending: surfaceArchive.quickActionPending, runQuickAction: surfaceArchive.runQuickAction
  }
}

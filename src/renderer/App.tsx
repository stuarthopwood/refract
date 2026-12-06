import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { ArrowLeftRightIcon } from 'lucide-react'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useEnterOnSwitch } from '@/components/useEnterOnSwitch'
import { IconButton } from '@/components/IconButton'
import { AppMenuBar } from '@/features/app-menu/AppMenuBar'
import { useZoomShortcut } from '@/features/app-menu/useZoomShortcut'
import { HomeView } from '@/features/home/HomeView'
import { ChatPane } from '@/features/chat/ChatPane'
import { ErrorBoundary } from '@/features/chat/ErrorBoundary'
import { Readiness } from '@/features/readiness/Readiness'
import { ManageSessionsScreen } from '@/features/profile/ManageSessionsScreen'
import { ProfileAlertRows } from '@/features/profile/ProfileAlertRows'
import { ProfileItem } from '@/features/profile/ProfileItem'
import { SessionList } from '@/features/sessions/SessionList'
import { SettingsScreen } from '@/features/settings/SettingsScreen'
import { PullRequestsView } from '@/features/pull-requests/PullRequestsView'
import { IssuesView } from '@/features/issues/IssuesView'
import { UsageView } from '@/features/usage/UsageView'
import {
  RIGHT_PANE_DEFAULT_WIDTH_PX,
  RIGHT_PANE_MIN_WIDTH_PX,
  useRepositoriesStore,
  useRightPaneStore,
  useSessionsStore,
  useSplitStore,
  useViewStore
} from '@/state'
import { IconRail } from '@/features/right-pane/IconRail'
import { isPaneShown } from '@/features/right-pane/pane-shown'
import { RightPaneShell } from '@/features/right-pane/RightPaneShell'
import { RightPaneResizeHandle } from '@/features/right-pane/RightPaneResizeHandle'
import { rightPaneRef } from '@/features/right-pane/right-pane-handle'
import { canShowSplit as widthFitsSplit, heldChatContentWidth, visibleSessionIds } from '@/features/right-pane/chat-layout'
import { useChatPanelResize } from '@/features/right-pane/useChatPanelResize'
import { useRightPaneResize } from '@/features/right-pane/useRightPaneResize'
import { CHAT_PANEL_DOM_ID } from '@/features/right-pane/chat-panel-id'
import { effectiveChatCollapsed } from '@/features/right-pane/toggle-chat-pane'
import { fittingWidth, measurePaneLayout, SESSION_LIST_DOM_ID } from '@/features/right-pane/pane-width-model'
import { sessionListRef } from '@/features/sessions/toggle-session-list'
import { PANEL_MOTION_ROOT_ATTRIBUTE, useAnimatePanelToggleWhenSettled } from '@/features/right-pane/panel-toggle-motion'
import { SESSION_LIST_RESIZE_LABEL } from '@/lib/right-pane-selectors'
import { CommandPalette } from '@/features/palette/CommandPalette'
import { StartSessionHost } from '@/features/sessions/StartSessionHost'
import { ItemSessionDialogHost } from '@/features/sessions/ItemSessionDialogHost'
import { DeleteDetailsHost } from '@/features/sessions/DeleteDetailsHost'
import { usePaletteShortcut } from '@/features/palette/usePaletteShortcut'
import { useChordDispatcher } from '@/features/palette/useChordDispatcher'
import { usePushToTalk } from '@/features/voice/usePushToTalk'
import { useTranscriptDelivery } from '@/features/voice/deliverTranscript'
import { useSpokenReplies } from '@/features/voice/useSpokenReplies'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useSessionStatusAnnouncer } from '@/features/sessions/sessionStatusAnnouncement'
import { AgentOpenedAnnouncer } from '@/features/right-pane/AgentOpenedAnnouncer'
import { startAgentToolsBridge } from '@/features/right-pane/agent-tools-bridge'

export function App() {
  const [ready, setReady] = useState(false)
  const hasRepositories = useRepositoriesStore((state) => state.repositories.length > 0)
  const showReadiness = !ready || !hasRepositories
  const view = useViewStore((state) => state.view)
  const viewRef = useEnterOnSwitch(view, 'view')
  const rightPaneOpen = useRightPaneStore((state) => state.open)
  const paneShown = isPaneShown(rightPaneOpen, view)
  const paneSessionIds = useSplitStore((state) => state.paneSessionIds)
  const focusedIndex = useSplitStore((state) => state.focusedIndex)
  const dividerPercent = useSplitStore((state) => state.dividerPercent)
  const focusMoveButtonRef = useRef<HTMLButtonElement>(null)
  const chatPanelRef = useRef<PanelImperativeHandle>(null)
  const chatCollapsedPreference = useRightPaneStore((state) => state.chatCollapsed)
  const chatHidden = effectiveChatCollapsed(chatCollapsedPreference, view, paneSessionIds.length > 0)
  const [chatWidthPx, setChatWidthPx] = useState<number | null>(null)
  const [chatPanelCollapsed, setChatPanelCollapsed] = useState(false)
  const [navCollapsed, setNavCollapsed] = useState(false)
  const [liveDividerPercent, setLiveDividerPercent] = useState(dividerPercent)
  const onChatPanelResize = useChatPanelResize(chatPanelRef, { setChatWidthPx, setChatPanelCollapsed })
  const onRightPaneResize = useRightPaneResize(chatPanelRef)
  const isSplit = paneSessionIds.length === 2
  const animatePanelToggleWhenSettled = useAnimatePanelToggleWhenSettled(`${view}|${showReadiness}`)
  const canShowSplit = widthFitsSplit(chatWidthPx)
  const showSplit = isSplit && canShowSplit
  // Index 0 for a single pane (focusedIndex is meaningless then), the focused pane for a split.
  const [paneA, paneB] = paneSessionIds
  const frontSessionId = paneSessionIds.length > 0 ? paneSessionIds[Math.min(focusedIndex, paneSessionIds.length - 1)] : null
  const unfocusedSessionId = isSplit ? paneSessionIds[focusedIndex === 0 ? 1 : 0] : null
  const unfocusedSessionName = useSessionsStore((state) =>
    unfocusedSessionId ? state.sessions.find((session) => session.id === unfocusedSessionId)?.name : undefined
  )
  const unfocusedSession = unfocusedSessionName !== undefined && unfocusedSessionId ? { id: unfocusedSessionId, name: unfocusedSessionName } : undefined
  const otherSessionForNarrowCollapse =
    isSplit && !canShowSplit && unfocusedSession ? { id: unfocusedSession.id, name: unfocusedSession.name } : null
  const focusedSessionName = useSessionsStore((state) =>
    isSplit ? state.sessions.find((session) => session.id === paneSessionIds[focusedIndex])?.name : undefined
  )
  const chatAreaAnnouncement = useChatAreaAnnouncer((s) => s.text)
  useEffect(() => startAgentToolsBridge(), [])
  useEffect(() => {
    function onPointerDownCapture(event: PointerEvent) {
      if (focusMoveButtonRef.current?.contains(event.target as Node)) event.preventDefault()
    }
    window.addEventListener('pointerdown', onPointerDownCapture, { capture: true })
    return () => window.removeEventListener('pointerdown', onPointerDownCapture, { capture: true })
  }, [])

  const visibleIds = useMemo(
    () => visibleSessionIds({ paneSessionIds, splitFits: canShowSplit, frontSessionId: frontSessionId ?? null }),
    [canShowSplit, frontSessionId, paneSessionIds]
  )
  useSessionStatusAnnouncer(chatHidden ? [] : visibleIds, chatHidden)

  useEffect(() => {
    window.refract.sessions.setVisible(visibleIds).then(
      (result) => {
        if (!result.ok) console.error('sessions.setVisible failed', result.error)
      },
      (err: unknown) => console.error('sessions.setVisible threw', err)
    )
  }, [visibleIds])

  useLayoutEffect(() => {
    const handle = rightPaneRef.current
    if (!handle) return
    if (paneShown) {
      // defaultSize is the 320px reset target, not the saved width, so a pane that mounts already
      // open starts at 320: apply the persisted width here (expand() alone returns to the library's
      // remembered size, not the restored width). A no-op when the size already matches.
      if (handle.isCollapsed()) {
        animatePanelToggleWhenSettled()
        handle.expand()
      }
      handle.resize(fittingWidth(useRightPaneStore.getState().widthPx, measurePaneLayout()))
    } else if (!handle.isCollapsed()) {
      animatePanelToggleWhenSettled()
      handle.collapse()
    }
  }, [paneShown, showReadiness, view])

  // After the right-pane effect so a pane that mounts with chat hidden is sized before chat collapses.
  // Showing chat expands it first, then the right pane returns to `widthPx` (FR-024).
  useLayoutEffect(() => {
    const chat = chatPanelRef.current
    if (!chat) return
    if (chatHidden) {
      if (!chat.isCollapsed()) {
        animatePanelToggleWhenSettled()
        chat.collapse()
      }
    } else if (chat.isCollapsed()) {
      animatePanelToggleWhenSettled()
      chat.expand()
      if (paneShown) rightPaneRef.current?.resize(fittingWidth(useRightPaneStore.getState().widthPx, measurePaneLayout()))
    }
  }, [chatHidden, paneShown, showReadiness, view])

  useChordDispatcher(!showReadiness)
  usePaletteShortcut(!showReadiness)
  useZoomShortcut()
  usePushToTalk()
  useTranscriptDelivery()
  useSpokenReplies()
  return (
    // #1200: `relative` makes this the containing block for every absolutely positioned descendant
    // (e.g. an `sr-only` node at the end of a long scroller); with `h-screen overflow-hidden` none can
    // grow or scroll the document.
    <div className="relative flex h-screen flex-col overflow-hidden">
      {/* Permanent drag strip (FR-057): first in DOM order so the later left-nav and chat header drag regions win where they overlap; the only drag source on the Readiness and empty-chat screens. */}
      <div aria-hidden className="drag-region fixed left-0 top-0 -z-10 flex h-10 w-full">
        <div
          aria-hidden
          className="no-drag-region ml-auto h-full"
          style={{ width: 'calc(100vw - env(titlebar-area-width, 100vw))' }}
        />
      </div>
      {/* Spec 005 (FR-022): one shared live region for the whole split, outside both panes and
          mounted whenever a split exists (even collapsed to one pane by the narrow-window
          rule), so a focus change -- including a narrow-window swap -- is announced exactly
          once (React only touches this text node when the computed string itself changes)
          rather than each pane re-reading on every unrelated re-render. */}
      {isSplit && <div aria-live="polite" className="sr-only">{focusedSessionName ? `Focused: ${focusedSessionName}` : ''}</div>}
      {/* Issue #621 (close chat pane): the "Closed {name} chat pane" announcement, always
          mounted here -- outside ChatPane entirely, per the decision -- not gated on
          `isSplit` like the region above, since closing the single, non-split pane down to
          zero is the one case that region's own gate would otherwise miss. */}
      <div aria-live="polite" className="sr-only">{chatAreaAnnouncement}</div>
      {!showReadiness && <CommandPalette />}
      {!showReadiness && <StartSessionHost />}
      {!showReadiness && <ItemSessionDialogHost />}
      {!showReadiness && <DeleteDetailsHost />}
      <div className="min-h-0 flex-1">
        {showReadiness ? (
          <Readiness onReadyChange={setReady} />
        ) : view === 'settings' ? (
          <div ref={viewRef} className="h-full">
            <ErrorBoundary>
              <SettingsScreen />
            </ErrorBoundary>
          </div>
        ) : view === 'manage-sessions' ? (
          <div ref={viewRef} className="h-full">
            <ErrorBoundary>
              <ManageSessionsScreen />
            </ErrorBoundary>
          </div>
        ) : (
          <div className="flex h-full overflow-hidden">
          <ResizablePanelGroup orientation="horizontal" className="h-full flex-1 min-w-0" {...{ [PANEL_MOTION_ROOT_ATTRIBUTE]: '' }}>
            <ResizablePanel
              id={SESSION_LIST_DOM_ID}
              panelRef={sessionListRef}
              defaultSize={280}
              minSize={220}
              maxSize={480}
              collapsible
              collapsedSize={0}
              onResize={(size) => setNavCollapsed(size.inPixels <= 0)}
            >
              {/* Quality-gate remediation (test-reviewer Medium; revised gate-3, UI N6 / A11y
                  M3): the `ResizablePanel` wrapper stays always mounted either way (so its own
                  pixel-exact sizing never changes), and now so does the content inside it --
                  `inert` + `aria-hidden` take it out of the Tab order and screen-reader browse
                  mode while collapsed, without unmounting it (and losing SessionList's own open
                  group/scroll/rename state) the way the previous conditional mount did. */}
              <ErrorBoundary>
                <div className="flex h-full flex-col" inert={navCollapsed} aria-hidden={navCollapsed || undefined}>
                  <div className="min-h-0 flex-1">
                    <SessionList />
                  </div>
                  <ProfileItem />
                  <ProfileAlertRows />
                </div>
              </ErrorBoundary>
            </ResizablePanel>
            <ResizableHandle withHandle aria-label={SESSION_LIST_RESIZE_LABEL} />
            <ResizablePanel
              id="chat"
              panelRef={chatPanelRef}
              minSize={360}
              collapsible
              collapsedSize={0}
              onResize={onChatPanelResize}
            >
              <div
                id={CHAT_PANEL_DOM_ID}
                ref={viewRef}
                className="h-full"
                // Keeps the transcript from re-wrapping at 0 px, which loses its scroll position (SC-004).
                style={{ width: heldChatContentWidth({ chatHidden, panelCollapsed: chatPanelCollapsed, lastWidthPx: chatWidthPx }) }}
                inert={chatHidden}
                aria-hidden={chatHidden || undefined}
              >
              <ErrorBoundary>
                {view === 'pull-requests' ? (
                  <PullRequestsView reservesWindowControls={!paneShown} />
                ) : view === 'issues' ? (
                  <IssuesView reservesWindowControls={!paneShown} />
                ) : view === 'usage' ? (
                  <UsageView reservesWindowControls={!paneShown} />
                ) : view === 'home' || paneSessionIds.length === 0 ? (
                  // #869: Home is the no-pane screen and the nav's Home item.
                  <HomeView reservesWindowControls={!paneShown} />
                ) : !showSplit || paneA === undefined || paneB === undefined ? (
                  <ChatPane
                    sessionId={frontSessionId as string}
                    paneIndex={isSplit ? focusedIndex : 0}
                    reservesWindowControls={!paneShown}
                    otherSession={otherSessionForNarrowCollapse}
                    showWatermark
                    showAmbientLoop
                  />
                ) : (
                  <ResizablePanelGroup
                    orientation="horizontal"
                    className="relative h-full"
                    onLayoutChange={(layout) => {
                      const percent = layout['split-pane-0']
                      if (typeof percent === 'number') setLiveDividerPercent(percent)
                    }}
                    onLayoutChanged={(layout, meta) => {
                      if (!meta.isUserInteraction) return
                      const percent = layout['split-pane-0']
                      if (typeof percent === 'number') {
                        useSplitStore.getState().setDividerPercent(percent, { isUserInteraction: true })
                      }
                    }}
                  >
                    <ResizablePanel id="split-pane-0" defaultSize={`${dividerPercent}%`} minSize={360}>
                      <ErrorBoundary>
                        <ChatPane sessionId={paneA} paneIndex={0} reservesWindowControls={false} showAmbientLoop />
                      </ErrorBoundary>
                    </ResizablePanel>
                    <ResizableHandle withHandle aria-label="Resize chat panes" />
                    {/* Quality-gate remediation (accessibility-auditor, High x2; then a real
                        regression caught live during remediation re-verification; then a Tab-order
                        regression from the code-reviewer, round 2, Medium): the focus-move button
                        first lived INSIDE the Separator (`handleContent`), which made it a child of
                        `role="separator"` (ARIA: children presentational -- screen readers lost its
                        name) and let the library's own `keydown` handler on the Separator swallow
                        the button's native Enter activation. Wrapping the Separator itself in a
                        `relative` DIV sibling-fixed both of those but silently broke the library's
                        OWN arrow-key resize (confirmed live: 15x ArrowLeft on a correctly-focused,
                        correctly-labelled handle produced zero pixel change) -- the Separator must
                        stay a DIRECT child of this Group for its internal layout bookkeeping. This
                        button is a true sibling of both ResizablePanels and the Separator (not
                        wrapping anything), absolutely positioned via the Group's own `relative` root
                        at the live divider position -- not a descendant of the separator, and the
                        Separator's own DOM position in the Group is completely unchanged from the
                        library's expectations. It sits here, between the Separator and the second
                        Panel, so Tab order follows the divider's visual position (pane 0 ->
                        Separator -> this button -> pane 1) instead of landing after the entire
                        second pane's own content; the library's hit-region scan sorts by
                        `offsetLeft`, not DOM order, so this placement does not affect it. */}
                    <IconButton
                      ref={focusMoveButtonRef}
                      label="Move focus to the other pane"
                      shortcut={['Ctrl', 'Shift', '\\']}
                      variant="ghost"
                      className="absolute top-1/2 z-20 -translate-x-1/2 -translate-y-10 bg-background text-muted-foreground hover:bg-muted"
                      style={{ left: `${liveDividerPercent}%` }}
                      onClick={() => useSplitStore.getState().focusOther()}
                    >
                      <ArrowLeftRightIcon aria-hidden />
                    </IconButton>
                    <ResizablePanel id="split-pane-1" defaultSize={`${100 - dividerPercent}%`} minSize={360}>
                      <ErrorBoundary>
                        {/* Spec 012 (research.md decision 3, FR-008): the right-most pane's own
                            reading area, never paneA -- "one watermark, not one per pane". */}
                        <ChatPane sessionId={paneB} paneIndex={1} reservesWindowControls={!paneShown} showWatermark />
                      </ErrorBoundary>
                    </ResizablePanel>
                  </ResizablePanelGroup>
                )}
              </ErrorBoundary>
              </div>
            </ResizablePanel>
            <RightPaneResizeHandle disabled={view !== 'chat'} />
            <ResizablePanel
              id="right-pane"
              panelRef={rightPaneRef}
              defaultSize={RIGHT_PANE_DEFAULT_WIDTH_PX}
              minSize={RIGHT_PANE_MIN_WIDTH_PX}
              collapsible
              collapsedSize={0}
              onResize={onRightPaneResize}
            >
              <ErrorBoundary>
                <div className="h-full" inert={!paneShown} aria-hidden={!paneShown || undefined}>
                  <RightPaneShell sessionId={frontSessionId ?? null} />
                </div>
              </ErrorBoundary>
            </ResizablePanel>
          </ResizablePanelGroup>
          {view === 'chat' && <IconRail sessionId={frontSessionId ?? null} />}
          </div>
        )}
      </div>
      {/* Rendered last (Electron computes `-webkit-app-region` override by DOM document order,
          not paint/z-index order, confirmed live: a `no-drag-region` element earlier in the tree
          than an overlapping `drag-region` one is silently outvoted and the OS still swallows the
          click as a window-drag) so its own `no-drag-region` root always wins over every
          drag-region header it can visually sit on top of (the permanent strip above, the left-nav
          header, and the chat header). */}
      <AppMenuBar />
      <AgentOpenedAnnouncer />
    </div>
  )
}

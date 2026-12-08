import { BracesIcon, MessageSquareTextIcon, PencilLineIcon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { useEffect, useRef, useState, type FocusEvent, type ReactNode, type Ref } from 'react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/IconButton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { draftKey, selectOpenDrawer, useChecklistDraftsStore, type ItemNote } from '@/state/checklist-drafts'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { sendItemAction } from '@/state/checklist-item-send'
import { useSessionsStore } from '@/state/sessions-store'
import type { ChecklistItem } from '../../../../shared/checklist'
import { ItemNoteLine } from './ItemForm'
import { AskValueDrawer } from './AskValueDrawer'
import { ChecklistDrawer } from './ChecklistDrawer'
import { ChecklistRail } from './ChecklistRail'
import { DependenciesDrawer } from './DependenciesDrawer'
import { ScheduleDrawer } from './ScheduleDrawer'
import { drawerId, drawerLabel, drawerTriggerId, drawerTriggerIds } from './row-drawers'
import {
  canRefocusAfterSend,
  canRunWithAgent,
  derivePresentation,
  dismissForm,
  isNoteStale,
  runWithAgentLabel,
  runWithAgentReason,
  shouldFocusOnOpen,
  showsRunWithAgent,
  showsRunWithAgentReason,
  submitAndRefocus,
  itemTargetSession,
  type ItemFormMode
} from './item-controls'

interface ControlsViewProps {
  item: ChecklistItem
  open: boolean
  text: string
  agentRunning: boolean
  inFlight: boolean
  note: ItemNote | undefined
  /** Focus is somewhere inside this item's controls. */
  focused: boolean
  rootRef?: Ref<HTMLDivElement>
  disclosureRef?: Ref<HTMLButtonElement>
  /** The Value set control, so closing the form from it returns focus there rather than to Ask. */
  valueSetRef?: Ref<HTMLButtonElement>
  textareaRef?: Ref<HTMLTextAreaElement>
  /** Rail metadata before the value item (time, bell, deps), in display order; falsy entries are skipped. */
  metaStart?: readonly ReactNode[]
  /** Rail metadata after the value item (took, waiting-on, status). */
  metaEnd?: readonly ReactNode[]
  /** An action placed before Ask or provide a value. */
  actionsStart?: ReactNode
  /** Full-width lines directly under the rail: the needs-a-value reason and a refusal. */
  belowRail?: ReactNode
  /** The Schedule or Dependencies drawer when it is the row's open one; the Ask / Value drawer is this view's own. */
  drawer?: ReactNode
  /** The DOM id of the control that opened the Ask / Value drawer, which a close returns focus to. */
  triggerId?: string
  onFocusWithin?: (event: FocusEvent<HTMLDivElement>) => void
  onBlurWithin?: (event: FocusEvent<HTMLDivElement>) => void
  /** `returnFocusTo` names which control a close gives focus back to; the default is the form's opener. */
  onToggle: (returnFocusTo?: 'valueSet' | 'disclosure') => void
  /** `openedFrom` names the control that opened the form, so every close returns focus to it. */
  onNeedsValue: (openedFrom?: 'valueSet') => void
  onRunWithAgent: () => void
  onTextChange: (text: string) => void
  /** Sends in the segment the developer chose in the drawer. */
  onSend: (mode: ItemFormMode) => void
  onClose: () => void
}

/** How much of a value the "Value set" tooltip carries; the full value is in the open form. */
const VALUE_TITLE_MAX = 200

/** Focus alone floats the hint over what follows: leaving focus hides it between a click's mousedown and mouseup, and an in-flow line would slide the control under the pointer away (#2226). An open form keeps it in flow because the form holds it there. */
function hintClassName(shown: boolean, open: boolean): string {
  if (!shown) return 'sr-only'
  if (open) return 'text-xs text-muted-foreground'
  return 'pointer-events-none absolute left-0 top-full z-10 mt-1 w-max max-w-full rounded-sm border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md'
}

/** The per-item buttons and the one open form; a pure view so it can be tested without a DOM. */
export function ChecklistItemControlsView({
  item,
  open,
  text,
  agentRunning,
  inFlight,
  note,
  focused,
  rootRef,
  disclosureRef,
  valueSetRef,
  textareaRef,
  metaStart = [],
  metaEnd = [],
  actionsStart,
  belowRail,
  drawer,
  triggerId,
  onFocusWithin,
  onBlurWithin,
  onToggle,
  onNeedsValue,
  onRunWithAgent,
  onTextChange,
  onSend,
  onClose
}: ControlsViewProps) {
  const askDrawerId = drawerId('askValue', item.id)
  const triggerIds = { ask: drawerTriggerId('ask', item.id), valueSet: drawerTriggerId('valueSet', item.id) }
  const hintId = `checklist-item-form-${item.id}-do-hint`
  const awaitingInput = derivePresentation(item) === 'awaiting_input'
  const runWithAgent = showsRunWithAgent(item)
  const reason = runWithAgent ? runWithAgentReason(item, agentRunning) : null
  const reasonShown = showsRunWithAgentReason(reason, open, focused)
  const working = item.status === 'in_progress'
  const runBlocked = !canRunWithAgent(item) || !agentRunning || inFlight
  const hasValue = item.value !== undefined && item.value !== ''
  const valueTitle = hasValue && item.value !== undefined ? `Value: ${item.value.length > VALUE_TITLE_MAX ? `${item.value.slice(0, VALUE_TITLE_MAX)}…` : item.value}` : undefined

  return (
    <div data-slot="checklist-item-controls" ref={rootRef} className="relative flex flex-col gap-1" onFocus={onFocusWithin} onBlur={onBlurWithin}>
      <ChecklistRail
        metadata={[
          ...metaStart,
          hasValue && (
            <IconButton
              ref={valueSetRef}
              id={triggerIds.valueSet}
              size="icon-xs"
              label={`Value set for ${item.text}`}
              description={valueTitle}
              aria-expanded={open}
              aria-controls={open ? askDrawerId : undefined}
              onClick={open ? () => onToggle('valueSet') : () => onNeedsValue('valueSet')}
            >
              <BracesIcon aria-hidden />
            </IconButton>
          ),
          ...metaEnd
        ]}
      >
        <>
          {actionsStart}
          {awaitingInput ? (
            // One control, not two: the Needs a value call to action is also the form's toggle and focus-return target.
            <Button
              ref={disclosureRef}
              id={triggerIds.ask}
              type="button"
              variant="outline"
              size="xs-compact"
              aria-expanded={open}
              aria-controls={open ? askDrawerId : undefined}
              aria-label={`Needs a value: ${item.text}`}
              onClick={open ? () => onToggle('disclosure') : () => onNeedsValue()}
            >
              <PencilLineIcon aria-hidden />
              Needs a value
            </Button>
          ) : (
            <IconButton
              ref={disclosureRef}
              id={triggerIds.ask}
              size="icon-xs"
              label={`Ask or provide a value for ${item.text}`}
              aria-expanded={open}
              aria-controls={open ? askDrawerId : undefined}
              onClick={() => onToggle('disclosure')}
            >
              <MessageSquareTextIcon aria-hidden />
            </IconButton>
          )}
          {runWithAgent &&
            (working ? (
              <IconButton
                size="icon-xs"
                label={`${runWithAgentLabel(item)}: ${item.text}`}
                // `aria-disabled`, never `disabled`: focus must stay on the button when the agent takes the item.
                aria-disabled={runBlocked}
                aria-busy
                aria-describedby={runBlocked && reason !== null ? hintId : undefined}
                onClick={() => {
                  if (!runBlocked) onRunWithAgent()
                }}
              >
                <Spinner />
              </IconButton>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className="aria-disabled:text-muted-foreground"
                    type="button"
                    variant="ghost"
                    size="xs-compact"
                    aria-disabled={runBlocked}
                    aria-label={`${runWithAgentLabel(item)}: ${item.text}`}
                    aria-describedby={runBlocked && reason !== null ? hintId : undefined}
                    loading={inFlight}
                    onClick={() => {
                      if (!runBlocked) onRunWithAgent()
                    }}
                  >
                    {runWithAgentLabel(item)}
                  </Button>
                </TooltipTrigger>
                {reason !== null && <TooltipContent>{reason}</TooltipContent>}
              </Tooltip>
            ))}
        </>
      </ChecklistRail>
      {belowRail}
      {reason !== null && (
        <p id={hintId} className={hintClassName(reasonShown, open)}>
          {reason}
        </p>
      )}
      <ItemNoteLine note={note} />
      {drawer}
      {open && (
        <ChecklistDrawer id={askDrawerId} label={drawerLabel('askValue', item.text)} triggerId={triggerId ?? triggerIds.ask} fallbackTriggerIds={drawerTriggerIds('askValue', item.id)} focusOnOpen={false} onClose={onClose}>
          <div className="flex flex-col gap-1">
            {hasValue && (
              <p className="whitespace-pre-wrap break-words text-xs">
                <span className="text-muted-foreground">Value: </span>
                {item.value}
              </p>
            )}
            <AskValueDrawer
              itemText={item.text}
              text={text}
              agentRunning={agentRunning}
              inFlight={inFlight}
              needsValue={awaitingInput || triggerId === triggerIds.valueSet}
              textareaRef={textareaRef}
              onTextChange={onTextChange}
              onSend={onSend}
              onClose={onClose}
            />
          </div>
        </ChecklistDrawer>
      )}
    </div>
  )
}

/** The Dependencies drawer's body, read from the store only while the drawer is open so a closed row does not follow every other item's change. */
function DependenciesDrawerBody({ sessionId, checklistId, item }: { sessionId: string; checklistId: string; item: ChecklistItem }) {
  const items = useChecklistStore((state) => selectSessionChecklist(state, sessionId).checklist?.items)
  return (
    <DependenciesDrawer
      sessionId={sessionId}
      checklistId={checklistId}
      item={item}
      items={items ?? []}
      onReveal={(itemId) => useChecklistStore.getState().requestReveal({ sessionId, checklistId, itemId })}
    />
  )
}

interface ChecklistItemControlsProps {
  sessionId: string
  checklistId: string
  item: ChecklistItem
  agentRunning: boolean
  /** The row's rail metadata, actions and under-rail lines; see `ChecklistItemControlsView`. */
  metaStart?: readonly ReactNode[]
  metaEnd?: readonly ReactNode[]
  actionsStart?: ReactNode
  belowRail?: ReactNode
}

/** Wires one item's controls to the drafts store and the send path; only this item's slice re-renders it. */
export function ChecklistItemControls({ sessionId, checklistId, item, agentRunning: openSessionRunning, metaStart, metaEnd, actionsStart, belowRail }: ChecklistItemControlsProps) {
  // The turn goes to the step's Manager, so whether "the agent" is running is that Session's state, not the open panel's.
  const targetId = itemTargetSession(item, sessionId)
  const agentRunning = useSessionsStore((s) => (targetId === sessionId ? openSessionRunning : (s.sessions.find((x) => x.id === targetId)?.status ?? 'stopped') !== 'stopped'))
  const key = draftKey({ sessionId, checklistId, itemId: item.id })
  const openDrawer = useChecklistDraftsStore((s) => selectOpenDrawer(s, key))
  const open = openDrawer?.kind === 'askValue'
  const draft = useChecklistDraftsStore((s) => s.drafts[key])
  const inFlight = useChecklistDraftsStore((s) => s.inFlight[key] === true)
  const stored = useChecklistDraftsStore((s) => s.notes[key])
  const note = stored !== undefined && !isNoteStale(stored.stamp, item) ? stored : undefined
  const rootRef = useRef<HTMLDivElement>(null)
  const disclosureRef = useRef<HTMLButtonElement>(null)
  // Read at focus time: sending a value can swap "Needs a value" for the Ask control, so the clicked-from element may be gone.
  const disclosureTarget = { focus: () => disclosureRef.current?.focus() }
  const valueSetRef = useRef<HTMLButtonElement>(null)
  const valueSetTarget = { focus: () => valueSetRef.current?.focus() }
  // The control the open form came from; every open sets it and every close path returns focus there.
  const openedFromValueSet = useRef(false)
  const closeTarget = () => (openedFromValueSet.current ? valueSetTarget : disclosureTarget)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const wasOpen = useRef(open)
  const [focused, setFocused] = useState(false)
  const text = draft?.text ?? ''

  useEffect(() => {
    if (shouldFocusOnOpen(wasOpen.current, open)) textareaRef.current?.focus()
    wasOpen.current = open
  }, [open])

  const drafts = useChecklistDraftsStore.getState
  const openForm = (fromValueSet = false) => {
    openedFromValueSet.current = fromValueSet
    const ids = { ask: drawerTriggerId('ask', item.id), valueSet: drawerTriggerId('valueSet', item.id) }
    drafts().openDrawer(key, 'askValue', fromValueSet ? ids.valueSet : ids.ask)
  }
  const stillWanted = () =>
    canRefocusAfterSend({
      focusInsideItem: rootRef.current?.contains(document.activeElement) === true,
      focusOnBody: document.activeElement === document.body
    })

  const sideDrawer =
    openDrawer !== undefined && openDrawer.kind !== 'askValue' ? (
      <ChecklistDrawer key={openDrawer.kind} id={drawerId(openDrawer.kind, item.id)} label={drawerLabel(openDrawer.kind, item.text)} triggerId={openDrawer.triggerId} fallbackTriggerIds={drawerTriggerIds(openDrawer.kind, item.id)} onClose={() => drafts().closeDrawer(key)}>
        {openDrawer.kind === 'schedule' ? <ScheduleDrawer sessionId={sessionId} checklistId={checklistId} item={item} /> : <DependenciesDrawerBody sessionId={sessionId} checklistId={checklistId} item={item} />}
      </ChecklistDrawer>
    ) : undefined

  return (
    <ChecklistItemControlsView
      item={item}
      open={open}
      text={text}
      agentRunning={agentRunning}
      inFlight={inFlight}
      note={note}
      focused={focused}
      rootRef={rootRef}
      disclosureRef={disclosureRef}
      valueSetRef={valueSetRef}
      textareaRef={textareaRef}
      metaStart={metaStart}
      metaEnd={metaEnd}
      actionsStart={actionsStart}
      belowRail={belowRail}
      drawer={sideDrawer}
      triggerId={openDrawer?.triggerId}
      onFocusWithin={() => setFocused(true)}
      onBlurWithin={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
      onToggle={(returnFocusTo) => (open ? dismissForm(() => drafts().closeDrawer(key), returnFocusTo === 'valueSet' ? valueSetTarget : returnFocusTo === 'disclosure' ? disclosureTarget : closeTarget()) : openForm())}
      onNeedsValue={(openedFrom) => {
        openForm(openedFrom === 'valueSet')
        textareaRef.current?.focus()
      }}
      onRunWithAgent={() => void sendItemAction({ sessionId, itemId: item.id, action: 'complete', agentRunning })}
      onTextChange={(next) => drafts().setText(key, next)}
      onSend={(sentMode) => void submitAndRefocus(() => sendItemAction({ sessionId, itemId: item.id, action: sentMode, text, agentRunning }), closeTarget(), stillWanted)}
      onClose={() => dismissForm(() => drafts().closeDrawer(key), closeTarget())}
    />
  )
}

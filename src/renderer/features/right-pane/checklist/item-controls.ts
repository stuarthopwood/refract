import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { isWakeableStop } from '../../../../shared/idleStop'
import type { ChecklistItemAction, ChecklistItemDelivery } from '../../../../shared/ipc-checklist'
import type { SessionRuntimeView } from '../../../../shared/ipc'
import { needsValueToTick } from './checklist-tick'
import { isWaiting, waitingLabel } from './checklist-dependencies'

/** What the form sends: a question for the agent, or a value for the item. */
export type ItemFormMode = Exclude<ChecklistItemAction, 'complete'>

export type ItemPresentation = 'awaiting_input' | 'in_progress' | 'plain'

/** Where an item stands for the developer; in progress wins because the agent already has it. */
export const derivePresentation = (item: ChecklistItem): ItemPresentation => {
  if (item.status === 'in_progress') return 'in_progress'
  return needsValueToTick(item) ? 'awaiting_input' : 'plain'
}

/** The Session a send-a-turn action goes to: the step's Manager when it has one, else the Session whose panel is open. Only the target changes; no control is hidden or disabled by `assignee`, because the developer's authority is never scoped by role. */
export const itemTargetSession = (item: Pick<ChecklistItem, 'assignee'>, openSessionId: string): string => item.assignee ?? openSessionId

/** Whether a "Run now" send is accepted: a live agent takes it, and so does a Session Rust starts first (`isWakeableStop`: idle-stopped, `not-started` or no reason). `agent-exited`, `worktree-missing`, `start-failed`, an archived Session and a crashed one are refused, as Rust refuses them. */
export const canRunNowTo = (agentRunning: boolean, stopReason: SessionRuntimeView['stopReason'], terminatedUnexpectedly = false, archived = false): boolean =>
  agentRunning || (!archived && !terminatedUnexpectedly && isWakeableStop(stopReason))

/** Whether "Run with agent" is shown at all; an item the agent is on stays shown, as the in-flight indicator. */
export const showsRunWithAgent = (item: ChecklistItem): boolean => item.agentCompletable && item.owner !== 'human' && item.status !== 'complete'

/** Whether "Run with agent" can be sent: unlike a tick, only a value the developer set counts. */
export const canRunWithAgent = (item: ChecklistItem): boolean => {
  if (!showsRunWithAgent(item) || item.status === 'in_progress' || isWaiting(item)) return false
  return !item.requiresValue || (item.value !== undefined && item.value !== '' && item.valueBy === 'developer')
}

/** The visible label on the one "Run with agent" button, whatever state the item is in. */
export const RUN_WITH_AGENT_LABEL = 'Run with agent'
export const IN_PROGRESS_LABEL = 'Agent is doing this item'
export const NEEDS_VALUE_REASON = 'Needs a value first. Use Needs a value to add one.'
// A value the agent set leaves Value set on the row (no Needs a value button), and Run with agent counts only the developer's own.
export const REPLACE_VALUE_REASON = 'Needs a value you set yourself first. Use Value set to replace the current one.'
export const NOT_RUNNING_REASON = 'The agent is not running, so it cannot take this step.'

/** The button's accessible name: it starts with the visible label (WCAG 2.5.3) and, while the agent has the item, says so in words. */
export const runWithAgentName = (item: ChecklistItem): string => `${RUN_WITH_AGENT_LABEL}: ${item.text}${item.status === 'in_progress' ? ` (${IN_PROGRESS_LABEL})` : ''}`

/** Why "Run with agent" cannot go: the one text the tooltip, the accessible description and the line beside the button share; null when it can, when the button is not shown, or when the agent already has the item. */
export const runWithAgentReason = (item: ChecklistItem, agentRunning: boolean): string | null => {
  if (!showsRunWithAgent(item) || item.status === 'in_progress') return null
  if (isWaiting(item)) return waitingLabel(item.waitingOn ?? [])
  if (!agentRunning) return NOT_RUNNING_REASON
  if (canRunWithAgent(item)) return null
  return needsValueToTick(item) ? NEEDS_VALUE_REASON : REPLACE_VALUE_REASON
}

const encoder = new TextEncoder()

/** The size the Rust caps count. */
export const byteLength = (text: string): number => encoder.encode(text).length

/** The byte cap the form enforces for its mode. */
export const capFor = (mode: ItemFormMode): number => (mode === 'value' ? CHECKLIST_CAPS.maxValueBytes : CHECKLIST_CAPS.maxItemMessageBytes)

/** Where the turn went, in words; a turn sent now needs no line. */
export const deliveryLine = (delivery: ChecklistItemDelivery | 'saved' | 'not_running'): string | null => {
  if (delivery === 'queued') return 'Queued after the current turn'
  if (delivery === 'held') return 'Held until you resume'
  if (delivery === 'saved') return 'Value saved on the item'
  if (delivery === 'not_running') return 'Agent not running'
  return null
}

/** Shown beside the form, not in a tooltip, so a developer without an agent sees why asking is off. */
export const ASK_UNAVAILABLE_REASON = 'The agent is not running, so it cannot be asked. You can still save a value on the item.'

/** Why Send cannot go yet, or null; asking needs a live agent, a value does not. */
export const sendBlock = (mode: ItemFormMode, text: string, agentRunning: boolean, bytes: number = byteLength(text)): string | null => {
  if (text.trim() === '') return 'Type something to send.'
  if (bytes > capFor(mode)) return 'Too long to send.'
  if (mode === 'ask' && !agentRunning) return ASK_UNAVAILABLE_REASON
  return null
}

/** With no agent there is nobody to ask, so a kept or still-open `ask` shows as `value`. */
export const effectiveMode = (mode: ItemFormMode, agentRunning: boolean): ItemFormMode => (mode === 'ask' && !agentRunning ? 'value' : mode)

// Only `prompt-failed` is a failure after the store write; every earlier refusal stored nothing.
const REFUSAL_SENTENCES: Readonly<Record<string, string>> = {
  'prompt-failed': 'The agent did not take it.',
  'agent-not-running': 'The agent is not running.',
  'not-found': 'This item or Session no longer exists.',
  'invalid-argument': 'This cannot be sent as it is.',
  'session-archived': 'This Session is archived.'
}

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The alert after a send that did not go; it says what the developer kept so they know what is safe. */
export const refusalLine = (action: ChecklistItemAction, error: { code: string; message: string }): string => {
  if (error.code === 'restore-failed') return 'Not sent, and the item could not be restored. Check it before you try again.'
  const kept =
    action === 'value'
      ? error.code === 'prompt-failed'
        ? 'Your value is saved on the item.'
        : 'Your value is still in the box.'
      : action === 'ask'
        ? 'Your question is still in the box.'
        : 'The item is unchanged.'
  if (Object.hasOwn(REFUSAL_SENTENCES, error.code)) return `Not sent. ${kept} ${REFUSAL_SENTENCES[error.code]}`
  const reason = error.message.trim()
  return reason === '' ? `Not sent. ${kept}` : `Not sent. ${kept} Reason: ${capitalise(reason)}`
}

interface KeyLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  preventDefault?: () => void
  stopPropagation?: () => void
}

/** Ctrl+Enter, or Cmd+Enter on a Mac, sends from the textarea. */
export const isSendChord = (event: KeyLike): boolean => event.key === 'Enter' && (event.ctrlKey || event.metaKey)

/** Ctrl+Enter sends and Escape closes; both are consumed so the pane around the form does not also act on them. */
export const handleFormKey = (event: KeyLike, actions: { send: () => void; close: () => void }): void => {
  if (isSendChord(event)) {
    event.preventDefault?.()
    actions.send()
  } else if (event.key === 'Escape') {
    event.preventDefault?.()
    event.stopPropagation?.()
    actions.close()
  }
}

/** The label on Send: with no agent a value is saved, not sent. */
export const sendLabel = (mode: ItemFormMode, agentRunning: boolean): string => (mode === 'value' && !agentRunning ? 'Save value' : 'Send')

export interface FocusTarget {
  focus: () => void
}

// The form unmounts on close, so focus must move to the disclosure first or it lands on `<body>`.
/** Closes the form, keeping its draft, and returns focus to the item's disclosure button. */
export const dismissForm = (close: () => void, target: FocusTarget | null): void => {
  close()
  target?.focus()
}

export interface RefocusState {
  focusInsideItem: boolean
  focusOnBody: boolean
}

/** After a send, focus goes back to the trigger only if the developer has not moved on to another control meanwhile. */
export const canRefocusAfterSend = ({ focusInsideItem, focusOnBody }: RefocusState): boolean => focusInsideItem || focusOnBody

/** Runs the send; focus returns to the disclosure only when it went and `stillWanted` agrees, since a refused send keeps the form open. */
export const submitAndRefocus = async (send: () => Promise<boolean>, target: FocusTarget | null, stillWanted: () => boolean = () => true): Promise<void> => {
  if ((await send()) && stillWanted()) target?.focus()
}

/** Focus goes to the textarea only when the form opens, never when an already-open form remounts. */
export const shouldFocusOnOpen = (wasOpen: boolean, open: boolean): boolean => open && !wasOpen

/** The row facts a note was recorded against; a note outlives neither a new revision nor a new status. */
export interface NoteStamp {
  rev: number
  status: ChecklistItem['status']
}

export const isNoteStale = (stamp: NoteStamp, item: NoteStamp): boolean => stamp.rev !== item.rev || stamp.status !== item.status

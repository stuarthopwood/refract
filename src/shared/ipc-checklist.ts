// Checklist panel channels (#2011). `ipc.ts` is at its line cap.

import type { Result } from './ipc'
import type { Actor, Alarm, AutoRun, Checklist, ItemOwner, ItemStatus, TimeBox } from './checklist'

export const IPC_CHECKLIST_REQUESTS = {
  CHECKLIST_GET: 'checklist.get',
  CHECKLIST_MUTATE: 'checklist.mutate',
  CHECKLIST_ITEM_MESSAGE: 'checklist.itemMessage',
  CHECKLIST_SNOOZE: 'checklist.snooze',
  CHECKLIST_RUN_NOW: 'checklist.runNow'
} as const

export const IPC_CHECKLIST_EVENTS = {
  CHECKLIST_UPDATE: 'checklist:update',
  CHECKLIST_ALARM: 'checklist:alarm',
  UI_REVEAL_CHECKLIST_ITEM: 'ui:reveal-checklist-item'
} as const

/** What an `add` or `edit` sets for time: `{ kind: 'none' }` clears the box. */
export type TimeBoxInput = TimeBox | { kind: 'none' }

/** The item an `add` op creates; omitted fields take the engine's defaults. */
export interface ChecklistNewItem {
  text: string
  owner?: ItemOwner
  requiresValue?: boolean
  agentCompletable?: boolean
  group?: string
  dependsOn?: string[]
  timeBox?: TimeBoxInput
  alarm?: Alarm
}

/** One developer edit; `after` null or absent places the item last. */
export type ChecklistOp =
  | { op: 'add'; after?: string | null; item: ChecklistNewItem }
  | {
      op: 'edit'
      id: string
      text?: string
      group?: string
      owner?: ItemOwner
      requiresValue?: boolean
      agentCompletable?: boolean
      /** Replaces the list; `[]` clears it. */
      dependsOn?: string[]
      timeBox?: TimeBoxInput
      alarm?: Alarm
    }
  | { op: 'move'; id: string; after?: string | null }
  | { op: 'remove'; id: string }
  | { op: 'setStatus'; id: string; status: ItemStatus }
  | { op: 'setValue'; id: string; value: string }
  /** Arms a run on a timed step the agent may complete; `null` turns it off. Developer-only. */
  | { op: 'setAutoRun'; id: string; autoRun: AutoRun | null }

/** What the developer sends about one item: a question, a value for the agent, or "do this step". */
export type ChecklistItemAction = 'ask' | 'value' | 'complete'

/** Where the turn went: now, behind a running turn, or held while the Session is paused. */
export type ChecklistItemDelivery = 'sent' | 'queued' | 'held'

/** The turn was sent, plus the checklist as it now stands. */
export interface ChecklistItemSent {
  delivery: ChecklistItemDelivery
  checklist: Checklist
}

/** A refused change: the reason plus the checklist as it now stands, so the panel can resync. */
export interface ChecklistRefusal {
  error: { code: string; message: string }
  checklist: Checklist | null
}

/** Why a change cleared the step's scheduled run; the first reason when several apply, and not per item. */
export type AutoRunClearedReason = 'owner_human' | 'not_agent_completable' | 'time_box_removed' | 'time_box_changed' | 'complete'

/** The applied checklist, with `autoRunCleared` when the change cleared a scheduled run, or a refusal. */
export type ChecklistMutateResult = (Checklist & { autoRunCleared?: AutoRunClearedReason }) | ChecklistRefusal

/** The sent result, or a refusal that carries the checklist to resync from. */
export type ChecklistItemMessageResult = ChecklistItemSent | ChecklistRefusal

/**
 * `checklist:update`: the whole checklist, never a delta; `opened` is set only when the agent created it.
 * Payloads can arrive out of order across writers: drop one whose `checklist.rev` is not above the rev
 * already held for that `checklistId`.
 */
export interface ChecklistUpdatePayload {
  sessionId: string
  checklist: Checklist
  by: Actor
  opened?: true
}

/** `checklist.snooze` answer: the instant the step's alarm sounds again. */
export interface ChecklistSnoozed {
  snoozedUntil: string
}

/** The only snooze lengths the engine accepts. */
export type SnoozeMinutes = 5 | 15

/** `checklist:alarm`: a timed step's bell fired, either ahead of the due instant or at it. */
export interface ChecklistAlarmPayload {
  sessionId: string
  checklistId: string
  itemId: string
  kind: 'warning' | 'due'
  text: string
  dueAt: string
}

/** `ui:reveal-checklist-item`: the user clicked an alarm's OS notification; the Session is already switched. */
export interface ChecklistRevealPayload {
  sessionId: string
  itemId: string
}

/** `checklist.get`: the Session's active checklist (null when it has none) and the tool-refused flag. */
export interface ChecklistGetResult {
  checklist: Checklist | null
  /** True when the agent was refused the checklist tool, so no checklist can be created. */
  toolUnavailable: boolean
}

export interface ChecklistApi {
  get(sessionId: string): Promise<Result<ChecklistGetResult>>
  /** A repeated `requestId` returns the current checklist without applying again. */
  mutate(
    sessionId: string,
    checklistId: string,
    baseRev: number,
    requestId: string | null,
    op: ChecklistOp
  ): Promise<Result<ChecklistMutateResult>>
  /** Sends one item action to the Session's agent; a send the Session refuses is an error Result. */
  itemMessage(
    sessionId: string,
    checklistId: string,
    itemId: string,
    baseRev: number,
    action: ChecklistItemAction,
    text?: string
  ): Promise<Result<ChecklistItemMessageResult>>
  /**
   * Runs an armed, ran or missed step now: the same turn as `itemMessage` `complete`, tagged `runNow`
   * and delivered as a steer. Refuses a complete or non-agent-completable step.
   */
  runNow(sessionId: string, checklistId: string, itemId: string, baseRev: number): Promise<Result<ChecklistItemMessageResult>>
  /** Re-alerts after 5 or 15 minutes; never changes the checklist `rev`. */
  snooze(sessionId: string, checklistId: string, itemId: string, minutes: SnoozeMinutes): Promise<Result<ChecklistSnoozed>>
  onUpdate(handler: (payload: ChecklistUpdatePayload) => void): () => void
  onAlarm(handler: (payload: ChecklistAlarmPayload) => void): () => void
  onReveal(handler: (payload: ChecklistRevealPayload) => void): () => void
}

declare module './ipc' {
  interface RefractApi {
    checklist: ChecklistApi
  }
}

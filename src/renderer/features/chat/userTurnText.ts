import type { MessageSource, TranscriptItem } from '../../../shared/model'

type UserTurn = Pick<Extract<TranscriptItem, { kind: 'user' }>, 'text' | 'source'>

export const CHECKLIST_COMPLETE_COPY = 'Asked the agent to complete this step'

const TRIGGER_LABEL = { scheduled: 'Scheduled', runNow: 'Run now' } as const

/** The prefix a checklist card shows for a turn the checklist started, or null for a click on Do this step and for an old turn with no trigger. */
export function checklistTriggerLabel(source: MessageSource | undefined): string | null {
  return source?.kind === 'checklist-item' && source.trigger !== undefined ? TRIGGER_LABEL[source.trigger] : null
}

/**
 * The words a user turn shows. A complete click's stored text is the agent-facing instruction, so
 * the bubble, outline and Find all say what the click did instead; keyed on the source, not on
 * the text being empty. A scheduled or Run now turn names its trigger first.
 */
export function userTurnText(item: UserTurn): string {
  const { source } = item
  if (source?.kind !== 'checklist-item' || source.action !== 'complete') return item.text
  const label = checklistTriggerLabel(source)
  return label === null ? CHECKLIST_COMPLETE_COPY : `${label}: ${CHECKLIST_COMPLETE_COPY.charAt(0).toLowerCase()}${CHECKLIST_COMPLETE_COPY.slice(1)}`
}

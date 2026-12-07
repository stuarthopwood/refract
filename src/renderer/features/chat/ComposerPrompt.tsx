import { usePersonalAgentName } from '@/features/personal-agent/usePersonalAgentName'
import { composerMessageLabel } from '@/features/personal-agent/personal-agent-wording'
import { useSessionsStore } from '@/state'
import { SIDE_QUESTION_LABEL } from './composer-mode'

/** The empty composer's first line: the mode, the queued follow-up hint, or who the message goes to. */
export function composerPromptText(opts: { sideQuestion: boolean; enterQueuedFollowUp: boolean; personalAgentName: string | null }): string {
  if (opts.sideQuestion) return SIDE_QUESTION_LABEL
  if (opts.enterQueuedFollowUp) return 'Enter: send next queued'
  return composerMessageLabel(opts.personalAgentName)
}

/** Draws that line; the Personal Agent's own composer reads its live name so a rename shows at once. */
export function ComposerPrompt({ sessionId, sideQuestion, enterQueuedFollowUp }: { sessionId: string; sideQuestion: boolean; enterQueuedFollowUp: boolean }) {
  const isPersonal = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.kind === 'personal')
  const name = usePersonalAgentName()
  return <span className="min-w-0 truncate">{composerPromptText({ sideQuestion, enterQueuedFollowUp, personalAgentName: isPersonal ? name : null })}</span>
}

// The words of the styled prewalk notice rows (#2563, FR-595, FR-596) and their tooltip text.
import { PREWALK_ARM_THRESHOLD, type PrewalkNotice } from '../../../shared/prewalkNotice'

export const SUGGEST_QUESTION = 'I feel this should be planned out first then implemented. Would you like me to do that?'

const SENTENCE = {
  armed: "I'll plan this first, then hand the build to a cheaper model.",
  direct: "I'll answer this myself.",
  primary: "I'll carry on with the main model.",
  'below-threshold': "I'll carry on as normal; a plan wasn't worth it here.",
  suggested: SUGGEST_QUESTION
} as const satisfies Record<PrewalkNotice['outcome'], string>

export function prewalkSentence(notice: PrewalkNotice): string {
  return SENTENCE[notice.outcome]
}

/** Plan -> Task chips for the outcomes that plan, the Default chip for the ones that do not. */
export function prewalkPlans(notice: PrewalkNotice): boolean {
  return notice.outcome === 'armed' || notice.outcome === 'suggested'
}

/** Score, threshold and target where the notice carries them, then OMP's own words. */
export function prewalkDetails(notice: PrewalkNotice, raw: string): string {
  const parts: string[] = []
  if ('score' in notice) parts.push(`Score ${notice.score}, arms at ${PREWALK_ARM_THRESHOLD}.`)
  const target = notice.outcome === 'armed' ? notice.target : notice.outcome === 'suggested' ? notice.escalateTarget : undefined
  if (target) parts.push(`Target: ${target}.`)
  parts.push(`OMP said: ${raw}`)
  return parts.join(' ')
}

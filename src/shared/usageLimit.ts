/** `get_state.usageLimit`: the stage OMP entered, when it resets (epoch seconds) and, for wrap-up, the share of the allowance left. */
export interface UsageLimit {
  stage: string
  resetsAtSec: number
  allowanceLeftPercent?: number
}

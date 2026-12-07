/** The disclosure ids a tool call, a tool group and the Subagents card keep in `useStageToggleStore`, so Find can open the row that hides a match. */
export const toolCallToggleRowId = (itemId: string): string => `tool:${itemId}`
export const toolGroupToggleRowId = (groupId: string): string => `tool-group:${groupId}`
/** The Subagents card's own disclosure, keyed by its first Stage. */
export const chainToggleRowId = (firstStageId: string): string => `chain:${firstStageId}`
/** A Stage's own toggle key; `card:` keeps it apart from the panel's `panel:` keys (FR-150 d). */
export const stageToggleRowId = (stageId: string): string => `card:${stageId}`
/** The fold row standing for a run of older done Stages, keyed by the run's first Stage. */
export const stageFoldToggleRowId = (firstStageId: string): string => `fold:${firstStageId}`

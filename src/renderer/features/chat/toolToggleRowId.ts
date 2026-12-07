/** The disclosure ids a tool call and a tool group keep in `useStageToggleStore`, so Find can open the row that hides a match. */
export const toolCallToggleRowId = (itemId: string): string => `tool:${itemId}`
export const toolGroupToggleRowId = (groupId: string): string => `tool-group:${groupId}`

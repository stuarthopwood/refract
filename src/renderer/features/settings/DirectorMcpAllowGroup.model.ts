// The host refuses these too (`invalid-argument`); checking first puts the reason beside the field without a round trip.
const MCP_PREFIX = 'mcp__'
const MAX_NAME_LENGTH = 256

/** The message for a trimmed tool name the allow list cannot hold, or null when it is fine. */
export function mcpToolNameError(name: string): string | null {
  if (!name.startsWith(MCP_PREFIX)) return `A tool name starts with ${MCP_PREFIX}, for example ${MCP_PREFIX}server__tool.`
  if (name.length > MAX_NAME_LENGTH) return `A tool name is at most ${MAX_NAME_LENGTH} characters.`
  return null
}

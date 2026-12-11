/** One MCP server's switches; a missing switch means on (#2155). */
export interface McpServerPolicy { enabled?: boolean; instructions?: boolean }
/** Server name to its switches; a server with no entry is on and on. */
export type McpPolicy = Record<string, McpServerPolicy>;
/** Which of a server's two switches a write sets. */
export type McpPolicySwitch = 'enabled' | 'instructions';
/** A Settings row: names, flags and fixed reasons only, never a command, env value, header or token. */
export interface McpServerRow {
  name: string;
  /** False for a server seen only in a Session's tool list: it has no entry to copy. */
  fromNativeFiles: boolean;
  /** `null` is "unknown": no Session has reported a tool list yet. */
  toolCount: number | null;
  /** Effective switches for the asked Project, or the global default. */
  enabled: boolean;
  instructions: boolean;
  /** Why the switches cannot take effect for this server, or `null`. */
  unavailableReason: string | null;
}
export interface McpProjectPolicy { repositoryId: string; policy: McpPolicy }
export interface McpPolicyView {
  global: McpPolicy;
  projects: McpProjectPolicy[];
  servers: McpServerRow[];
  /** Set when the asked Project's repository owns its `.omp/mcp.json`, so no switch here has an effect (FR-247). */
  unavailableReason?: string | null;
}

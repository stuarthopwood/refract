// Agent personas (#2675, FR-740 to FR-759): the display name and title Refract gives an agent, the
// two Settings fields, and the optional field on a Manager Session row. Kept out of model.ts and
// ipc.ts, which are at their file-size caps.

export type AgentPersonaTone = 'serious' | 'normal' | 'silly';

export const AGENT_PERSONA_TONES: readonly AgentPersonaTone[] = ['serious', 'normal', 'silly'];

/** What the UI shows for an agent: the full name ("Priya Shah") and a title ("Test lead"). */
export interface AgentPersona {
  displayName: string;
  title: string;
}

// Module augmentation: the settings row, the agent summary and the session list row gain the fields.
declare module './model' {
  interface Settings {
    /** Default on. Off shows the names OMP gave. */
    agentPersonas: boolean;
    /** Default `'normal'`; used for agents named afterwards. */
    agentPersonaTone: AgentPersonaTone;
  }
  interface SubagentSummary {
    /** Null when personas are off or the agent keeps a name the agent chose. */
    persona: AgentPersona | null;
    /** The name OMP knows the agent by; the tooltip shows it next to a persona. */
    ompId: string;
  }
}

declare module './ipc' {
  interface SessionSummaryFields {
    /** Set only for Manager Sessions. */
    persona?: AgentPersona | null;
  }
}

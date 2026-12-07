// Every sentence that names the Personal Agent, in one place so a rename shows the same name on every surface
// and the refusal copy stays identical to the Rust side (specs/153-.../contracts).

/** The role said after the name in the pinned row's accessible name. */
export const PERSONAL_AGENT_ROLE = 'Personal Agent'

/** The live-region sentence while the first-use placeholder creates the Session. */
export function startingPersonalAgentAnnouncement(name: string): string {
  return `Starting ${name}`
}

/** The composer's visible prompt: the agent's name for the Personal Agent, "the agent" for a Project Session. */
export function composerMessageLabel(personalAgentName: string | null): string {
  return `Message ${personalAgentName ?? 'the agent'}`
}

/** The repo-only empty state's sentence for the Personal Agent. */
export function notLinkedToProjectText(name: string): string {
  return `${name} isn't linked to a Project, so there are no changes, files, or pull requests to show.`
}

/** Said when an action the Personal Agent never takes is offered or attempted; the verb phrase is the Rust one. */
export function personalAgentProtectedReason(name: string, verb = 'archived or deleted'): string {
  return `${name} (your Personal Agent) can't be ${verb}.`
}

/** The accessible name of the Settings switch for inbound messages. */
export function messageableSwitchLabel(name: string): string {
  return `Let other Sessions message ${name}`
}

# The Personal Agent accepts messages from other Sessions

Status: Accepted. Date: 2026-12-01. Decider: Stuart (issue #2510 grill).

Until now no agent Session tool could see or reach the **Personal Agent**. Issue #2510 lets other **Sessions** message it by name, so it needs an explicit rule about what they can and cannot do to it.

**Context:**

- Every Session tool excludes the Personal Agent today. `is_personal` (`src-tauri/src/agent_tools/sessions.rs`, line 240) treats any summary whose `kind` is not `project` as Personal, so it fails closed. `list_value` filters on it (line 218), `find_listed` filters on it (line 346), and `check_target` in `src-tauri/src/agent_tools/sessions_send.rs` (line 51) rejects it as a message target with "no Session has id".
- The developer wants other agents to talk to their Personal Agent by its name.
- The Personal Agent runs from the home folder with no **Worktree** and holds tools across every **Project**, so a message that steers it can reach further than a message to one Project Session.

**Decision:**

- **Listed and messageable.** `refract_list_sessions` lists the Personal Agent, and `refract_send_session_message` can target it.
- **Behind a Settings switch.** Settings gains "Let other Sessions message <name>", where `<name>` is the Personal Agent's display name. It is on by default. When it is off, the Personal Agent is excluded exactly as it is today.
- **Status and lifecycle stay blocked.** `refract_get_session_status` and every lifecycle tool (stop, pause, archive, delete) keep excluding the Personal Agent, whatever the switch says.
- **Treated as peer input.** A message arrives in the peer envelope, labelled with the sender, and the Personal Agent handles it as peer input under its own approval mode.

**Considered options:**

- Keep the Personal Agent excluded everywhere. Rejected: it is the behaviour the developer asked to change.
- Allow messages with no switch. Rejected: the developer would have no way to close the channel.
- Allow every tool, including lifecycle. Rejected: another Session could stop, archive or delete the Personal Agent.

**Consequences:**

- A Project Session can try to steer the Personal Agent. The mitigations are the sender label in the envelope, the Personal Agent's own approval mode, the switch, and the blocked lifecycle tools.
- `is_personal` no longer means "never listed". The list and send paths read the switch; the status and lifecycle paths keep the unconditional exclusion.
- Revisit this ADR if the Personal Agent gains tools that its approval mode cannot gate.

**Addendum 2026-12-07 (reply path and refusal copy; delta grill with Stuart, issue #2510 decisions 7 and 8):**

- **The Personal Agent can reply.** With the switch on, it can answer a Session that messaged it with `refract_send_session_message` to the `session` id in the peer envelope. It still cannot status or run lifecycle tools on any Session, and lifecycle tools still refuse it both ways.
- **Reach is settled.** On `main` the Personal Agent already lists and messages every Project Session as a caller. Stuart decided on 2026-12-07 to keep that reach (spec 153, Clarification 8). Nothing here narrows it.
- **Refusals name the agent and keep the role**, for example "Skippy (your Personal Agent) can't be archived or deleted.", in the renderer and in the agent-tool refusals for stop, pause, archive and delete.
- **Its messages are marked.** An envelope sent by the Personal Agent carries a trailing `personal="true"` attribute. The marker comes from the sender's registry `kind`, never from model input, and no name, id or body can produce it, so a Project Session that takes the Personal Agent's name cannot pose as it. While the switch is on, every Project Session's launch rules say only a message whose envelope carries `personal="true"` comes from the Personal Agent.

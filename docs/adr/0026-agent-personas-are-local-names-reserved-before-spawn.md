# Agent personas are local names reserved before spawn

Status: Accepted. Date: 2026-12-05. Decider: Stuart (#2675 grill, epic #2671).

Refract gives each agent an **Agent persona**: a display name and a title, such as "Priya Shah, Test lead". A persona has to be unique among the agents running in a **Project**, and `omp` picks a subagent's name when the agent calls `task`. So the name has to exist before the spawn, and it has to be cheap and predictable.

**Decision:**

- Names come from three local curated lists, one per **Tone**, compiled into the app (`src-tauri/src/personas/names_*.rs`). No model call and no network. The lists share no first name, and each holds at least 120. When a tone's list is exhausted, a numeral suffix keeps names unique (FR-747, FR-748).
- The title comes from the agent type first, then from keywords in the task text, then a generic "Staff" (FR-749).
- A per-Project, in-memory registry holds reserved and running personas (`personas/registry.rs`, with the Session wiring in `session/manager_personas.rs`). A first name is unique within a Project, compared without case. A name frees when its agent reaches a terminal status, its Session stops, pauses or is archived, or the app quits. An unclaimed reservation frees itself after 5 minutes (FR-744 to FR-746).
- The spawning agent reserves before it spawns. The host tool `refract_staff_names` returns `{ personas, tone, names: [{ taskName, displayName, title }] }`, and the agent uses each `taskName` as the `task` name. The registry claims a reservation when a subagent arrives with that name. `resources/refract-staff-rules.md` tells the agent to call the tool first (FR-742, FR-756).
- With **Agent personas** off, the tool stays registered and answers `personas: false` with no names, because host tools are fixed at launch and a setting change must not need a restart (FR-741).
- A subagent that arrives with an `omp` fallback name (shape `^[A-Z][a-z]+[0-9]{2,6}$`, for example `Flake2668`) gets a persona from Refract for display only. Its `omp` id stays in the tooltip (FR-750).
- A **Manager** persona is stored on its **Session** and passed to `omp` as `--agent-name <taskName>` when the installed `omp` supports the flag. Staff personas are not stored; the registry starts empty after a restart (FR-754, FR-755, FR-757).

**Spike result (T1810, `omp` 19.4.3 and 19.4.4 source, [FINDINGS](../spike/FINDINGS.md) item 70, 2026-12-04):**

- `--agent-name` exists from 19.4.3. The installed 19.4.1 has no such flag.
- The flag only sets the name that rule `agents` scoping matches. Nothing in `get_state`, the `task` parent record or the transcript is expected to carry it. That is read from source and not yet observed over RPC.
- The value is trimmed and lowercased with no charset check, so Refract sends only `[A-Za-z0-9_-]`, at most 48 characters.
- A `task` name of letters, digits, `_` and `-`, at most 48 long, comes back exactly. Refract's task names are at most 32 characters (FR-743).
- So the Manager persona shown in Refract comes from Refract's own registry. The flag is passed for rule scoping only; a launch on an older or unknown version starts without it and is never an error.

**Considered options:**

- Names written by a model call. Rejected: it adds latency and cost per spawn, and the result can repeat or offend.
- Assign names after the spawn, from the `task` fallback names. Rejected as the main path: the agent would not know its own name, and `task` names are fixed at the call. It stays as the display-only fallback for subagents that skip the tool.
- A `<Persona><Issue><Task>` composite name with a catalog (issue #2078). Rejected and superseded: the composite is long and breaks the 32-character task-name limit.
- A global registry across Projects. Rejected: two Projects never meet, so a shared one only shrinks the lists.
- Relying on `--agent-name` for display. Rejected by the spike: it is not shown anywhere Refract reads.

**Consequences:**

- Uniqueness depends on the agent calling the tool. Staff that skip it still get a display persona, but only by assignment, and the name is not the `task` name.
- The registry is in memory, so a restart loses Staff personas; only a Manager's persona survives.
- A live check on a 19.4.3 or newer binary is still open and belongs to the T1823 scratch run.

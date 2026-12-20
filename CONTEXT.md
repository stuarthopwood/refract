# Refract
**Goal strip**:
The line under the Subagents card header that shows the **Overall goal** with a target glyph, clamped to two lines, with the full text in a tooltip. It is not rendered when the goal is absent, and it never derives a fallback (issue #1926, FR-146).
_Avoid_: banner, summary bar, subtitle


Refract is a desktop app for working with a coding agent, one isolated copy of a project per unit of work. This file is the shared vocabulary for specs, plans, and code.

## Language

**Project**:
A local git checkout the developer added to Refract, either an existing folder or a clone of a **GitHub repository**. Owns zero or more **Sessions**.
_Avoid_: Repository, repo, workspace (in UI text; code identifiers keep `repository`)

**GitHub repository**:
The remote copy of a **Project** on GitHub: what a **Project** is cloned from, and where its pull requests and issues live. A **Project** has zero or one **GitHub repository**.
_Avoid_: Project (for the remote side), remote (alone)

**Project colour**:
An optional colour the developer chooses for a **Project**, shown on its header in the session list. None until chosen.
_Avoid_: Accent, tag colour, label colour

**MCP policy**:
Per MCP server, whether it is enabled and whether it sends its instructions to the model, set as a global default in Settings with an optional per-**Project** override (#2155). Refract applies it by writing an untracked `.omp/mcp.json` into each **Session**'s **Worktree** at start and resume; it never edits the user's own OMP config, and a change reaches new and restarted **Sessions** only. A **Project** whose repository owns `.omp/mcp.json` has no policy, and Settings says why.
_Avoid_: MCP settings, tool filter

**Session**:
One unit of work: a **Worktree** plus the **Conversations** held in it. One entry in the session list; lives until the developer archives or deletes it. A **Project** has many **Sessions**; a **Session** has exactly one **Worktree**, except the **Personal Agent**, which belongs to no **Project** and has none. Its display name is independent of its branch and worktree folder name: renaming never touches either, and the new name shows everywhere at once (list, chat header, branch picker, notifications).
_Avoid_: Task, thread, chat (for the whole unit)

**Session instructions**:
Optional text the developer gives one **Session** (#3054, proposed): a role such as "gather facts and check for duplicates before filing", folded into the Session's launch rules file and applied from the next launch. It steers the agent; an optional read-only tool profile is what enforces "never change code".
_Avoid_: persona (that is the Personal Agent's display name, #2675), system prompt (it is one part of the rules file)

**Personal Agent**:
The single built-in **Session** not linked to a **Project**: a general-purpose chat agent for questions and side work, run from the developer's home folder with no **Worktree**. Exactly one; opened from the launcher button above the **Projects** list, and created the first time it is opened. Its display name is the **Agent name**; "Personal Agent" stays the role term (#2510). It cannot be archived or deleted; it can be stopped, started, paused and renamed, and can hold many **Conversations**. Repo-only features (git changes, file explorer, pull requests, diff, **Worktree** actions) show disabled in it. With the Settings switch on (the default), other **Sessions** can list and message it by name and it can reply to the sender; its messages arrive in an envelope marked `personal="true"`, which no name, id or body can forge; status and lifecycle tools always refuse it (ADR 0021).
_Avoid_: My Agent (the default **Agent name**, not a second term), project-less session, chatbot, assistant

**Agent name**:
The **Personal Agent**'s display name: its **Session** name, default "My Agent", 1 to 40 trimmed characters with no control characters. Renaming the **Session** and editing the Settings Name field change the same value. It replaces generic wording wherever the agent itself is meant (pinned row and its accessible name "<name>, Personal Agent", composer placeholder, empty states, refusal copy "<name> (your Personal Agent) can't be archived or deleted."), appears in the agent's own launch rules and in every **Project** **Session**'s rules, and is independent of a **Character** pack's name (#2510).
_Avoid_: persona name, character name (a pack's name is a different thing)

**Agent orb**:
The small animated, decorative mark that shows the **Personal Agent**'s state (idle, thinking, working, waiting on you, error) in the chat, on the composer status line and on its **Session** row (#2061). Pure CSS or SVG, `aria-hidden`, shown for the **Personal Agent** only; each of the three placements has its own Settings switch. Once #2512 lands, the **Character** replaces the per-reply orb in the chat; the **Session** row keeps the orb.
_Avoid_: avatar, mascot, status dot (a **Session**'s state icon is a different control)

**Character**:
The **Personal Agent**'s animated figure in the bottom-right of its chat pane, showing one of 14 emotions: 7 rest poses and 7 reactions. It is one of six transparent PNG frames drawn on a canvas by a strip-warp animator (bob, squash, breathing, blink, eye and mouth distortion); a Rust state machine turns the **Session**'s lifecycle into the emotion and sends it as `avatar:state` (#2515, ADR 0027). The renderer only draws what it is told.
_Avoid_: mascot, avatar

**Character pack**:
Six PNG frames plus a manifest JSON that maps each of the 14 emotions to a frame and names the face landmarks; Rust validates the manifest (unknown fields rejected) before the renderer sees it. One default pack ships with the app (#2512); the developer's own packs, in `<data dir>/characters/`, arrive with #2514. A pack's name is independent of the **Personal Agent**'s name.

**Voice provider**:
Where one voice mode gets its speech: **Local** (the `refract-voice` sidecar, no audio leaves the machine) or **Gemini** (Google's cloud API, audio is sent to Google). Live, Dictation and Spoken replies each choose a provider on their own; Gemini is the default for a mode when a Gemini API key is set, and Local when it is not (ADR 0028). The API key lives in Windows Credential Manager and the connection is opened by Rust, never the renderer. A failure shows an inline error with "Use local this time"; there is no silent fallback.
_Avoid_: engine, backend (for the choice between Local and Gemini)

**Voice persona**:
The optional text in Settings > Personal Agent that Gemini Live receives as its system instruction, ahead of the `ask_personal_agent` tool description. It is stored only in the developer's local settings, never in the repository or shipped defaults; empty means the built-in default (a warm, helpful, gender-neutral AI assistant). It is separate from the **Agent name** and the **Character** (#2931).
_Avoid_: personality, character (a **Character** is the animated figure)

**Child Session**:
A **Session** created by another Session's agent (#1304), linked to that parent and nested under it in the session list. Has its own **Worktree** and branch; otherwise a full Session the developer can open, message, stop and archive. Nesting goes to depth 3 (developer-created Session is depth 1, its child 2, a grandchild 3); a parent has at most 4 live children; a Session at depth 3 cannot create a child. Rust enforces both limits (#1859). Not a **Subagent**, which runs inside its parent's Worktree through OMP's `task` tool and is not a Session.
_Avoid_: Sub-session, nested session, spawned session

**Lane**:
A direct live **Child Session** of any parent Session, counted as "N lanes" on the row's line-2 rail (#2787). Distinct from a dev worker lane (a delegated build lane with its own worktree and PR).
_Avoid_: Worker session

**Own tree**:
A calling agent's **Session** plus its descendant **Child Sessions** (ADR 0009). An agent's changes to Sessions in its own tree run without the approval card; changes to siblings, parents and other roots raise it.
_Avoid_: Subtree, family

**Live child**:
A **Child Session** that is not archived. Stopped and hidden children are live and count toward a parent's limit of 4.
_Avoid_: Active child

**Parent Session**:
The **Session** a **Child Session** is linked to. Shows its live child count and, while collapsed, a **Roll-up** in the session list. Archiving it with live children asks whether to archive them too (#1862).
_Avoid_: Root session (a Parent Session can itself be a Child Session)

**Session tree**:
The nested rows a **Project** group draws from `parentSessionId` links: each **Child Session** is indented under its **Parent Session**, a parent can be collapsed, and a child whose parent is archived, hidden or in another Project shows at the top level with a "from <parent>" line (#1862). Not an **Own tree**, which is an approval scope.
_Avoid_: Hierarchy, family

**Roll-up**:
The text on a collapsed **Parent Session** counting hidden descendants needing the developer, for example "2 children, 1 needs you".
_Avoid_: Badge, summary

**Tool channel**:
How Refract gives an agent its own tools (#1193, ADR 0007): each launch registers **Host tools** with OMP over the RPC stream, Refract routes each call to the renderer and back, and a failure returns to the agent as a tool error, never a toast. The tools registered depend on the **Session**'s role and depth.
_Avoid_: MCP server (the reserved fallback, not built), plugin, bridge

**Host tool**:
A tool Refract registers with OMP for one launch, named `refract_<name>` (for example `refract_open_panel`), and serves itself. OMP calls it; Refract answers.
_Avoid_: custom tool, extension tool

**Session message**:
A user turn one **Session**'s agent sends to another **Session** through `send_session_message`, labelled with the sending **Session**. Never the developer's instruction and never an approval (ADR 0008).
_Avoid_: Agent message, cross-session prompt

**Panel action**:
A named operation a right-pane panel declares for the agent: name, description, input schema and whether it changes something. A mutating one asks the developer first through the approval card; reading and navigating ones run immediately.
_Avoid_: panel command, panel API

**Session status**:
The one state shown for a **Session** by the shared status icon and its word: Working, Needs you, Paused, Stopped, Unread response or Idle, in that order of precedence.
_Avoid_: state dot, status badge

**Chat row spacing**:
The Settings choice (Appearance) between **Tight** (4px), **Compact** (8px, default) and **Comfy** (16px) for the gap between consecutive bookkeeping rows in the transcript (#1300). Turn and message gaps stay 24px.
_Avoid_: row density (in UI copy)

**Status style**:
The Settings choice (Appearance, "Session status style") between **Icons** (default) and **Dots** for how the shared status icon draws a **Session status**. Every state is colour-coded in its state colour in both styles, including Working (Icons tints the spinner with `--state-working`); Dots keep a shape cue per state so colour is never the only signal. Applies live, to the shared status icon only (not the Subagent panel or Transcript icons), and previews all five states.
_Avoid_: status mode, dot mode

**Paused**:
The **Session status** of a **Session** the developer paused. Refract holds its queued messages, goal continuation and new sends until resume; shows Pausing… until the running turn ends. Pause also cancels the Session's running **Subagents** at once and any the agent starts while paused; Resume revives none and posts a notice naming what was cancelled. Persists across restarts and never resumes on its own.
_Avoid_: suspended, frozen

**Remote access**:
The **Session** header button that would let the developer share a live **Session** with guests through omp's `/collab`. Shown only while the **Session**'s own omp reports a collab host surface; omp 18.22.2 reports none over RPC, so it is hidden everywhere today. `/collab`, `/join` and `/leave` are refused in the composer and never reach the model (spec 001, FR-340 to FR-341).
_Avoid_: share link, live share, collab room

**Unread response**:
The **Session status** of an idle **Session** whose latest reply the developer has not seen, because it finished while the **Session** was not shown in a **Chat pane**. Clears when the **Session** is shown; drawn by the shared status icon in place of Idle. A **Chat collapse** does not count as "not shown": the **Session** stays marked as shown, so it never becomes an **Unread response** while chat is hidden (spec 137, FR-034).
_Avoid_: response ready, unread dot, response indicator, new message

**Archive**:
Move a **Session** out of the main list into the Archived group, keeping its **Worktree** and **Conversations** intact; reversible. Stops the agent. The default way to finish with a **Session**.
_Avoid_: Close, remove (ambiguous with delete)

**Hide** / **Hidden Session** (issue #748):
Remove a **Session** from the session list only (`hiddenAt`, independent of **Archive**). Nothing stops: the agent keeps running, the **Session** stays searchable (tagged Hidden) and in Manage sessions, and never resurfaces on its own, even when it needs you; the Show hidden toggle carries a badge counting hidden **Sessions** needing attention. Reversible with Unhide or the Hide toast's Undo.
_Avoid_: Mute (Hide does not silence notifications), archive (separate flag)

**Delete**:
Permanently remove a **Session**, its **Worktree**, and its **Conversations**. A manual Delete asks first, naming what will be lost (uncommitted changes, unpushed commits); **Session cleanup** deletes without asking, but only Sessions it archived itself that pass the same safety checks (issue #476).
_Avoid_: Remove, discard

**Session cleanup**:
Automatic housekeeping in Settings > Sessions: **Archives** a **Session** whose pull request merged once inactive for a chosen number of days and, if a delete period is chosen, later **Deletes** the Sessions it archived. Never touches a Session archived by hand (issue #476).
_Avoid_: Auto-cleanup, garbage collection, reaping

**Scratch root**:
The one `<system temp folder>/refract-scratch/` folder that holds every scratch file or folder the shipped app creates, owned by `src-tauri/src/scratch.rs`. Each folder is named `<pid>-<label>-<uuid>`, is removed when its owner finishes, and is swept at start if an old run left it behind (issue #1972). It is in the system temp folder so the OS and disk cleaners can reclaim it, and it is never the data folder.
_Avoid_: temp folder (that is the parent), cache, data folder

**Pre-installed item**:
A command, skill or hook that ships with Refract and that the developer can edit and disable, kept in Refract's data folder under `preinstalled/` and never in omp's agent dir (issue #2050, [ADR 0018](docs/adr/0018-pre-installed-items.md)). A **command** is a prompt macro (a name, a description and a canned prompt) sent as the user turn; a **skill** is a `SKILL.md` folder; a **hook** is a JS module that binds omp events. Names resolve native, then OMP builtin, then pre-installed, then the developer's own. Each is marked **Default** (shipped by Refract) or **Added by you**, an edit is never overwritten by an upgrade, and disabling never deletes it.
_Avoid_: bundled command, built-in (OMP's builtins are a different layer), plugin, extension (OMP's term for a hook that draws UI)

**Group header**:
The collapsible header above one Project's Sessions in the session list, shared by the Archived group.
_Avoid_: repository header, section header

**Activity line**:
The second line of a Session row: what the agent is doing now while working or waiting (#526), otherwise a metadata rail (the persona name and title, "N subagents" and "N lanes", each left out when empty, joined by " · ", #2787) followed by the Session's branch. Derived from the same activity as the composer's current-work banner (one shared derive), for every Session including the open one; the Settings > Appearance **Activity text** choice (Plain or Playful) applies to both. Playful only replaces the generic "Working…" line.
_Avoid_: status line (from PR #877 on, **Status line** is the composer row), sub-line, codename.

**Waiting marker**:
The status icon on a collapsed Group header showing the most urgent state among the Sessions it hides: Needs you, then Terminated unexpectedly, then Unread response.
_Avoid_: badge, dot, hidden-state marker (Hidden is #748's term), alert (#560's term)

**Alert row**:
A quiet, single-line notice directly under the profile item, naming one condition (low memory, an unverified omp version) with one text action and a small dismiss-for-the-run control. Never boxed or pill-shaped like a badge, and never part of a status bar (the app has none).
_Avoid_: alert bar, notice banner, status bar

**Worktree**:
The isolated checkout of a **Project** a **Session** works in. Created by Refract when the **Session** is created.
_Avoid_: Branch, folder, clone

**Base branch**:
The branch a new **Session**'s **Worktree** branches from. One-click creation uses the **Project**'s default branch; the branch button opens a picker with the default preselected. Any branch can be a Base branch, including another **Session**'s branch, which the picker lists under that **Session**'s name.
_Avoid_: Parent branch, source branch

**Approval mode**:
The app-wide setting for how much the agent may do without asking: **Ask** (prompts for file changes and commands), **Ask and remember** (as Ask, and remembers approved files and folders), **Edit freely** (prompts only for commands), or **Auto** (never prompts). Applies to every **Session**; reads are never prompted.
_Avoid_: Permission level, yolo (internal OMP name for Auto)

**Queued panel**:
The panel above the message box listing messages waiting to send, one row each with Send now and Remove (#1145). Sits below the pinned Todo panel; shows only while something is queued.
_Avoid_: Queue chips, queued pills

**Status banner**:
A pinned, non-modal strip above the message box reporting routine, non-problem activity, such as running background agents (#865). It is the `status` feedback channel in `docs/design/patterns.md`, distinct from a Banner, which reports a problem and stays until fixed.
_Avoid_: Telemetry dock

**Conversation**:
One continuous exchange with the agent inside a **Session**. A **Session** has many **Conversations**, one current; starting a fresh one keeps the same **Session** and **Worktree** and keeps earlier ones reachable as history. An agent lists, starts and switches Conversations in its own or another **Session** with the `list_conversations`, `new_conversation` and `switch_conversation` tools (#1861); a start or switch aimed at a running turn is a **Queued handoff**.
_Avoid_: Session (in the agent's own sense), transcript

**Handoff note**:
The first message of a **Conversation** an agent started on its own **Session**. The transcript labels it as coming from the previous **Conversation**.

**Queued handoff**:
A start or switch of a **Conversation** an agent asked for while a turn was running. Waits for that turn to settle; dropped if the turn or the **Session** stops first.

**Conversation retention**:
A Settings option, off by default, that deletes **Conversations** untouched for N days after a preview. Never deletes a **Session**'s current **Conversation** (issue #2161).

**Orphan sweep**:
A one-off removal of OMP session log folders whose **Session** no longer exists, limited to folders Refract can tie to a deleted Refract **Session** (issue #2161).

**Status line**:
The row between the transcript and the message box (spec 004), spanning the chat column's full width: one **Readout** per glanceable fact about a **Chat pane**'s **Session**'s current state -- Changes, Context window usage, Turn time, Current time, Pull request, Subagents, or Todo progress -- live, each hidden entirely or reading "Not available" per its own rule, never conveyed by colour alone. Plain text, no boxes (2026-10-15 grill, issue #564): a read-only Readout is an icon plus text with no border or fill; one that opens something (Pull request, Subagents) is a quiet text button with a hover background and no border. Which kinds show is chosen per-kind in Settings; each pane of a **Split** reads its own Session's data independently. Two health readouts, "RPC slow" and "Agent memory high" (#561, spec 044), are degraded-only: they render nothing, and reserve no space, until the Session's agent is degraded, and have no Settings row.
_Avoid_: Readout chip, chip row, Status chip, badge (for this row specifically)

**Alarm**:
A one-shot reminder set from the **Status line**'s Current time readout (issue #1426, spec 072): a time and an optional label. Fires once, as an OS notification plus an in-app toast when the window is focused, then stays listed as Fired until edited or deleted. App-wide (in `settings.json`), not per **Session**; never repeats.
_Avoid_: Timer, reminder, snooze

**Turn total**:
The muted elapsed-time line under a **Session**'s turn in the transcript (spec 001 FR-046). The running turn's total always ticks live; the settled total shows only when Settings > Chat "Show finished turn times" is on (default off, 2026-10-27 grill, issue #1250, FR-119). Distinct from the **Status line**'s Turn time readout; the current-work banner above the composer shows no elapsed time at all.
_Avoid_: Turn timer (ambiguous: the banner no longer has one)

**Stage**:
The subagents started by one `task()` call, or by `task()` calls issued together within the same owning assistant message, numbered in turn order (issue #563; gate round 2 architect addendum A: keyed on that message's own id, not transcript adjacency -- reopened history carries no subagent timing to split a later serial call on a different signal). Two or more agents in a Stage are connected by a **Spine** (issue #565). Its title, after its number, is its **Stage title** ("Stage 1 · Audit both gates"), else its agent names joined with `, `; never the first line of its batch brief (issue #2557, FR-841).
_Avoid_: Batch (in UI text), gate, phase (a phase is a **Todo phase**)

**Stage title**:
A short title of about 6 words, at most 80 characters, written from the agents' own assignments in the same cached `tiny`-role call as the **Overall goal** and **Role**, so two Stages that share one batch brief still differ. Absent when the `tiny` role is unset or the call fails; the **Stage** then shows its agent names (issue #2557, ADR 0013 Q5).
_Avoid_: Stage name, label, heading, batch brief line

**Todo task**:
One item in a **Todo phase** of the agent's own todo list (OMP `todoPhases`), shown in the Todo panel and the Todo **Readout** (issue #1432). In user-facing text "task" means only this; delegated work is a subagent, a **Stage** or a Delegate. The one exception is the model role label "Task" in Settings, the model picker and the composer chip (#1879), which names OMP's `task` role that runs **Subagents**; its description says so. The model role id `task` and the `task()` tool name are protocol identifiers and stay.
_Avoid_: Task for a subagent, Stage, step (outside that role label)

**Todo phase**:
A named group of **Todo tasks** in the agent's own todo list (OMP `todoPhases`). Pending todo phases are what **Up next** lists; a todo phase is planned work, never a **Stage**.
_Avoid_: Stage, step

**Up next**:
The muted list of the agent's pending **Todo phases** shown after a turn's **Stages** (issue #941). Live state only; a reopened Conversation does not show it.
_Avoid_: Upcoming stages, queue

**Checklist**:
A durable, ordered list of steps that the agent and the developer both edit, kept in the right pane (epic #2015, protocol in `docs/design/checklist-protocol.md`, ADR 0011). One active **Checklist** per **Session**; Refract stores it, the agent changes it through the **Checklist tool** within limits (it cannot edit what the developer wrote, cannot complete a human-owned step, and cannot change a completed item), and the developer ticks items, gives values, asks about a step or asks the agent to complete it. It is not the agent's own todo, does not replace the Todo panel, and is not a **Working mode**.
_Avoid_: Plan (for the Checklist), todo list, task list

**Checklist item**:
One step of a **Checklist**, with a stable id that is never reused, a status, an owner (agent, human or either), an optional value and a flag for whether the agent can complete it. The owner, the value requirement and the agent-completable flag are fixed when the item is created; to change one, remove the item and add it again. A completed item is frozen for the agent, and only the developer can reopen it. Ids are per **Session**. Messages about a step name its id. A **Checklist item** is not a **Todo task**.
_Avoid_: Todo task, task, step (in UI text), plan item

**Tree checklist**:
The one **Checklist** that a **Director** tree shares (issue #2674, epic #2671, ADR 0011 amendment). It belongs to the root, the home Session (the Director), and is kept in that Session's checklist file; no Manager has a copy. Every member of the tree (the Director and its Managers) reads and writes the same list through the **Checklist tool**, which resolves the caller's role from the Session registry, never from an argument. A `task` Staff subagent has no host tools and cannot reach it. Leaving Director mode keeps the list with the former Director, and a Manager's earlier own **Checklist** reappears.
_Avoid_: Shared plan, team checklist

**Assignee**:
The optional `assignee` of a **Checklist item** in a **Tree checklist**: the Session id of the Manager that owns the step; an unassigned step belongs to the Director. Only the Director sets it (`assign`, or at `create`), and it must name a live child of the home Session. It is not `owner` (agent, human or either). A Manager may edit, complete or remove only its own steps and may add a step, which is stamped with its own `assignee`. The developer is not limited by it. The panel marks the open Session's own steps "Yours".
_Avoid_: Owner (for the Session), claimant

**Dependency order**:
The order a **Checklist**'s items are listed in the lists and the Graph (issue #2559): an item comes after every item it lists in `dependsOn`, ties keep the stored order, and each item shows its step number. The stored order is not changed; this is a display order only.
_Avoid_: Sort order, priority

**Parallel group**:
Items of a **Checklist** that share the same dependencies and so can run at the same time (issue #2559). The lists draw them in one bracket labelled "Can run in parallel" and the accessibility tree names the group.
_Avoid_: Batch, swimlane

**Dependency chain**:
A step of a **Checklist**, everything it waits on and everything waiting on it, directly or through others, in both directions (issue #2558). The Graph lights the chain of the node under the pointer or keyboard focus and dims every other step.
_Avoid_: Path, subtree

**Waiting**:
The state of a **Checklist item** that lists, in `dependsOn`, an item that is not complete yet (epic #2226, issue #2167). It is derived, never set: Refract computes `waitingOn` (the unfinished ids) on every change and clears it when the last dependency completes. A waiting item shows "Waiting on #2, #3" with a link to each, cannot be moved to `in_progress` by the agent or the developer, and its **Run with agent** button is disabled with that same "Waiting on #2, #3" as its reason. A loop of dependencies is refused. This is not the `blocked` status, which is set by hand, and not the **Waiting marker** on a Group header.
_Avoid_: Blocked (for a derived wait), pending

**Developer-owned item**:
A **Checklist item** the developer created or edited, or one holding a value the developer gave. The agent cannot edit or remove it, cannot overwrite its value, and cannot complete a human-owned one (spec 138, #2011).
_Avoid_: Locked item, protected item

**Checklist revision**:
The integer that rises by one on every accepted change to a **Checklist**, by the agent or the developer. The agent quotes the revision it last saw so a stale edit is refused instead of overwriting newer work (spec 138, #2011).
_Avoid_: Version, sequence number

**Checklist tool**:
`refract_checklist`, the Refract host tool through which the agent creates, updates and reads the **Checklist** (epic #2015, ADR 0011). It takes no session id; it is bound to the calling **Session**. The developer never goes through it: ticks and values use Refract IPC.
_Avoid_: Plan tool, todo tool

**Working mode**:
How a **Session** is told to work: Refract's `WorkingMode` in `src/shared/workingMode.ts`, one of `interactive`, `plan`, `grill`, `away` or `director` (see **Away Mode** and **Director mode**). Plan mode is one value of it. "Plan" means only this mode; the **Checklist** is a separate feature. OMP also has its own plan mode, which is a different thing from Refract's. A root **Session** the developer creates, with no stored mode, starts in the default working mode (Settings > Sessions; Interactive, Plan, Grill or Director, Director unless changed; never Away); a Manager, an agent-created child Session and the **Personal Agent** always start Interactive, and a Session with a stored mode keeps it (#2826).
_Avoid_: Plan (for the Checklist), OMP plan mode (for Refract's plan mode), agent mode

**Away Mode**:
The **Working mode** for when the developer is not at the computer. Refract answers every question and approval for the agent so the turn keeps going, and never cancels one: a choice takes its first option, a yes-or-no question gets No, an approval is denied, and a form is submitted with its defaults. Each automatic action is tagged as coming from Away Mode and told to the agent with a reason, and the developer sees them in a "While you were away" summary on return. The agent is also told it is unattended, so it does not ask and decides on its own judgement (#2031, #2236, ADR 0014).
_Avoid_: unattended mode, auto mode, autopilot

**Director mode**:
The **Working mode** where the **Session**'s agent, the **Director**, delegates and cannot change anything itself (#2672, ADR 0025). Refract restricts the tool list when it launches `omp` (`--tools`): the Director keeps the read tools, `web_search`, `task`, `wait` and `todo`, and has no `edit`, `write`, `bash`, `eval` or other tool that changes files or runs commands. A hidden instruction steers the model; only the tool list is the limit. **Strict** is a global setting that also removes the read tools, so the Director sees only what **Staff** report. Switching in or out restarts `omp` once, after the turn settles, because the tool list is fixed at launch. Unlike Plan mode, this limit is not an approval policy ([ADR 0015](docs/adr/0015-plan-mode-is-an-approval-policy.md)).
_Avoid_: read-only mode (the Director can still read and delegate), supervisor mode

**Director**:
The agent of a **Session** in **Director mode**. It briefs **Staff**, checks what they return and reports to the developer. It can also create up to four **Managers** as **Child Sessions** while **Use Managers** is on (#2673, ADR 0025 addendum). It is also the model role `director` in Settings > Models.
_Avoid_: lead agent, orchestrator

**Manager**:
The middle level of the hierarchy Director to Managers to Staff, which is two levels deep (epic #2671). A Manager is a child **Session** of a **Director** (depth 2, no assistant managers) with its own Worktree and branch, marked `manager: true` (#2673). It breaks the Director's brief into work for **Staff** and reports back to the Director. It cannot create Sessions or ask the developer, and it edits nothing itself. Its composer takes side questions only; the developer instructs it with **Tell the Director**. Manager is also the model role `manager` in Settings > Models.
_Avoid_: team lead, sub-director

**Staff**:
An OMP **Subagent** that the **Director** (or a **Manager**) starts with the `task` tool to do the work. Staff keep their normal tools, `edit`, `write` and `bash` included: the Director's tool list does not reach them. Refract starts no Staff process of its own. A blank `staff` model role follows the `task` role.
_Avoid_: worker, child agent (a **Child Session** is a different thing)

**Agent persona**:
A display name and a title that Refract gives an agent, such as "Priya Shah, Test lead" (#2675, ADR 0026). It is chosen from local lists, unique among the running agents of a **Project**, and shown in the Subagents card, the **Subagent panel** and chat rows, and beside a Manager's **Session** name. The agent reserves it with the `refract_staff_names` tool before it spawns and uses the returned task name. It is display only: ids and the `omp` name are unchanged, and the `omp` id shows in the tooltip. Settings > Sessions > Agent personas turns it off, and then every surface shows the original names.
_Avoid_: nickname, agent name (the `omp` name), avatar

**Tone**:
The Settings choice (Sessions, Agent personas) between **Serious**, **Normal** (default) and **Silly** for the names and titles an **Agent persona** gets (#2675). It applies to the next reservation and never renames a running agent.
_Avoid_: mood, style, theme

**Subagent chain**:
The per-turn summary row listing a turn's **Stages** and their agents with status and duration (issue #563); its stage-to-stage list is also connected by a **Spine** (issue #565).
_Avoid_: DAG, gate topology, pipeline

**Subagent panel**:
The right region's first occupant (spec 004), opened by activating the Subagents **Readout chip**: a tree of the **Session**'s subagents (issue #563; the **Session** is the root, started agents the first level, their own child agents the next once the tracker knows the parent), each with a **Status icon** plus state word, showing a selected one's live stream (text and tool calls) as it runs.
_Avoid_: Subagent sidebar, task panel

**Stage view-model**:
The typed, derived shape (`ChatScenario`, `StageItem`, `SubAgentItem`) that both the Subagents card in the chat and the **Subagent panel** render, built once by one pure module in `src/renderer/features/subagents/viewModel/` from transcript `subagent` items plus the readout summary overlay, so neither surface derives its own titles, counts or labels (issue #1925, ADR 0013). Rust supplies raw data and the synthesis cache, never this shape.
_Avoid_: Stage model, card data, DTO

**Overall goal**:
The one-line purpose of a **Stage**'s `task()` call, at most 120 characters, written once per `task()` call by a cheap `tiny`-role model call and cached on disk by `toolCallId`. Absent when the `tiny` role is unset or the call fails; the card then shows the heuristic **Stage** title (issue #1925, ADR 0013).
_Avoid_: Summary, headline, task description

**Agent role**:
A short label for what one subagent does, at most 40 characters ("A11y and WCAG audit"), written in the same cached `tiny`-role call as the **Overall goal**. Distinct from a model role (Default, Smol, Slow, Plan) and from a **Role colour**; it names a job, not a model (issue #1925, ADR 0013).
_Avoid_: Type, persona, model role (for this)

**Files touched**:
The best-effort list of files a subagent wrote or edited, at most 50, collected in Rust from the rolling `recentTools` window of its heartbeat frames. A file can be missing when it scrolled out of the window between frames, so the UI never presents the list as complete. Live only; it is not replayed after a restart (issue #1925, ADR 0013).
_Avoid_: Changed files, diff, files changed

**Heartbeat**:
The one live line on a running subagent's card: the view-model's `liveDetail` (last activity plus any bottleneck), shown verbatim with a pulse that stops under reduced motion. It is not a live region and has no client staleness timer; the view-model owns any bottleneck wording (issue #1928).
_Avoid_: Status line, ticker, last-seen

**Sub-step**:
One entry of a running subagent's checklist (done, running or pending), at most 6 shown with the running step always visible; extra done steps fold to "N done" and extra pending to "+N queued" (issue #1928).
_Avoid_: Task, todo, phase (a **Stage** is the group of agents)

**Spine**:
The 1px neutral `border-divider` line down the left of an expanded group row's members, marking that they belong to that header; decorative, state lives on each member's own icon, never coloured or animated (issue #565). The **Stage** group and **Subagent chain** use it as their shared connector.
_Avoid_: rail (taken by Icon rail), guide rail, thread, timeline, connector

**Status icon**:
The one icon shape and colour per state, shared by tool rows, tool groups, **Stage** groups, the **Subagent chain**, and the **Subagent panel**, from one shared table both `toolStatus.tsx` and `subagentStatus.tsx` read (`statusGlyph.ts`, issue #570, gate round 1): done/finished is fully neutral; only running and failed/error carry colour. A tool row's own label also takes the error colour on failure (tool rows and groups only; **Stage**, the **Subagent chain** and the **Subagent panel** colour only the icon, never their label), since a chromatic success colour used outside its own meaning teaches the wrong meaning.
_Avoid_: state dot, badge

**Tool icon**:
The icon leading a tool row, a **Tool group** row, the approval card and a subagent row, naming the kind of tool (FileText for `read`, Terminal for `bash`, Plug for any MCP tool, Wrench for an unknown tool), from the one shared verb map; the **Status icon** sits at the row's trailing end instead. Its tooltip shows the raw tool id (spec 023, issue #469).
_Avoid_: tool badge, glyph

**Tool label**:
A tool row's visible label: the model's own intent for the call when given ("Reading README.md"), otherwise the tool's verb from the shared verb map ("Reading" while running, "Read" when done). The raw tool id is never the label; it shows only in the **Tool icon**'s tooltip, or muted after the label when Settings > Chat "Show tool names on rows" is on (spec 022, spec 023).
_Avoid_: tool name, tool title

**Error line**:
The first meaningful line of a failed tool call's own output, shown directly under its row whether collapsed or expanded (the LAST line for a `bash` call, after OMP's trailing `Wall time:` footer is stripped; the FIRST line for every other tool). For a silent `bash` failure (no stdout or stderr), the line is the exit code or timeout OMP reported ("Exited with code N"/"Command timed out after N seconds"), never OMP's bare `(no output)` wrapper text; "Failed." is reserved for when no output and no exit/timeout information exist at all (issue #570, gate round 1).
_Avoid_: error preview, output tail

**Tool group**:
A run of consecutive calls to the same tool, shown as one row that expands to its calls down a **Spine**; a run of one is still a Tool group, with no Spine (issue #565).
_Avoid_: thread, batch

**Thought run**:
Consecutive thoughts in one turn with nothing else between them, shown as one row reading "Thought process" with the step count and, once every thought's timing is known, the total elapsed time. Two or more thoughts expand down a **Spine**; a single thought is still a Thought run, with no **Spine** (issue #557).
_Avoid_: thought group, thinking group, phase, step group

**Chat pane**:
One half of the split chat area (spec 005): a complete chat for one **Session** -- header, transcript, message box, queued messages, pending approvals and questions, and the **Status line** -- matching what a single, unsplit chat pane shows for that **Session**. One or two show at once; the same **Session** is never shown in two panes at once.
_Avoid_: Chat panel, pane (alone, when a **Split** is in scope)

**Split**:
The app-wide arrangement of two **Chat panes** side by side (spec 005): which two **Sessions** are shown, the **Divider**'s position, and which pane is **Focused**. Persists across restart (`Settings.split`); opened via "Open in split" or Ctrl+click on a session row, closed by closing either pane.
_Avoid_: Split view, dual pane

**Divider**:
The draggable boundary between a **Split**'s two **Chat panes** (spec 005): draggable with the pointer, adjustable from the keyboard, stops at a minimum width per pane, carries the focus-move button.
_Avoid_: Splitter, resize handle (for this boundary specifically)

**Focused pane**:
Whichever of a **Split**'s two **Chat panes** currently receives a session-row click, the message box, Stop, the queue, and approvals (spec 005). Exactly one is focused, marked by a left-edge accent bar plus a visible "Focused" text badge (never colour alone); clicking, typing, or Ctrl+Shift+\ moves it.
_Avoid_: Active pane, selected pane

**Home**:
The left-nav entry and main view shown when no **Chat pane** is open: what needs the developer and their recent work across all **Projects** (Sessions waiting on them, recent **Sessions**, their pull requests and issues, and a Tidy up list of Sessions whose pull request merged or closed). Its nav item shows the count of Sessions needing the developer.
_Avoid_: Home pane, dashboard, start page

**Holiday touches**:
Seasonal, purely decorative artwork (and, when allowed, gentle ambient motion) Refract shows near a holiday, and the Appearance setting controlling it (Full, Artwork only, Off).
_Avoid_: Easter eggs, seasonal theme, festive mode

**Pull requests view**:
The left-nav entry and list-plus-detail view it opens (spec 003), scoped to a chosen **Project**'s **GitHub repository** and its pull requests, read and acted on through the developer's already-signed-in GitHub CLI; Refract stores no token of its own.
_Avoid_: PR view, merge requests (GitLab's term)

**Stacked pull request** (#1867):
A pull request that is one layer of a chain, each based on the branch of the one below, managed with the GitHub CLI's `gh stack` extension. The **Pull requests view** shows its position ("Stack 2 of 3") and lists the other layers; Merge on it merges the layers up to and including it together. Controlled by the Settings > Sessions "Use stacked pull requests" switch (default on); with it off, or `gh stack` missing, every pull request is plain.
_Avoid_: PR chain, dependent PR

**Issues view**:
The left-nav entry and list-plus-detail view it opens, listing GitHub issues from every **Project** that has a **GitHub repository**, on the same list shell as the **Pull requests view**.
_Avoid_: Issues page, issue log, issue tracker

**Usage view**:
The left-nav entry and dashboard it opens (#1331), showing every OMP model call, tool call, token and **AI credit** recorded on this machine, by **Project**, model, reasoning level and agent type, read from Refract's own local `usage.db` (ADR 0006), never committed to any repository.

**Repaired call**:
A `refract_*` **Host tool** call whose arguments Refract corrected before running it (#2053): a JSON string parsed to the object or array the schema declares, a boolean or canonical number string coerced, or an enum value matched by case, spacing or `-` versus `_`. The call runs once with the corrected arguments and its successful result carries a `refract-repaired:` notice so the agent learns the right shape; nothing is retried and no error is recorded. The **Usage view** counts these as Repaired on the Tool error rate card and the by-tool table.
_Avoid_: Retried call, fixed call

**Project label**:
The name the **Usage view** shows for the **Project** a usage row belongs to. Rows carry a stable id, not the name: the **Project**'s repository id when the session's working directory is, or sits inside, its checkout (longest match wins), `@personal` for the **Personal Agent**, `@other` for scratch and temp folders, otherwise `@folder:<working directory's last segment>`. The name comes from a retained id-to-name lookup refreshed on every ingest pass, so a renamed **Project** shows its new name on the same rows and a removed one keeps its rows under its last name. A display label only; does not create a **Project**.

**usage.db**:
Refract's own SQLite database in its data folder (#1331, ADR 0006), filled incrementally and idempotently from OMP's session files (`~/.omp/agent/sessions`, or the folder `REFRACT_OMP_SESSIONS_DIR` names). A rebuildable cache of OMP's record, plus the Usage view's saved filters and Jokes toggle; the session files stay the source of truth.
_Avoid_: Stats page, billing page

**AI credit**:
The Copilot premium-request unit a model call costs: the model's multiplier (for example Opus 15, Sonnet 1), counted against the Copilot plan's monthly entitlement. Calls to other providers show in list-price USD instead.
_Avoid_: premium request (GitHub's billing term), token

**Item reference**:
A mention of a pull request or issue by number in any text Refract shows (chat prose, tool and subagent rows, the Ask card, the chat header badges, the Pull requests and Issues views, the **Session** details and rows, the Git changes branch line, and sent messages), except inside code or an editable field: `#123` means that number in the **GitHub repository** of the surface's **Project**; `owner/repo#123` means that number in the named repository. Shown as a link with an **Item card**; a pull request opens in the **Pull requests view**, anything else on GitHub (issues #1155 and #1864). Inside a button or link (a whole-row action) it is a non-focusable span that still shows the **Item card**.
_Avoid_: Hashtag, issue link, PR link

**Item card**:
The hover card an **Item reference** shows on hover or focus on every surface that shows one: repository and created date, title and number, state and author, labels, and for a pull request its base and head branches, checks and review state (issues #1155 and #1864).
_Avoid_: Tooltip, preview, popup

**Merge card**:
The card at the top of an open pull request's detail view in the **Pull requests view**, above the description (issue #1880), modeled on GitHub's: a status header (icon, headline, reason), an **Update branch** split button shown only when the branch is behind its base, a **Merge** split button whose default is the repository's default merge method and whose menu lists only the allowed methods (a stacked pull request merges through `gh stack merge`), and the **Checks**, **Comments** and **Approvals** columns that expand to their lists. A merged or closed pull request shows none.
_Avoid_: Merge box, merge panel

**Filter tab**:
One of the tabs across the top of a **Pull requests view**'s or **Issues view**'s list (pull requests: All, Authored by me, Assigned to me, Involves me, Review requested; issues: Open, Assigned to me, Authored by me, Mentions me), narrowing which items show; exactly one active, defaulting to the first. The Pull requests first tab is **All** (renamed from Open, Stuart 2026-10-16, #499), because the State control in its Filters section (Open, Closed incl. merged, All; default Open) now narrows whichever tab is active. Pull requests Filter tabs are ghost tabs in one row that scrolls sideways, the active one on a subtle background (#499). Pull requests' Overview/Changes pair uses a locally-styled underline variant of the shared Tabs primitive, pending #394's app-wide tab convention.
_Avoid_: Filter, category, "Created by me" (say Authored by me)

**Review thread**:
A comment thread anchored to a location in a pull request's diff (spec 003), with a resolved or unresolved state; resolving and unresolving are explicit, reversible actions, never inferred from a reply.
_Avoid_: Comment thread, discussion

**Review action**:
Any of comment, reply, react, resolve, unresolve, submit a review (comment/approve/request changes), close, or merge (spec 003; react and close added 2026-10-23, #1199 and #1196) -- each runs only as the direct result of an explicit user action; approving, requesting changes, closing, and merging each first require a confirmation naming the pull request and the exact action; reacting never asks, since clicking again undoes it.
_Avoid_: PR action, operation

**History line**:
The **Spine** down the left of the Pull requests Overview **Timeline** (#915, grilled 2026-10-29): commits are unboxed single rows on it (commit icon, headline only, short SHA, relative time; consecutive commits group under "N commits"), while comments, reviews and **Review threads** keep a soft `--divider` card hung off it. Decorative (`aria-hidden`).
_Avoid_: rail, timeline line

**Author kind**:
What a Timeline card header says about its author (#915): every card shows avatar and login; a bot (`__typename` `Bot`) gets a muted "Bot" badge; the signed-in developer's own cards get an accent-tinted header and a "You" badge (never colour alone). The pull request's own author is not special-cased (no "Author" badge, Stuart 2026-10-29).
_Avoid_: role badge, owner badge

**PR image**:
An image in a pull request's Markdown, fetched by the backend (allow-listed GitHub image hosts, type and size checked, returned as a `data:` URL) and shown only in the **Pull requests view**, never in agent chat (#915, ADR 0004). Any other image keeps the alt-text link.
_Avoid_: embedded image, remote image

**Markdown editor**:
The shared composer-styled field for writing GitHub Markdown in the Pull requests view (#1196): a Write/Preview toggle (Preview renders through the shared `Markdown`), a toolbar (Heading, Bold, Italic, Quote, Code, Link, Bulleted, Numbered and Task list) and Ctrl+B, Ctrl+I and Ctrl+K. Full size (top-level comment, with "Close pull request" and "Comment") and compact size (thread reply, no Close). Reuses the composer's tokens and does not edit `MessageInput.tsx`; the composer can adopt it later (Stuart 2026-10-29).
_Avoid_: composer (that is the chat input), rich text editor. Not the editor of a Markdown file in a file tab, which is the **Rendered view** and **Source view** of one document.

**Checks section**:
The Overview section after the **Timeline** and before the comment box (#1198): overall state in its header, checks grouped by outcome (Action required and Failing expanded; Pending; Successful, Neutral and Skipped collapsed with counts), each row a status icon plus word, the check name and its duration, with an "Open details" row menu that opens the run in the browser. No re-run in v1; refreshes with the pending-check poll.
_Avoid_: CI panel, build status

**Rendered view**:
The formatted display of a Markdown file or value, syntax hidden; for a Markdown file in a file tab it is editable in place. One of two views behind the Rendered/Source toggle.
_Avoid_: Preview (implies read-only), WYSIWYG, edit mode

**Source view**:
The raw Markdown text of the same file or value, shown and edited as code. The other view behind the Rendered/Source toggle.
_Avoid_: Code view, raw view, code only

**Locked block**:
A Mermaid diagram, YAML front matter, raw HTML block or footnote in the **Rendered view** of a Markdown file that the editor does not edit in place (spec 137, FR-044). It keeps its exact bytes, shows as a card that is focusable and names its kind, and has an Edit in Source button that jumps to the block in the **Source view**.
_Avoid_: read-only block, widget, embed

**Theme** (spec 007):
One of the built-in dark-toned colour presets (Dark, Dark (high contrast), Obsidian -- #550, theme foundation palette v2) applying app-wide, chosen from the Settings screen's Appearance section and autosaved on choose (no preview, Save or Cancel; spec 068, #1424). Spec 008's planned profile Theme submenu reuses the same `theme-store.ts` `save`/`preview` actions and `THEMES` table, not new theme data.
_Avoid_: light mode, dark mode (ambiguous once more than one dark preset exists), follow-system

**Chat width** (issue #554):
The app-wide Settings, Appearance choice between Full (default, the transcript column fills the pane) and Reading column (caps it at 64rem, centred); applies to the chat transcript only, never the message box or status line. Autosaved on choose, same interaction model as **Theme**.
_Avoid_: reading width, line width (ambiguous with a font/measure setting, which does not exist)

**UI font / Code font** (issue #1246, grilled 2026-10-27):
The two default typefaces: **UI font** is bundled Geist and **Code font** is bundled Geist Mono (Segoe UI Variable and Cascadia stacks stay as fallbacks). **Weight scale** is one set of theme tokens, shifted down one step from #1208: normal 300 (body), medium 400, semibold 500, bold 600; 200 is rejected for stroke contrast and there is no weight setting. Every literal 400 left by #1208 (diff headers, row labels) follows the scale to 300. The **composer** textarea uses the Code font (pulling #839's font rule into this issue). **Code ligatures** (Geist Mono `liga`) are on by default; a Settings > Chat switch turns them off app-wide. User font pickers stay with #4.
_Avoid_: font weight setting, font slider (neither exists)

### UI vocabulary

Decided by Stuart in the #474 grill, 2026-10-08. Glossary only -- implementation detail (icon, button, and tooltip rules) lives in `docs/design/`, not here.

**Pill**:
A small, fully-rounded control showing one current state or mode at a glance, usually opening a menu to change it (for example, the Approval mode pill).
_Avoid_: Badge, tag (for a control that opens a menu)

**Chip**:
A small, rounded-rectangle element showing one discrete fact or item, read-only or removable, usually grouped in a row (for example, a pasted-text chip in the composer's attachment strip -- this entry defines the shape generically). The **Status line**'s entries are plain text, not this shape (2026-10-15 grill, issue #564): see **Status line**'s _Avoid_ note.
_Avoid_: Tag, token (ambiguous with a design token)

**Message image**:
An image sent with a user message, shown inside that message's bubble above its text; exists once the message is sent. Before sending, the same image is a pending attachment in the composer's attachment strip, not a Message image (2026-10-27 grill, issue #513).
_Avoid_: Attachment (for a sent image), thumbnail (that is only how a Message image is drawn)

**Image viewer**:
The modal showing one Message image larger, with previous and next when the message has several (2026-10-27 grill, issue #513).
_Avoid_: Lightbox, preview modal (the composer's pending-attachment preview is a separate use of the same shared component)

**Row**:
One horizontal line of a list that repeats the same layout as its siblings -- an icon, a label, and trailing actions (for example, a session row).
_Avoid_: Item, entry (too generic elsewhere in this file)

**Card**:
A boxed, self-contained block of content set apart from the surrounding list or layout, typically surfacing details or asking for a decision (for example, a session details card).
_Avoid_: Panel

**Question card**:
The decision card shown when the agent asks the developer one or more questions (issue #572); one tab per question when there are several, and one Submit.
_Avoid_: ask tool card, ask dialog (OMP's protocol name)

**Asked-user line**:
The collapsible, read-only transcript card an answered, cancelled, timed-out or unanswered **Question card** becomes (issue #572), whichever way the agent asked. Its header names the outcome ("Questions from the agent · 3 answered", or "answered by Away Mode", cancelled, timed out) and, collapsed by default, sits above one digest line per question showing the chosen answer; expanded it shows each question with its full answer, any option note and a mark on a chosen **Recommended option** (#1988).
_Avoid_: answered card, answer pill

**Recommended option**:
An option the agent marks as its default (issue #572), optionally with a one-line reason shown beside its "Recommended" label. Shown with a success tint and a "Recommended" label; on a single-choice question it is preselected and focused, so Enter accepts it (#1985). A single-choice question has at most one; a multi-select question may have several (ADR 0012), none of them pre-ticked. A reason belongs only to a recommended option.

**Option note**:
Free text the developer attaches to a listed option they pick on a **Question card**, sent to the agent beside that option's answer (#1987, ADR 0012). The card keeps it while the option is unpicked and sends it only while the option is picked; it is never attached to a typed Other answer.
_Avoid_: comment, annotation

**Panel**:
A distinct, secondary tool or view hosted in the right pane, opened and closed as a whole (for example, the **Subagent panel**). The pane itself collapses and expands from the **Icon rail**'s top button or Ctrl+Shift+B; collapsing keeps every open panel, the tab order and the width, and all three survive a restart.
_Avoid_: Sidebar, drawer

**Terminal tab**:
One shell the developer runs inside a **Session**, shown as a tab in the Terminal **Panel**. Each **Session** has its own tabs; a tab keeps running while the developer looks at another tab, **Panel** or **Session**, and ends when the developer closes it, the **Session** ends, or Refract quits. After a restart the tab comes back with its name, folder and shell kind as a fresh shell, never the old process. Its output is private to the developer: the agent sees none of it unless the developer sends a selection or a command's output to the chat.
_Avoid_: Console, command line, shell window

**Panel order**:
The user's saved order of the **Panel**s, shared by the **Icon rail** and the launcher (not the tab bar, which keeps open order). Default: Git changes, File explorer, Subagents, Side chat, FDB Knowledge, Agent Builder. Changed by dragging a rail button or Alt+Shift+Up/Down on it; restored by "Reset panel order" in Settings (issue #730).
_Avoid_: Rail order, button order

**Right pane surface**:
The background of the right pane and the **Icon rail**, one surface: the `--sidebar-right` token, a per-theme midpoint between `--background` and `--sidebar` (the left Session list), so the right edge reads as its own region, neither page nor left panel (decided 2026-10-29, issue #674). The pane has no Min / Default / Max buttons. Width is set by dragging, double-click (reset to 320 px), the handle's context menu and the "Right pane width" dropdown in the app menu bar (Narrow 240, Default 320, Wide 640, Close pane, plus Hide chat or Show chat), which are the WCAG 2.5.7 non-drag alternative. A preset that cannot fit beside the chat's 360 px minimum is disabled. The pane has no fixed upper width (spec 137, issue #2075, removed the 520 px cap): the window and the chat's 360 px minimum set the limit while chat shows, and 4096 px is a sanity ceiling only. Dragging below 240 px closes it.
_Avoid_: width preset, sidebar background

**Document tab**:
A tab in the right pane's tab bar that shows one file or one diff for one **Session**, beside the **Panel** tabs (spec 137, issue #2075). A file tab is identified by **Session** and path; a diff tab by **Session**, Git changes group (conflicts, staged, changes or untracked) and path, so a file that is both staged and modified opens two diff tabs. **Panel** tabs are window-wide; **Document tabs** belong to a **Session** and swap when you switch **Session**. Opening one that already exists activates it. A **Session** keeps at most 20: opening a 21st closes a tab whose file is gone or no longer changed first, then the least recently active one, and announces it. They persist across restart in `Settings.rightPane.documentTabs`.
_Avoid_: Preview tab, editor tab, main-area tab

**Chat collapse**:
The chat area at zero width so the right pane fills the window (spec 137, issue #2075). A preference (`Settings.rightPane.chatCollapsed`) that applies only in the chat view: Home, Pull requests, Issues and Usage always show the chat area. It hides both **Chat panes** of a **Split** together but keeps them mounted, so streams, scroll positions and drafts survive, and keeps their **Sessions** marked as shown. While it is on, Ctrl+W and Ctrl+Shift+\ are off, and selecting a **Session** by an explicit action shows chat. The right pane and chat are never both hidden: hiding chat opens the right pane, and closing the right pane shows chat. Toggled from the **Icon rail**'s Chat pane button, the palette ("Hide or show chat"), the handle's context menu, the "Right pane width" dropdown and Ctrl+Shift+H.
_Avoid_: Chat pane collapse (a **Chat pane** is one half of a **Split**), hide Split

**Git decoration**:
The colour a file or folder name and icon in the File explorer take from the `--git-*` tokens (modified, added, untracked, deleted, ignored, renamed, conflicted, staged), separate from the session-state colours. A folder takes the most significant status among its descendants (conflicted, deleted, modified, staged, renamed, added, untracked; ignored does not roll up). The trailing status icon and its screen-reader word stay (issue #768).
_Avoid_: status colour (the session-state colours)

**Pane**:
An unboxed, resizable region of the main content area, one of possibly several side by side, each independently scrollable (for example, a **Chat pane**). Inside a **Split**, say **Chat pane**, not the bare word, per that entry's _Avoid_ note.
_Avoid_: Panel (a distinct, secondary tool or view, not this region), split view (for the arrangement itself -- see **Split**)

**Tab**:
One of a set of mutually exclusive selectable labels that switches which content shows in the same region, exactly one active (for example, a **Pull requests view**'s **Filter tab**).
_Avoid_: Filter (see **Filter tab**), section

**Readout**:
A compact, glanceable display of one live fact about something elsewhere in the app -- the **Status line**'s entries (for example, Changes, Pull request, Subagents). Most are plain text; some are also the entry point to an action, behaving like a quiet text button rather than a chip (for example, one that opens an external link or a panel). The Context usage readout opens a menu (spec 052, issue #506) with Shake context, Shake thinking and Shake images, which send OMP's `/shake`, `/shake thinking` and `/shake images`; OMP's reply in the transcript is the result, and thinking and images confirm first because they are not recoverable.
_Avoid_: Display, indicator, Readout chip (retired 2026-10-15, issue #564 -- see **Status line**)

**Role·Model pill**:
The composer control showing the **Session**'s current role and model ("Default · Sonnet 5.5"), or "Pinned" and the model when a model was chosen directly. Opens one switcher for both; the thinking level has its own pill (issue #766).
_Avoid_: Role chip, model badge, model picker (for the combined control)

**Pending change**:
A role, model or thinking-level choice made while a turn runs or the agent is stopped. Shows at once with a "next turn" mark and is applied before the next prompt (or when the agent starts); the last choice wins (issue #766).
_Avoid_: Queued change (a queued message is different), deferred setting

**Prism**:
Refract's way of splitting one task across models (issue #1089): **Solo** (one model), **Draft & check** (a quick model drafts and a checker accepts it or hands it up to a stronger model) or **Second opinion** (models from other families review and the drafter revises once). Set to Off, On or Max in Settings.
_Avoid_: Cascade, critique, orchestration, multi-model, ensemble, HydraFusion

**Agent setting**:
A setting in the agent runtime's own config (OMP's), not Refract's, shown in Refract's Settings as a row tagged "Agent" (issue #691; tag renamed from "OMP" 2026-11-02, issue #1551). Refract reads it live and writes it back to the agent's global config, so the terminal and Refract agree; a **Project** can still override it in its own `.omp/config.yml`, which the row shows.
_Avoid_: OMP setting, "OMP" in any user-visible text (say "the agent", issue #1551), Imported setting, Refract setting (for these), config key (in UI text)

**Advisor**:
omp's optional watchdog subsystem that watches a Session's turns and emits advisories (blocker, concern and nit rows -- see **Advisory accent bar**/**Advisory location**/**Advisory concern run**), distinct from those rows. Runs on `modelRoles.advisor`, possibly a different provider than the primary model, and sees the Session's transcript. Toggled per Session, not persisted, with `/advisor on`, `/advisor off` and `/advisor status` (issue #917). **Amended 2026-10-20 (Stuart, #691 grill):** a Settings row (an **Agent setting**) sets whether the Advisor is on for *new* Sessions. OMP starts it off for RPC hosts, so Refract applies that choice itself at each Session start. The Advisor readout and the per-Session `/advisor` command keep their 2026-10-16 "no Settings toggle" rule. Decided (Stuart, 2026-10-16): no cost readout (`advisor_cost_changed` stays unread); `/advisor status` reports spend on demand; a persistent on/off indicator is tracked separately as issue #937. That indicator (issue #937, follow-up to #917/PR #923) is the **Status line**'s Advisor readout (**Readout**, zero-box convention): shown only while the advisor is on for that Session, hidden entirely while off, with no cost, spend, or token figures; clicking it sends `/advisor off`. Its state comes from `/advisor on|off`'s own reply text (the only fully-trusted signal) plus a best-effort, silent `/advisor status` probe run once on Session attach/resume -- that probe's reply never appears in the transcript, and its ambiguous wording (`session::advisor`'s header comment) is never trusted for an "on" reading, only an unambiguous "Advisor is enabled"/"Advisor is disabled" substring.
_Avoid_: Advisory (the note the Advisor produces, not the subsystem itself), reviewer, chip (the React component and the issue title use that word informally; prose calls it the Advisor readout, per **Status line**/**Readout**/**Chip**'s _Avoid_ notes)

**Main agent**:
A Conversation's own agent, as opposed to its subagents and advisors. The Session usage scope ("Main agent") and the usage filter use this name; it counts only the Conversation's own calls.
_Avoid_: Main thread, root agent

**Source tag**:
A small muted icon-and-word label at the start of a transcript row naming who the row came from when it is neither the developer nor the main agent, for example "Advisor" on an **Advisory** (issue #1041). Shared by every such row.
_Avoid_: Badge, chip, author label

**Advisory accent bar**:
The 3px left stripe on a BLOCKER row (always, even collapsed, error colour) or an EXPANDED concern row (warning colour) -- an absolutely-positioned `before:` pseudo-element on `AdvisoryRow`'s own local wrapper `div` (zero layout impact, so the icon stays on the shared 24px grid in every state); never a `CollapsedLine` primitive prop (issue #558, gate round 1).
_Avoid_: severity box, blocker card, alert stripe

**Advisory location**:
A `path:line` (optionally `:column`) the advisory's note or guidance names, extracted by a conservative, allowlisted-extension regex and shown as monospace, selectable text under an expanded blocker or concern -- never a link (opening the file waits on #463). Zero or more per advisory; none shown when none found (issue #558).
_Avoid_: file reference, source pointer

**Advisory concern run**:
Every run of consecutive concern-severity advisories in one turn with nothing else between them (even a run of one, always wrapped -- issue #558 gate round 1, matching **Tool group**/**Thought run**'s "always wrap" rule): a run of five or fewer renders unchanged, with no control; a run of six or more shows the newest five plus a "+ Show N more advisor concerns" one-way reveal button, above the rows (the hidden ones are the older). Blockers and nits are never part of a run.
_Avoid_: concern group, advisory batch

**Spacing grid**:
The 8px grid with a 4px half-step that every padding, margin and gap in `src/renderer` follows: allowed steps 4, 8, 16, 24, 32, 40 and 48 px (plus 0), 4px only for tight icon-to-text gaps and inline chip padding. Control heights are 24px (`xs`/`sm`) and 32px (`default`); icon boxes are 8, 16, 24 or 32 px. Enforced by `pnpm check:spacing`, with exceptions in an allowlist file. Supersedes the 4px grid of #474 (issue #1252, `specs/028-8px-spacing-grid/`).
_Avoid_: 4px grid, spacing scale

**Functional circle**:
A control or mark whose round shape carries meaning, so it stays fully round whatever the corner radius token is: status dots, avatars, the switch, the radio mark, the scrollbar thumb, the composer Send/Stop button and the pane resize grip. Text pills, chips and badges are not functional circles; they take the corner radius token (wave 1 grill, 2026-10-28, #843 and #738).
_Avoid_: pill (for these), round button

**Chrome band**:
The window title bar (logo, Session title, window controls) and the menu bar under it, drawn as one surface with one soft divider below and none between them, so the drag area is visible (wave 1 grill, 2026-10-28, #682).
_Avoid_: header, top bar (when the whole band is meant)

**Settings page**:
One section of the Settings screen, drawn by the shared `SettingsPage` (title, intro, a content column capped near one reading column and left-aligned next to the nav) and split into **Settings groups**. The nav is one flat list of task-based sections: Appearance, Chat, Status line, Models, Advanced, Sessions, Panels (wave 2 grill, 2026-10-29, #714). The brand mark (icon and wordmark) shows in the Settings header (#450).
_Avoid_: tab, panel (a **Panel** is a right-pane surface), Composer and status (the nav says Status line)

**Settings group**:
A headed run of related rows inside a **Settings page** (`SettingsGroup`, `role="group"` labelled by its heading), made of `SettingRow`s (label, plain-English description, control slot, optional leading icon).
_Avoid_: card, fieldset (unless it is a radio group)

**Advanced**:
The Settings section replacing "OMP" (wave 2 grill, #714): every row is a Refract-written launch-overlay value (the token guard, spec 021) that applies to new Sessions only and resets to Refract's default. Rows sit in groups (Context compaction, Idle compaction, Image compression, Subagents, Advisor, Tool output, Learning), each with a hand-written description. The Advisor model is not here; it is Models > Advisor.
_Avoid_: OMP (as the section name), expert settings

**Role colour**:
A categorical identity colour for a model role (`--role-*` tokens, 3:1 on every preset), given only to the four roles a switcher cycles (default, smol, slow, plan); other roles stay neutral. Always paired with the role name and a role icon, never the only cue, and distinct from severity and status colours (#714 part 4, #717; `foundations-icons.md` amended to allow "role identity").
_Avoid_: role badge colour, status colour

**Text size**:
Three independent text scales, App, Chat and Code, each 80 to 150 percent in steps of 5 (default 100), applied by redeclaring the theme `--text-*` size variables per role container so layout, spacing and icons never scale; the smallest resulting size is clamped at 11 px. Presets Small 90, Default 100, Large 115, Larger 130. Persisted as `Settings.typography` and carried by the theme bootstrap so first paint has no flash (wave 2 grill, 2026-10-29, #842).
_Avoid_: zoom (window zoom scales everything and stays separate), font size (families are #4)

**Turn error row**:
The row at the end of a turn that ended in a model error: OMP's error text, a one-line plain-language hint when the error is a known kind (TLS verification, auth, rate limit) and a **Retry** button that resends the unanswered prompt once and goes away when the new turn starts. Built from the shared **PaneBanner**-family styling (wave 3 grill, 2026-10-29, #1284).
_Avoid_: error toast, error bubble

**Retry line**:
The live row shown while OMP retries a failing model call ("Retrying, attempt 3 of 6") with a **Stop** button that aborts the turn. Gives way to the **Turn error row** if the retries run out (#1284).
_Avoid_: retry banner

**Pane banner**:
The unboxed row at the top of a Session pane for a Session-level problem (Worktree missing, Terminated unexpectedly, The agent stopped, start failed): a severity icon in the error colour, a foreground title, a muted monospace detail line, one outlined primary action and text buttons for the rest, with Delete as red text that confirms in a dialog. Drawn by the shared `PaneBanner` (wave 3 grill, 2026-10-29, #746). Red is for the severity icon and destructive actions only.
_Avoid_: alert box, error box

**Parked**:
A subagent state, shown with its own icon and the word "Parked": the agent finished its turn but stays alive and wakes when messaged. Not "Finished", and never counted by the composer Subagents readout (which shows only running, failed and exited; #1085). Its data source is OMP's `subagent_lifecycle` channel, probed live before it is trusted (wave 3 grill, 2026-10-29, #1098).
_Avoid_: Idle, Completed (for a resumable agent)

**Focused pane tint**:
The subtle background tint on the focused chat pane body in a split view (`--pane-focused`), replacing the left accent bar; the header stays untinted and keeps the "Focused" badge, which carries the non-colour cue. Gated on `showSplit`, not `isSplit`. High contrast uses a 2 px edge instead of a tint (#684).
_Avoid_: dimming the unfocused pane

**Navigable message**:
A transcript item chat navigation can land on: a user message or an `assistant-text` item (each agent text between tool calls is its own message). Tool calls, thinking, subagents, agent-to-agent messages, advisories, requests and notices are not navigable. One per-pane **message index** lists them in order; Previous/Next, the Outline, chat search and the scrollbar map all read it and all move the chat through one `jumpToMessage` (wave 4 grill, 2026-10-29, #750 to #754, ADR 0005).
_Avoid_: turn (a turn holds several messages), row

**Message step**:
Previous message / Next message: two chevron buttons that fade in while the transcript scrolls, step through any navigable message (user or agent), hide Previous at the top and Next at the bottom, and answer Alt+Up and Alt+Down in the transcript and composer. Scroll to end becomes `ArrowDownToLineIcon` so the two down glyphs differ (#751).

**Outline**:
The right-pane panel (`outline`, last in the default rail order after Side chat) listing the shown pane's Session messages, agent replies nested under their user prompt; click jumps the chat (#752).

**Chat search**:
Ctrl+F (only with focus inside a chat pane) or the header ghost search icon opens a floating find bar over the user and agent messages. Counts and highlights come from rendered text for rendered messages and from source text for messages the window has not rendered (#753).

**Scrollbar map**:
A canvas strip in the scrollbar gutter with one mark per navigable message (user left, agent right) and a viewport window; covers rendered rows only plus an "N earlier turns" stub that triggers Load earlier. Hidden under 1.5 viewports of content. Settings toggle "Show scrollbar map" in the Chat group, default on (#754).

**Label overflow chip** (#1740):
The "+N" chip at the end of an **Issues view** row standing for the labels beyond the first two. Focusable; hovering or focusing it shows the hidden labels in a tooltip.
_Avoid_: label count, more-labels badge

**Shared build cache**:
The single `CARGO_TARGET_DIR` every worktree builds into (`docs/rust-build.md`), so a lane never creates its own `src-tauri/target`.
_Avoid_: target folder, per-worktree target

**Sweep**:
Running `pnpm cache:sweep` (`scripts/cache-sweep.mjs`, #1736): removes **Shared build cache** artefacts unused for N days (default 7, `--days N`; `--dry-run` previews) through the pinned cargo-sweep 0.8.0. Refuses while a cargo build holds the target lock (enforced on Windows only; see `docs/rust-build.md`).
_Avoid_: cargo clean, cache wipe

**Token guard**:
Refract's Settings > OMP launch-overlay values (`src-tauri/src/session/token_guard.rs`, `src/shared/tokenGuard.ts`) that cap what the agent spends. App-wide, applied to new **Sessions** at launch, not set per **Session**.
_Avoid_: spend limit, cost cap

**Soft request budget**:
OMP's `task.softRequestBudget`, edited in the token guard as "Subagent request budget": the model-call count at which a subagent is asked to wrap up. Stopped at 1.5 times that number; 0 means no limit.
_Avoid_: hard limit, request cap

**Cache warming**:
OMP's `providers.cacheWarming` setting (off, streaming or idle) that keeps the provider prompt cache alive. The token guard pins it to idle (#1672).
_Avoid_: keep-alive, cache ping

**Prompt cache write**:
A model call that writes the provider prompt cache, billed higher than a cache read. Happens when the cache has expired, so the token guard works to avoid them (#1684).
_Avoid_: cache miss, cache fill

**Extension host**:
A background OMP process that Refract runs with no model and no chat. It loads your OMP extensions and supplies the app-wide **Extension contributions**. A **Session** supplies its own contributions through its own OMP process (#2093).
_Avoid_: plugin host, extension runner

**Extension contribution**:
An item an OMP extension asks Refract to show: a left pane item, a right pane panel, a composer pill, or a Settings page. The extension describes it as data and Refract draws it with its own components; an extension never supplies HTML or script (#2093, ADR 0010).
_Avoid_: plugin, widget, extension UI

**List cache**:
The last good Pull requests or Issues list for the default open filter, held in memory for a 60 s freshness window and persisted to the app data directory so a cold start shows rows at once, marked stale until the refresh behind them lands (#1894, #1895, spec 001 FR-180, FR-181).
_Avoid_: prefetch store, offline mode

**Bridge release**:
The one release still cut with `pnpm release:local` and signed with the old certificate, because it is the first to carry both certificates' SHA-256 pins in `SIGNING_CERT_SHA256_PINS`. Every installed client accepts it and then trusts a CI-signed release too. After it, CI publishes and the local release path is deleted (#1808, ADR 0019, spec 146).
_Avoid_: transitional release, hotfix release

**Release environment**:
The protected GitHub environment named `release`, deployable from `v*` tags only, that holds the CI signing secrets `REFRACT_SIGNING_PFX_BASE64` and `REFRACT_SIGNING_PFX_PASSWORD`. Only the publish job of `release.yml` uses it (#1808, ADR 0019).
_Avoid_: production environment, signing environment

## Flagged ambiguities

- The agent (OMP) uses "session" for what Refract calls a **Conversation**. In Refract, **Session** always means the worktree-bound unit of work; say **Conversation** for the agent's notion.
- The current spec (`specs/001-core-session-workspace/spec.md`) defines Session as "one conversation with the agent bound to one worktree". That contradicts the resolution above and must be corrected when the spec is next amended.
- The generic **Readout** term (#474 UI vocabulary) is not mutually exclusive with interactivity: a Readout is sometimes a real button or link (for example, Pull request, Subagents), not only plain text -- see **Status line**'s distinction. **Readout chip** (the row's older, boxed name) is retired as of the 2026-10-15 grill, issue #564: the row is now plain text, not chip-shaped, so **Status line** and **Readout** are the only current terms.

## Example dialogue

> **Dev:** I started a fresh chat in my "login-fix" **Session**. Did I just make a second **Session**?
> **Expert:** No. "login-fix" is still one **Session** with the same **Worktree**. You now have a second **Conversation** in it, and the first one is still there as history.
> **Dev:** And if I want a separate copy of the repo to try something else?
> **Expert:** That is a new **Session**, and Refract creates a new **Worktree** for it.

**Composer Markdown styling**
Live syntax styling of the chat composer while typing (#1170, spec 050): headings, lists, quotes, bold, italic and code are coloured on a mirror layer behind the transparent textarea, so text, caret, selection and IME stay the plain textarea's. Width-neutral only (text stroke for bold and headings, colour for the rest), off while a slash command is typed, plain text in forced colours and Dark (high contrast). Not the **Markdown editor** of the Pull requests view.
_Avoid_: WYSIWYG, preview

**Code snippet preview**
A read-only, syntax-highlighted copy of the draft's last fenced code block, shown in flow above the composer field (#525, spec 143). Typing a closed one-line block such as three backticks, a language word, code and three backticks rewrites the draft itself into a canonical three-part fence, so a stored draft (spec 010) and the sent message hold the fenced text. Fenced code only; the language is the user's word, never detected. Not an overlay: the **Composer Markdown styling** mirror stays the only layer over the textarea.
_Avoid_: code editor, language detector

**Literal backticks flag**
Set when Ctrl+Z undoes a fence rewrite: the typed backticks are then left alone on screen and on send until the draft is sent, cleared or the Session changes. Not persisted.

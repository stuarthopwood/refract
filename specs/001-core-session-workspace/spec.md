# Feature Specification: Core session workspace
### Session 2026-11-26 (Subagents card redesign children, #1926 to #1930)

- Q: Issues #1926 to #1930 (children of epic #1931, grilled by Skippy for Stuart on 2026-11-26 against the mock in `docs/design/subagents-redesign/`, ADR 0003 and the code; recommended option each, posted on each issue as "Decided (Skippy, recommended option, Stuart away 2026-11-26)"): what are the build waves and the shared pieces? -> A: Wave 1 builds #1926, #1927 and #1928 in parallel on disjoint files, after #1925 lands the view-model; wave 2 is #1929, stacked on all three; wave 3 is #1930, stacked on #1929. Shared pieces, each with one owner: the `ProgressStrip` `segments` prop (#1926), `FileChip` (#1928) and the non-latching mode of `useStickyDisclosure` (#1929), plus a new shared folder `src/renderer/features/subagents/card/`.
- Q: Issue #1926: header wording, the progress bar's text alternative, an absent goal, and the running timer? -> A: Correct singular and plural with zero parts dropped, in a pure tested `headerStats.ts`; `role="progressbar"` with `aria-valuetext` "X of Y stages done", visible "X/Y done" and `aria-hidden` segments, with done solid, queued hairline-bordered and running outlined and pulsing (not `meter`, since progress is not a bounded gauge); the Goal strip is hidden when `overallGoal` is absent, never derived, and clamps to two lines; the visible duration ticks each second and is `aria-hidden`.
- Q: Issue #1927: outcome truncation, the parallel breakpoint, a one-agent chip, and the spine? -> A: One truncated outcome line with the full text in the header tooltip (with `rawLabel`) and wrapped once expanded; a container query at 448px, not a viewport query, so the panel reuses it unchanged; the chip is capped at 40% and truncates after the title; reuse `SpineList` and `ICON_SLOT_CLASS` and tint the running Stage with `color-mix` of `--state-working`.
- Q: Issue #1928: sub-step cap, file-chip overflow, heartbeat announcements and staleness? -> A: Cap sub-steps at 6 (running always shown, extra done steps fold into "N done", extra pending into "+N queued"); show 4 chips then a "+N" button with `aria-expanded`; no live region for heartbeats, only the existing stage-settle announcer; render `liveDetail` verbatim with no client staleness timer.
- Q: Issue #1929: which Stages auto-open, whether a manual toggle wins, reduced motion, and the keyboard model? -> A: Every running Stage opens; the developer's toggle wins for the rest of the Session (the `useStageToggleStore` rule, manual else automatic), which needs a non-latching option on `useStickyDisclosure` because it today ORs a latched auto-open and a Stage that opened would never collapse on settling; reduced motion removes the pulse and animation; a header button and a separate chevron button with `aria-expanded`, no roving, and automatic changes never move focus (so the issue's "auto-focus" is read as auto-expand).
- Q: Issue #1930: selection model, density, data source, expansion state? -> A: Keep the panel's `treeitem` selection, `ActiveIndicatorBar`, detail pane, "Uses:" links and notice row, rendering the shared components as row content; density by container queries only; data from `fromSummaries` (already specified by #1925, so #1930 does not own it); expansion independent of the card, keyed `panel:<stage>`.

### Session 2026-11-26 (Away Mode answers, never cancels, #2031 and #2236)

- Q: What does Away Mode do instead of cancelling a request? -> A: It answers it (ADR 0014): `select` takes the first option, `confirm` answers No, a `form` is submitted with defaults, an approval is denied at once, and the agent then gets one reason steer. The 5-minute approval wait goes; there is no dangerous-command detector, so the Approval path remains the gate.
- Q: How do subagents follow the policy? -> A: Through the main agent: the hidden Away instruction tells it not to ask and to put "you are unattended, do not ask" in every subagent brief. Request frames carry no agent id, so Refract cannot route a subagent's ask. #2236 is reproduced live on `origin/main` before the fix.

### Session 2026-11-26 (Plan mode enforced and the Plan role, #2116 and #1946)

- Q: How is plan mode enforced under rpc-ui, where OMP has no plan toggle and its own plan-mode guard never runs? -> A: Refract enforces it through OMP's per-tool approval policy on the launch `--config` overlay, because OMP applies `tools.approval.<tool>` in every approval mode, `yolo` included (OMP `tools/approval.ts`: policy values `allow`, `deny`, `prompt`; a `deny` throws before any prompt). `write`, `edit` and `ast_edit` are `deny`; `bash` is `prompt`, so the developer approves each shell command. Plan mode still applies at launch, so entering or leaving it keeps the existing restart.
- Q: Why is `ast_edit` denied, and why does `bash` ask rather than deny? -> A: `ast_edit` is the third built-in tool that changes files (OMP has no separate notebook, rename or delete tool; those go through `edit`), so leaving it open would be a hole in the gate (Decided Skippy 2026-11-26, delegated by Stuart; beyond the posted decision). `bash` cannot be told apart from a read by name (`git status` and `rm` are both `bash`), so denying it would also break read-only research; asking keeps the developer in the loop.
- Q: What does the agent read? -> A: A hidden Plan instruction from `decorate_prompt`, the same mechanism as Grill and Away, saying the mode is plan only and that file writes are refused; the transcript cuts it back off.
- Q: How does the Session move to the Plan role (#1946)? -> A: Under rpc-ui OMP never picks `modelRoles.plan` (only its TUI does), so Refract queues the switch itself at the first plan launch and records what it displaced: the role, or the pinned model. The first non-plan launch queues the displaced role or model back. If `modelRoles.plan` does not resolve nothing is queued and nothing is recorded. If the developer chose another role or model during the stint, that choice stays. A Session already on the Plan role goes to `default` on leaving (Decided Skippy 2026-11-26, delegated by Stuart; beyond the posted decisions). The role pill shows the Plan role while it applies.
- Q: What happens to the `plan.defaultOnStartup` overlay? -> A: It is removed from the launch overlay, since OMP ignores it under rpc-ui. The Settings "Start in plan mode" toggle (#695) stays: Refract reads it only to start a new Session in plan mode.
22. **Given** a turn with several Stages, **When** the Subagents card renders, **Then** its header reads "N stages, M agents, Z running" (singular and plural correct, a zero part dropped), a Goal strip shows the synthesised goal when one exists and is absent when it does not, and a segmented bar shows one segment per Stage with "X/Y done" that a screen reader announces as "X of Y stages done"; **Given** reduced motion is on, **Then** the running segment is outlined but does not pulse (issue #1926, FR-146).
23. **Given** a collapsed Stage, **When** the card renders, **Then** it shows the clean title and a one-line outcome summary; **Given** the Stage has one agent, **Then** the agent shows as a chip on the header; **Given** it has several, **Then** the header shows "N parallel" and expanding it lays the agents out in two columns in a wide card and one in a narrow one; **Given** the developer hovers or focuses the header, **Then** the full outcome and the raw label are available (issue #1927, FR-147).
24. **Given** a Stage is expanded, **When** a sub-agent runs, **Then** its card shows role, what it is doing, a heartbeat and a sub-step list that change as progress frames arrive, a "fixes issue from <agent>" badge when it was triggered by another agent, and up to four "Files touched" chips with a "+N" button for the rest; **Given** a field is missing, **Then** it is omitted with no gap (issue #1928, FR-148).
25. **Given** several Stages are running, **When** the card renders, **Then** each running Stage is open and each settled Stage is collapsed with its outcome line visible; **Given** a Stage finishes, **Then** it collapses by itself, the next running Stage opens, and keyboard focus and the scroll position stay put; **Given** the developer toggled a Stage by hand, **Then** it keeps that state until Refract restarts; **Given** reduced motion is on, **Then** nothing animates (issue #1929, FR-149).
26. **Given** the Subagent panel is open beside the same turn, **When** it renders, **Then** it shows the same goal, Stage titles, outcomes, roles, files, counts and statuses as the card, in a layout that fits its width, while row selection, the detail pane and "Uses:" links still work; **Given** the developer toggles a Stage in the card, **Then** the panel's open Stages do not change (issue #1930, FR-150).
27. **Given** Away Mode is on and the agent raises a `select`, a `confirm`, a `form` or an approval request, **When** Away Mode answers, **Then** the `select` takes its safe (negative) option, else its first, the `confirm` is answered No, the `form` is submitted with its defaults and the approval is denied at once, the agent receives a reason steer ("[Automatic, Away mode] Answered by Away Mode: the user is away. Proceed on your best judgement." for an answer, "[Automatic, Away mode] Not approved by Away Mode: ..." for a denial; steers in one burst are coalesced, one in flight at a time, with one more of the strongest kind missed sent afterwards), the turn keeps running, and each action is in the transcript and in the "While you were away" summary on leaving Away; **Given** a request with nothing to answer it with (a `select` with no options, a malformed `ask`, an unsupported dialog, a `form` with no html), **Then** it alone is cancelled, recorded as cancelled and steered; **Given** a subagent needs a decision, **Then** the main agent, told it is unattended, decides itself and tells the subagent not to ask (issues #2031 and #2236, FR-151, ADR 0014).
28. **Given** a Session is in plan mode, **When** the agent tries to create, edit, rename or delete a file with `write`, `edit` or `ast_edit`, **Then** OMP refuses the call before anything runs, the file is absent and the transcript shows the denied tool call; **Given** the agent runs `bash`, **Then** the developer is asked to approve it, even under Edit freely or Auto; **Given** the Session is on a role or a pinned model, **When** plan mode starts, **Then** the role pill shows Plan, and **When** plan mode ends, **Then** the pill shows the role or model it had before; **Given** the developer picked another role during plan mode, **Then** leaving plan mode keeps that pick (issues #2116 and #1946, FR-152).
29. **Given** a Stage has a failed or stopped agent, **When** it settles, **Then** it stays open, and a Stage whose agents all succeeded still collapses; **Given** a Stage title is long, **Then** it fills the row and CSS truncates it, with the full title in the tooltip and no 60-character cap (issue #1756, FR-215).
30. **Given** the Subagents card has a progress bar, **When** the developer hovers a segment or reads the bar's description, **Then** it gives that Stage's number, title, agents, status and duration (issue #2300, FR-216).
31. **Given** the main agent starts background agents, **When** the turn that started them renders, **Then** the transcript shows a Subagents card with those agents running that updates live, the two agent rows above the composer are gone, and each agent row in the card has a Show button that opens the Agents panel on that agent (issues #2296 and #1774, FR-212, FR-213).
32. **Given** one Session has three Stages and two running agents, **When** the card, the Agents panel, its header and the composer pill render, **Then** they show the same Stage numbers, Stage counts and running count, and no running agent is missing from the panel list (issue #2299, FR-214).
33. **Given** an agent starts and finishes, **When** its card renders, **Then** it shows a one- or two-line plain-text summary written by the `tiny` model (never the raw brief or `<task-result>` markup), calls the model at most twice per agent, and falls back without any call when `tiny` is unset or the setting is off (issue #2308, FR-217).
34. **Given** a Session whose worktree has uncommitted changes (staged, unstaged or untracked) and no commits ahead of its Base branch, **When** the composer status line renders, **Then** the Changes pill shows the count of those working-tree changes, never `0 files changed`; **Given** the working tree is clean but the branch has commits the Base branch lacks, **Then** the pill shows `0 files changed`; **Given** more than 200 files have changed, **Then** the pill reads `200+ files changed` (issue #2111, FR-220, FR-221).
35. **Given** the agent was answered by Away Mode, or a Checklist change hint was sent with or without typed text, **When** the transcript renders live or after a reload, **Then** an Away reply is a muted one-line notice with the Away icon and no avatar, name or prefix, and a hint followed by typed text is a muted strip above a bubble holding only the typed text (issue #2320, FR-225, FR-226, FR-227).
- A Subagents card whose agents have no `role`, no `overallGoal`, no `triggeredBy`, no files and no sub-steps (an old Session, an unset `tiny` role, a heartbeat that has not arrived): the card still renders the heuristic Stage title, the outcome line and each agent's name and status, and the Goal strip, role, badge, chips and sub-step list are simply absent, with no placeholder, skeleton or empty gap (FR-146, FR-148).
- A `overallGoal` or `outcomeSummary` longer than its line: the Goal strip clamps to two lines and the outcome stays on one with the full text in a tooltip; a one-agent Stage's chip truncates after the title does (FR-146, FR-147).
- A message whose first line is a known prefix but whose later text is not (a typed question quoting `[Refract] Checklist p1` on its own line): only the leading prefix lines are restyled; the quoted line stays in the bubble (FR-226).
- A message with only an unknown bracketed prefix, such as `[Other] hello`, or a known prefix with nothing after it: normal user bubble, text unchanged (FR-226).
- A card narrower than 448px, or the right-pane panel at its usual width: parallel agents stack in one column; a wide card shows two (FR-147, FR-150).
- A running agent with more than 6 sub-steps or more than 4 files: the sub-steps fold into "N done" and "+N queued" around the running step and the extra chips sit behind a "+N" button (FR-148).
- Two Stages running at once: both are open; one finishing collapses only itself, and the developer's earlier manual toggle on either still wins (FR-149).
- A Stage opens or collapses on its own while keyboard focus is inside the card: focus stays where it was and the transcript does not scroll (FR-149).
- The developer opens a Stage in the chat card and then views the panel: the panel's own expansion state is unaffected, and the reverse (FR-150).
- Plan mode is on while the approval mode is Auto (omp `yolo`): the `deny` on `write`, `edit` and `ast_edit` still holds, and `bash` still asks (FR-152).
- `modelRoles.plan` is not set, or its models cannot be read: plan mode still enforces the tool policy, the Session keeps its role and the pill does not change (FR-152).
- A Session already on the Plan role enters and then leaves plan mode: it returns to `default`, not to Plan (FR-152).
- The plan-mode restart happens mid-stint (for example after a crash): the stint's recorded role is kept, so leaving plan mode still restores it (FR-152).
- **FR-146** (new, 2026-11-26, issue #1926, Decided Skippy 2026-11-26, Stuart away; builds on FR-145 and amends FR-064): The Subagents card header MUST render from the shared view-model, not from its own counts. (a) The header shows the status glyph (spinning while any agent runs), "Subagents", the header stats, and, while running, "Running" with the elapsed time and the card collapse chevron. The stats text comes from one pure function, `headerStats.ts`, that formats the counts the view-model carries: correct singular and plural ("1 stage, 1 agent"), and a part with a zero count (for example "0 running") dropped. The visible running duration ticks once a second and is hidden from assistive tech; the trigger's accessible name omits it while running, as the chain row does today. (b) Under the header, a **Goal strip** shows a target glyph, "Goal:" and the view-model's `overallGoal` in plain English, clamped to two lines, with the full text in a tooltip on the strip and in the DOM for screen readers. When `overallGoal` is absent the strip is not rendered: components MUST NOT derive a fallback, because the view-model owns it (FR-145). Worktree paths and `Rules (HARD)` boilerplate MUST NOT appear in the Stage titles, the header or the strip; the view-model strips them. (c) A segmented progress bar on the header's right has one segment per Stage and the text "X/Y done". It is the shared `ProgressStrip` extended with an optional `segments` prop (done, running, queued) that keeps its `role="progressbar"`, label, `aria-valuenow` and polite `doneText` announcer; its `aria-valuetext` is "X of Y stages done" and the segments are `aria-hidden`. A done segment is a solid fill, a queued segment a hairline border on the muted surface, and the running segment is outlined and pulses; under `prefers-reduced-motion` the pulse stops and the outline remains (WCAG 1.4.1, 2.3.3). (d) Colours MUST come from tokens: card surface `--chat-card-bg`, header `--surface-1` or `--surface-2`, border `--divider`, running `--state-working`, done `--severity-success`, secondary text `--muted-foreground`; nothing is copied from the mock's `zinc-*`, `emerald-*` or `#0d0d10`, whose edges and small text fail the 3:1 and 4.5:1 floors. The new pieces live in `src/renderer/features/subagents/card/`, shared with the panel (FR-150).
- **FR-147** (new, 2026-11-26, issue #1927, Decided Skippy 2026-11-26, Stuart away; builds on FR-145 and FR-146): Each Stage row in the Subagents card MUST show what the Stage is for and what it did. (a) The row shows the view-model's `cleanTitle` and, under it, a persistent one-line `outcomeSummary` that stays visible when the Stage is collapsed (net result when settled, active focus while running), truncated to one line, with the full outcome and the `rawLabel` in a tooltip on the header and the outcome wrapped in full once the Stage is expanded. (b) A one-agent Stage shows the agent as an inline chip on its header, so no one-child tree needs expanding; the title truncates first and the chip is capped at 40% of the row width with truncation and a `title`. (c) A Stage with several agents shows an "N parallel" badge with a fork glyph on its header and, when expanded, lays its agents out in two columns by a container query on the card (two columns from 448px, one below), not a viewport query. (d) Stages are connected by the existing `SpineList` with `gap="stage"` and `elbows` and the shared `ICON_SLOT_CLASS` status node (issues #565 and #1622); the running Stage is highlighted with a `color-mix` tint of `--state-working`, never a coloured left border, and a status is never colour alone. The chip and badge are new components in `card/`, each with a co-located test.
- **FR-148** (new, 2026-11-26, issue #1928, Decided Skippy 2026-11-26, Stuart away; builds on FR-145 and FR-146): Each sub-agent inside an expanded Stage MUST render as a card with its role, what it did and, when known, its provenance, files and live activity. (a) `SubagentRow` takes a `variant="card"`; the legacy variant that `StageGroupRow` renders is unchanged. The card shows the name, the view-model's `role` and a plain-English `whatDidIt` (action while running, outcome when done) clamped to two lines with the full text in `title`. (b) When `triggeredBy` is known, a causal badge reads "fixes issue from <agent>" inline, with no extra vertical space. (c) **Files touched** show as compact monospace chips of basenames with the full path in `title`; at most 4 show, followed by a "+N" button with `aria-expanded` that expands the rest inline (the `InlineDisclosure` precedent); the label says "Files touched" and the list is never presented as complete (FR-145 (c)). `FileChip` is a new shared component in `src/renderer/components/` that composes `Badge variant="outline"`, without editing `badge.tsx`, and is reused by the panel. (d) A running agent shows a heartbeat, the view-model's `liveDetail` verbatim (last activity and any bottleneck), and a sub-step list (done, running, pending) that update from `subagent_progress` frames with no user action. At most 6 sub-steps show: the running step always shows, done steps beyond the cap fold into "N done" and pending ones into "+N queued". The client adds no staleness timer; the view-model owns bottleneck text. (e) A missing role, badge, chips, heartbeat or sub-steps is omitted with no empty gap. The heartbeat has no live region of its own: only a Stage's settle is announced, through the existing `Transcript.tsx` announcer (`stageSettleSummary`).
- **FR-149** (new, 2026-11-26, issue #1929, Decided Skippy 2026-11-26, Stuart away; builds on FR-146 to FR-148 and amends the sticky disclosure of #991 and #1756 for the Subagents card only): The card's interaction model MUST keep it compact while surfacing live work. (a) Every running Stage opens by default; a settled Stage collapses, with its one-line outcome still visible (FR-147). The developer's own toggle on a Stage, or on the whole card through its top-right chevron, wins for the rest of that Session, held in `useStageToggleStore` (manual, else automatic). (b) `useStickyDisclosure` gains a non-latching mode so an automatically opened Stage collapses again when it settles; it is the same hook with an option, never a second hook (ADR 0003), and every existing caller (including `StageGroupRow`, which keeps its latching behaviour) is unchanged. (c) When a running Stage finishes, its spinner becomes a done glyph, its heartbeat becomes the final outcome summary, its sub-step list collapses, and the next running Stage opens. The issue's "auto-focus" means this auto-expand: automatic changes MUST NOT move DOM focus or scroll the transcript (WCAG 3.2.2). (d) A Stage header is a button operable with Enter and Space and the card chevron is a separate button; both expose `aria-expanded`, and there is no arrow-key roving because the card is a disclosure list, not a tree. (e) Under `prefers-reduced-motion` the spinner is a static glyph, the running pulse is off and expanding or collapsing is instant (`FadeCollapse` already unmounts at once); the outline from FR-146 carries the running state.
- **FR-150** (new, 2026-11-26, issue #1930, Decided Skippy 2026-11-26, Stuart away; builds on FR-145 to FR-149 and amends the Subagent panel requirements FR-145 already amends): The right-pane Subagent panel MUST show the same goal, Stage, and sub-agent information as the card, from the same view-model, through the same shared components. (a) The panel builds through `fromSummaries` over `useReadoutStore` summaries (FR-145 (a), (d)) and renders the shared Goal strip, Stage row, agent chip, "N parallel" badge, sub-agent card, `FileChip`, sub-step list and heartbeat as the content of its rows; it MUST NOT reimplement them. (b) The panel keeps its `role="treeitem"` selection model, `ActiveIndicatorBar`, the detail and readout pane for the selected agent, the "Uses:" links that open through `openHostedPanel`, background-agent labelling and the explanatory `notice` placeholder row. (c) The panel differs from the card in width, not in data or treatment: one code path adapts through container queries, with no `density` prop. (d) Its expansion state is independent of the card's, keyed `panel:<stage>` in `useStageToggleStore`, so toggling in the chat never reshuffles an open pane. (e) `groupSubagentPanelStages.ts` and the panel's own tree builder are deleted once nothing reads them. Contrast and the accessibility gates pass in every theme.
- **SC-014**: The Subagents card header reads "N stages, M agents, Z running" with correct singular and plural and no "0 running" part, and its progress bar is announced as "X of Y stages done" with the segments hidden from assistive tech; the header, Goal strip and progress segments pass the contrast gates (4.5:1 text, 3:1 control edges) in every theme including high contrast, and no state is carried by colour alone, 100% of the time (issue #1926, FR-146).
- **SC-015**: A Stage row shows its clean title and a one-line outcome summary whether it is collapsed or expanded; a one-agent Stage shows its agent on the header without expanding; a Stage with several agents shows "N parallel" and, when expanded in a card at least 448px wide, two columns, and one column when narrower, 100% of the time (issue #1927, FR-147).
- **SC-016**: A sub-agent card omits a missing role, causal badge, file chips, heartbeat or sub-steps with no empty gap; it never shows more than 6 sub-steps or more than 4 file chips before the developer expands the rest; and a running agent's heartbeat and sub-steps change without any user action as `subagent_progress` frames arrive, with no live-region announcement per frame (issue #1928, FR-148).
- **SC-017**: With several Stages running, every running Stage is open and every settled Stage is collapsed until the developer toggles it, after which that Stage keeps the developer's choice for the rest of the Session; a Stage opening or collapsing on its own never moves keyboard focus or scrolls the transcript, and under reduced motion nothing animates, 100% of the time (issue #1929, FR-149).
- **SC-018**: For one Stage, the Subagent panel and the chat card show the same goal, title, outcome, agent roles, files, counts and statuses, from the same view-model and the same shared components, and the panel keeps row selection, the detail pane, "Uses:" links and the notice row, 100% of the time (issue #1930, FR-150).
- **SC-019**: With Away Mode on, a `select` is answered with its safe (negative) option else its first, a `confirm` with No, a `form` with its defaults and an approval is denied immediately, each followed by a reason steer (coalesced within a burst, the strongest kind sent last) and each recorded in the transcript and the "While you were away" summary, and in none of these cases does the turn stop or the request end `{cancelled: true}`; only the named exceptions with nothing to answer with (FR-151 (h)) are cancelled, each recorded and steered, 100% of the time (issues #2031 and #2236, FR-151, ADR 0014).
- **SC-020**: With a Session in plan mode, a prompt that asks the agent to create or edit a file leaves the file absent and the transcript carries a denied `write`, `edit` or `ast_edit` call, under every approval mode; `bash` asks every time; the role pill shows Plan for the stint and the previous role or pinned model after it, and the launch overlay contains no `plan.defaultOnStartup`, 100% of the time (issues #2116 and #1946, FR-152).

**Feature Branch**: `001-core-session-workspace` (no branch created; work lands on `main`)

**Created**: 2026-09-30

**Status**: Draft

**Input**: User description: "Core session workspace: the first usable slice of Refract. A left-hand session list where every session is its own git worktree (create, open, resume after an app restart), and an agent chat pane (streaming turns, stop, tool approvals, agent questions, slash commands). The right pane (git changes, files, side chat) is a later spec."

## Clarifications

### Session 2026-10-01

- Q: On a repository's one-click New session button, what does "main" mean? → A: The repository's detected default branch (the same branch the picker preselects), not a branch literally named `main`.
- Q: After the one-click New session button creates a session, does Refract select and open it? → A: Yes. The new session is selected and its agent starts opening, so the chat pane is ready for a first message. Creating through the branch picker behaves the same way.
- Q: How should the base-branch picker show the branches Refract created for sessions (for example `fond-puffin`)? → A: In two groups, Branches (default branch first) and Sessions, each with its own icon. A session's entry shows the session's current display name (so a rename is reflected) with its branch id as secondary text.
- Q: Should branches of archived sessions appear in the picker? → A: Yes, in the Sessions group with an Archived tag.
- Q: When a session is renamed, what does "synced everywhere" cover? → A: The display name only. Every place that shows a session name reads that one value. The git branch and the worktree folder keep their original generated names for the life of the session, because OMP files conversations by the worktree folder path.
- Q: What is a new session's display name before it is renamed? → A: The generated adjective-noun, as a starting label that is independent of the branch and folder from then on (no auto-titling from the first message; that stays backlog issue #11).
- Q: Which lines does a session's hover tooltip show? → A: Status, time since last activity, repository, and branch; plus the model and thinking level (read from the agent while it runs; the last known values otherwise, see the message box readout answer below).
- Q: What does "model profile" show in the message box readout? → A: The OMP model role. OMP 18.4.4 does not expose a role over RPC (no field in `get_state`, no command), so a probe task looks for a verified source first; until one exists the readout shows the provider (for example github-copilot), the model name, and the reasoning effort.
- Q: What does the readout show when a session's agent is not running? → A: The last known values for that session, so Refract stores the last known model and reasoning effort per session. This reverses the earlier answer that the tooltip model line is live only and not stored.
- Q: What should "full markdown" include? → A: GitHub-flavoured markdown: tables, task lists, strikethrough, autolinks, and footnotes. Raw HTML inside markdown stays unrendered.
- Q: How should Mermaid diagrams be displayed? → A: As an inert image generated by the MermaidJS library in strict security mode, with a Show source toggle; not as inline SVG injected into the page.
- Q: Should Ctrl+Shift+X keep stopping the turn when its badges are removed from the Stop button? → A: Yes. Only the Ctrl, Shift, and X badges are removed; the shortcut keeps working.
- Q: Settings and the command palette do not exist yet, so where can someone look the chord up in the meantime? → A: In a tooltip on the Stop button, shown on hover and on keyboard focus (no visual badge). The settings screen and command palette will list all shortcuts when they are built (backlog #4, #5, #6).

### Session 2026-10-02

- Q: What should hovering a session row show? → A: A details card (a hover card, not a plain tooltip) that includes the worktree's folder location and the branch, along with the status, time since last activity, and repository. This supersedes the tooltip answer of 2026-10-01.
- Q: Where does the details card appear? → A: On the session row only, on hover and, for keyboard users, on focus after a short delay. There is no second details surface, such as one in the chat header.
- Q: Which extra fields and actions should the card carry? → A: A Copy path button, an Open in file explorer button, the model and reasoning effort, and the files changed with additions and deletions.
- Q: How should tool calls, thinking blocks, and other chat activity be shown? → A: Every one is a single line that can be expanded, collapsed by default.
- Q: How should the Ask tool's question and answer be shown? → A: Like OMP: the question is one line (prefixed "Asked user:", cut off with an ellipsis when long) that expands to the full question; the answer sits below it, indented, as "Answer:" with the user's name.
- Q: Where does the user's name in the Ask answer come from? → A: The git `user.name`.
- Q: What happens when the agent runs the same tool several times in a row? → A: The calls are grouped into one collapsed line that shows the last call's details and a count, for example "echo 'hello world...' + 2 others".
- Q: How should the Thinking line read? → A: While the agent is thinking, "Thinking" with a faint one-line preview of the latest text; once done, "Thought for 5s" (the duration). The full text shows on expansion.
- Q: Should each turn's activity end with a total time line? → A: Yes, for example "28s" or "1m 14s".
- Q: How should subagents appear in the chat? → A: As a single collapsed line for each subagent too. (The Subagents chip and its right side panel are in spec 004.)
- Q: Do the messages between subagents and the main agent (IRC) get lines as well? → A: Yes.
- Q: What is the rule for any other chat output? → A: Any chat output follows the same single-line theme as a baseline, with extra functionality added case by case.
- Q: Should chat text keep a narrower readable line width? → A: No. All text needs to fill the width of its parent container. (This reverses the "prose keeps a readable maximum line width" rule in docs/DESIGN.md.)
- Q: How should code be shown in the chat? → A: Formatted and syntax highlighted, with a language indicator.
- Q: The agent's `todo` calls showed up as tool rows with raw JSON; what should happen to them? → A: Hide them. (Their progress shows as the Todo chip in spec 004.)
- Q: How should scrollbars look? → A: Better, darker styling; the default light scrollbars on the dark app are wrong.
- Q: Which elements lose their rounded corners? → A: Items that show a choice or the active item: options in pickers and menus (including the slash menu), the selected session row, tabs, and toggle segments. Buttons, inputs, popups, dialogs, cards, and chips keep their rounding.
- Q: How should advisory blocks (the `<advisory>` notes OMP adds to the conversation) be shown? → A: Parsed and displayed according to their severity, for example a blocker in red.
- Q: Which slash commands should the menu list? → A: All of them must work; any that cannot work in Refract are removed from the list.
- Q: Should the app's text refer to requirements, stories, or tasks? → A: No. There should be no references to stories, tasks, or other project terminology.
- Q: What happens to the status bar? → A: Remove it. The permission (Approval) mode becomes a pill above the chat prompt with a popout menu with icons.
- Q: Where does the low-memory warning live without the status bar? → A: As a badge on the profile item (spec 008).
- Q: What happens to the window's menu bar and title bar? → A: Hide the menu bar until Alt is pressed, and merge the title bar into the app's top row, the integrated look of Tabby (the window buttons sit in the app's own top row).

### Session 2026-10-06

- Q: When is removing a repository allowed? → A: Only once every Session it owns is deleted — archived Sessions count too, since each still owns a worktree on disk; the main process refuses removal while any Session remains, no matter its status.
- Q: Where does Remove repository live, and what does it show? → A: A menu on the repository's own header in the session list, next to the New session controls, matching the pattern of a Session row's own "…" menu. Choosing it opens a confirmation dialog: with Sessions still present, it states how many are active and how many are archived and that they must be deleted first, offering only a way to close it, no destructive action; with none, it names exactly what removal does — the entry in Refract goes, the folder on disk is untouched — and asks for confirmation.
- Q: What happens to focus and the rest of the UI after a repository is removed? → A: The group disappears from the list at once; focus moves to another repository's header if one remains, otherwise the app falls back to the first-run readiness screen. A failure is reported the same way every other repository action already reports one, and changes nothing — the repository stays listed exactly as it was.
- Q: Switching Sessions and Conversations used to restore the exact scroll position always; on a long session that meant landing wherever it was last left instead of at the latest message. What should happen instead (issue #485)? → A: Land at the end by default. Restore the previous position only when the developer had scrolled away from the end ("detached") before leaving; if they were already at the end, returning lands at the end again, not literally the same pixel offset. Applies to both a Session switch and a Conversation switch within a Session. **Amended with Stuart's approval 2026-10-07 (gate fixes 4, finding 9)**: implementation and `docs/DESIGN.md`'s "Scroll landing" bullet land a Conversation switch at the end unconditionally -- a newly-opened or newly-started Conversation has never been "left" by the developer and has its own content height, so there is nothing of the developer's own to restore; the restore-when-detached rule applies only to a Session switch (the same Conversation, revisited). The acceptance scenario this Clarification backs (User Story 5, scenario 3) already only describes switching Sessions, not Conversations, and needs no change.
- Q: A reattach's live `messageCount` can come back below the session's last known count after an ordinary Stop or Recover, not just above it (issue #449; FINDINGS item 44) — is that a failure? → A: No (Route A). OMP can drop messages (at least aborted assistant turns) on reload, so a lower count is not evidence of a truncated or different file. Refract re-baselines its saved count to the observed value and shows a one-time notice naming both counts; it does not stop the session. A `sessionFile` mismatch or a zero count still fail reattach verification.
- Q: How should a multi-line agent question be split into a heading and body (first line, first sentence, or everything before the first blank line)? → A: The first line (issue #491): a question with more than one line shows its first line as a short heading of medium weight and the rest as body text; a single-line question stays one line of normal weight, with no separate heading. Exception (gate cycle 3 finding 6): the first line is NOT promoted to a heading, and the whole normalised text renders as body instead, when that first line itself starts a markdown block (a fence, a list item, a blockquote, a table row, an ATX heading, a thematic break, a setext heading underline on the next non-blank line, or a 4-space/tab indented code line) or when splitting it off would leave a blank body.
- Q: Does the agent's optional `message` field change under the new question formatting? → A: No. It keeps rendering as its own line below the question (now through the same sanitised-markdown renderer instead of plain text); only `title`'s own first-line/body split is new.

### Session 2026-10-09

- Q: Issue #527: where do archived Sessions sit in the session list? → A: UX consult decision: one cross-repository **ARCHIVED** group below all repositories, its header styled exactly like a repository header (same size, case, chevron, padding) through one new shared `GroupHeaderTrigger` component both headers render through, so they cannot drift apart from each other again. A flat list, not sub-grouped by repository: each archived row additionally shows its own repository name as a secondary label (the same flat cross-repository convention the Manage sessions screen already uses) and keeps its own "Archived" accessible description, since it no longer sits under one. Collapsed by default, expand state kept only for the app session (not persisted across restarts -- **superseded by issue #735, 2026-10-15: both the Repository and Archived groups' open/closed state now persist in `Settings.sessionListCollapse` and survive a restart**), hidden entirely when no Session anywhere is archived. Restoring a Session moves keyboard focus to the restored row itself once it reappears under its repository, using the existing `focusSessionRow` helper (#621).
- Q: Issue #620 asks for a quick way to start a new session from a Session row's own repository without leaving the list. Where does it go and what does it do? → A: UX consult decision: a **New session from {repository.defaultBranch}** item in the Session row's "..." menu and its matching right-click menu (both the left-nav session list and the Manage sessions screen, through the shared action-list builder), first in the menu, followed by a separator, before Rename. Selecting it creates instantly in the row's own repository on its default branch -- the same `create(repository.id, repository.defaultBranch)` path FR-002's one-click **+** button already uses -- with no dialog and no Base branch choice; the branch picker stays the only way to choose a different Base branch. A per-repository in-flight guard is shared by the header **+**, this menu item, and the Base branch picker dialog, so a second create for the same repository while one is already running is refused rather than starting a second worktree (the same double-create class as issue #102). On the Manage sessions screen, where a row's repository is not (yet) present in the loaded repositories list, the item is left out of the menu entirely rather than shown disabled. Ctrl+N is not part of this change.

### Session 2026-10-11

- Q: Issues #628/#630: an expanded tool call duplicated its own content (a boxed "text" block, then the same content again inside a boxed Arguments JSON, then a boxed Output), and a long edit diff had no height limit. What replaces the boxed Arguments/Output/content, and how is a long diff shown? → A: No boxed Arguments, Output, or content block in the row at all (the only exceptions in FR-047's baseline stay a subagent's Prompt/Result and a pending approval card's detail lines, which still render inline). A failed call's own error stays visible as one or two lines of plain text in the row -- hiding Arguments/Output MUST NOT hide a failure. A successful `write` shows "Wrote N lines to `<path>`"; any other short (single-line, 200 characters or fewer) successful result shows verbatim; a longer or multi-line result shows nothing extra in the row. A "View full call" text link is always present, with an accessible name including the tool and the target (truncated with an ellipsis, never dropped, past 80 characters), opening a dialog with Formatted (a small header, each argument as its own labelled section -- a `write` call's own JSON `content` re-parsed and pretty-printed, a `bash` call's own `command` highlighted as bash, every other string shown exactly as written -- then Output) and JSON (the exact arguments and output, pretty-printed, one Copy button) tabs; Copy copies the exact JSON; Esc returns focus to the link. An edit's diff stays inline (unchanged by the boxed-content removal) but is capped to about 24rem with its own scroll while collapsed, with an Expand/Collapse control shown only when the diff actually overflows that cap, and a header that adds +N/−M added/removed line counts.

### Session 2026-10-13

- Q: Issue #543: a `read skill://<name>` tool call is drawn today as an ordinary grouped `read` row with no indication a skill loaded. How should it be shown? → A: First slice only (narrowed 2026-10-07): each such call becomes its own row reading "Using skill: <name>" (icon plus the usual running/done/failed status, FR-047's baseline), a grouping boundary so it is never folded into a run of ordinary `read` calls on either side, and expands to the same arguments/result view as any other `read` row (the "View full call" dialog, FR-061). The name is the whole path after `skill://` (a namespaced skill or a supporting-file read both show their full remainder unseparated); nesting a supporting-file read under its owning skill's row, and typed `/skill:` command support, stay out of scope.
- Q: Issue #547: a user-invoked `/skill:<name>` arrives as a `skill-prompt` custom message and today shows as a generic muted notice with the skill's raw first line, no name, arguments, or size. How should it be shown? → A: Its own row reading "Skill invoked: <name>", with the arguments (when OMP sent any) and the line count as a one-line summary, the skill's injected text rendered as sanitised Markdown behind an explicit, collapsed-by-default expand (never auto-shown, since one real sample ran to about 3,900 characters). Gated on `customType === 'skill-prompt'` with `attribution === 'user'` and `display === true` together (an autoloaded, non-user-attributed skill message must never read as something the user invoked); a message that matches the type but whose `details` lacks a usable `name` falls back to the existing generic notice rather than guessing.

### Session 2026-10-15

- Q: Issue #563 (Decided, Skippy, delegated by Stuart 2026-10-15; ui-architect-v3 roundtable, full minutes on the issue): subagents started by the same turn's `task()` call(s) today each render as their own ungrouped collapsed line, with no indication of which ran together (a **Stage**) or in what order across a turn. How should they be shown? → A: The subagents started by one `task()` call (or by `task()` calls issued together with nothing else in the transcript between them -- see the **Stage** boundary rule below) form one **Stage**, rendered in place as one group row (FR-067): a header with a combined status icon, the agent count, a roll-up, and the duration, over the member rows (today's own per-subagent collapsed line, unchanged). A turn with two or more Stages also gets one **Subagent chain** row at the end of the turn, above the turn-total-time line (FR-068): a collapsed summary that expands to one line per Stage. A turn with exactly one Stage shows only that Stage's own group row, no chain row. Stage labels are "Stage N", never an invented name (the first agent's name or the task text), since true dependency names are not derivable from OMP's data -- only batch order and agent status/duration are.
- Q: What exactly draws the line between "two `task()` calls in the same Stage" and "two `task()` calls in different, serial Stages"? → A: **Gate round 2 (architect addendum A)**: each `subagent` transcript item carries its own owning assistant message's id (`messageId`), stamped by the Rust transcript builder at construction time -- history replay stamps a stable `h{index}` ordinal; a live message carries its own real id, which still orders the same way. Two `task()` calls are the same Stage only when their subagent items share that id, never by transcript-order adjacency: the build's first cut keyed on adjacency (no intervening non-`subagent` item) instead, since the transcript then carried no explicit assistant-message field to key on directly, but that could merge two genuinely serial `task()` calls that happened to land with nothing else between them in the transcript, and a reopened history has no subagent timing at all to split them on a different signal. `messageId` fixes both.
- Q: Does a Stage's own `cancelled` subagent status (issue #563 decision 15, split from `failed`) apply to the chat transcript's `subagent` row status, or only the Subagents panel/readout's summary? → A: Both: the same OMP wire statuses (`"cancelled"`/`"aborted"`) that used to fold into `error`/`failed` in each of the two existing status pipelines (the chat row's own `SubagentStatus` and the readout's own `SummaryStatus`) now map to a `cancelled` status in both, so the chat row, the Stage group roll-up, the chain roll-up, and the Subagents chip never disagree about whether a subagent failed or was simply cancelled.
- Q: Issue #712's `subagent_lifecycle`/`subagent_progress` subscription (nested subagent-of-subagent events, and live updates for a subagent still running after its turn ends) is not yet wired up in this build (`src-tauri/src/session/subagents.rs`). Does #563 build a placeholder for either? → A: No. Both are out of scope for this story and left for #712's follow-up: the chat-side Stage/chain rendering uses only data the current per-turn `subagent` transcript items and `SubagentSummary` list already carry (status, duration, name/task, toolCallId/specIndex); no "Background" marking or post-turn live update is added.
- Q: Stuart steered mid-build (2026-10-15, referencing issue #565 "guide rails"): should the Stage group's member spine and the chain's own stage-to-stage connector be one-off markup, or a shared primitive #565 can also use? → A: A shared primitive, `SpineList` (`src/renderer/features/chat/SpineList.tsx`): a neutral 1px `border-divider` left rule (`ml-4 border-l border-divider pt-1`; gate round 2 fix: each row supplies its own 8px gap from the line via its own `px-2`, not a `pl-2` on the list itself, which put each member's icon 17px right of the line instead of 8px), 4px row gap for members or 8px for stages; the group header's own status icon is the spine's visual "node" (drawn by the header, not this component). First used here for the Stage group's member rows and the chain's own stage list; #565 extends it for tool-group and thought-run spines without changing this file.
- Q: Decision 1 says "a single stage is fully summarised by its own group header" but also "a single agent renders exactly like today's `SubagentRow`" -- which wins when a turn has exactly one Stage with two or more agents, or when a Stage with exactly one agent sits inside a multi-Stage turn? → A: **Gate round 2 (architect addendum B, supersedes the original answer below)**: agent count ALONE decides, with no Stage-count exception either way: a Stage with 2+ agents always gets the "Stage N" header, even the turn's only Stage; a Stage with exactly 1 agent always renders identically to today's bare `SubagentRow`, even inside a turn with 2+ Stages, stating its own position only in that row's `triggerAriaLabel` ("Stage N of M, ..."), never in the visible label, so nothing is ever relabelled under the reader as a sibling Stage starts or a second agent joins (decision 6). The original build's answer -- "agent count decides, not Stage count: a Stage group header renders whenever the Stage has 2+ agents (even the turn's only Stage), or whenever the turn has 2+ Stages (even a Stage with only 1 agent so far)" -- still relabelled a solo Stage's own row from its agent's name to "Stage N" the instant a sibling Stage arrived, the exact violation of decision 6 this gate round fixes.
- Q: Issue #941 gate round 2 (Stuart's own `grill-with-docs` session, 2026-10-15; does FR-079's new per-Stage name/green/brief/"Uses:" treatment for a one-agent Stage conflict with the "renders identically to a bare `SubagentRow`" rule the Q immediately above and FR-067 both state)? → A: No conflict, both stand: the "renders identically" rule above governs STRUCTURE only (no group header element, no auto-expand, its own position stated only in the accessible name) and is unchanged by FR-079; FR-079 only changes what that same bare `SubagentRow` now shows for its label, colour, and (when it has its own captured `context`) an expandable brief and "Uses:" line, exactly as any other Stage now does. See FR-079's own full statement.
- Q: Does activating an agent entry (decision 7, "Activating an agent entry opens the Subagent panel") apply to a Stage group's own member rows (today's `SubagentRow`, unchanged structurally), or only to the chain's own compact per-agent entries? → A: Only the chain's own compact entries gain a click-to-open-panel action. A Stage group's member rows stay exactly today's `SubagentRow` (expand/collapse to its own prompt and result inline, decision 1's "renders exactly like today"); adding a second click target there would overload the existing expand/collapse trigger with no accessible way to tell the two apart.
- Q: Is the Subagent panel's tree root (the Session, decision 9) its own rendered `treeitem`, or only the agents it started? → A: Only the agents: the Session is the implicit root (never a rendered row of its own), since this story's panel is already scoped to one Session and a rendered-but-unselectable root row would add a tab stop with no action; #490's later cross-Session grouping is what actually needs a rendered Session-level row, and can add one without changing this story's own agent rows.
- Q: Gate round 3 (architect M5/M6, PR #899): the architect addendum A wording above ("never by transcript-order adjacency") and FR-067's own wording both state Stage membership is decided by `messageId` ALONE -- but the actual code (`groupSubagentStages.ts`) also flushes a run on ANY intervening non-`subagent` item, even one sharing the same `messageId`, so two genuinely identical-message `task()` calls with something else between them (for example a `read` call) still land in separate Stages. Which is correct, and does this change behaviour? → A: No behaviour change; the wording was incomplete, not the code. The real, single rule (stated here once, the source every other mention should point back to): **a Stage is a maximal run of `subagent` items sharing the same `messageId`, where nothing else intervenes between them in the transcript except a hidden-bookkeeping-tool failure notice** (T086/FR-052, the one documented exception `groupToolItems` itself never flushes a run for either). `messageId` fixes the REOPENED-HISTORY case (no timing to split a later serial call on) and the two-genuinely-serial-calls-with-nothing-between-them case the original adjacency-only cut could merge; adjacency still matters for the opposite case -- two `task()` calls that share a message but have something else (a `read`, a `notice`) between them render as two Stages, not one, since nothing in the data otherwise orders an in-between call relative to either batch. Accepted as the shipped behaviour (no code change, #563); the architect's offered alternative (drop the adjacency check entirely, keying purely on `messageId`) was not taken, since it is an unreviewed behaviour change this late in the gate and the current split-on-anything-between rule has already been through two gate rounds without being flagged as wrong, only under-documented.
- Q: Gate round 3 (architect M2, PR #899): a hard batch failure (`is_error`) on a `task()` call falls back every row that isn't already `Cancelled` to `Error` -- including a row that was genuinely cancelled by a user Stop rather than a real per-agent failure, since the batch-level `is_error`/abort signal and each row's own OMP-reported `progress[i].status` are two different, sometimes-disagreeing sources. Fixed this round? → A: No, accepted as a known Medium rather than rushed: determining "was this batch's own failure caused by the user's Stop" at the exact point one `tool_execution_end` frame is processed needs the turn's own abort/stop-requested state threaded into `apply_batch_task_result` (`subagent_items.rs`) from wherever `frame.rs`/`transcript.rs` already track it for the "Turn aborted." notice -- a genuine state-threading change with its own frame-ordering risk (the task's own `tool_execution_end` is not guaranteed to arrive strictly after the abort is known), not a one-line fix, and not re-reviewed this late in the gate. Left for a follow-up pass through the readout-side summary pipeline, same backlog as #650.

### Session 2026-10-15 (quality-gate remediation)

- Q: Decision 21 says a settled Stage's announcement reads "Stage N of M finished, ..." -- is "of M" safe to announce the instant an EARLIER Stage settles, before a later Stage has necessarily started? → A: No, drop it live. The out-of-log announcer (`Transcript.tsx`'s `useStageSettleAnnouncement`) reads "Stage N finished, ..." with no "of M": `M` (`totalStages`) can still grow after Stage 1 settles, so announcing it early would overstate certainty the moment it is read. "Of M" stays in the Stage's own static `aria-label` (decision 2), read at any instant once `M` is already known there.
- Q: Does a cancelled agent belong in the Stage/chain `defaultOpen`/always-visible set alongside failed/exited (FR-068), even though decision 6/FR-068's original wording only lists failed/exited? → A: Yes, recorded here rather than left silently undocumented: a user-cancelled run is exactly the kind of outcome a developer wants visible without an extra click, the same as a failure or an exit. FR-068 above is amended to list it explicitly.
- Q: #712's `Pending`/`CircleDashed` status (decision 14's table, #565 decision 29) still has no data source in this build -- is a placeholder branch added now so the UI "looks ready"? → A: No, left out entirely rather than built as dead code: OMP documents `pending` as still running (FINDINGS item 22(e)), so this build maps it to `Running` directly rather than adding an unreachable `Pending` UI branch no mapper could ever drive. Revisit if #712's own data ever distinguishes a genuinely-queued-but-not-yet-running state from an active one.
- Q: The Stage/chain roll-up text names a mixed outcome ("4 agents, 3 finished, 1 failed") -- does a Stage where every agent simply finished also state "N finished", or stay the plain "N agents"? → A: Stays plain. `finished` is only named in the roll-up when at least one OTHER outcome (failed/cancelled/exited) is also present; a fully-finished Stage keeps the quiet "N agents" form decision 14 intends (a finished reviewer may still have returned a FAIL, so finishing is never itself announced as a loud success).
- Q: Issue #572: the mock's active question card uses tick boxes for a multiple-choice question and a tab row for a batch of sequential questions; OMP's `set_ask_dialog` RPC command can make the `ask` tool send a structured, multi-question dialog request instead of one `select` per question. Should Refract build the richer card, and what happens where OMP does not support it? → A: Decided (Skippy, delegated by Stuart 2026-10-15, full roundtable record on issue #572). Refract requests the structured dialog once per OMP process at launch (`set_ask_dialog{enabled:true}`); when a live probe (`docs/spike/FINDINGS.md` item 59) confirmed the request frame actually arrives on the supported minimum OMP version, the richer card was built (FR-066): a tab per question (2 or more only), single-choice as full-width radio rows, multiple-choice as full-width tick-box rows, an always-visible "Other" free-text row, a recommended option shown as muted text only (never preselected), one Submit for the whole batch (reading "Next" until every question is answered), and a static (never counting down) deadline line when OMP reports a timeout. Where the request fails, errors, times out, or does not confirm `enabled`, Refract falls back to today's one-question-at-a-time cards with immediate-answer buttons (restyled to match the richer card's own row look, gate round 1 -- the behaviour of one question at a time with an immediate-answer button stays as decided here, only its visual styling changed), plus one explanatory notice per OMP process launch (one per Session's own agent process, not once for the whole app). The answered-question summary (FR-045) becomes one collapsed row per `ask` call (not per question), expanding to each question's own block.
- Q: Issue #564 (composer restyle, child of #549): the chip row above the message box becomes one status line, the Approval mode pill moves into the box, and the box's bottom row gets model and reasoning pickers in place of the old read-only line. Full width or left-aligned for the status line, and where does the Current time readout sit? → A: Full chat width, as the mock's `AgentTelemetryDock` does (spec 004 FR-023); the Current time readout, when enabled, sits last at the row's right end. The mock's own "AUTO MODE" dot and git branch name have no item in the status line (2026-10-15 mockup-stories review): the branch already shows per-Session in the session list row (issues #307/#526), so repeating it here would be redundant.
- Q: Does the Reasoning picker reach OMP's `set_thinking_level`, and how does it behave where the main process is frozen (rule 10, PLAN.md)? → A: In scope; a Rust IPC command (`model.setThinkingLevel`, lane RM) forwards it, refusing with `not-idle` while the Session is working or needs-you, the same rule `set_model` already follows. Electron was going to keep the level read-only there, but Stuart separately approved R13 (delete Electron) the same day, running concurrently -- this feature targets the Rust build only, and FR-064 below is written for that build; no Electron-specific path was built.
- Q: Stop clearly distinct in weight from Send -- how? → A: `/grill-with-docs` session, 2026-10-15 (supersedes this same-day bullet's own original answer): Stop is a solid NEUTRAL fill (`variant="invert"`, inverted foreground-on-background) with a square icon, never red -- stopping keeps the work done so far, so it reads as the opposite of destructive, and red is reserved for destructive and error states; Send keeps its own accent fill (`variant="default"`) throughout.
- Q: `/grill-with-docs` follow-up: what happens to the Model/Reasoning pickers when a Session has no running agent at all (stopped), not just mid-turn? → A: They show the last-known value but are ALSO disabled, with the reason named in the accessible name (for example "Start the agent to change the model."); nothing is stored for the next start, since a disabled picker never calls the underlying IPC.
- Q: `/grill-with-docs` follow-up: which reasoning levels does the picker offer, and in what order? → A: Every level OMP exposes, in this order: Default (OMP's `inherit`, its own configured default), Off, Minimal, Low, Medium, High, Extra high, Max. What OMP does when a chosen level is one a given model does not support is unverified.
- Q: `/grill-with-docs` follow-up: what does the Model picker's own menu look like, given the catalog has 91 chat models today? → A: A type-to-filter text field at the top with keyboard focus starting there, a Roles group first (the Session's roles from the omp config, applied through the existing `model.applyRole` action), then the filtered model list with the current one checked, scrolling once the list passes about 12 rows.
- Q: `/grill-with-docs` follow-up: do the status line's readouts (spec 004) keep their boxed/pill look now that the Approval pill has moved into the box? → A: No -- plain text, no box (spec 004 FR-023, decision 1); CONTEXT.md's **Readout chip** term is retired, the row is the **Status line**, each entry a **Readout** (decision 2).
- Q: Gate round 1 (code-reviewer/test-reviewer HIGH, 2026-10-15): the Model picker's type-to-filter field sat inside a native `role="menu"`, whose own typeahead moves focus to the first matching ITEM on every printable keystroke (Radix `DropdownMenu.Content`) -- a text field cannot coexist there. What replaces it? → A: A popover holding a type-to-filter combobox field (keyboard focus on open, via the popover's own public `onOpenAutoFocus`, no timer) plus a hand-built listbox driven by `aria-activedescendant` -- the identical pattern the slash-command menu already uses in the message box: ArrowUp/Down move the active option, Enter applies it, Escape closes the popover and returns focus to the trigger.
- Q: Gate round 1 (code-reviewer HIGH): a picker menu left open while its Session's status changed (the agent exited to stopped, or started a turn) could never be closed -- blocking the trigger's own re-opening also blocked Escape, an outside click, and selecting an item. Fix? → A: Block only an attempt to OPEN while disabled; force-close an already-open menu the instant `disabled` itself becomes true, regardless of how the menu got left open.
- Q: Gate round 1 (code-reviewer HIGH): how does the Reasoning picker expose the current level to a screen reader (a decorative, `aria-hidden` check icon is not)? → A: A radio group bound to the Session's current level, each option exposed as `aria-checked` by the underlying primitive -- never a plain menu item with a check icon alone.
- Q: Gate round 1 (amended by Stuart, superseding this same-day bullet's own first answer): OMP's `get_state` leaves the reasoning level out of its response both for `inherit` itself and for any OTHER level on a model that does not report reasoning effort at all -- mapping every missing read-back to "Default" would misrepresent a real model's non-report as the inherit default, and a successful switch must never show as a failure. What does the picker show, and is the IPC contract affected? → A: Never an error toast for a successful switch. Requesting Default (`inherit`) always shows "Default", since that is what Default means regardless of whether the model echoes it back; requesting any OTHER level the model does not report shows an explicit "Reasoning not reported" state rather than presenting the requested level as confirmed. The contract becomes `{ thinkingLevel: string | null }` (`null` = not reported); `level` is validated in Rust against the closed 8-value set before being sent to OMP at all.
- Q: Gate round 1 (Stuart, 2026-10-15): Send's own accent fill is chromatic only in the Obsidian preset -- Dark (the default theme) and Dark high contrast both resolve `--primary` to a near-white neutral, so Send and Stop read as two nearly identical light discs there, failing "visibly distinct in weight" in two of the three built-in themes. Fix? → A: A dedicated `--send`/`--send-foreground` token pair (the "#5A5EEE family"), chromatic in every built-in theme, used ONLY by the composer's Send button -- every other `variant="default"` button anywhere else keeps using `--primary` unchanged.
- Q: Gate round 2 (code-reviewer HIGH): a confirmed "Default" (`inherit`, round 1's own fix) was being erased back to "Reasoning not reported" on the Session's very next turn or app relaunch -- the generic `sync_from_state` settle path unconditionally overwrote the registry with `None` whenever that same `get_state` call's own `thinkingLevel` was absent, which it always is for `inherit`. What's the fix, and does a never-touched Session now read as Default? → A: `sync_from_state` (launch.rs) no longer writes `last_thinking_level` AT ALL when `thinkingLevel` is absent -- only `thinking_level.rs`'s own explicit switch now ever writes that case, so a persisted "Default" survives every later settle and a full app relaunch. **Correction mid-round (Stuart, supersedes an initial wrong implementation of this same fix):** a Session where no level was EVER explicitly requested, and a non-Default request this model does not confirm, both still read as "Reasoning not reported" -- "Default" is shown ONLY once the developer has explicitly chosen it, never assumed for an untouched Session.
- Q: Reviewing PR #877, the composer box's own text area grew a grey background whenever disabled (for example "The agent is stopped.") -- Stuart: "the disabled composer... looks bad." What replaces it? → A: The whole composer box dims as one unit while disabled (the text area and its bottom row together) with a single container `opacity-60` on the box, never a Tailwind colour-opacity modifier on any one element inside it; the text area's own vendored grey background/opacity is dropped, and any child control whose own dimming was driven by exactly the same disabled condition (the Attach button, and the Model/Reasoning pickers' own opacity specifically for the stopped-not-just-started case) drops its own opacity too, so the two never stack. A control dimmed for an unrelated reason the box does not cover (a picker or Send while the Session is merely mid-turn, not stopped) keeps its own opacity unchanged. Control behaviour is unchanged throughout: what was clickable stays clickable, and every `aria-disabled`/accessible-name state is exactly as FR-064 already describes. (Superseded in part by the gate round 4 entry below: the Approval pill and the box's own border and background never dim.)
- Q: Gate round 4 (Stuart, 2026-10-15, reviewing PR #877): the Approval mode pill still works while the agent is stopped (FR-056) -- unlike the Model/Reasoning pickers, which are correctly disabled then -- so should it dim along with the rest of the box's bottom row? → A: No. Only the unusable parts (the text field, Send/Stop, the Model and Reasoning pickers, and the Attach button) dim as one `opacity-60` layer; the pill, and the box's own border and background, stay at full opacity in every state, since dimming a control that still works would misrepresent it as unusable. The pill also gets the same opaque `focus-visible:outline-ring` convention the Model/Reasoning picker triggers already use (gate round 1), dropping `badgeVariants`' own translucent `ring-ring/50` for this one trigger; both the pill's resting border and its new focus outline measure at or above 3:1 against `--composer-background` in every built-in theme (never below 4.37:1), satisfying WCAG 1.4.11 whether or not the rest of the box is dimmed.
- Q: Gate round 5 (`agent://Arch877`, fifth-gate UI/UX review of PR #877): three specialists found 11 agreed Medium findings -- the model label cut at 160px with 400px of unused row, the filter popover jumping height as results changed, Roles staying keyboard-reachable while a filter narrowed the list to models only, the catalog showing one undifferentiated "Loading models…" for both "not loaded" and "loaded, empty", a cached catalog error never retried, no in-flight state while a change is applied, an unset role's fallback left unexplained, the current-choice check and focus treatment differing between the pill/Model picker/Reasoning menu, and an empty status line still taking a layout gap. Fix scope? → A: All 11 fixed in this round, none reversing a prior decision (confirmed by the review itself): visible model text drops to the bare `name` (provider/name moves to the Tooltip and the accessible name's parenthetical); the popover's height is fixed while open; Roles hide entirely once a filter is typed, and a role with no model AND no documented fallback is `aria-disabled` and arrow-key-skipped, reusing Settings' own "Inherited (...)" wording for one that does have a fallback; the catalog's loading/empty/no-match states render distinct text with a spinner, and a cached error force-reloads on open plus offers an explicit Retry; both pickers show a local pending state (spinner, `aria-busy`, blocked reopening) for the duration of a change; every composer control shares one opaque focus outline (`pickerShared.tsx`); every accessible name starts with its own visible text; the status line gains `empty:hidden`.
- Q: Issue #735: the session list has no quick way to collapse or expand every Repository group (and Archived) at once, and a closed group hides which Sessions inside it need attention. What goes where, and what does a collapsed group show? → A: Decided (Skippy, delegated by Stuart 2026-10-15, full UX-architect roundtable record on issue #735). A pinned toolbar row sits above the session list's scroll area, below Pull requests (16px gap), with two icon-only ghost buttons in fixed order: Collapse all, then Expand all (`ChevronsDownUpIcon`/`ChevronsUpDownIcon`, `size="icon-xs"`), each with an accessible name and a right-side tooltip ("Collapse all groups"/"Expand all groups"); a button that would be a no-op (everything already collapsed, or already expanded) is `aria-disabled` (never natively disabled) with a second tooltip line stating so. "All" means every Repository group plus the Archived group while it is shown (#527's own "hidden entirely while nothing anywhere is archived" rule); while Archived is hidden its own saved flag is left untouched. Each Repository's collapsed state and Archived's own flag persist in a new `Settings.sessionListCollapse` field, restored once at startup alongside `settings.get`, debounce-persisted (~300ms) by a dedicated renderer store that is the field's sole writer; a Repository removed from Refract is pruned from the saved state. A closed group shows a single Waiting marker naming the most urgent state among its Sessions (Needs you, then Terminated unexpectedly, then Unread response, #731), and the group currently holding the visible Session shows a 2px active-indicator bar on its header while closed. A closed group reopens, and that open is saved, only when a create or a restore from Archived actually moves a row into it -- never for a plain selection, a notification, a Split restore, or a status change.
- Q: Issue #731 (ui-architect-v3 roundtable, delegated by Stuart 2026-10-15): the session list's trailing amber unread dot duplicates needs-you's own amber, and idle is a bare hollow circle. What replaces them? → A: A new derived display status, **Unread response** (idle with an unseen reply, never a stored status -- `displayStatus()` in `sessionDisplay.tsx` returns it only when `status === 'idle' && unread`), drawn through the one shared `StateIcon`/`STATUS_LABEL` in place of Idle: `MessageSquareTextIcon` (a speech bubble with a tail and three lines) in a new `--state-unread-response` token aliasing the existing `--severity-info` role, distinct from needs-you's amber and from the three-dot glyph `foundations-motion.md` reserves for "waiting". Idle's own icon changes from a hollow circle to `CircleCheckIcon`, the same grey glyph the Subagent panel's "finished" icon already uses (#563). Precedence, highest first: the row's `startProgress` loader, then working/needs-you/stopped, then Unread response, then Idle. The trailing dot and its reserved row width are removed (reverses #482 item 6's trailing dot; #482 itself, the Dots-form Settings option, stays out of scope). Background investigation (icon only vs. a tinted disc vs. a row tint) chose icon only: a tinted disc needs a bigger container than the icon slot allows and fails `components.md`'s zero-box rule; a row tint drops the needs-you-tinted selected row to 2.70:1 in Dark, under the 3:1 floor, and clashes with the single hover/selected fill. No unit test added (spec 001 :357's prototyping rule); precedence is checked by typecheck and the live check instead.</content>

### Session 2026-10-15 (connected-log spine)

- Q: Issue #565 ("guide rails"): a multi-call tool group's own calls (FR-008), a multi-Stage Subagent chain, and #563's own Stage member list each needed a visual connector showing which rows belong to a header, with no established shared primitive or geometry. How should it be built? → A: Decided (Skippy, delegated by Stuart 2026-10-15; `ui-architect-v3` roundtable, full minutes on the issue). One shared primitive, **Spine** (`SpineList.tsx`): a neutral 1px `border-divider` left rule (`ml-4 border-l border-divider pt-1`, members keeping their own `px-2` so icons sit 8px right of the line), hanging visually from the group header's own status icon (the header draws that icon itself, as the Spine's node -- `SpineList` only ever renders the member list below it). It never changes by state or theme and never animates; it mounts only once a group has two or more members (a group of one keeps today's solo path, no Spine, no list) and unmounts the instant the group collapses. Scope: a multi-call tool group (`ToolGroupRow`), #563's Stage group and Subagent chain (already built against this primitive), tool groups reused inside the Subagent panel stream (automatic, through `ToolGroupRow`), and -- once #557 builds thought runs -- a run of consecutive thoughts the same way; phases (#571), the mock's own advisory/blocker accent bars, agent-to-agent messages (FR-048), and inner subagent calls are explicitly out of scope -- a Spine means only "these rows belong to this header".
- Q: Does giving every `CollapsedLine` a Spine-ready icon slot change anything else about that shared row? → A: Two settled, unrelated fixes ride along since they touch the same file: the icon slot widens from 14px to 16px (icon itself stays 14px, centred) so every node centres on the 4px grid, and the root `Collapsible`'s own always-on `border border-transparent` (hover swapping it to `hover:border-border`) is deleted outright, along with the `rounded-b-none` it drove -- that border was a confirmed second nested box inside whatever ancestor box a row already sits in (issue #430); hover is now only the trigger's own ghost `hover:bg-muted`. Neither changes any row's wording, colour, or status logic.
- Q: A member's and a solo group's own expanded body (a diff, an error line, "Wrote N lines", "View full call") used to start flush with the row's own `px-2` padding -- does the Spine change where that text starts? → A: Yes: it now starts at the label column, `pl-8` (8px row padding + 16px icon + 8px gap, now a round number), both for a solo group's body and for each member's own body nested under a Spine; `NoticeRow.tsx`'s own long-notice body moves from `pl-7` to `pl-8` to match the same new column.

### Session 2026-10-15 (session list restyle)

- Q: Issue #567 (ui-architect-v3 roundtable, delegated by Stuart 2026-10-15, full decision record and design-critique minutes on the issue): no type scale had been decided for the session list's own row and group-header text (the open question the roundtable was convened to settle), and the row itself had grown up to three lines with a stale, never-redrawn relative time. What is the session list's row, group-header, and footer layout? → A: Decided (29 numbered decisions; full record on the issue, not repeated here). No 10px/11px text anywhere -- title `text-sm font-normal`, second line and time `text-xs`, group header `text-xs font-medium`, all muted except the title. Each row is a two-line, 44px square-cornered choice item: line 1 is the status icon, the truncating title, and the time at the right; line 2 is one slot (start-progress text, "Terminated unexpectedly", an archived row's own Project name, or otherwise the branch, first match wins) -- the time hides and the row's own "..." menu takes its place on hover, focus inside the row, or an open menu. The time's own visible form is short ("now"/"5m"/"3h"/"2d", then a short date) and aria-hidden, redrawn by one shared app-level tick aligned to the minute instead of a per-row timer; the long "ago" form moves into the row's own accessible description alongside its activity text, branch and base, and worktree path. Group headers (a Project's and the cross-project Archived group) drop the uppercase/tracked styling for sentence case; the Archived header's count is a separate tabular-nums figure, never bracketed. A Group header's New-session, branch-picker, and actions buttons shrink to 24px ghost icons, hidden at rest and revealed by hover, focus, an open menu, a Session being created, or an empty group. The session list's footer becomes one block (Add repository, then the profile item, then any future alert rows) under one soft divider, replacing the double line the footer and the profile item each drew on their own before. Order of work: #811 (file split, moves only), then #731 and #735 (status icons, the collapse toolbar), land before this story; #526, #559, #748, #560, #867, and #869 fill the slots this story leaves for them afterward -- this story does not build search, status-line data, Hide, the collapse toolbar itself, the response-ready icon, the Add project flyout, Home, alert rows, a PR count, arrow-key navigation, a load-error state, or a header context menu.

### Session 2026-10-16

- Q: Issue #570 (Decided, Skippy, delegated by Stuart 2026-10-15; `ui-architect-v3` roundtable, full minutes on the issue): tool rows draw every state (running, done, failed, interrupted) the same colour, so a developer cannot tell a successful call from a running one without reading the status word, and a failed call's own error text is visible only once the row is expanded. How should a tool row's colour and a failed call's error be shown? → A: Success stays fully neutral (a `CheckCircle2` icon, no colour anywhere on the row) -- "failure loud, success quiet," since a chromatic success colour used outside its own meaning teaches the wrong meaning (`docs/PLAN.md` #768). Running keeps its existing `LoaderCircle` spin in the working colour, icon only, never a coloured label. A failed call's icon (`XCircle`) AND its label (the tool name, or "Using skill:") render in the error colour; its target stays muted. An interrupted or exited call stays fully neutral, never red, since nothing is known to have gone wrong. One shared status-icon map (`toolStatus.tsx`) now matches the one `subagentStatus.tsx` already shipped (issue #563): the two stay separate modules (a tool row's own `RowStatus` carries `interrupted`, a subagent's own status carries `cancelled` instead), but render the identical icon shape and colour per matching state.
- Q: Should a failed call's error stay hidden until the row is expanded (today's `ToolCallBody` behaviour), per FR-061's wording? → A: No -- amended: a new **Error line** renders directly under the collapsed row itself, at the label column (`pl-8 pr-2`), whenever a call has failed, whether the row is collapsed or expanded; the expansion's own body no longer repeats it. The text is the call's own error output with ANSI control sequences stripped, split on newlines: the LAST non-empty line for a `bash` call (a live probe, `docs/spike/FINDINGS.md`, captured OMP's own bash wrapper always appending a `Wall time: ...`/`Command exited with code N` footer after the real stderr/stdout content -- including a literal `(no output)` placeholder line when the command printed nothing at all -- so the footer is stripped first and the last REMAINING line is taken, not literally the raw string's own last line, which the issue's own [INFERENCE] had assumed before this probe); the FIRST non-empty line for every other tool. Cut at 200 characters with an ellipsis; "Failed." only when nothing is left after stripping. Plain text, no markup, no links. The row's own trigger gets `aria-describedby` naming the Error line's id, and the line mounts inside the transcript's own existing `role="log"` region (`MessageScrollerContent`), so it is announced once as that log's own addition -- no second live region.
- Q: How does a multi-call group (FR-008) show a failed member's error while the group itself stays collapsed? → A: The group header shows the LATEST failed call's own Error line while the group is collapsed; once expanded, the header's line is removed and each failed member shows its own Error line instead, never both at once. The group's "N failed"/"N interrupted" counts move from the summary text into the row's own never-shrinking meta slot, ahead of where a duration would sit; "N failed" renders in the error colour the instant any member fails, even mid-run, but the header's own label and icon turn red only once the group's SETTLED status is failed, matching FR-008's own existing worst-state order (running beats failed while any member is still in flight).

### Session 2026-10-16 (gate round 1)

- Q: Gate round 1 (code-reviewer/ui-architect-v3 High, G909Code/G909Arch): a `bash` call that fails with genuinely no stdout or stderr (`exit 9`) showed OMP's own `(no output)` placeholder as the Error line, stripping the one useful fact -- the exit code -- along with the footer it sat in. Fix? → A: Amended (FR-061 above): only OMP's own `Wall time: Ns` line is stripped from the end; its own exit-code or timeout line, read BEFORE that cut, becomes the fallback ("Exited with code N" / "Command timed out after N seconds") shown whenever a lone `(no output)` or nothing real is left, never the placeholder itself. "Failed." is now reserved for a call with neither real output nor exit/timeout information at all.
- Q: Gate round 1 (code-reviewer/accessibility-auditor Medium): a settled multi-call group's own `aria-describedby` Error line names the LATEST FAILED member, but the header's own visible summary names the LAST call -- when the two differ, the collapsed header showed a red Error line directly under text for a call that actually succeeded. Fix? → A: Amended (FR-008 above): the Error line is prefixed, muted, with the failing call's own target whenever it differs from the last call's own target the summary already shows (for example "exit 9: Exited with code 9" under a header whose own visible target is the next, later, successful call).
- Q: Gate round 1 (accessibility-auditor/code-reviewer Medium): a group's "N failed" and "N interrupted" meta spans sat adjacent with only a CSS margin between them, reading as one joined word ("1 failed2 interrupted") to a screen reader -- a regression from the pre-#570 summary text's own ", " separators. Fix? → A: Amended (FR-008 above): the two counts are joined by a visible middle dot (`aria-hidden`, decorative) plus an sr-only comma, matching the separator grammar #632 already uses elsewhere in this same meta slot.
- Q: Gate round 1 (ui-architect-v3, decision 3 "one status map"): #563's `subagentStatus.tsx` landed its own icon/colour map first, but #570 wrote a second, hand-copied JSX map in `toolStatus.tsx` rather than reusing it -- matching today only because both were kept in sync by hand. Fix? → A: Both modules now read one shared icon/colour table (`src/renderer/features/chat/statusGlyph.ts`), keyed by a shape (`running`/`neutral-done`/`error`/`neutral-muted`/`cancelled`) rather than either module's own status union, so the two literally cannot drift apart again.
- Q: Gate round 1 (ui-architect-v3 Medium, [INFERENCE] not probed): does a tool call the user Stops mid-flight (rather than one that is simply interrupted by the Conversation's own tail ending) risk rendering with the full failed/red treatment, since OMP may close an aborted call with `isError:true` and tool rows have no separate `cancelled` state the way subagents do (#563 decision 15)? → A: CONFIRMED live (`verify-570-tool-colours.mjs` turn (c), 2026-10-16): stopping a `bash` call mid-flight settles it to `error` -- red icon, red label, and an Error line reading "Command aborted" -- the full failed treatment, never a neutral `interrupted`. Not fixed here: `toolStatus.tsx`'s `interrupted`/`exited` branches are pre-existing code (#510) this story does not touch, and OMP mapping an aborted call to `isError:true` is a pre-existing gap for #510/#490 (tool rows have no `cancelled` state the way subagents do, #563 decision 15) to resolve, not a #570 regression. A follow-up issue has been filed against #510/#490.
- Q: Gate round 1 (ui-architect-v3, decision 12): does "the group settles as failed" mean "every member has a final status" or "no member is currently running"? A live run showed the header read failed, then neutral, then failed again across one turn's own three-call group, at each boundary between one call ending and the next one starting. → A: Accepted as the correct, literal reading of decision 12's own "running beats failed" worst-state order: `status` is derived from `group.items.some(running)` at render time, which is genuinely `false` for the brief instant between one call's own end and the next one's own start -- this is not a mid-run violation, it is an accurate reflection of the data at that instant. Unchanged.

### Session 2026-10-16 (thought runs)

- Q: Issue #557 (Decided, Skippy, delegated by Stuart 2026-10-15; `ui-architect-v3` roundtable, full decision record on the issue): a busy agent turn shows several "Thought for Ns" lines back to back with nothing to show they belong together. How should a run of consecutive thinking rows be shown? → A: A run of two or more thinking items with no other item between them collapses into one row reading "Thought process" with the step count (for example "3 steps"), expandable to the individual thoughts, each still its own collapsed line, down a Spine (FR-047) exactly like a tool group's own members. A thought still streaming is a member of the run, not a separate row of its own: the header never spins itself, instead reading "Thinking" with the live member's own preview (the same text the pre-existing single-thought row already showed) while any member streams, settling to "Thought process" once every member is finished. The run's own total elapsed time is the union of the members' own timed intervals, never a plain sum (several thoughts inside one message share an end time, so a sum can exceed the turn total shown right below it), floored at 1 second so the total never reads lower than any one member's own duration (gate round 1, 2026-10-16), and is omitted -- showing the step count alone -- whenever any member still streams or is missing either timing bound (always true for a reopened conversation). A hidden bookkeeping tool's own failure notice (FR-052) does not end the run, the same documented exception already carved out of FR-008's own tool-call grouping. A run of exactly one thinking item is unchanged: today's single collapsed line, with no group wrapper and no Spine.
- Q: Does giving every run a header change the individual thought row underneath it? → A: No. Each member keeps today's own wording unchanged ("Thought for Ns", "Thought", or "Thinking" with its preview); the run never relabels a member "Step N" -- FR-009's own per-thought wording still governs every member row, inside a run or on its own.

### Session 2026-10-16 (blocker callout)

- Q: Issue #558 (Decided, Skippy, delegated by Stuart 2026-10-16; `ui-architect-v3` roundtable, full decision record on the issue): a blocker advisory reads as one truncated line, same as a nit. How should an expanded blocker be shown? → A: Always expanded by default (live or reopened from history alike, with no focus steal -- a polite announcement only), with a 3px left accent bar in the error colour and no surrounding box, any `path:line` location(s) the note or guidance names as monospace copyable text, a Copy action (note, guidance and locations) and an "Ask agent to address this blocker" action that sends the note, guidance and locations to the agent through the same send path a user message takes, posted as a normal user turn; focus returns to the row's own trigger afterward.
- Q: Does an expanded concern get the same treatment? → A: The same left accent bar, in the warning colour, and the same Copy/Ask-agent actions, but only while expanded (it is not expanded by default); a nit never gets any of this new treatment.
- Q: What happens to a long run of concern advisories? → A: Every run of consecutive concern-severity advisories in one turn (nothing else between them), including a run of one, is grouped identically to a Tool group or Thought run (gate round 1 amendment below); a run of five or fewer renders unchanged with no control, and more than five collapse behind a "+ Show N more advisor concerns" control that permanently reveals the rest. Blockers and nits are never part of a run.

- Q: Gate round 1 (code-reviewer/accessibility-auditor/ui-architect-v3, three independent reviewers): the blocker's own mount-time live region sat inside the transcript's `role="log"`, double-announcing a live arrival and re-announcing on every remount; "+ Show N more" unmounted on activation, dropping focus to `<body>`; a collapsed blocker lost its stripe (later reversed by #1876: no bar while collapsed); decision 10's "focus stability is a non-issue" was false once a sixth concern remounted every existing row. Fix? → A: Amended above: "+ Show N more" moves focus to the first newly revealed row in a `useLayoutEffect`; the stripe showed on a blocker row at all times, collapsed or expanded (superseded by #1876: beside the expanded body only); every concern run, including a run of one, is always wrapped (matching a Tool group/Thought run), so a sixth concern's own arrival never remounts rows 1-5. The blocker's own announcement fix (moving it to one out-of-log status span) turned out to be WRONG: that span still re-announced on a Session/Conversation switch and "Load earlier" (its `seenRef` was never reset, and it read the windowed turn list), and still double-read a live arrival alongside the transcript's own log addition. Gate round 2 (code-reviewer/accessibility-auditor/ui-architect-v3 unanimous): deleted the separate announcer entirely -- the blocker row's own mount into the transcript's `role="log"` IS decision 9's one polite announcement (matching #570's Error-line precedent), silent by construction on every remount (a switch, a history reopen, a reveal are never log ADDITIONS) and firing exactly once on a genuine live arrival, with no second channel to double it. Revealing a hidden concern run now also suppresses log announcements for one frame (the same mechanism "Load N earlier turns" uses), so N newly-revealed rows read as one reveal, not N separate announcements. Also fixed: the Ask-agent message's `<advisory>` tag wrapper was parsed as a raw CommonMark HTML block by the sanitised Markdown renderer and silently dropped from the posted user bubble (the agent still received it); replaced with a fenced code block, length-capped, with the advisor name moved inside it. The location regex gained `@`/`~`/`+` support and a `~/` prefix; its dedupe key now normalises `\` to `/`.

### Session 2026-10-16 (session search)

- Q: Issue #559 (Decided, Skippy, delegated by Stuart 2026-10-16; `ui-architect-v3` roundtable, full decision record on the issue): the session list has no way to filter it, and `#735`'s own decision record (decision 26) already reserved a slot for this story between Pull requests and the Collapse all/Expand all toolbar. What does the field do, and how does it interact with each group's own saved collapsed/expanded state? → A: A single text field (the shared `SearchField` component, `docs/design/components.md`), filtering live, case-insensitively, against a Session's own name, branch, or its Project's name. Filtering narrows what the list already shows -- it never reveals a Hidden Session (`#748`, not yet built) or an archived Session whose Project no longer resolves. A Project group renders only once at least one of its own non-archived Sessions matches, showing only the matching rows; the Archived group is searched the same way (name, branch, or Project name). While a query is active, every matching group is shown open regardless of the user's own saved collapse choice, through a new ephemeral, never-persisted override in `session-list-store.ts` -- every Group header and the Collapse all/Expand all toolbar stay fully interactive during a search (a toggle while searching only edits the override, not the saved layout), and the saved layout returns exactly unchanged the moment the query empties. A group a search hides still counts toward the toolbar's own "is this a no-op" computation (`#735` decision 11, unchanged). The query itself lives in `session-list-store.ts`, not `Settings` -- it is never persisted to disk, survives a Session switch and a Settings/Manage-sessions round trip within one app run, and is empty again after a relaunch. Zero matches show a compact empty state ("No sessions match", a Clear filter button); the result count is announced politely, debounced while typing, the same pattern `ManageSessionsScreen.tsx` already uses for its own, separate search. No new keyboard shortcut is added to focus the field in this story (Tab reaches it, second in the nav's own order per `#735` decision 13); Ctrl+N's existing "no repository resolved" fallback, when the search itself is the reason the quick-create button is not on screen, now focuses the search field and asks for the filter to be cleared instead of its older, now-inaccurate "open the session list" wording.

### Session 2026-10-16 (advisor command)

- Q: Issue #917 (Decided, Stuart, 2026-10-16): omp's advisor subsystem never reaches a Session
  because `/advisor` is not in the slash-command allowlist, even though the advisor is already
  real and reachable in Refract (a live blocker advisory arrived during the #558 live check,
  since the Refract-launched omp profile already carries `advisor.enabled: true`). How should a
  developer turn it on or off? → A: Option 1, a per-Session `/advisor` toggle, not a Settings
  toggle: `/advisor on`, `/advisor off` and `/advisor status` are added to the supported
  slash-command set (FR-032), session-scoped and not persisted; typing `/advisor on` enables the
  advisor for that Session, `/advisor off` disables it, `/advisor status` shows its state as a
  transcript notice, and the slash-command menu lists `advisor` with the short description OMP's
  own `get_available_commands` supplies for it. No Settings toggle for now.
- Q: Decided (Skippy, delegated by Stuart 2026-10-16; `ui-architect-v3` roundtable, full decision
  record on the issue): does this toggle need any new UI (an indicator, a dedicated message kind,
  a cost readout)? → A: No. `fast`, `slow` and `extended-context` -- the other session-scoped
  on/off/status commands -- carry no indicator anywhere in Refract today, so `/advisor` needs no
  parity addition; its reply already renders through the existing forwarded-command path (a
  `command_output` frame becomes a transcript `notice` row, the same as `/usage show` or
  `/session info`). No new component, store or message kind was added (cost readout decided
  separately below).
- Q: `/advisor` was one of the probe's own denylisted names (`docs/spike/slash-commands-probe.mjs`
  `DENYLIST`), so the T092/18.5.1 run this allowlist is built from never sent it -- does FR-032's
  "verified to run" bar still hold? → A: Yes, satisfied a different way: issue #917's own live
  check against a real signed-in profile (`/advisor status`, `/advisor on`, a real turn, `/advisor
  off`) stands in for the probe run, the same bar applied to every other entry just run by hand
  once instead of through the probe script (`contracts/omp-usage.md` "Slash command
  classification" records the detail).
- Q: Decided (Stuart, 2026-10-16): no cost readout for `/advisor` (`advisor_cost_changed` stays
  unread; `/advisor status`'s own reply surfaces spend on demand instead, which is sufficient).
  A persistent on/off indicator for the advisor's Session-scoped state is a separate idea,
  tracked as its own issue (#937), not part of #917.

### Session 2026-10-16 (quiet alert rows)

- Q: Issue #560 (Decided, delegated by Stuart; full decision record on the issue): FR-037's low-memory badge already describes a popover with a bare, unconfirmed Stop agent action, and the unverified-OMP-version notice (readiness.ts, health-store.ts) has no FR at all, still living in the status bar FR-056 says the app must not have. Where do both live now, and how does stopping an agent actually work? → A: Both become quiet, single-line alert rows directly under the profile item (FR-037, amended below), sharing one row shape, one dismiss-for-the-run control each, and reusing the same amber warning token the old badges used. Low memory keeps its Triage action but now opens a full list of idle-only Sessions (never one mid-turn or waiting on the user) with a confirmed Stop per Session and one Stop idle action for all of them at once; nothing is ever stopped without that confirmation. Per-agent memory figures are not shown -- no per-process memory API exists in src-tauri today, and none is added by this story.
- Q: Does the unverified-OMP-version notice get its own requirement? → A: Yes, new FR-072 below; it did not have one.

### Session 2026-10-17 (grouped and command-style calls)

- Q: Issue #632 (supersedes #430; close #430 when this lands): a multi-call tool group's own
  header names only its last call ("`cd …; gh pr merge 625 …` + 1 others"), implying the rest are
  minor variants of it, and a bash/grep call's row shows the raw argument untouched, which read
  as a path rather than a command. How should the group header and a command-style call's own
  row read? → A: Decided (Skippy, delegated by Stuart 2026-10-17): the group header names the
  tool and the run's own count ("bash ×2"), never a single call's command, with no separate
  summary text; the failed/interrupted counts (#570 decision 12) and the group's own total time
  (the sum of every member's own duration) join in the meta slot with the same "·" grammar. A
  `bash` call's own row reads `$ <first line of the command>`; a `grep` call's reads `grep
  "<pattern>"`, plus the search path when the call's own arguments carry one as a plain string.
  `glob`/`find`/`read`/`write`/`edit` keep showing their own target untouched (a `read`'s target
  already carries its own `:start-end` range when one was given; `glob`/`find`'s target is
  already just the pattern). No count is shown for `grep`'s "N matches in M files", `glob`/
  `find`'s "N files", or `read`'s "N lines": none of their own OMP output shapes is a documented,
  fixture-backed contract in this codebase (unlike `bash`'s own gated `Wall time:`/exit-code
  footer, FR-061), and the issue's own rule is "no count rather than a wrong one" -- a future
  slice may add these once a real shape is probed and fixture-backed, the same way #570 probed
  `bash`'s own footer first. An `edit` call's own row shows its "+N −M" line stat (already
  diffed for its expanded body, #630) alongside its duration; `write` keeps its existing "Wrote N
  lines" body text and gets no new row stat, since no cache of a prior read/edit's content exists
  to diff it against (a separate, substantial piece of work, #630's own comment already flagged
  this as the open part of that idea).
- Q: Issue #632's own bug #2 ("the command is cut off twice"): a call's row truncates its
  command with an ellipsis, and the only way to read the whole thing used to be the Arguments
  block #628 already removed. How is the full command shown now that there is no boxed
  Arguments? → A: A row's own summary text wraps instead of truncating once the user expands
  it, through `CollapsedLine`'s own opt-in `wrapWhenOpen` prop (gate round 1, H4: every tool row
  passes it explicitly, rather than every `CollapsedLine` consumer wrapping automatically while
  open, which would have wrapped callers that never asked for it) -- only the FIRST line of a
  multi-line command is ever shown this way; the full, exact multi-line command is read in the
  "View full call" dialog (#628), which still exists for the exact raw arguments and output.
- Q: Is the "Explored" supergroup (runs of different read-only tools collapsing into one line)
  part of this slice? → A: No, per the issue's own "Open decision (default: not in the first
  slice)": `groupToolItems`'s rule (same tool name only) is unchanged; a future issue may propose
  the supergroup separately.

### Session 2026-10-18 (chat reading width)

- Q: Issue #554 (ui-architect-v3 roundtable, Decided, Skippy, delegated by Stuart 2026-10-18):
  `Transcript.tsx`'s `MessageScrollerContent` already carries an unconditional `max-w-4xl
  mx-auto` (56rem, centred, authored 2026-10-08) -- not literally edge to edge despite FR-049's
  wording and the issue's own "default full width" framing. Does shipping #554 remove that
  incidental cap for "Full" (true edge to edge) and make "Reading column" the new ~64rem cap, or
  does "Full" keep the existing 56rem and "Reading column" become some other value? → A: "Full"
  removes the cap entirely (edge to edge, the literal FR-049 reading); "Reading column" is 64rem
  (`max-w-[64rem]`, the mock's own `max-w-5xl`), centred, with the mock's side-padding ladder
  (`px-6 @min-[40rem]:px-10 @min-[48rem]:px-14 @min-[64rem]:px-16` -- a Tailwind v4 container
  query against the chat pane's own `[container-type:size]` ancestor, not the window, gate round
  2 fix M1). A fixed rem cap, never a `ch` measure (code/diffs/tables
  must share the exact same width as prose, which a font-relative `ch` cap cannot guarantee).
- Q: Does the composer (and the status line) follow the Reading column cap? → A: No. The Status
  line already spans "the chat column's full width" regardless of the transcript's own content
  width (`product-layout.md`); the composer and status line stay full pane width in both Chat
  width options -- transcript only.
- Q: Control type for the two-option setting? → A: Reuse `ThemePicker`'s hand-rolled roving-
  tabindex `role="radiogroup"` pattern unchanged (live-preview-on-arrow, Save/Cancel) -- the
  issue asks for exactly that interaction model, not merely its visual shape; the shared
  `components/ui/radio-group.tsx` primitive (Space-selects, Home/End-move-focus-only) is the
  wrong precedent, same reason `ThemePicker` itself was never migrated to it.
- Q: Does the brand watermark (spec 012 FR-001/FR-006) or the scroll-to-end button re-anchor to
  the narrower capped column? → A: No, both stay anchored to the full pane as today -- spec 012
  anchors the watermark to "the reading area -- the scrollable transcript region", the whole
  scrollable region, not a narrower content column inside it; re-anchoring would need its own
  FR-001/FR-006 amendment, which this issue does not ask for.
- Q: App-wide or per-Project/Session? → A: App-wide, one `Settings.chatWidth` row, matching
  Theme, Approval mode and every other Appearance control; no per-Project/Session override exists
  anywhere else in the settings model and none is asked for here.
- Q: Placement in Settings? → A: Appearance section, directly below the Theme picker, inside the
  same Save/Cancel row (the `isDirty` gate now covers both pickers) -- above the `<hr>` divider
  that separates the Save/Cancel-governed controls from the instant-apply watermark `Switch`.
- Q: Narrow-window/split-pane behaviour? → A: No special-cased breakpoint. `max-w-[64rem]` is a
  ceiling, not a floor: a pane narrower than 64rem (including the 360px split-pane minimum) shows
  the column simply filling the available width with no visible centring and no horizontal
  scroll, satisfying WCAG 1.4.4/1.4.10 by construction.

### Session 2026-10-17 (gate round 1)

- Q: Gate round 1 (code-reviewer/ui-architect-v3 Medium, M2): a command-style row showed the
  tool name twice ("grep grep \"<pattern>\" <path>"; "bash $ <command>" read as near-duplicates
  too), since the row's own `label` (the tool name) and its `summary` (`commandRowText`) both
  named the tool. Fix? → A: Decided (Skippy, delegated by Stuart 2026-10-17, per the issue's own
  mockup "✓  $ cd …", which shows no separate tool word on a command-style row): a `bash` or
  `grep` call's own row (solo or nested inside a group) drops the separate visible tool-name
  label entirely; the summary text carries the tool identity alone. The row's own accessible
  name is unaffected and still starts with the tool name, so this is a visual-only change. Every
  other tool (`glob`, `find`, `read`, `write`, `edit`) keeps its separate label, since its own
  summary (the raw target) never restates the tool name.
- Q: Gate round 1 (code-reviewer Medium, M4): `formatToolCommand`'s own `bash` branch took the
  command's literal FIRST line, which could itself be blank (a leading newline) and gave no
  signal that further lines existed. Fix? → A: The first NON-EMPTY line is shown instead, and a
  trailing " …" is appended whenever the command actually has more than one line (blank or not),
  so the row never silently implies a one-line command was the whole thing.
- Q: Gate round 1 (accessibility-auditor/code-reviewer Medium, M5): a multi-call group's own
  collapsed Error line used to prefix the failing call's own (raw) target only when that call
  was NOT the group's last member, reasoning the header's own visible summary named it otherwise
  -- but #632 already removed that summary entirely (FR-061). Fix? → A: The Error line's own
  prefix is now unconditional, naming whichever call actually failed every time, through the
  SAME `commandRowText` grammar the row itself shows (not the raw target); only the most
  recently failed member's own line shows while the group is collapsed, with the group's own
  "N failed" meta text (FR-008) signalling that others also failed, never a second line.
- Q: Gate round 1 (code-reviewer Medium, M6): a multi-call group's own total time summed every
  member's own `durationMs`, treating a missing value as zero -- silently understating the real
  total as a partial sum presented as complete whenever even one member lacked a duration (for
  example a history item missing a timing bound). Fix? → A: The total is shown only when EVERY
  member in the group carries its own `durationMs`; otherwise it is omitted entirely from the
  meta slot (the same "no count rather than a wrong one" rule the issue's own derived-count
  table already follows), never a guess built from the members that do have one.

### Session 2026-10-17 (quiet alert rows, gate round 2)

- Q: Issue #560, gate round 2 (Code/Tests FAIL): FR-037 states the low-memory row's text as "Low
  memory ({N} agents)", but the shipped row already said just "Low memory" (round 1's own "honest
  agent count" fix, since the system's live-agent count -- idle, working, AND waiting on the user
  -- and Triage's idle-only list can legitimately differ, so a count on the row would promise a
  number Triage could not match). Does the row gain the count back, or does the spec drop it? →
  A: Decided (Skippy, delegated by Stuart 2026-10-17): the spec drops it. FR-037 reworded to match
  the shipped row; Triage's own dialog now states the idle count explicitly instead (it did not
  before, despite `ProfileAlertRows.tsx`'s own comment claiming it already did).

### Session 2026-10-16 (quiet composer)

- Q: Issue #927 (v0.3.0 feedback item 4, from a GitHub Copilot screenshot pasted into chat):
  Stuart finds the message box reads too heavy against the page -- Copilot's own composer is the
  same colour as its page, with a barely visible border and borderless text-only controls along
  the bottom. Should Refract's composer adopt the same quiet treatment? → A: Yes, in Dark and
  Obsidian: the field's fill becomes fully transparent (shows the chat background through it,
  not merely "more transparent than the page surface" as FR-040 originally said) with a faint
  border around the soft `--divider` tone (a new `--composer-border` token); the textarea's own
  focus outline becomes muted too, the same new token family (`--composer-focus`); the Approval
  mode, Model, Reasoning and Attach triggers lose their visible border and fill at rest (the
  existing `ghost` variant, reused, never a new class), showing a hover fill and the same muted
  focus outline on keyboard focus. Easing the WCAG 1.4.11 non-text-contrast rule for this one
  surface is accepted (recorded in `docs/design/accessibility.md` "Accepted departures"); focus
  must still be visible, never removed. This replaces the 2026-10-04 "Composer tone" rule
  (`docs/design/product-chat.md`) that required the fill to be strictly darker than the page.
- Q: Does Dark (high contrast) get the same quiet treatment? → A: No -- that theme exists
  specifically for accessibility, so it keeps its existing opaque fill, opaque 3:1 border and
  full focus ring completely unchanged; only the token VALUES differ by theme (same rule already
  governing every other preset-only difference in this app), never the markup or the component.
- Q: Does the layout change -- for example merging Model and Reasoning into one trigger? → A:
  No. Stuart declined merging them; Approval mode, Model, Reasoning and Attach stay four separate
  triggers, ghost style only (decision from the issue's own grill, item 5).
### Session 2026-10-17 (fuzzy slash-command search)

- Q: Issue #947 (Decided, Skippy, delegated by Stuart; away mode, no grill with Stuart,
  2026-10-16): the slash menu today only matches the START of a command's name or alias
  (`SlashMenu.tsx`'s old `filterSlashCommands`), so a skill (listed as `skill:<name>`) is found
  only by typing `/skill:` plus the exact start of its own name -- what should fuzzy matching
  cover, and how should it rank? → A: Every command Refract lists -- built-ins, project/user
  `file` commands, and `skill:<name>` entries -- from one ranked list, not a separate rule per
  source; a skill matches on its name WITH or WITHOUT the `skill:` prefix (`/rev` finds
  `skill:code-review`, `/skill` lists every skill via an ordinary prefix match); ranking is
  exact, then prefix, then word-start (right after `-`, `_`, `:` or a space), then substring,
  then subsequence (fzy-style, letters in order with gaps), ties keeping the existing
  built-ins-first order; the description is searched too, but a description-only match always
  ranks below every name match; matched characters in the rendered name show in bold, the rest
  at normal weight. A hand-rolled scorer (`src/shared/slashCommandSearch.ts`, pure, no DOM)
  replaces the old prefix-only filter; no new dependency.

### Session 2026-10-17 (slash subcommand step; command replies and turn time)

- Q: Gate follow-ups agreed on PR #923 (#917, `/advisor` per Session), issue #938 items 1 and 4:
  choosing a command with verified subcommands (`/advisor`, `/fast`, `/slow`,
  `/extended-context`, and any other command `SUPPORTED_OMP_COMMANDS` lists subcommands for)
  then pressing Enter twice sends the bare command, which can toggle blindly; separately, a
  command reply arriving after its own turn has already settled stretched that turn's own shown
  elapsed time (22s becoming "1m 17s" in the #917 live screenshots). → A: The slash menu gains a
  second step: picking a command with verified subcommands leaves the box reading `/name `
  instead of closing, and that text itself IS the subcommand step's own query (no separate step
  state) -- Enter/Tab there completes the full `/name subcommand ` invocation instead. An
  untyped subcommand step lists `status` first (present on every session-scoped on/off/status
  command), the rest in their existing order; a typed query ranks the same way issue #947 does.
  Separately, a `command_output` frame's own reply now gets a distinct `command-output:` id
  prefix (`COMMAND_OUTPUT_NOTICE_PREFIX`, `src/shared/commandOutputNotice.ts`/`src-tauri/src/omp/transcript/notice_prefixes.rs`),
  which `computeTurnEnd` (`turnTiming.ts`) skips entirely -- the reply still renders normally,
  only the turn-time MATH leaves it out. The other #938 items (refusal-text wording, short-notice
  wrapping, Settings text, and the suspected duplicate render) are untouched by this story and
  remain open on the issue.

### Session 2026-10-18 (change-count colour and reasoning gauge)

- Q: Issue #925 (Stuart's own `grill-with-docs` session, 2026-10-16, resolved in the issue body,
  no open questions left): wherever a change-count stat ("N files changed +A -D") shows,
  additions should read green and deletions red, with a zero count staying muted. Which
  surfaces, and new tokens or reused ones? → A: Three surfaces (the composer status line's
  Changes readout, the Session details card's identical diff line, and the Pull requests
  Changes tab, including a per-file header issue #919 was meant to add but never shipped) get
  dedicated `--diff-added`/`--diff-removed` tokens, reusing `DiffView.tsx`'s own insert/delete
  hue so the counts match the diff view exactly; a zero count (either `+0` or `-0`) stays muted
  in every case.
- Q: Does this reopen issue #570's "done is neutral on tool rows" rule -- `toolRowLabels.tsx`'s
  own `callMeta` deliberately dropped colour from an `edit` call's own "+N −M" row stat for
  exactly that reason (PR #950 gate round 1, ui-architect-v3 finding H5) -- and is a Pull
  requests list ROW (as opposed to the Changes TAB) in scope? → A: Decided (Skippy, delegated by
  Stuart 2026-10-18, ui-architect-v3 roundtable): no to both. #925's own grill never reopened
  #570's tool-row rule, and colouring a tool call's own edit stat would re-litigate a closed,
  previously-gated decision; there is no Pull requests list row showing a change count today,
  only the Changes tab, which is in scope.
- Q: `--diff-added`/`--diff-removed` -- a new, independently-tunable hue, or an alias? → A:
  Decided (Skippy, delegated by Stuart 2026-10-18, ui-architect-v3 roundtable): a layer-3
  component-token alias of the SAME `--state-working`/`--destructive` values
  `DiffView.tsx`/`diff-view.css` already colour the diff gutter and its own expanded-body stat
  with (issue #630) -- never a second hue, matching the #550 "do not create a second set" rule
  the existing `--severity-success`/`--severity-error` roles already follow the same way.
- Q: Issue #919 (open, never implemented: `ChangesTab.tsx`'s own per-file diff header has no
  +/- counts at all, a #568 acceptance-criterion gap) -- #925's own grill already folds "the
  per-file header #919 adds" into its own scope. Build it now, or defer #925's own colouring of
  that surface until #919 ships separately? → A: Decided (Skippy, delegated by Stuart
  2026-10-18): build it now, as part of this same change -- `DiffViewFromPatch`'s header gains
  the `additions`/`deletions` props the issue's own "Suggested fix" names, coloured the same way
  as every other surface; #919 closes alongside #925 rather than staying open with nothing left
  to do.
- Q: Issue #924 (Stuart's own `grill-with-docs` session, 2026-10-16, resolved in the issue body):
  the Reasoning picker's and the Session details card's gauge icon is a fixed glyph regardless
  of the Session's actual reasoning level. What should move, and how is `inherit` (or no reported
  level at all) drawn? → A: A custom inline SVG needle sweeping across 7 even steps (`off` far
  left, `medium` upright, `max` far right) reusing lucide's own `gauge` arc in its stroke style;
  `inherit` draws at "the resolved level omp reports", which in practice is always `medium`'s own
  centred angle -- `Session.lastThinkingLevel` (the only field either caller reads) is already
  the model's resolved value by the time `get_state` echoes it back (`ipc-model.ts`'s own
  comment: OMP resolves `inherit` before it is ever reported), so no second "resolved level"
  field exists to read separately; a Session with no level reported at all falls back to the
  identical centred angle.
- Q: Is a single shared angle-mapping function and one SVG viewBox, reused at both the picker's
  `size-3` and the card's `size-3.5`, sharp enough at 12px to tell `low` from `minimal` or `high`
  from `medium`? → A: Decided (Skippy, delegated by Stuart 2026-10-18, ui-architect-v3
  roundtable): yes -- one function, one viewBox; the icon is decorative (`aria-hidden`) in both
  places, and the level itself is already in the trigger's own visible and accessible text, so
  the icon is never the sole way to read the level.

### Session 2026-10-18 (Stage naming, green finished state, dependencies, Up next)

- Q: Issue #941 (Stuart's own `grill-with-docs` session, 2026-10-15, all 7 points resolved in
  the issue body, none deferred): the Subagent chain's Stages read "Stage 1" through "Stage 5"
  with no indication what each was for, every finished agent draws a flat neutral check
  regardless of surface, and the turn's own pending Todo phases are invisible. What changes, and
  where? → A: A finished agent or Stage (never a tool row/group, FR-061's own rule unchanged)
  draws a green check icon and green name/label text, the success token. A Stage's own name is
  the first line of its batch `task()` call's own `context` argument (Markdown heading markers
  and "Goal:" prefixes stripped, truncated to about 60 characters -- "Stage 1 · Quality gate for
  #923"); absent a captured `context`, the agents' own shared name prefix ("Stage 1 · G923");
  absent both, a bare "Stage N". Expanding a Stage additionally shows its own full context as
  rendered Markdown (capped to about 6 lines) and each member's own one-line result; a Stage's
  own "Uses:" names only real `agent://<id>` references its context or tasks make to an agent an
  EARLIER Stage in the same turn actually started (dropped when unmatched or pointing forward).
  Below the Subagent chain, a muted "Up next" list shows the agent's own pending Todo phases
  (OMP `get_state().todoPhases`, name and outstanding task count), live state only -- never shown
  for a reopened Conversation. Renders once per turn in the chat transcript only (a sibling of
  the Subagent chain row); never inside the Subagent panel tree.
- Q: Is the "Up next" list itself a new kind of Stage, or something else entirely? → A: Neither
  a Stage nor a tool: a **Todo phase** is the agent's own planned work (its todo list), distinct
  from a **Stage** (one `task()` batch); the glossary gained both terms (`CONTEXT.md`, PR #942).
- Q: Gate round 2 (code-reviewer/test-reviewer High): FR-079's first draft said "a multi-agent
  Stage's own header MUST state a name", implying a one-agent Stage keeps the older #563/gate
  round 2 architect addendum B rule ("renders identically to a bare `SubagentRow`", FR-067) and
  so never gets a name, green text, a context brief, or "Uses:" at all. Does a one-agent Stage
  really lose every one of those, or was the wording simply too narrow? → A: Too narrow --
  amended above (FR-079): a one-agent Stage gets the SAME name/green/brief/"Uses:" treatment as
  any other Stage (with no `context`, its own name IS the label, since there is only one agent
  to name; with a `context`, the agent's own name shows alongside the context-derived label as
  the row's summary). The one piece of the superseded rule that stays true: a one-agent Stage
  still never auto-expands by itself (FR-067's own "renders collapsed by default"), independent
  of its status.

### Session 2026-10-18 (Stage row focus and toggle follow-ups)

- Q: Issue #991 (gate follow-ups from the #941 lane's final gate, PR #979, four-round rule):
  a running multi-agent Stage auto-closes on finish even when a keyboard user has focus inside
  its content, Radix unmounts the content and focus falls to `<body>` (WCAG 2.4.3). Fix? → A:
  ui-architect-v3 ruling (posted on the issue): the same "sync upward only, never auto-close"
  rule already shipped for the per-turn Subagent chain row (FR-068, decision 2026-10-18) applies
  to the Stage row too -- the "documented design" rationale for treating them differently did
  not hold up: pre-#941 the row used an uncontrolled `defaultOpen` Radix never re-applied after
  mount, so a Stage settling to green never actually auto-closed before #941's own mount-bug
  fix introduced the bidirectional sync as a side effect, not a deliberately separate choice.
  Removing the auto-close also resolves the focus-loss defect directly: the only way a Stage
  row closes now is the user's own activation of its own trigger, which already holds focus.
- Q: Does this also settle item 4 (a mouse user reading a Stage row while it auto-closes on an
  all-success finish)? → A: Yes, the same change answers both: the row no longer auto-closes
  on an all-success finish at all, for a mouse or a keyboard user.
- Q: `userToggledRef`/`open` live in a plain `useRef`/`useState` pair for both the Stage row and
  the Subagent chain row, so a manual toggle is forgotten if the row remounts (a session switch,
  or the chain row's own `stages.length` dropping below 2 and later rising again)? → A: Moved to
  a new `useStageToggleStore` (`src/renderer/state/stage-toggle-store.ts`), non-persisted,
  keyed by session id plus the row's own stable id (a Stage's `group.id`, or `chain:<first
  stage id>` for the chain row). Same convention as `alert-dismiss-store.ts`: reset only by a
  full app restart, never written to `settings.json`/disk.
- Q: `scripts/verify-941-stage-naming-helpers.mjs`'s `titleSelector` finds a Stage's own title
  by a plain `document.querySelector`, which returns the FIRST matching element in the whole
  document -- the per-turn chain row's own `ChainStageLine` repeats the same Stage label text
  in its own `title` once the chain row is open (its default state), so this only ever found
  the right element because Stage rows happen to render earlier in the DOM. Scope it? → A:
  Yes -- scoped to an element whose closest ancestor is a real per-position row
  (`data-slot="message-scroller-item"`, `MessageScrollerItem`); the chain row has no such
  ancestor, so it can never match the chain row's own duplicate regardless of DOM order.
- Q: Gate round 1 (ui-architect-v3/code-reviewer/test-reviewer, unanimous): the store above
  persists BOTH the auto-open latch and the user's own manual choice together -- is that right?
  → A: No, amended: the store holds ONLY the user's own manual choice. The auto-open latch
  ("has this row ever been open while running/unsettled") moved into a new shared
  `useStickyDisclosure` hook's own LOCAL component state (`useStickyDisclosure.ts`) -- it needs
  no persistence, since recomputing it fresh on every mount is already correct; only a
  deliberate user override needs to survive a remount. The two rows' duplicated toggle logic
  folded into this one hook (code-reviewer, DRY).
- Q: Gate round 1 (test-reviewer): does the live check's selector-scoping phase (item 3) prove a
  genuine red/green regression? → A: No -- corrected: Stage rows always render BEFORE the
  per-turn chain row in `Transcript.tsx`'s own DOM order, so even the OLD unscoped
  `document.querySelector` would already resolve correctly in this exact fixture. The fix is
  order-independent hardening (proved by the live-check's own count + ancestor checks), not a
  demonstrable regression against this fixture's DOM shape; the live check records this
  honestly rather than claiming a false red/green pass.
- Q: Gate round 1 (accessibility-auditor): "no more path left that drops focus" (the original
  wording) is an overclaim? → A: Yes -- corrected to "no more AUTO-CLOSE path": a solo Stage's
  own body still swaps for a member list the instant a second agent streams into the same
  Stage, which can still unmount whatever was focused inside it. That is a separate,
  pre-existing defect from #941, not fixed here -- filed as its own follow-up (Main, gate round
  1) rather than folded into this fix.

- Q: Gate round 2 (code-reviewer): the decision above also claimed a manual toggle needed to
  survive the chain row's own unmount "whenever a turn's Stage count drops back below 2" -- is
  that a real remount? → A: No -- corrected: returning `null` from a React component does not
  unmount it or reset its hooks; the only genuine remount this needs to survive is a session
  switch (ordinary keyed-list reconciliation, a different Session's own row set).
- Q: Gate round 2 (code-reviewer): `useStickyDisclosure`'s own `open` showed one stale closed
  frame right as a Stage started running -- why? → A: The latch's own effect only commits on
  the render AFTER `autoOpen` first turns true (effects run post-commit). Fixed:
  `manualOpen ?? (latchedAutoOpen || autoOpen)`, ORing in the current value closes the lag.
- Q: Gate round 2 (UI Lows): does a user's manual close on a Stage get overridden if it later
  fails, and what happens to a toggle attempted before the chain row has a real row id? → A:
  Decided (Skippy, delegated by Stuart 2026-10-18): the manual close wins permanently (the
  failure still surfaces through the closed Stage's own header -- its red icon and "N done, M
  failed" roll-up show regardless of expand state -- the chain row's own roll-up when the turn
  has 2 or more Stages, and the screen-reader-only settle announcement; there is no toast);
  the pre-row-id toggle (the row id is missing only while `stages` is empty) only ever happens
  while `stages.length < 2` -- the chain row renders nothing at all for that whole range
  (FR-068's own gate, which also covers a turn with exactly one Stage, where the row id IS
  already defined), so there is never a visible trigger to have toggled either way.
### Session 2026-10-18 (slash refusal text, notice wrap, advisor settings mention, duplicate-render investigation)

- Q: Issue #938 item 2 (gate follow-up from PR #923/#917, still open after #954): the generic
  unsupported-arguments refusal ("/{name} doesn't support arguments yet. Try /{name} on its
  own.") shows for `/advisor dump`, `/advisor configure`, and any typo, even when the command
  has verified subcommands. What should it say instead? → A: Decided (Skippy, delegated by
  Stuart, 2026-10-18): when the matched builtin command has one or more verified subcommands
  (FR-032), the refusal lists them instead: "/{name} takes one of: {sub1}, {sub2}, ...." (e.g.
  "/advisor takes one of: on, off, status."). A command with no verified subcommands at all
  (`/dump`, `/switch`'s free-form argument, an unknown name) keeps the existing generic
  wording -- there is nothing to usefully list.
- Q: Gate round 1 (UI/Code/A11y, decided by ui-architect-v3): when the first word after the
  command IS a valid subcommand but extra text follows (`/advisor on now`), does the "takes one
  of" listing still make sense, since `on` is already correct? → A: No -- that wording would
  wrongly suggest the typed subcommand itself is unrecognised. The refusal instead reads
  "/{name} {subcommand} doesn't take more text yet. Try /{name} {subcommand} on its own." (e.g.
  "/advisor on doesn't take more text yet. Try /advisor on on its own."); "takes one of: ..." is
  reserved for when the first word itself is not a recognised subcommand (FR-081).
- Q: Issue #938 item 3 (still open after #954): a short notice (`NoticeRow.tsx`) can still lose
  text to its own one-line ellipsis close to the 160-char threshold (`/advisor status`'s spend
  clause). Wrap it in place (`summaryWrap`), or make every short notice expandable? → A:
  `ui-architect-v3` roundtable ruling, 2026-10-18: `summaryWrap` -- the existing no-children
  "wrap instead of truncate" escape hatch (`CollapsedLine.tsx`, already used by the Subagents
  panel for the identical failure mode). Making every short notice expandable would add a
  chevron/trigger that leads nowhere on the common case (nothing is actually hidden beyond the
  same clause re-wrapped), misrepresenting the row's own structure.
- Q: Issue #938 item 5 (still open after #954): should `ModelRolesSection.tsx`'s Advisor role
  description mention how to turn the advisor on? → A: Decided (Skippy, delegated by Stuart,
  2026-10-18): yes. Gate round 1 wording decided by ui-architect-v3: "Reviews a Session's turns
  while the Advisor is on (/advisor on); falls back to Slow." The description renders as plain
  text (no markdown), so the slash command shows as literal text, consistent with how a
  refusal message or a notice already shows a literal command name elsewhere in the app.
- Q: Issue #938 item 6 (possible duplicate render, not yet investigated as of #954): the
  #917/#954 live-check screenshots show the assistant's own sentinel answer
  ("t917turn"/"t947turn") appearing more than once in one turn. A duplicate render, or two real
  text blocks from the model? → A: Investigated, not a bug (Skippy, delegated by Stuart,
  2026-10-18; corrected, gate round 1 -- a first draft of this answer wrongly blamed the
  live-check scripts' own wait condition alone): read against the real OMP session log, the
  #917 screenshot's three occurrences are the user's own prompt (which deliberately contains
  the sentinel word as an instruction) plus TWO separate, real assistant messages, each with
  its own `message_id`: the model called the hidden `todo` tool, replied "t917turn", and
  stopped; OMP's own incomplete-todo reminder ("You stopped with 1 incomplete todo item(s)")
  made it continue, mark the todo done, and reply "t917turn" again. A second, independent
  #954/#947 verify run's own session log shows the identical shape against "t947turn",
  confirming this is the general mechanism, not a one-off.
  `build_assistant_items`/`apply_message_snapshot`/`replace_message_items`
  (`src-tauri/src/omp/transcript.rs`) apply every assistant message snapshot as a full replace
  keyed by `message_id`/`message_id:index`, so no code path can render one message's own
  content index twice -- each of the three rows is real, distinct, and announced once; not a
  duplicate render. No change made.
### Session 2026-10-18 (async-result Stage scoping, issue #989)

- Q: Issue #989 (filed by the #941 lane from PR #979, 2026-10-18): `apply_async_result_jobs`
  (`subagent_items.rs`) matches an async-result frame's `details.jobs[]` entries against EVERY
  `subagent` item in the whole turn by bare `job_id`/`label` string, with no scoping to the
  owning `tool_call_id` at all -- so when two Stages run a same-named subagent (fixture
  `stages-941.jsonl`'s own "Story559" in both Stage 2 and Stage 5), a job whose own wire `id` is
  just its `label` echoed back (never a session-unique value) can match an unrelated, already-
  settled earlier Stage's row, overwriting its `status`/`duration_ms`/`result`/`job_id`. The
  frame itself carries no `tool_call_id` to scope against directly (confirmed against every
  `async-result` message in both the pre-existing `subagents*.jsonl` fixtures and
  `stages-941.jsonl`: `details` is only ever `{ jobs: [{ id, label, status, resultText |
  errorText, durationMs }] }`). What is the narrowest correct match key? → A: Scope to the
  item's own resolution state, not a wire field that does not exist: an item whose `result` is
  already set was resolved by an earlier async-result and MUST never be touched again by a
  later one sharing its `job_id`/label, regardless of which Stage that later job belongs to;
  among still-unresolved items (`result.is_none()`) a job_id match is tried first, falling back
  to a label match, and if several unresolved items still race for the same job (two Stages
  genuinely running concurrently) the most recently started one wins -- the issue's own
  documented fallback ("prefer the latest unfinished entry with that label"). Each job claims at
  most one item per call so two jobs in one frame can never land on the same row. Decided
  (Skippy, delegated by Stuart 2026-10-18): matching stays a pure Rust-side scoping fix
  (`apply_async_result_jobs`); no wire-format/omp change requested, since no `tool_call_id` is
  available there to request.

### Session 2026-10-18 (async-result Stage scoping, issue #989, gate round 2)

- Q: Gate round 2 (code-reviewer Critical/Q1): the previous Clarification answer above (Scope
  to `result.is_none()`, job_id tried before label, latest `started_at` as the ONLY tie-break)
  reopens the exact #989 clobber through a different combination of unresolved rows -- a batch-
  failed earlier Stage can pick up a `job_id` from its own progress read and, being merely
  "unresolved" rather than genuinely still running, wrongly out-rank a later Stage that is still
  actually in flight. The async-result message is also applied TWICE live (`message_start` then
  `message_end`), risking the same job landing on two different rows across the two deliveries.
  What is the corrected rule? → A: **The previous answer above is SUPERSEDED by this one.**
  Two changes: (1) a custom `async-result` message's jobs are now applied exactly ONCE, on
  `message_end` only (`apply_message_snapshot`'s `streaming` flag gates it) -- matching what
  history replay already did -- so there is no second delivery to defend against at all; (2)
  candidates are ranked by THREE tiers, each only a tie-break for the one before it: a still-
  **Running** row beats one already ended by its own batch result (Error/Cancelled/Done without
  ever getting a real async result); a `job_id` match beats a label-only match; the latest
  `started_at` wins any remaining tie. A row still only becomes settled (permanently excluded)
  once a job carrying REAL data (`resultText`/`errorText`/`schema.data`) resolves it -- a bare
  label-echo fallback (the `wait` tool's shape with no text at all) never settles a row.
  **Known, accepted limit (tracked on #712, not fixed here)**: any overlap of two same-name
  jobs whose own async-result is still outstanding, both still Running when the shared-name job
  arrives (tier 1 ties; tier 2 ties too, gate round 3 narrows it to a Running-only comparison) --
  tier 3's `started_at` tie-break is a best-effort guess, not a real correlation key, since this
  frame carries no `tool_call_id`/`parentToolCallId` to settle it for certain. FR-085's
  guarantee is narrowed accordingly: it holds for Stages that run one after another (including
  this fixture's own Stage 2/Stage 5, which never overlap), not for two Stages the agent
  genuinely runs at the same time with an identical subagent name.

### Session 2026-10-18 (async-result Stage scoping, issue #989, gate round 3)

- Q: Gate round 3 (code-reviewer FAIL, item 1): is `message_end` actually guaranteed for a
  custom `async-result` message on the real omp RPC stream, or is that merely an assumption the
  `stages-941.jsonl` fixture (itself SYNTHESIZED, not captured live, per its own header comment)
  happens to satisfy? → A: Guaranteed, confirmed directly from the installed omp 18.11.1
  binary's own embedded source (no separate npm/bun-global install exists to read source from;
  the compiled binary's own bundled JS strings were extracted and read instead).
  `packages/agent/src/agent-loop.ts`'s own `rt(e, t)` helper is the ONE place in the whole
  binary that constructs a `message_start` frame, and it unconditionally pushes one immediately
  followed by a `message_end` for the same message, with no code path anywhere that pushes one
  without the other; an async-result message (built by `packages/coding-agent/src/session/
  async-job-delivery.ts`'s own job-delivery function, confirmed matching this repo's own
  fixture/Rust field shape) is appended the same way as any other message, through this exact
  pair. The gate-round-2 design (apply at `message_end` only) is therefore grounded in real omp
  behaviour, not a fixture coincidence.
- Q: Gate round 3 (code-reviewer HIGH, item 2): the same real-omp source also confirms
  `display: true` is always set on an async-result message -- does that leak a stray Notice row
  into the transcript? → A: It did, on `message_start` specifically, before this fix: with job
  application now skipped on `message_start` (gate round 2), that frame fell through every
  other `custom` arm to the plain `display == true` Notice branch, leaving a permanent Notice
  row (the raw job-summary text) that `message_end`'s own application never replaced or removed.
  Fixed by short-circuiting on the `async-result` custom type itself, before any other `custom`
  arm: it now never builds a Notice/advisory/agent-message item at any frame on the LIVE path
  (history replay keeps its own, separate, unchanged fallthrough for a stored message with no
  `details.jobs`).
- Q: Gate round 3 (code-reviewer LOW, item 3, decided): should tier 2 (`job_id` beats
  label-only) apply even when the `job_id`-matching row is NOT currently Running? → A: No --
  narrowed to apply ONLY between two rows that are both still Running; a `job_id` match from a
  row that is itself not running must never out-rank a label-only match just because it shares
  this job's `job_id`. Among two not-running rows, tier 2 ties and tier 3 (`started_at`) decides
  directly -- the known-limit sentence above is widened accordingly.
- Q: Gate round 3 (code-reviewer MEDIUM, item 4): were the doc citations accurate? → A: No, two
  were wrong, both corrected: the claim that `subagents.jsonl`/`subagents-background-turn.jsonl`
  were "checked against every async-result message" was false (neither has any async-result
  message at all; only `stages-941.jsonl` does), and the `msg-ar1` `message_start`/`message_end`
  pair sits at the real fixture's own lines 66/67, not 19/20 (the earlier citation came from a
  filtered, comment-and-blank-line-stripped array, not the real file).

### Session 2026-10-18 (Conversation history hiding a long-first-message Conversation, issue #862)

- Q: Issue #862: OMP now writes a `memory_recall` entry (about 8.6 KB) and eager todo/task
  prelude entries before the first user message, so the Rust Conversation-history listing's old
  fixed `PREVIEW_SCAN_BYTES = 8 * 1024` window never reaches it and silently skips the whole
  Conversation. How should the listing find the first user message without reading whole
  multi-megabyte Conversation files in full? → A: Decided (Skippy, delegated by Stuart,
  2026-10-18): stream complete JSONL lines (so a record is never parsed out of a byte buffer
  that can cut it off mid-line) up to a 64 KiB hard cap on total bytes read per file -- generous
  headroom over the ~11 KB observed in the wild, while remaining far cheaper than reading a
  14 MB file in full (research.md decision 21). Reading stops the instant the first `role:
  'user'` message is found, so the common case (first message well inside the cap) is cheaper
  still. A file whose cap is hit before any user message is found is still listed (its own
  title, with an empty preview) rather than hidden; only a file that reaches genuine end-of-file
  within the cap with no user message anywhere is skipped, unchanged from the existing rule.
- Q: Does finding the title need its own, separately bounded read? → A: No -- `omp://session.md`
  ("File Format"): OMP physically fixes the title at a 256-byte slot that is always the file's
  first line, well inside the 64 KiB preview-scan cap either way, so the same single streaming
  pass reads it for free; no separate read is needed.
- Q: Does Electron's own identical `PREVIEW_SCAN_BYTES` bug (`src/main/conversations.ts`) need
  the same fix? → A: No (per the issue's own acceptance criteria): Electron is being retired
  (epic #797, R13) and gets no further fixes; only the Rust build (`src-tauri`) is fixed here.
- Q: Gate round 1 (code-reviewer/test-reviewer, PR #1006): a Conversation whose first user
  message is image-only (or otherwise has empty/missing `content`) currently returns `None` once
  the scan reaches real end-of-file with no non-empty-text message ever found, hiding the row --
  the same bug FR-086 exists to fix, under a different trigger. Does "found" require non-empty
  text? → A: No (Decided, Skippy, delegated by Stuart 2026-10-18): any `role: 'user'` message
  counts as found, whatever its content; `preview` is its first text part, or an empty string
  when it has none. The scan stops there -- it never continues past the first user message
  looking for a later one with non-empty text -- matching FR-086's "never hide a row" rule
  exactly, not a narrower "find the first message with visible text" one.

### Session 2026-10-18 (Stage rows defer running auto-open to the chain row, #1000)

- Q: Issue #1000: in a turn with two or more Stages, every running Stage row auto-opens AND
  stays open (FR-084's upward-only rule), while the per-turn Subagent chain row also lists the
  same agents, so a turn can show each agent expanded twice over. Fix? → A: Decided (Skippy,
  delegated by Stuart 2026-10-18, ruling by ui-architect-v3 at PR #999's own gate): once a turn
  has two or more Stages, a Stage row auto-opens only on failed, cancelled, or exited -- no
  longer merely on running; the chain row already carries the live running overview once a
  turn reaches two Stages. A single-Stage turn is unaffected: it keeps today's running
  auto-open (there is no chain row yet to carry an overview for it). Declined alternative:
  collapsing an untouched previous-turn row on the next send -- brings back auto-close and the
  focus drop FR-084/#991 removed, and risks a scroll shift from the `content-visibility` rows.
- Q: What counts as "a turn has two or more Stages" while a later Stage has not started
  streaming yet (so only one Stage currently exists)? → A: The turn's own live-grouped Stage
  count so far (`StageGroup.totalStages`, recomputed on every grouping pass, the same number
  "of N" in a Stage's own accessible name already states) -- there is no way for the renderer
  to know in advance how many Stages a turn will eventually have, so a Stage currently alone
  keeps today's single-Stage running auto-open until a second Stage's own first item actually
  streams in, at which point every Stage in the turn (including one already auto-opened while
  running) is reclassified multi-Stage.
- Q: Does a Stage already auto-opened while running stay open once a second Stage appears and
  reclassifies the turn as multi-Stage? → A: Yes, unconditionally -- FR-084's own upward-only
  disclosure rule already guarantees this with no further change: the auto-open LATCH a Stage
  row sets while running persists in its own local component state for the row's whole mount,
  independent of any later recompute of the auto-open CONDITION itself.

### Session 2026-10-18 (Stop-cut-short tool rows settle neutral, issue #911)

- Q: Issue #911 (Decided, Skippy, delegated by Stuart 2026-10-18): confirmed live during #570's
  own gate round 1 (`verify-570-tool-colours.mjs` turn (c), 2026-10-16, real signed-in `omp`;
  flagged there as an [INFERENCE] by `ui-architect-v3`, then confirmed, not merely inferred) --
  clicking Stop on a running tool call settles that row to `error`: red icon, red label, and an
  Error line reading "Command aborted", the identical full failed treatment a genuine failure
  gets, since OMP closes the cut-short call's own `tool_execution_end` with `isError:true` and
  carries no field of its own that says why. Tool rows had no `cancelled` state the way
  subagents already do (#563 decision 15). Fix? → A: A new tool-row `cancelled` status
  (`ToolStatus::Cancelled` / `RowStatus` `'cancelled'`), reusing the SAME stop-circle icon and
  neutral muted colour `subagentStatus.tsx`'s own subagent `cancelled` already uses
  (`statusGlyph.ts`), with a muted "Stopped" label -- never "Failed", and never the `ask`
  tool's own pre-existing "Cancelled" wording either (that stays reserved for a cancelled
  question, unaffected, though the new tool status reads the same way there since an
  unanswered question is an unanswered question either way). Distinguished by Refract's OWN
  per-turn abort-request signal (`chat.stop`'s own `abort` RPC sets
  `AgentState.turn_abort_requested`, cleared once the turn fully settles), never by matching
  the call's own error text ("Command aborted" is OMP's wording, not a documented contract):
  `apply_tool_execution_end` applies it only to a call that was genuinely still `running` when
  the flag was set, so a genuine failure in the same or a later turn still settles `error`.
  `finalize_live_transcript`'s process-exit path (a Session-level stop/crash, not the chat
  pane's own Stop button) is extended the same way, mirroring the existing
  `SubagentFinalizeCause::UserStop` split exactly (`Cancelled` vs. `Crash` -> `Error`) rather
  than leaving Tool rows as the one remaining exception to that split.
- Q: Does a multi-call group with one stopped member and no failed member settle to `error`,
  `interrupted`, or something new? → A: A new `cancelled` group status, ranked between
  `interrupted` and `done` in the group's own worst-state order (a genuine `error` anywhere in
  the group still wins, unchanged); the group's own meta slot gains an "N stopped" count
  alongside "N failed"/"N interrupted", in the same neutral (never red) colour "N interrupted"
  already uses.
- Q: Does "Show tool calls" off still force a cancelled-only group visible, the way a failed or
  interrupted one already does (FR-008)? → A: No -- "nothing is known to have gone wrong" (the
  issue's own wording) makes a user-stopped call exactly as unremarkable as a plain `done` one,
  so it is governed by the same toggle, never force-shown.

### Session 2026-10-18 (issue #911, gate round 1)

- Q: Gate round 1 (code-reviewer/test-reviewer FAIL, item 1 High): `turn_abort_requested` was
  only ever cleared by `handle_turn_settled`, so it could leak into a NEXT turn across a
  settle-gap race, and was set whenever status was merely "not Idle" (also true `Stopped`
  mid-launch, with no live turn to cut short). Fix? → A: Decided (Skippy, delegated by Stuart
  2026-10-18): only SET while a turn is genuinely in flight (`Working`/`NeedsYou` status AND
  `turn_generation` odd); clear it on every new turn (`agent_start`, covering a queued
  follow-up/steer's own next turn too), on a fresh process launch/attach, on process exit
  (`handle_exit`, same lock as `state.process = None`), and when `chat.stop`'s own `abort` RPC
  errors, times out, or returns `success != true` (the stop never actually took effect).
- Q: Gate round 1 (code-reviewer Medium, item 3): if the process exits (crash, or the session
  itself is killed) WHILE a chat-pane Stop was already in flight for the current turn, does a
  cut-short call still settle `Cancelled`, or does the process-exit path's own
  `SubagentFinalizeCause` miss it (only `requested && stop_requested`, the session-level kill
  signal, not the turn-level one)? → A: `turn_abort_requested` now also drives
  `handle_exit`'s own `finalize_cause` (`(requested && stop_requested) || turn_abort_requested`
  -> `UserStop`), so both Tool and Subagent rows still settle `Cancelled`/`Exited` correctly
  either way.
- Q: Gate round 1 (accessibility-auditor/code-reviewer Medium, item 4): a subagent still
  running under a stopped `task` batch call only settled `Cancelled` when OMP's own per-agent
  `progress[i].status` entry itself said `cancelled`/`aborted` -- a still-Running member with no
  such entry (or a stale `pending`) fell back to `Error`, the exact bug #911 is about, just on
  the Subagent side. Fix? → A: `apply_batch_task_result` now also settles a member `Cancelled`
  when `turn_abort_requested` is set AND that member was genuinely still `Running`, regardless
  of what (or whether) OMP's own progress entry says.
- Q: Gate round 1 (UI+Code, item 5): reopening a Conversation from history re-derives every
  tool row's status from the persisted `isError`/result shape alone -- there is no persisted
  signal for "the user's Stop was in flight when this settled". A reopened history row for a
  Stop-cut-short call therefore reads `error` (red), not `cancelled` (neutral), even though it
  read neutral live. Fix? → A: Decided (Skippy, delegated by Stuart 2026-10-18): a KNOWN,
  accepted limitation -- recorded here, in Phase 65, and as a live-check `notExercised` entry.
  Explicitly NOT fixed by inventing a heuristic from the call's own error text (the entire
  point of this issue is that matching text like "Command aborted" is not a reliable signal);
  the real fix would need OMP to persist a distinguishable marker, which is out of scope here.
- Q: Gate round 1 (UI Medium, item 6): one Stop click produces three different words across
  three surfaces -- "Stopped" (tool row), "Cancelled" (subagent row), "Turn aborted." (the
  `prompt_result{status:"aborted"}` notice). Unify? → A: Investigated whether subagent
  `Cancelled` has any source OTHER than the user's own Stop: YES -- `map_progress_status`
  (`subagent_items.rs`) maps OMP's own live per-agent `progress[i].status` string
  (`"cancelled"`/`"aborted"`) to `Cancelled` unconditionally, independent of
  `turn_abort_requested`, whenever OMP itself reports a subagent that way (for example a
  parent task deciding to cancel one of its own children) -- so "Cancelled" for subagents is
  NOT exclusively a Stop-click word and stays as-is. Decided (Skippy, delegated by Stuart
  2026-10-18): the notice's own wording changes from "Turn aborted." to "Turn stopped." (OMP's
  internal "aborted" term replaced with the chat pane's own Stop button word); the tool row's
  "Stopped" word is unchanged (it IS exclusively a Stop-click word there, confirmed by
  `apply_tool_execution_end`'s own `turn_abort_requested` gate). The `ask` tool's own
  pre-existing "Cancelled" wording (`RequestCard.tsx`) also stays: an `ask` call can be
  cancelled by the process/Conversation ending with no answer, independent of a Stop click, the
  same "other sources exist" reasoning.
- Q: Gate round 1 (Low, item 9): is the new "Stopped" status word ever shown VISIBLY, the way
  "Failed"/"Done" already are? → A: Only where every other status word already is: `sr-only`
  inside a solo/group header's icon slot (`StatusIcon`, never visible text there for ANY
  status), and genuinely visible in two places that already show every other status word the
  same way -- the group meta slot's "N stopped" count, and `ToolCallDialog.tsx`'s own small
  "View full call" header. No new visible-label surface was added or is needed.

### Session 2026-10-18 (Stage label colour and jump-to-Stage, #1008)

- Q: Issue #1008 (ui-architect-v3 gate on PR #1007/#1000): a finished Stage's own label gets
  green text (FR-079) but a failed Stage's own label stays default colour, only its icon
  turning red -- `ToolRow.tsx` already applies `text-severity-error` to a failed tool row's
  label the same way. Fix? → A: Decided (Skippy, delegated by Stuart 2026-10-18): apply
  `text-severity-error` to a failed Stage's own label exactly the same way, on both the
  in-place Stage row and the per-turn chain row's own terse per-Stage summary line.
- Q: The chain row's own "Stage N" text (`ChainStageLine`) has no way to jump to the Stage row
  it describes. Fix? → A: Decided (Skippy, delegated by Stuart 2026-10-18): make it a real,
  keyboard-reachable button ("Go to Stage N") that scrolls that Stage's own row into view,
  opens it (through the same persisted manual-open path FR-084/#991 already reads, so a jump
  counts as the user's own deliberate open), and moves keyboard focus to that Stage row's own
  trigger.

### Session 2026-10-19 (One-agent to two-agent Stage focus-loss, #1001)

- Q: Issue #1001 (found by the accessibility auditor at PR #999's own gate, filed 2026-10-18,
  pre-existing since #941): a one-agent Stage renders a bare `SubagentBody`; the instant a
  second agent streams into the same Stage, the content swaps to a `SpineList` of
  `SubagentRow`s, unmounting whatever was focused inside the first member's own Prompt/Result
  code block, which the browser then drops to `<body>` (WCAG 2.4.3). Decided (Skippy, delegated
  by Stuart 2026-10-18): keep the one-agent body mounted as the first spine entry (no remount)
  if the structure allows; otherwise move focus to the Stage trigger when focused content is
  removed. Which did the structure allow? → A: Decided (Skippy, delegated by Stuart 2026-10-19):
  the no-remount path does not allow it cleanly -- pre-wrapping the solo body in the same
  `SpineList`/`SpineItem` shape a joining second member would need either draws the Spine's own
  rail/indent for every solo Stage (a permanent, unrelated visual regression, since today's solo
  Stage deliberately renders with no Spine chrome at all) or leaves the FIRST member looking
  different from every later one forever (no `SubagentRow` header/chevron, contradicting FR-067's
  own "never switch element type between solo and multi members" rule from #563). The fallback
  is implemented instead: the Stage's own content wrapper tracks whether focus sits inside it via
  a plain `focusin`/`focusout` listener (removing a focused node blurs it to `<body>`
  synchronously in every real browser, so there is no later point at which the just-removed
  element can be asked whether it held focus); the instant the one-to-two-member transition is
  observed with focus known to have been inside, focus moves to the Stage's own trigger --
  mirroring `Transcript.tsx`'s own established "move focus to a still-mounted anchor" remedy for
  an analogous removed-while-focused control (its "Scroll to end" button going `inert`).

### Session 2026-10-19 (Code-block background follows theme surface, #975)

- Q: Issue #975 (follow-up from #551 gate round 1): a fenced code block's header (`bg-muted`)
  and its Shiki-highlighted body (whatever fixed background the bundled syntax theme ships
  with) never shared one literal surface, most visible as a genuine colour-family clash under
  Cyber Amber (a warm amber header directly atop a cool blue-grey `github-dark` body -- the two
  other `github-dark` presets, Nordic Frost and Dark, were less jarring only because their own
  hue/temperature happens to sit closer to `github-dark`'s). Which surface should the body
  follow, and how is Shiki's own fixed background actually removed, given it is reused by four
  presets? -> A: Decided (Skippy, delegated by Stuart 2026-10-19): take the issue's own
  proposal -- the header moves to `--card` (matching the body/gutter's existing `bg-card`, the
  surface the issue's own title names), and Shiki's own root background is neutralised via
  `codeToHtml`'s `colorReplacements` option (probed against the installed shiki@4.4.3: the one
  per-call override that replaces a literal colour, including the root background, throughout
  the rendered HTML; keyed on the loaded theme's own resolved `.bg`, never a hand-copied
  literal). Every token colour the chosen `syntaxTheme` ships (keywords, strings, comments, its
  own default text colour) MUST still clear 4.5:1 against the new `--card` background in every
  preset; where one falls short, swap that preset's own `syntaxTheme` or retune its surface
  token, never drop below the floor. `github-dark`'s own comment colour (`#6a737d`) cannot
  clear 4.5:1 against ANY near-black background -- even literal pure black caps out at
  ~4.36:1 -- so no surface retune could ever fix it: `dark`, `obsidian`, `nordic-frost` and
  `cyber-amber` (all `github-dark`) move to `github-dark-default` (GitHub's own newer theme,
  same vendor family), whose comment colour clears 4.5:1 against every one of those presets'
  own `--card` with margin (worst case 5.35:1, Obsidian). `dark-high-contrast`'s own
  `github-dark-high-contrast` is unaffected -- its comment colour already clears 11.31:1
  against its own `--card`.

### Session 2026-10-19 (Session delete: leftover summary and holder preflight, issue #891)

- Q: Deleting a session whose worktree held a full `node_modules` tree (156k files, paths over 260 characters) dead-ended, and a worktree still held open by a terminal or File Explorer window left Delete stuck. What should the Delete dialog show, and when? → A: Decided (Stuart, 2026-10-19, issue #891): a background filesystem walk starts the instant the dialog opens. It lists generated folders (for example `node_modules`) by name with file counts, and other files by path, capped with "and N more"; the dialog shows "Checking files…" until it finishes, and Delete stays enabled throughout regardless of the walk's own state.
- Q: Should Refract check for a program still holding the worktree open, and if so when relative to stopping the session's agent? → A: Decided (Stuart, 2026-10-19, issue #891): yes, and the check runs before the agent is stopped, so a refused Delete leaves the session running. Windows Restart Manager names a program and pid holding a file open, excluding this session's own recorded agent process ids; only if Restart Manager finds nobody does a safe rename probe (renaming the worktree folder to a sibling name inside the worktrees root and straight back) run, to catch a folder held only as a working directory, which Restart Manager cannot see. A named holder, or an in-use folder with no named holder, refuses the delete — naming the holder where known, otherwise "A program has this folder open, for example a terminal or File Explorer window. Close it, then Retry." — deleting nothing; a holder that cannot be detected does not block, and Retry is the same Delete button. The session's branch is still always deleted the same way as before.
- Q: `git worktree remove --force` could not reliably remove a full Windows `node_modules` tree. What replaces it? → A: Decided (Stuart, 2026-10-19, issue #891): Refract's own long-path-safe recursive walker, not `git worktree remove` or `std::fs::remove_dir_all`. It uses verbatim `\\?\`-prefixed paths over 260 characters, clears read-only attributes, and removes a junction or symlink as a link without ever descending into or deleting its target. Only this worktree's own git admin entry is removed (never `git worktree prune`, which would also drop every other stale admin entry), and the result is verified with `git worktree list --porcelain`.
### Session 2026-10-28 (Delete retry wording after a partial delete, issue #1158)

- Q: On a bounded-retry attempt after the first, the root has vanished or lstat fails with an error other than not-found, and both read "Refract did not delete anything ... resolves outside ... (likely through a link)", untrue after a partial pass. What is decided? -> A: Decided (Stuart, 2026-10-28, issue #1158): a vanished root after attempt 1 is success (a prior pass finished the job); on attempt 1 it stays a refusal. The containment check splits its refusal in three: a real link or outside-root path keeps the existing wording, and an lstat or canonicalize failure gets its own "Refract could not check X: reason" wording, with "Some files may already have been deleted." added when it happens after attempt 1.

### Session 2026-10-19 (Composer role chip, pin persistence, fallback signal, #741)

- Q: Issue #741 (P0): the composer strip shows the current role, and the provider is dropped
  from the model name. The code state was checked first (PR #836 already landed `currentRole`/
  `pinned` in `sessions.list()`, and `ModelPicker.tsx` already strips the provider from its
  VISIBLE text). What is still open, and how is each part decided? -> A: Decided (Stuart,
  2026-10-19, grill before build; `issuecomment-6266024041`). Four points:
  1. **Pinned reads Custom, and the pin survives a restart.** A hand-picked model
     (`set_model`/`cycle_model`/a direct `/switch <model>` token) pins the Session; the chip
     reads **Custom** while pinned. The pin is now persisted in the Session registry
     (`registry.json`'s `pinnedModel` field, written on every pin/un-pin), not only in-memory --
     before this, a restart reset a hand-picked model back to `role: "default"`, which a later
     Settings role change would then silently move. An old registry with no `pinnedModel` field
     reads as not pinned.
  2. **Fallback is probed, then shipped code-verified either way.** If OMP marks a `model_change`
     entry with `resolvedModelIsFallback: true` (FINDINGS item 51/341: the field exists, never
     observed `true`), the chip reads **Fallback** with a tooltip explaining OMP switched models
     after repeated failures. A dedicated isolated probe (FINDINGS item 61,
     `docs/spike/fallback-probe-741.mjs`) could not force a genuine `true` within 90 seconds
     against a connection-refused model; the rule ships code-verified against the documented
     field regardless, and forcing/confirming the live transition is deferred to #650.
  3. **Chip placement, look, and provisional icons.** The chip sits in the composer's bottom row
     immediately before the Model picker, as a small ghost button: the role's name as text plus
     a provisional per-role lucide icon (#717 makes the final choice by eye in screenshots); no
     role colour yet (#714 adds it), and colour is never the only cue. It is inert today (no
     click handler) -- #766 makes it the role switcher's own trigger. Role names, icons, and a
     friendly provider map live in one new shared module (`src/renderer/lib/modelRoles.ts`) so
     Settings (#714), #717, and #766 all reuse the same data instead of four local copies.
  4. **The details card gets a provider line.** The model's display name shows with a muted
     second line, "via GitHub Copilot" (the SAME friendly provider map, the raw id as fallback,
     built from fields never a string split). Unchanged from the issue: an unestablished role
     shows no chip at all, never a guess; no new IPC (the registry already carries
     `currentRole`/`pinned`); the WCAG notes as written (icon `aria-hidden`, an `sr-only` "Role: "
     prefix, a hoverable/focusable tooltip). Per the prototyping-phase rule, the issue's
     requested unit tests are skipped; verification is the live CDP check this issue's own
     acceptance criteria describe.

### Session 2026-10-20 (Composer command pill, no spelling underline, #1050)

- Q: Issue #1050 (UI polish, filed 2026-10-19 during away mode): a recognised command or skill
  at the start of the composer's draft should get a subtle accent styling and stop triggering a
  spelling underline. What counts as "recognised", how does spellcheck toggle, how is it drawn,
  and what is the pill fill (since issue #610 already found `--accent-text` fails 4.5:1 on
  `--muted` in some presets)? -> A: Decided (Skippy, delegated by Stuart 2026-10-19, away mode;
  reversible on the issue). Six points:
  1. **What counts.** Only a recognised command or skill token at the very start of the draft --
     a name in the composer's own command list (built-ins, `/skill:<name>`, and custom commands
     as they land with #760), read the same way `chat.send`'s own refusal path already matches
     one (`parseSlashCommand`/`classifySlashInvocation` against the composer's own `commands`
     list), never a hard-coded copy of either the list or its matching rules. An unknown `/zzz`
     stays plain, so the styling doubles as a "this command exists" cue.
  2. **Spelling.** While the draft starts with a recognised command, `spellCheck={false}` on the
     whole box -- a `<textarea>` cannot exclude part of its own text, so the trade-off is that
     arguments after a command (`/btw <text>`) go unchecked too; accepted, since command lines
     are short and mostly names. Spellcheck returns the instant the leading token stops matching.
  3. **Styling.** The recognised token gets a subtle pill: a neutral fill, a small radius
     following `--radius`, the token text in `--accent-text`, no border, no line-height change,
     no caret movement; arguments after the token stay normal text. **Fill, decided by
     measurement (not #610's first-drafted `--muted`):** `--accent-text` failed 4.5:1 on
     `--muted` in Dark (4.00:1) and Obsidian (4.28:1) when this was decided (both now 4.62:1 after
     later retunes, and `check-theme-contrast.mjs` enforces 4.5:1 on that pair, #2114), and clears only 6.60:1 on it in Dark (high
     contrast) -- short of this issue's own enhanced 7:1 ask there. `--card` (the issue's own
     named fallback) clears 4.5:1 in every preset and clears 7:1 in Dark (high contrast)
     (8.46:1), so the pill's fill is `--card`, not `--muted`.
  4. **Mechanism.** Reuses the composer's existing mirror pattern (the inert, scroll-synced,
     `aria-hidden` overlay `ChipOverlaySegments`/the ghost-text overlay already use, T103/
     FR-058), but as a "highlight-within-textarea" (gate round 1 HIGH correction, 2026-10-20):
     the mirror sits UNDER the real `<textarea>` and renders the whole draft visibly, with the
     real textarea going `[-webkit-text-fill-color:transparent]` (gate round 3 fix: NOT the
     `color` property, which also hides anything else that reads it, such as an IME composition
     underline) plus an explicit `caret-color` and a real `::selection` fill, so the native
     caret, native selection highlight and IME composition keep painting on the real control, on
     top of the mirror --
     the first draft instead painted an opaque pill ON TOP of the textarea, which hid all three
     for any character inside the token (found by all four reviewers in gate round 1, confirmed
     from the round's own screenshot: the caret at offset 3 was gone). `MessageInput.tsx` is at
     its file-size cap (working rule 11), so the logic lives in `CommandPillOverlay.tsx`.
  5. **Scope.** The composer only; the same pill on the sent user bubble is a possible follow-up
     (proposal), not part of this issue.
  6. **Accessibility.** No change to the accessible name or value; the pill is a visual-only
     `aria-hidden` overlay, so a screen reader reads the draft text exactly as today.

### Session 2026-10-20 (Composer command pill, gate round 1 remediation, #1050)

- Q: Gate round 1 (Code/Test/A11y/UI reviewers, all four independently; Sec passed) found one
  HIGH: the opaque pill overlay painted over the real textarea, hiding the caret, native
  selection highlight and IME composition inside the recognised token. What replaces it, and
  what does the new dedicated pill-fill token resolve to, given `--card` cannot clear both the
  existing accent-text floor AND a new "visibly distinct from the composer surface" floor in
  every preset? -> A: Decided (the gate's own recorded fixes, confirmed against the measured
  numbers): the mirror moves UNDER the textarea (the "highlight-within-textarea" technique,
  FR-092's own amended text has the mechanism in full) so the native caret/selection/IME paint on
  top as before this issue touched anything. The new `--command-pill-bg` token resolves to
  `--muted` in Nordic Frost/Cyber Amber (clears both the >=1.4:1 "distinct from composer" floor
  and the accent-text floor outright) and to `--card` in Dark/Obsidian/Dark (high contrast) (an
  accepted, documented gap on the new 1.4:1 floor only: no single colour in those three presets
  clears both floors at once, since `--accent-text`'s own luminance leaves too narrow a margin
  above each preset's near-black background for any fill to sit far enough from one end without
  falling short of the other -- proven analytically, not just by search; the WCAG-mandated
  accent-text floor was kept over the newly-introduced visibility floor). Open for Stuart:
  retune `--accent-text` in those three presets, or accept the gap as-is.

### Session 2026-10-20 (Composer command pill, gate round 2 remediation, #1050)

- Q: Gate round 1's accepted 3-theme gap (Dark/Obsidian/Dark (high contrast) could not clear the
  new 1.4:1 "distinct from composer" floor without dropping `--accent-text` below its own 4.5:1
  floor) was not accepted. The conflict is between `--accent-text` and the fill -- what gives the
  pill its own text colour instead, so both floors clear in every preset? -> A: Decided (Main,
  2026-10-20): a second dedicated token, `--command-pill-fg`, independent of `--command-pill-bg`.
  `--command-pill-bg` is now a plain neutral step in every preset, chosen ONLY to clear 1.4:1
  against the effective composer backdrop (measured 1.50-1.52:1 in all five, comfortable
  margin) -- no text-contrast constraint on it at all. `--command-pill-fg` is the SAME hue as
  `--accent-text` (the theme's own indigo/cyan/orange-amber family), lightened and desaturated
  only as far as needed to clear 4.5:1 (7:1 in Dark high contrast) on THIS fill: Dark 4.66:1,
  Obsidian 4.54:1, Dark (high contrast) 7.26:1, all measured. Nordic Frost and Cyber Amber need
  no lightened step at all (`--muted` already clears both floors against the existing
  `--accent-text`), so their `--command-pill-fg` is a plain alias of it. Both pairs
  (`command-pill-fg`/`command-pill-bg` and `command-pill-bg`/background-or-composer-background)
  are now enforced in `scripts/theme-contrast-pairs.mjs` in every preset -- no accepted gap
  remains.

### Session 2026-10-20 (Composer command pill, gate round 3 remediation, #1050)

- Q: Round 2's delta gate (Sec PASS; Code/Test/A11y FAIL) found one CRITICAL (Send/Stop cannot
  be clicked while a pill shows: the textarea's own `relative z-[1]` painted above the Send/Stop
  button container, which had no z-index at all, proven live via `elementFromPoint`), two HIGHs
  (the selection highlight painted nothing at all -- `selection:text-foreground` set only a text
  colour with no background, and CSS gives an author `::selection` rule's own UNSET properties
  the element's ordinary value, never the UA's special highlight; and the IME composition
  underline would go invisible too, since masking via `color` hides anything else that reads
  `color`, underlines included) and two MEDIUMs (a ~150ms flicker from the shared `Textarea`
  primitive's own `transition-colors` fading the mask on/off out of sync with the mirror's
  instant mount/unmount; Dark/Obsidian's `--command-pill-fg` hue had drifted 15-25 degrees off
  `--accent-text`'s own real measured hue, reading as a visibly different blue) -- how to fix
  all five without reopening round 2's already-enforced contrast floors? -> A: Decided (Main,
  2026-10-20): (1) Send/Stop container gets its own `z-[3]`, above the textarea's `z-[1]` and the
  ghost-text/chip mirrors' `z-[2]`, below `SlashMenu.tsx`'s `z-10`. (2) The masking property moves
  from `color` to `-webkit-text-fill-color` (keeping `color` real, so anything that reads it
  stays correct); `::selection` now also overrides `-webkit-text-fill-color` (not `color`, which
  no longer needs masking) to a dedicated `--composer-selection-fg` AND paints a real
  `--composer-selection-bg` fill -- both plain aliases of the existing, already-enforced
  `accent-foreground`/`accent` pair, not new colour decisions; forced-colours gets its own
  `Highlight`/`HighlightText` fallback pair on both the base and the selection rule (this
  property is not one of the UA's own forced-colours overrides, unlike `color`, so the old
  safety net had to be re-asserted explicitly). (3) The composer's own `<textarea>` narrows its
  `transition-colors` down to `transition-[border-color,box-shadow]` (merged via `cn`'s
  tailwind-merge, same class group) -- the shared `Textarea` primitive itself is untouched. (4)
  `--command-pill-fg`'s hue is retuned to the real measured accent hue in both drifted presets
  (Dark 264 -> 279, Obsidian 255 -> 280), re-lightened to keep clearing 4.5:1 (7:1 Dark high
  contrast, unaffected): Dark 4.65:1, Obsidian 4.75:1, Dark (high contrast) 7.26:1 (corrects
  round 2's own 7.23:1 transcription), all measured; the live theme loop now also asserts the
  OKLCH hue difference from `--accent-text` is <=5 degrees in every preset. (5) UI Medium: the
  pill's own fill now extends 2px past the token's glyph box on every side via `box-shadow`
  (which never reserves layout space, unlike `padding`), so `/`/the token's own edge glyphs no
  longer sit flush against the fill.

### Session 2026-10-20 (Composer command pill, gate round 5 remediation, #1050)

- Q: The test review found `--composer-selection-bg`'s round-3 opaque `var(--accent)` alias
  measured EQUAL to `--command-pill-bg` in Nordic Frost/Cyber Amber (both resolve `--accent`/
  `--muted` to the same colour there), painting a completely invisible selection highlight over
  a selected pill; the UI review separately found the live check's own "chip clickable" test
  targeted the real, ABOVE-composer `AttachmentStrip` (nothing there could ever be occluded by
  the pill) instead of the in-composer chip mirror that actually sits beside it; Obsidian's
  `--command-pill-fg` (`oklch(0.715 0.166 280)`) was also found to sit outside the sRGB gamut.
  How to fix all three? -> A: Decided (Main, 2026-10-20): (1) `--composer-selection-bg` becomes
  a TRANSLUCENT accent-text tint, `color-mix(in oklab, var(--accent-text) 34%, transparent)`,
  not a second opaque colour per theme that could drift the same way again -- a translucent fill
  always lets whatever is underneath (the pill's own fill, or the plain composer surface) show
  through, so it is visibly distinct from its own backdrop by construction. Applied
  UNCONDITIONALLY now (`CommandPillOverlay.tsx`'s `COMPOSER_SELECTION_CLASS`, moved out of the
  pill-only `COMMAND_PILL_TEXTAREA_CLASS`), so the selection never changes look the instant a
  recognised command's own leading token appears or disappears. 34% clears every theme's own
  `--composer-selection-fg`-on-highlight text floor (4.5:1, 7:1 in Dark high contrast) AND a new
  >=1.5:1 "visibly distinct from the pill" floor at once (worst case Dark, 1.52:1; Dark high
  contrast's own 7:1 floor is the other binding constraint, 7.22:1) -- both enforced in
  `scripts/composer-selection-contrast.mjs`'s new `composerSelectionContrastRows` (a dedicated
  module, not a `theme-contrast-pairs.mjs` PAIRS entry: that file sits at its own #806 baseline
  with no headroom, and a plain two-operand pair cannot correctly composite a translucent `bg`
  operand over a REAL backdrop rather than itself). Against the near-black `--background`/
  `--composer-background` themselves, no alpha near this window reaches 3:1 without exceeding
  the text floor above, so that comparison stays informational only, the same accepted-gap shape
  this spec's `sidebarBorderContrastRows` precedent already uses. (2) The live check's chip-
  clickable assertion now targets `ChipOverlaySegments`'s own `span[role="button"]` (the in-
  composer mirror; the real strip only ever renders real `<button>`s, so the selector is
  unambiguous) with both an `elementFromPoint` reachability check and a real dispatched click
  that opens and closes its preview dialog. (3) Obsidian's `--command-pill-fg` chroma is lowered
  from 0.166 to 0.14 (same lightness 0.715, same hue 280) -- comfortably inside gamut rather
  than at its boundary, clearing 4.5:1 at 4.86:1 measured from a colour that needs no clipping;
  the round-2/3 comment's claim that the check's own 4.75:1 was simply "measured" is corrected
  to note that number was real for the CLIPPED colour, not the authored (unreachable) literal.

### Session 2026-10-20 (Agent rows show only the goal, #1077)

- Q: Issue #1077 (Stuart, `grill-with-docs`, 2026-10-20): expanding a Stage row or a solo
  subagent row shows its full Prompt and Result inline, each in its own tall scrollable
  `max-h-64` code block, crowding out the one thing worth a quick read -- the goal. Scope,
  content, toggle shape and running-state wording? -> A: All four resolved, none deferred. (1)
  Scope: every agent row in the chat wherever `SubagentBody` renders -- a Stage row (multi-agent
  or solo), each member row inside a multi-agent Stage, and a row with no enclosing Stage goal
  of its own. (2) Content: only the goal shows once expanded. A Stage (solo or multi-agent
  member) shows the Stage's own existing Goal/context text (`StageContextBrief`); `SubagentBody`
  itself never repeats it there. A row with no Stage goal to lean on shows its own goal instead
  -- the first lines of its own task, clamped to 3 lines, with the full text reachable once the
  toggle opens. (3) Toggle: a text link under the goal reading "See input & output" collapsed,
  "Hide input & output" open, with `aria-expanded`/`aria-controls`; starts collapsed every time
  its own row (re)expands, with no remembered state. (4) While running (no result yet) the label
  drops "& output", matching whatever state actually exists (reusing `resultBlock`'s own
  existing gate for today's "Result" heading). Reuses `Markdown.tsx`'s `MermaidBlock` "Show
  source" disclosure shape (ADR 0003) rather than a new one; closing the toggle while focus
  sits inside its own content returns focus to the toggle link, the same WCAG 2.4.3 hazard
  issues #991/#1001 already fixed one level up for a Stage's own trigger.

### Session 2026-10-20 (Agent rows show only the goal, gate round 1, #1077)

- Q: Gate round 1 (Main, 2026-10-20; Sec/Test/A11y/UI PASS, Code FAIL on one High): a
  context-less multi-agent Stage showed no goal anywhere (the member call was hardcoded
  `showGoal={false}`); the goal preview's own 240-char cap, `.slice()`-based truncation and
  first-line-only cleanup; Escape not covering a Tooltip's own dismiss nor the trigger itself;
  `preventScroll` on the focus return; a missing 8px Prompt/Result gap and a one-off trigger
  style instead of the shared link class; no visible failure reason for a failed solo Stage;
  solo goal ordered after "Uses:" instead of before; identical visible link text per member;
  an optional default and two unused props. Fix? -> A: All ten fixed in one round. A member's
  own goal is suppressed only when its OWN task() call genuinely carried a context, correlated
  by that call's own id (the wire stamps a shared context onto only a call's first-listed item,
  so a later member of the SAME call must still resolve through that correlation, never through
  checking its own item alone) -- a context-less multi-agent Stage's members now each show their
  own goal, independently. The goal preview's cap rises to 1500 Unicode code points (a DOM-size
  guard only, the visible clamp is `line-clamp-3` alone), truncated code-point-safe, with
  heading markers and blank lines cleaned on every line, not only the first, via one shared
  `findFirstContentLine` helper. `InlineDisclosure`'s Escape handler also bails on
  `event.defaultPrevented` (a nested Tooltip's own dismiss wins the first press) and listens on
  its own outer wrapper (Escape now works from the trigger itself, not only deep inside); its
  focus-return call drops `preventScroll`; its content regains its own 8px gap; its trigger
  reuses the shared `mutedLinkClassName` instead of a one-off style. A failed/cancelled/exited
  solo Stage's own one-line failure reason (the same text a multi-agent member's own row already
  shows) is restored next to its goal. A context-less solo Stage's own goal renders at the Stage
  level, before "Uses:" -- the same position a context-bearing Stage's own goal already takes.
  Each toggle's own label carries an `sr-only` suffix naming its agent. `showGoal` is required
  (no implicit default); `InlineDisclosure`'s unused `className`/`buttonClassName` props are
  dropped.

### Session 2026-10-20 (Enter sends queued follow-up, #1067)

- Q: Issue #1067 (Stuart, `grill-with-docs`, 2026-10-20, all resolved, none deferred): with a
  blank composer and at least one queued follow-up, Enter does nothing useful today --
  `handleSend()` runs against empty content, and the only way to send a queued follow-up is the
  "Send now" chip button (FR-012, issue #540). What should Enter do? -> A: Enter (no Shift, not
  composing) on a blank composer sends the OLDEST queued follow-up, exactly as if its own "Send
  now" chip were clicked, matching OMP's FIFO `promote_queued_message`; a repeat Enter sends the
  next one. Queued `steering` messages are skipped (follow-ups only, matching FR-012's existing
  chip rule); if only steering is queued, Enter on a blank composer does nothing.
- Q: How is "blank" defined for this rule, and is it discoverable? -> A: Blank means the
  composer's text is the exact empty string, no pending images, no pending text chips, and no
  pending file attachments (independent of, and not to be confused with, issue #744's still-open
  `hasSendableContent` proposal, which asks the opposite question for the Send button). While the
  rule applies (composer blank, at least one follow-up queued), the composer's hint reads "Enter
  sends the next queued message", reachable through the textarea's existing `aria-describedby`
  (an inert hint overlay is never read as a native `placeholder` by assistive tech, per issue
  #533); sending this way announces "Sending now…", identical to the chip's own announcement. The
  rule reuses `handleSendNow` and its existing `inFlightChips` single-flight guard rather than
  reimplementing it, so a fast double Enter cannot double-send. Enter is never hijacked by this
  rule while the slash menu is open, an IME composition is in progress, or a ghost-text
  suggestion is showing; Shift+Enter is unaffected.

### Session 2026-10-20 (Enter sends queued follow-up, gate round 1, #1067)

- Q: Gate round 1 (Main, 2026-10-20; Sec/A11y/UI PASS, Code/Test FAIL): the original answer
  above said "blank" means whitespace-only text, which left a gap -- the hint overlay only ever
  renders for `text === ''` (issue #533's own gate), so a whitespace-only draft had the rule
  genuinely applying (Enter would promote a queued follow-up) while the hint stayed hidden,
  silently steering over what a developer could reasonably read as a real (if blank-looking)
  draft. Redefine? -> A: DECIDED. "Blank" now means `text === ''` exactly, not merely
  whitespace-only after trimming: a single space, or a newline inserted by Shift+Enter, is a real
  draft, and Enter must never promote a queued follow-up over it -- it falls through to the
  ordinary `handleSend()` (which refuses an all-whitespace send today, unchanged). This also pulls
  the hint and the rule back into lockstep, since both now gate on the identical `text === ''`
  check. Also folded in explicitly (already true structurally, now stated): the same guard
  requires no attachment read still in flight (`pendingAttachmentReads`, PR #723's own guard) --
  while a background path/drop image read for this session is pending, the draft is not blank
  either, matching `handleSend`'s own existing refusal for that race.

### Session 2026-10-20 (Model roles overhaul, #1069)

- Q: Issue #1069 (Stuart, UI Polish, grilled 2026-10-20, all resolved, none deferred): every chat
  role's model dropdown lists every provider's models with no filter, items repeat their own
  provider in parens, and a suffixed or off-provider current value falls back to a raw, truncated
  selector string; there is also no reasoning-level control at all. How should the Model roles
  section work? -> A: One provider `ToggleGroup` row (ADR 0003, extending
  `ManageSessionsToolbar.tsx`'s own segmented-filter pattern) sits above the chat-role list, one
  segment per provider present in the loaded `chat` catalog; every chat role's own model dropdown
  then lists only the selected provider's models, each item showing the model's name alone (no
  provider in parens, since the list is already filtered to one). There is no "All" segment: the
  switch starts selected on the provider of the Default role's current model (falling back to the
  first provider in catalog order when Default is unset or unresolved -- the issue's own
  documented fallback for that open technical note). A role whose current model belongs to a
  different provider keeps showing that model's real name with a small muted "via {provider}" tag
  beside it, never blanked or shown as a raw selector; picking a new model for that role still only
  offers the selected provider's own list. Model-kind roles (Image, Web, Speech, Dictation, Judge)
  are unaffected by the switch and keep their own unfiltered catalog and item labels (decision 6).
- Q: How is the reasoning level chosen, and which levels are offered? -> A: Each of the 10 chat
  roles (not the 5 model-kind roles) gets its own named `radiogroup` (`aria-labelledby` the role's
  own label, `RadioGroup`/`RadioGroupItem`/`RadioGroupIndicator` plus the shared
  `RADIO_RING_CLASS`/`RADIO_DOT_CLASS` from #1043/PR #1057, never `AskCard.tsx`/`MergeDialog.tsx`'s
  own older inline ring) with seven options: Inherit, Off, Minimal, Low, Medium, High, Extra high.
  Inherit is always enabled and writes no `:level` suffix; every other option is enabled only when
  the role's CURRENT model itself supports it -- confirmed present in `omp models --kind chat
  --json`'s own `reasoning`/`thinking` fields, previously dropped at the `ModelCatalogEntry`
  type/struct boundary (`src/shared/model.ts`, `src-tauri/src/ipc/model_roles.rs`) and now threaded
  through: Off whenever the model is `reasoning:true`; Minimal/Low/Medium/High/Extra high only when
  present in that model's own `thinking` array. A disabled option states why (`aria-describedby`,
  "Not supported by {model name}", or "Pick a model first" when the role has no resolvable current
  model). Picking a level writes it as the role's existing `:level` suffix via `modelRoleSuffix.ts`'s
  existing helpers; picking Inherit clears it. The trigger itself shows the model's display name
  only -- no provider prefix, no `:level` suffix -- the chosen level shows only in the role's own
  radio group.

### Session 2026-10-22 (Agent-to-agent lines and `/models`, #838, #762)

- Q: Issue #838 (Stuart 2026-10-13, grilled 2026-10-22, proposal accepted as written): every
  agent-to-agent line draws the same right arrow, and the main agent steering a subagent shows as
  a generic `write agent://<id>` tool row. How should these lines look? -> A: One bubble glyph per
  direction (subagent to main `MessageSquareReplyIcon`, main to subagent `MessageSquareShareIcon`,
  subagent to subagent and `agent://all` broadcasts `MessagesSquareIcon`), the glyph and the
  "<sender> to <recipient>" label in one new violet `--agent-message` token defined for every
  built-in theme (a hue no other meaning uses; 4.5:1 on the background and the row hover), the
  preview and expanded text unchanged, "Main agent" as the one label for the parent, and an
  sr-only "Agent message from X to Y" in place of the visible pair. The Rust transcript builder
  recognises OMP's real `irc:incoming` custom type and passes `details.fromParent`/`replyTo`
  through as optional item fields; the renderer decides the direction from `fromParent` first,
  then the "Main"/"main agent" names. A `write agent://<id>` call renders as a main-to-subagent
  line (outgoing glyph, preview from the written content, "View full call" on expansion), ends
  any run of grouped tool calls, and is never hidden by "Show tool calls"; while running,
  failed, interrupted or stopped it shows its status glyph instead, and a failed write reads
  "failed" in the error colour, never violet.
- Q: Issue #762 (narrowed 2026-10-21; `/switch` and `/model` already shipped in PR #836): what
  does `/models` do? -> A: It is a Refract-native command: a bare `/models` opens Settings at the
  Model roles section, clears the draft and sends nothing to OMP (OMP's own `models` opens its
  role-writing hub). It is listed in the slash menu as "Open model role settings" and stays a
  reserved name, so `chat.send` refuses it if it ever arrives and a custom command cannot take it.

### Session 2026-10-23 (Open stopped Sessions without starting the agent, #1205)

- Q: Issue #1205 (grilled with Stuart 2026-10-23): clicking a stopped Session starts its agent,
  which costs a cold start (about 16 seconds to a first answer token, 2.2 to 3.9 seconds to
  ready) and memory just to read the history. Should showing a stopped Session start its agent?
  -> A: No. The default changes: showing a stopped Session never starts its agent. Its
  Conversation history is read from OMP's saved session file, with no `omp` process.
- Q: How does the developer know the agent is not running, and how do they start it? -> A: A
  quiet bar above the composer reads "Agent stopped" with a **Start agent** button. The
  composer stays usable: sending a message starts the agent, waits for it to be ready, then
  sends, so nothing typed is lost.
- Q: Which ways of showing a Session follow the rule? -> A: Every passive path: a Session-row
  click, Ctrl+click into a Split, a notification click, and restoring saved panes at Refract
  start. Only an explicit action starts an agent: **Start agent**, sending a message, or the
  existing **Resume** action.
- Q: When does the "Starting agent" notice show? -> A: Only when an agent is actually being
  started, never for a Session that is only being shown.
- Q: (Amended 2026-10-23) Is any of this configurable? -> A: The bar is; the behaviour is not.
  Settings > Sessions gains a toggle "Show the Agent stopped bar", on by default, and the bar
  gains a **Don't show again** text button that turns the same setting off; a toast confirms it,
  with **Undo**. A stopped Session always opens history-only. With the bar hidden, sending a
  message or the Session row's **Resume** action starts the agent.
- Q: What does accessibility (WCAG 2.1 AA) require? -> A: The bar is text, never colour alone,
  and is not a live region, so opening a stopped Session announces nothing extra. **Start
  agent** is a real button reachable by keyboard. Starting the agent is announced once.
- Q: When a stopped Session already shows a stop banner (crashed, failed to start, worktree
  missing), does the Agent stopped bar also show? -> A: No. The existing banner replaces the
  bar; it already says the agent is stopped (Stuart, 2026-10-23).

### Session 2026-10-26 (Activity line on the Session row, #526)

- Q: Issue #526 (grilled with Stuart 2026-10-26): how does a background Session's activity reach
  its row, when `readout:update` is only sent for visible Sessions? -> A: A new event,
  `session:activity`, sent for every Session with a live agent, never gated by visibility. It
  carries only the inputs spec 004's shared `deriveActivity()` needs (running subagent count,
  the current todo task, the latest tool-call intent, the latest tool and target, retry and
  compaction state), never a transcript. The renderer stores it per Session and derives the
  text with the same function the composer banner uses (spec 004 FR-036).
- Q: Which rows show it? -> A: Every Session row while it is working or needs you, including a
  Session open in a chat pane, so a row never flips between activity and branch on a pane
  switch.
- Q: What does a needs-you row say? -> A: The shared derive is extended for both the row and the
  banner: "Needs your input: <the question's start>" for a question, "Waiting for approval:
  <tool> <target>" for an approval, built from the first pending request, which the renderer
  already holds for every Session. With no pending request known, it keeps "Waiting for your
  answer".
- Q: Plain or Playful? -> A: Both, as an app-wide Settings > Appearance choice named "Activity
  text" (Plain | Playful, default Plain). Playful replaces only the generic "Working…" fallback,
  in the row and the banner alike, with a phrase from a fixed list of about 12, chosen per
  Session and rotated every 10 seconds while the fallback holds. Every other line stays factual.
  The phrases are drafted in the PR for Stuart's review.
- Q: Does a pinned Todo panel hide the todo line on the row? -> A: No. The pin is inside the open
  chat, so it affects the banner only; the row always shows "Task n of m · ..." when it applies.
- Q: How often does the row change? -> A: Rust sends at most one `session:activity` per Session
  per second, always with a trailing update so the last value lands. The row holds each text at
  least 600 ms, the same hook the banner uses. A status change to idle or stopped reverts the
  row to its branch at once.
- Q: Where does the full text go? -> A: The line truncates with an ellipsis and never wraps. The
  full text leads the Session details card and the row's accessible description (#567 decision
  16). No live region and no separate tooltip on the line.

### Session 2026-10-27 (Mid-turn assistant prose as a row, #1236)

- Q: Issue #1236 (grilled with Stuart 2026-10-27): what reads like thinking but is not? -> A:
  Assistant prose written between tool calls (narration and plans). It renders at full weight like
  the final reply, so a long turn reads as a wall of reasoning.
- Q: Which assistant text collapses? -> A: Within a turn, an assistant text that is followed, later
  in the same turn, by a tool call, a subagent row, or another assistant text (Stuart 2026-10-27:
  "any assistant text that isn't the turn's last"; thinking alone after it does not collapse it).
  The turn's last assistant text keeps the full chat style.
- Q: What does the row look like? -> A: The shared `CollapsedLine`, closed by default, labelled
  "Note", with the text's first line (Markdown markers stripped) as the summary and an icon
  distinct from the thought row's.
- Q: Streaming? -> A: A block renders as a normal reply while it streams, and collapses the moment a
  later item follows it.
- Q: Long bodies? -> A: An expanded mid-turn body over about 8 lines clamps, with a keyboard-reachable
  Show more button. The final reply never clamps. The subagent panel is unchanged.

### Session 2026-10-27 (Turn timers, #1250)

- Q: Issue #1250 (grilled with Stuart 2026-10-27, outcome re-confirmed at pickup): which timer is
  which? -> A: The "31s" under a finished turn is the transcript turn total (FR-046). The
  "31s · activity" above the composer is the current-work banner (spec 004 FR-039).
- Q: What happens to the banner's elapsed time? -> A: Removed completely, with its "·" separator;
  it sat too close to the turn total and repeated the same number.
- Q: What becomes optional? -> A: The settled turn total only (FR-119). A Settings > Chat switch
  "Show finished turn times", default off. The running turn's live timer always shows; the
  turn-time readout chip, per-tool, thought-run and subagent durations are unchanged.
- Q: Screen readers with the switch off? -> A: The sr-only "Turn took Ns" text goes with the
  settled line (Stuart 2026-10-27, confirmed at pickup); the whole line is not rendered.

### Session 2026-11-05 (OMP command output as Markdown, #1648)

- Q: Issue #1648 (grilled with Stuart 2026-11-04, none deferred): which notices change? -> A: Only
  `command-output:` notices (FR-047's command replies, spec 001 Session 2026-10-17). They render
  through the shared chat `Markdown` renderer (FR-121); startup, warning and error notices stay plain.
- Q: How does the command name reach the renderer? -> A: Decided (Skippy, delegated by Stuart
  2026-11-05): it does not. The one typed parser (`src/shared/usageOutput.ts`) recognises the
  `/usage` header itself, so no Rust or wire change is needed and a reply that does not parse takes
  the Markdown path (FR-121, FR-122).
- Q: What does the collapsed summary show? -> A: The first content line with fences and Markdown
  markers stripped, so "``` Usage (4m ago)" reads "Usage (4m ago)".
- Q: What if `/usage` text does not parse? -> A: Markdown rendering (FR-121), never raw text.
- Q: Turn time? -> A: Unchanged; `turnTiming.ts` still skips command-output notices.
- Q: Issue #1663 (grilled with Stuart 2026-11-04, none deferred; amends FR-117): which mid-turn texts
  stay a Note row? -> A: Only short narration: at most 3 lines and at most 280 characters. A longer
  reply renders expanded as normal prose, with no clamp, even when a tool call follows it.

### Session 2026-11-05 (virtual write targets drawn as dead file links, #758)

- Q: Issue #758 (grilled with Stuart 2026-11-05, none deferred): what does the predicate refuse? -> A:
  The issue's own list, including `~` and UNC paths: empty, `scheme://`, `file://`, `~`, `$VAR`,
  `%VAR%`, UNC (FR-123).
- Q: Where does the guard live? -> A: Inside `FileLinkButton`, so the tool row, the diff header and
  Markdown all get it, and `isPathShaped` calls the same predicate so the two routes cannot drift.
- Q: Tests? -> A: None; the prototyping rule wins. Verified live by a fake-omp run instead.

### Session 2026-11-09 (Delete flow hardening, #1159)

- Q: Issue #1159 (grilled with Stuart 2026-11-09): which of its checklist ships? -> A: Pinned
  canonical path with per-retry `log::debug!`, `Unreadable` holder message, `normalize_git_path` in
  holder and refusal paths, the retry wording, `D`/` D` excluded from the uncommitted count, the
  guard moved into `spawn_blocking`, the dialog generation bump, a steady Retry label, the
  re-check spinner and "Rechecking…", the dead `outline-offset` class and the unreadable-list copy.
- Q: The dialog's error style? -> A: One shared `DialogError` in `src/renderer/components`
  (ADR 0003), used by `ConfirmAlertDialog` and `ReviewDialog`, instead of a `patterns.md` note.
- Q: #1158's behaviour? -> A: Kept: `Missing` after attempt 1 is success; lstat failures keep their
  own wording.
- Q: Not in this change (footer anchoring and button width, focus before list removal, new
  evidence shots)? -> A: Left open on the issue, so the PR uses `Refs #1159`.

### Session 2026-11-12 (Advisor stripe and agent-to-agent colour, #1876, #1877; retroactive amendment)

- Q: Issue #1876 (Stuart 2026-11-12, grill batch, none deferred): the advisory card's left bar runs through the header. Where does it live? -> A: On the expanded body only, so a collapsed card shows no bar for any severity (this reverses the 2026-10-16 "blocker keeps its stripe while collapsed" amendment). Code came first (commit 6278aedd, test-first); this entry and FR-051 are amended after the fact to match it.
- Q: Issue #1877 (Stuart 2026-11-12): which colour do agent-to-agent rows use? -> A: The theme accent (`--agent-message` now aliases `--accent-text`, amends the 2026-10-22 violet decision and FR-101); only where a theme fails 4.5:1 on the row background or its hover fill is a one-step lightened accent used (Dark, Obsidian), with the measured ratios recorded on the PR (commit b0cdfb41).
- Q: The split `--diff-stat` token for diff-stat colours? -> A: Not needed: diff-stat counts already use `--diff-added`/`--diff-removed` (#925), never `--agent-message`, so they are unchanged.

### Session 2026-11-20 (extension notify notices, #2114)

- Q: Issue #2114 (Decided, Stuart, 2026-11-20): an extension's `ctx.ui.notify(message, "info")` renders as the same muted info row as Refract's own housekeeping notices, so an extension that talks to the user between turns is lost in the transcript. How does Refract tell them apart? -> A: Generically, by where the notice came from, never by its text or by any one extension: a notice that arrives through an OMP `extension_ui_request` with `method: "notify"` carries an optional source (`extension`) on its transcript item. Refract's own notices (lane notices, pause notices, startup notices, command output) carry none.
- Q: How does an extension info notice look? -> A: The lucide `Bot` icon and the theme accent text colour (`--accent-text`, an existing token, no new colour literal). The screen reader label names the source ("Extension:" in place of "Info:").
- Q: Does an extension notice that arrives before the first user message in a new chat show at once? -> A: Yes (Decided, Stuart, 2026-11-20): a startup notice with source `extension` counts as conversation output, so the transcript renders it immediately; OMP's own startup banner (no source) stays hidden until the conversation starts, as today.
- Q: What about an extension warning or error notice? -> A: Unchanged: it keeps its severity icon, colour and label. Only the info level takes the source style.
- Q: Do Refract's own notices change? -> A: No. Lane, pause, startup and command-output notices keep `InfoIcon` and the muted info colour.
- Q: Does the source survive a reload? -> A: A renderer reload, yes; a full app restart or reopening a stopped conversation, no (narrowed after the gate, 2026-11-20). It lives on the Rust transcript item for the life of the session -- including the launch history merge -- and serialises on the wire (`source`), so a snapshot re-read after a renderer reload carries it. OMP never persists `notify`, and Refract keeps no transcript file of its own (saved history reads only OMP's file), so nothing can restore it after the process ends. A repeated-warning collapse keeps it too.
- Q: Does OMP itself send built-in messages through `notify` in RPC mode? -> A: Recorded in the PR for #2114 after checking OMP's source; any such message takes the same style, since Refract cannot and must not tell them from an extension's.

### Session 2026-11-22 (#1989 refract_ask)

- Q: Does the foundation of epic #1990 wait for OMP to extend its ask wire? -> A: No (Decided, Stuart, #1990 grill 2026-11-22, ADR 0012): Refract ships its own blocking ask tool, `refract_ask`, as a host tool on the ADR 0007 channel beside `refract_checklist`. Upstream can1357/oh-my-pi#20156 and #20157 stay open and are not depended on.
- Q: How is native `ask` turned off in a Refract Session without touching Stuart's global OMP config? -> A: The per-launch `--config` overlay sets `ask.enabled: false` and pre-approves `refract_ask`. Verified by a probe (2026-11-22, omp 18.22.2, scratch config dir, no model call): the overlay overrides an explicit global `ask.enabled: true` and `get_state` drops `ask`; the `--tools` allow-list is the unused fallback. Plain `omp` outside Refract keeps native `ask`.
- Q: What does the input look like? -> A: The native `ask` shape plus an optional boolean `recommended` and a one-line `reason` on each option; no question-level `recommended` index. At most one recommended option on a single-choice question; a violation is an `invalid_input` error the model can fix.
- Q: What does the model get back? -> A: Numbered plain text (`The developer answered 3 questions.`, `1. Which database? Picked: B "Postgres" (recommended).`, ` Note on B: only if the flag is off.`, `3. Name? Typed: "orbit".`), with notes under their option capped at 1000 characters. The note editor itself is #1987; the foundation carries notes through the answer and the result.
- Q: Is there a timer? -> A: No. The call must not use the 10 s renderer wait; it waits like `ask_developer`. A developer cancel returns a plain cancelled result and a turn abort (`host_tool_cancel`) drops the call. New asks have no timed-out outcome; old transcripts still render it. (Consequence of ADR 0012: Refract loses OMP's ask timer that answers with the recommended option.)
- Q: What is reused unchanged? -> A: The Question card, `AskChoiceGroup`, `ChatAnswer` (gains optional notes), `validate_ask_answers` (extended for notes) and the Asked-user line. The one new seam is a pending-request variant keyed by the host-call id.
- Q: Limits the grill did not state? -> A: Decided (Skippy, delegated by Stuart 2026-11-22, #1989): `reason` is one line of at most 200 characters; note line breaks become spaces in the result text; the result is sent as raw text and is not subject to the router's 8192-byte `result_too_large` cap (`router.rs` `ok_frame` caps and JSON-quotes every other tool result; a developer's answer must never be discarded after they gave it); a pending ask is never persisted across a process exit.
- Q: Is "a Session with a pending ask is resumed" known? -> A: Unverified: whether OMP re-issues a dangling host-tool call on resume is a live check (T476) recorded on #1989, not a spec assumption. Refract never shows a card for a call no live process waits on.

### Session 2026-11-22 (selected option state, #2027)

- Q: Issue #2027 (grilled with Stuart 2026-11-22, epic #1990): the selected option on the Question card looks like a hovered row. How is it made distinct? -> A: A `--primary`-tinted fill (about a 12% mix) and a 2px inset `--primary` left edge. Hover stays the neutral 5% `--foreground` mix, so the two never share a fill.
- Q: What about a selected row that is also recommended? -> A: It keeps its success tint and gains the same primary left edge, so recommended and selected are independent cues. An unselected recommended row shows the tint alone.
- Q: What about Windows High Contrast (forced colours)? -> A: Tint and shadow are dropped there, so a selected row draws a `Highlight` border; the radio dot and tick still carry the selection without colour.
- Q: Where does the change live? -> A: In the shared option-row classes in `checkbox.tsx`, so both Ask renderers change at once; the two fills become theme tokens in `globals.css`. Multi-select keys and the counter stay with #1986.

### Session 2026-11-22 (multi-select keys, #1986)

- Q: Issue #1986 (grilled with Stuart 2026-11-22, epic #1990): what does the keyboard do on a Question card? -> A: Only while focus is inside the Question card and not in a text field, a bare digit 1-9 acts on the option in that position: it ticks or unticks it in a multi-select question and selects it, without submitting, in a single-choice one. Enter on the recommended row accepts it; Enter on any other option row submits, as the primary button; Ctrl/Alt/Meta+Enter on a row does nothing. Options past the ninth are click or arrow only.
- Q: Which presses does a digit never act on? -> A: Any press in a text box (the "Other" answer, a note, the HTML form's inputs), during input-method composition, with Ctrl, Meta or Alt held, or auto-repeated from a held key.
- Q: What does a multi-select question show beside its options? -> A: A "Select all that apply" label and a `{n} selected` counter, counting ticked options plus a typed "Other" answer; a single-choice question shows neither. The counter lives in a polite live region, so a change is announced, and each of the first nine rows declares its digit with `aria-keyshortcuts`. Digits have no visible hint (Stuart, 2026-11-22); screen readers get `aria-keyshortcuts`.
- Q: Where does the change live? -> A: In the shared `AskChoiceGroup` (label, counter, `aria-keyshortcuts`) and one shared key helper, wired into both Ask renderers (the `questions[]` card and the HTML-form card). No wire or Rust change; `selectedOptions` was already an array.

### Session 2026-11-23 (reasons and several recommended options, #1985 rest)

- Q: Issue #1985 rest (grilled with Stuart 2026-11-23, epic #1990): what does a multi-select question with several recommended options show and do? -> A: Each recommended row gets the success tint and the "Recommended" label; nothing is pre-ticked on load and focus behaves as usual. "Use Recommended" ticks every recommended option (keeping existing ticks) and submits. Preselect and Enter-to-accept on the recommended row stay single-choice only (FR-136 unchanged for multi-select).
- Q: Where does an option's `reason` show? -> A: Inline in the 11px sub-label after "Recommended", as `· {reason}` in muted text, full text and wrapping, with no ellipsis and no tooltip. It is part of the option's accessible description.
- Q: What if the agent sends a `reason` on an option that is not recommended? -> A: An immediate `invalid_input` tool error naming the question and the option, beside the other FR-132 rules; no card shows. A reason belongs only to a recommended option.
- Q: Does an old transcript or the HTML-form card change? -> A: No. A question-level `recommended` index from a native or saved ask still marks its one option, and an option with no `reason` shows no reason text.

### Session 2026-11-23 (option notes, #1987)

- Q: Issue #1987 (grilled with Stuart 2026-11-23, epic #1990): how does a developer add a note to an option? -> A: Pressing `N` (or `n`) with focus on an option row, outside text fields, composition and Ctrl/Alt/Meta chords, acts on that row: an unpicked option is picked first (selected on a single-choice question, ticked on a multiple-choice one, without submitting), then an inline editor opens under the row with focus in it. A note always belongs to a picked option. The picked or hovered row also shows a `Note` button (`Edit note` once a note exists) and the footer hint reads `Press N to add a note to selected option`.
- Q: What happens to a note when its option is unpicked? -> A: The note stays in the card's draft, hidden, and returns when the option is picked again. Only notes on picked options are sent.
- Q: What is the editor like? -> A: A single-line input that wraps visually. Enter saves and never submits the card, Escape cancels and returns focus to the row, the input stops at 1000 characters (the host's FR-134 cap) and a counter shows near the cap. An empty save removes the note.
- Q: Which options take notes, and does the transcript show them? -> A: Listed options only, never the typed Other answer. Showing notes in the transcript is #1988; Away Mode answers without notes. The backend already carries and renders notes (FR-134), so the change is renderer-only and wires `notes` into the answer.

### Session 2026-11-23 (Asked-user line, #1988)

- Q: Issue #1988 (grilled with Stuart 2026-11-23, epic #1990): what does a finished ask look like in the transcript? -> A: One read-only card, the Asked-user line, collapsed by default. Its header (a real button with `aria-expanded`, and an Expand/Collapse label) reads `Questions from the agent · {n} answered`. Under it, one digest line per question: the prompt truncated on the left, `→ {answer}` on the right (option labels, or the typed Other text), an option note in `--severity-warning`, and a `--severity-success` `✦` with a text label for assistive technology when a chosen option was recommended. There is no per-row peek.
- Q: What does expanding show? -> A: Every question with its full verbatim answer, a checkmark per pick on a multiple-choice question, `✦ Recommended` beside a recommended pick, and `Note: {text}` under the answer. No Revise or Edit, and no recommendation-ratio counter.
- Q: Who answered, and what if nobody did? -> A: When Away Mode answered, the header reads `{n} answered by Away Mode` and the rows look the same. A cancelled ask, a timed-out ask (OMP applied the recommended answers) and an ask the Session stopped under use the same card with the status in the header; a row shows the applied answer, or `→ no answer`. Away Mode left no trace in the saved result, so the `refract_ask` result now carries it (FR-139); an old transcript without the marker reads as answered by the developer.
- Q: One component or three? -> A: One shared component renders all three sources (`refract_ask` results, HTML-form answers, and native-ask rows from old saved transcripts) through three small adapters; it omits a field a source lacks (notes, recommendation, reason). It replaces the "Asked user:" row and the HTML-form answers card and amends the CONTEXT.md **Asked-user line** entry.

### Session 2026-11-24 (tool intent label and v19 intent tracing, #2091)

- Q: Issue #2091 (grilled with Stuart 2026-11-24): OMP v19 turns RPC intent tracing off by default, so frames and `arguments.i` stop carrying a tool call's intent. What does Refract do? -> A: Refract turns it on for every Session it launches: the per-launch `--config` overlay (ADR 0012) sets `tools.intentTracing: true`, always on, with no Settings toggle. The existing reader (frame `intent`, then the tool's `i` argument) is unchanged.
- Q: What do the tool row, the current-work readout and the subagent progress line show? -> A: The brief label of the intent, derived in Refract by an exact port of OMP's `toolIntentLabel` (pi-wire 19.1.1): the text before the first colon that is followed by whitespace or the end of the intent, trimmed after splitting; an intent with no such colon, or a blank prefix, shows in full as today, so OMP 18.x intents and old transcripts are unchanged. The tool row and the subagent row keep the label's own trailing full stops, as OMP's own rows do; only the current-work readout and Session Activity line also remove them, as OMP's working message does. The full intent shows in the expanded tool row and is part of the row's accessible name, never hover-only. No frame carries a label, and the Rust side keeps passing the full intent.
- Q: Issue #2141 (grilled with Stuart 2026-11-24): OMP v19 renamed `tools.xdev` to `tools.commands` and replaced `write xd://<tool>` with tool commands. What changes? -> A: Setting: the token guard reads the installed omp version (the readiness `omp --version` parse) and writes `tools.commands` on 19+ or `tools.xdev` on 18.x to the global config, removing the other key when it switches; the toggle keeps its name and meaning, and Refract still starts on 18.6.3 and newer. Display: a v19 rare tool is a `bash` call whose command is `<tool> <args>`; the row shows the named tool, grouped as `write xd://<tool>` is today, only for tool names Refract knows, so ordinary shell commands stay `bash` rows; `write xd://` handling stays for old transcripts, and `help://<tool>/<topic>` reads are treated like `xd://<tool>/<topic>` reads (FR-142).

### Session 2026-11-24 (whole-form `form` request, #2140)

- Q: Issue #2140 (grilled with Stuart 2026-11-24): does the #1938 per-field route stay? -> A: Yes, unchanged while OMP 18.x is supported; it is revisited when the supported floor moves to 19 (recorded in ADR 0012).
- Q: How does Refract answer an OMP v19 `form` request? -> A: It renders it in the existing HTML-form Ask card with the same keys, deadline and recommended handling, and replies with one `{id, data}` or `{id, cancelled: true}`. This replaces #2144's cancel-and-notice for `form` only.
- Q: Which controls does the card support? -> A: `parseAskHtml` and the card are extended to `select` (single and multiple), `number`, `range`, `email` and `url`, with client-side validation matching OMP 19.1.1's `parseFormDialogResponse`, so Refract never sends `data` OMP rejects. A form that still cannot be parsed is cancelled with the #2144 notice.
- Q: Issue #2195 (grilled with Stuart 2026-11-25): what do the #2140 and #2127 reviews leave behind? -> A: Five follow-ups, all decided. The form card's shell and footer move from `features/chat/askForm/` to `src/renderer/components/` with slots, and the Question card's footer adopts the shared footer; `docs/design/components.md` gains entries for them, `UnshownFormNotice` and the `readOnly` plus `aria-disabled` text-field convention; the unshown notice keeps a stable warning Alert and shows a refused cancel as a separate inline destructive Alert; the Select trigger's `aria-disabled` classes move into `SELECT_TRIGGER_CLASS`; a footer error clears when the developer edits a field after a refused send.

### Session 2026-11-25 (ask follow-ups, #2135)

- Q: Issue #2135 (grilled with Stuart 2026-11-25): which option labels does `refract_ask` reject, and how is the late-answer notice shown? -> A: A label with a double quote or a bidirectional control is rejected with a rephrase hint, and the parser in `readNumberedAnswers.ts` stays unchanged. The "already closed" notice becomes an info toast with the normal duration plus an assertive live-region announcement, and the cancel path has its own wording. The invisible-character list is guarded by one shared JSON table read by a vitest test and a Rust test.

### Session 2026-11-26 (shared Subagents view-model and synthesis, #1925)

- Q: Issue #1925 (grilled by Skippy, delegated by Stuart, 2026-11-26; eight questions, recommended option each, recorded on the issue and in ADR 0013): where does the shared view-model live, and what feeds it? -> A: A pure TypeScript module in `src/renderer/features/subagents/viewModel/`, fed by transcript `subagent` items with the readout summaries overlaid on `toolCallId` plus `specIndex`. Rust keeps raw data and the synthesis cache; it never builds the view-model.
- Q: Issue #1925: what runs `role` and `overallGoal`, when, and what if it cannot? -> A: Rust, one batched `tiny`-role call per `task()` call when its arguments are first seen, cached on disk by `toolCallId` and never run for history with no cache entry or on render. An unset `tiny` role or a failed call omits both fields and shows the heuristic title; it never falls back to `default` or `smol`, and does not retry.
- Q: Issue #1925: the Subagent panel has no transcript items, so what does it build from? -> A: Readout `SubagentSummary` entries only, through a second entry point, `fromSummaries`, beside the chat card's `fromTranscript`; both return the same `ChatScenario`, `StageItem` and `SubAgentItem` types, and Rust therefore sends `role`, `overallGoal`, `filesTouched` and `recentSteps` on the summary entry, with only `role` and `overallGoal` also on a transcript item.
- Q: Issue #1925: where do files touched accumulate, how much text goes to the model, and does a setting gate it? -> A: In Rust, per agent in `subagents_progress.rs`, deduplicated and capped at 50, labelled best-effort because `recentTools` is a rolling window. The prompt is capped at 2,000 characters per agent and 4,000 for the shared context, with output capped at 120 and 40 characters. No setting in this issue; an opt-out is a follow-up if Stuart asks.

### Session 2026-11-27 (Subagents card redesign, #2318)

- Q: Issue #2318 (Stuart, 2026-11-27; seven rules from his mockup and DESIGN_PROMPT): how does a sub-card open the inspector? -> A: Through the existing `openHostedPanel('subagents', ...)` hook that `ChainStageLine` already calls, with no new drawer or IPC; the "See input & output" disclosure and panel icon button are removed (FR-178; supersedes #2307, closed and folded in).
- Q: Issue #2318: where is the shell boilerplate removed from step labels? -> A: In the shared view model (`derive.ts` `stepLabel()` and `extractContextLabel`), so the chat card and panel agree (ADR 0013); the panel detail keeps the raw command (FR-177).
- Q: Issue #2318: how does the keyboard reach a sub-card? -> A: Each sub-card is one native `<button>` in normal Tab order with a visible focus ring and an accessible name of the form "<agent>, <status>, open in Subagents panel"; no roving focus in the chat card (FR-178).
- Q: Issue #2318: which colours? -> A: Theme tokens, not the mockup's zinc and emerald, with WCAG AA in all 25 themes (FR-179, SC-023).
### Session 2026-11-27 (performance epic children, #1894 to #1900)

- Q: Issues #1894 to #1900 (children of epic #1901, from the performance spike): how do they build, and what is already decided? -> A: Lane A builds #1894, then checks #1899, then builds #1895; Lane B builds #1896; Lane C builds #1897, then #1898; #1900 is a measurement spike that runs any time and files follow-ups. The freshness window is the issues' "about 60s", taken as 60 s.
- Q: Issue #1895 (Decided Stuart 2026-11-11): which approach? -> A: Both idle prefetch and a disk cache. Prefetch the default open PR and Issue lists on idle after startup, persist the last result per default filter to disk, show cached rows at once on a cold start with a quiet "refreshing" hint and mark them stale until fresh data swaps in. Only the default open lists; other filters fetch on demand. The #1894 freshness guard is the base.
- Q: Issue #1897 (Decided Skippy 2026-11-27, delegated by Stuart): where does the sidebar PR count come from? -> A: From the default open PR list (no filter) once it has loaded; a filtered refresh never changes it. Until then the sidebar and the list share one in-flight request, so one `gh search prs` serves both.
- Q: Issue #1898 (Decided Skippy 2026-11-27, delegated by Stuart): what moves out of startup? -> A: The window shows once the renderer can paint; Rust work the first paint does not need leaves the `block_on` in `src-tauri/src/lib.rs` for tasks spawned after setup, and the renderer starts prefetch, the PR count and background refreshes after first paint. Theme bootstrap and the settings that pick theme and layout stay before the window shows, so there is no wrong-theme flash.
- Q: Issue #1899 (Decided Skippy 2026-11-27, delegated by Stuart): is it new work? -> A: Not without evidence. #1848 already set skeleton rows while loading, so the lane first checks `ProjectListPane.tsx` and the list components; if they show `ListRowsSkeleton` it closes #1899 as done with the file and line, otherwise it adds skeletons in the same lane as #1894 and #1895.

### Session 2026-11-27 (epic #2225: Conversation history, delete, retention and tree; children #2161, #440, #1760, #1854, #472, #696)

- Q: Issues #2161, #440, #1760, #1854, #472, #696 (children of epic #2225): in what order do they build? -> A: #2161 first (p0, Rust delete, size, retention, Session-log removal, then its list UI); #440 (Rust titles) and #1760 and #1854 are independent; #472 builds after #440 and #2161 because the nested list shows their titles, sizes and delete actions; #696 builds after #472 because a Fork creates a Conversation the nested list must show.
- Q: Issue #2161 (Decided Skippy 2026-11-27, delegated by Stuart): when is a Conversation "being written"? -> A: When it is the Session's `currentConversation` in the registry and the Session is not idle or stopped. Delete refuses that Conversation and every Conversation of a Session in that state, and says why. The current Conversation is undeletable in every state (FR-187).
- Q: Issue #2161 (Decided Stuart 2026-11-23): what does Conversation delete, retention and Session delete do? -> A: Delete removes the `.jsonl` and its artifact folder after a confirmation, in the background like Delete Session (#1591); sizes show per Conversation and as a Session total; retention is a Settings option, off by default, that previews before its first run; deleting a Session removes its OMP session log folder, and a one-off sweep removes folders only Refract can tie to a deleted Refract Session (FR-186 to FR-190).
- Q: Issue #440 (Decided Skippy 2026-11-27, delegated by Stuart): how is a Conversation titled? -> A: Option A only: a title cut from the first user message, derived once, never re-derived. The preview line stays under it. Manual rename (D) is later; OMP-set titles stay with #697 and #691. The issue cites the deleted `src/main/conversations.ts`; the Rust equivalent is `src-tauri/src/ipc/conversations.rs` (FR-191).
- Q: Issue #1760 (Grilled Stuart 2026-11-06): how does the Session details card change? -> A: Open delay 1200 ms; after a click it stays closed until the pointer leaves and returns; click focus never opens it, keyboard focus still does; placement unchanged (FR-192).
- Q: Issue #1854: what does a collapsed Project header show? -> A: A count badge of active Sessions with a tooltip listing each Session and status; the waiting marker stays (FR-193).
- Q: Issue #472 (Decided Skippy 2026-11-27, delegated by Stuart): how does history show? -> A: A count badge beside the chevron, collapsed by default, expanded state remembered per Session, no nested list for Archived Sessions, no Ctrl+click or split-open in v1, and the header history dialog stays until the nested list is proven. Size and delete actions live in this list (FR-194 to FR-196).
- Q: Issue #696 (Decided Skippy 2026-11-27, delegated by Stuart; amended Stuart 2026-10-29): what ships in v1? -> A: Tree view, Rewind, Fork and labels, probed first on OMP 18.13.3. Branch on user messages is deferred out of v1 (needs the "Invalid entry ID" probe). Rewind and Fork are offered only while the Session is idle and say that files are not changed (FR-197 to FR-200).

### Session 2026-11-27 (epic #1272: Subagent retention and the Agents panel; v1 children #1085, #490)

- Q: Issues #1085 and #490 (children of epic #1272; Decided Skippy 2026-11-27, delegated by Stuart): in what order do they build? -> A: #1085 first, then #490, in one lane, because #490's finished-agent retention is the #1085 rule and both edit `src-tauri/src/session/subagents.rs`. #1098 stays out (v2, blocked) and #1226 is v4. Numbers FR-201 to FR-207 and SC-040 to SC-041.
- Q: Issue #1085 (Grilled Stuart 2026-10-20, with a follow-up screenshot): when does a finished agent leave the panel and the pill? -> A: The pill shows only while an agent runs, plus "N failed"/"N exited" from the current turn's last Stage until the next turn starts, and never "N finished". The panel keeps running agents and the current turn's finished ones; at the next turn start every Stage whose agents are all settled and that belongs to an earlier turn is removed from the panel and from Rust memory, while a Stage with any running agent stays whole, even across a turn boundary. The transcript Stage rows keep every agent (FR-201, FR-202).
- Q: Issue #1085: how does Rust know which Stage an agent belongs to? -> A: Each summary stores its owning message id, the key `groupSubagentStages.ts` already groups by, set when the `task` call starts in `src-tauri/src/session/subagents.rs`. The issue cites `ReadoutChips.tsx` `SubagentsChip`; that file no longer exists and the pill is `SubagentsReadout` in `src/renderer/features/chat/readout/Readouts.tsx` (FR-203).
- Q: Issue #1085 (Decided Skippy 2026-11-27): how does it interact with #1098's "parked" status? -> A: This issue wins on the composer pill: #1098's "N finished · M parked · K failed" is superseded and "Parked" shows on row surfaces only; for Stage pruning a parked agent counts as settled. Spec 004 FR-007's comma-joined finished/exited/failed/cancelled pill (issue #536) is superseded by FR-201.
- Q: Issue #490 (Decided Stuart 2026-10-06 and 2026-10-12; Decided Skippy 2026-11-27): what is the panel and how does it open? -> A: The existing `subagents` hosted panel becomes the always-available, cross-Session Agents panel: its rail entry is never removed, it is closed by default, and it neither opens nor closes itself. No "open when an agent starts" setting in v1. This supersedes spec 013's "keeps today's per-Session behaviour" answer (FR-204).
- Q: Issue #490: what are the group headers and rows? -> A: One group per Session, headed by that Session (name, repository, status); the Session's main agent is the header only, never a row; its subagents are the rows. Groups sort running first, empty groups are hidden, a Session that is archived, deleted or stopped drops out, and an idle app shows "No agents running" (FR-205).
- Q: Issue #490: how long do finished agents stay, and is there a clear action or a notification? -> A: The #1085 rule (FR-202): running agents plus the current turn's finished ones. No clear action and no background-failure notification in v1; a notification is a separate follow-up if wanted (FR-206).
- Q: Issue #490: where does the rail entry sit, and what does the Subagents pill do? -> A: The rail order follows the #393 shell order, which is the `HOSTED_PANELS` order in `src/renderer/features/right-pane/panel-registry.ts` merged with the saved order (FR-112 to FR-116). The pill remains a shortcut that opens the Agents panel at that Session's group (FR-207).
- Q: Issue #490 (INFERENCE, not decided): the Cancel, Steer and Copy result actions, the "N finished" fold inside a group (Stuart 2026-10-12 decision 2) and a persisted last-known list are not in the 2026-11-27 Decided comments. -> A: Not specified or tasked here; they stay open on #490 and no behaviour is invented. Epic #1272's rule is that the Decided comments win over earlier open points.

### Session 2026-11-28 (epic #1272: Subagents follow-ups #1756, #1774, #2202, #2240, #2296, #2299, #2300, #2308; Decided Skippy 2026-11-28, Stuart away)

- Q: Issues #1756, #1774, #2202, #2240, #2296, #2299, #2300, #2308 (children of epic #1272): in what order do they build? -> A: Five file-disjoint lanes. Lane Card: #2296, then #1774, with #2299 (numbering) in the same lane. Lane Stage: #1756, #2300 (#2300 reads #2299's numbering). Lane Summary: #2308 (its `cardSummary` field is read by Lane Card's one-line seam in `derive.ts`). Lane Panel: #2240. Lane Queue: #2202. Numbers FR-212 to FR-219 and SC-043 to SC-047.
- Q: Issue #1756 (remaining after FR-149): what is left? -> A: Drop the 60-character title cap and keep a Stage with a failed or stopped agent open (FR-215). Each Decided comment is on its issue.
- Q: Issues #1774 and #2296: what replaces the rows above the composer? -> A: Background agents get a card in the transcript first (FR-212); then `BackgroundAgentsBanner` and the "Waiting for N subagents" row go, per-agent Show moves into the card, and the settle announcement moves with it (FR-213). INFERENCE: the settle announcement (#865) is kept.
- Q: Issue #2299: what is a Stage number? -> A: Its position in the Session in start order, assigned once and never reused, from one shared module (FR-214). INFERENCE: numbers do not shift after FR-202 pruning.
- Q: Issue #2300: how is the per-segment detail reached by keyboard? -> A: An accessible description listing each Stage, with a hover tooltip from the shared `Tooltip` (FR-216). INFERENCE: segments are not made focusable.
- Q: Issue #2308: how does the tiny summary interact with ADR 0013? -> A: Two calls per agent, cached per `toolCallId` and `specIndex`, within the 2-call limit; a Settings switch (on by default) amends Q8; unset `tiny` never falls back to another model (FR-217). INFERENCE: 160 characters and the setting name.
- Q: Issue #2240 (after #490, PR #2359): what is the polish? -> A: Tints instead of nested borders, even selected-row padding, one vertical scroll bar per region and no horizontal scroll (FR-218).
- Q: Issue #2202: what does a Session message to a busy target do? -> A: It is steered in with `streamingBehavior: "steer"`; checklist items and held-message drains keep `followUp` (FR-219). INFERENCE: only Session messages steer.

### Session 2026-11-28 (epic #1136 away-mode grill: #431, #525, #1827, #1865, #2111; Decided Skippy, Stuart away)

- Q: Issue #431 (pasted images): when is the image written, and what happens to the blob when its Session is deleted? -> A: Decided (away-mode grill, 2026-11-28): the image is written to the content-addressed blob store when the message is sent, never at paste, because drafts are renderer-only and a paste-time write would orphan files; the blob is kept when a Session is deleted, because blobs are shared by hash across Sessions. The path is appended to the prompt text (decided 2026-11-27). Specced in spec 009 Phase 10 (FR-043 to FR-045, T107 to T113); FR-045 and the delete step were amended in place.
- Q: Issue #525 (typed code snippet preview): which overlay, where is the rewrite applied, and what is detected? -> A: Decided (away-mode grill, 2026-11-28): the spec 050 mirror layer is the only overlay; the typed-backtick rewrite is applied to the draft itself so draft persistence (spec 010) keeps the canonical fenced text; fenced code only, with no language detector. Specced in spec 143 (FR-013 reworded, T017).
- Q: Issue #1827 (`/new <prompt>`): where is it routed and how is it sent? -> A: Decided (away-mode grill, 2026-11-28): `new` with arguments is routed in `ipc/chat.rs` before the reserved-command refusal; bare `/new` keeps today's path; it uses the shared `start_conversation_then_send` helper (`session/agent/start_with_message.rs`); no attachments with `/new <prompt>`. Already specced here as FR-208 to FR-211 and Phase 136 (T780 to T787); checked and consistent, no amendment.
- Q: Issue #1865 (Goal and Prewalk composer modes): what is in scope, how is a Prewalk failure detected, and how is Goal enabled? -> A: Decided (away-mode grill, 2026-11-28): Goal and Prewalk only (Vibe and Loop stay blocked on #2333 until OMP exposes them over RPC); a Prewalk failure is detected by parsing `command_output`, because OMP returns `success: true` for an unknown model; Goal uses the Refract config overlay (`goal.enabled`, `continuationModes: [rpc]`). Specced in spec 142 (FR-009 amended, T026).
- Q: Issue #2111 (the status-line pill reads 0 after a commit): which source feeds the pill, and what about large trees? -> A: Decided (away-mode grill, 2026-11-28): feed the pill from the working-tree `changes_status`, not the branch-vs-base `diff_stat`; keep the 200-file cap for bounded cost and show `200+` when the result is partial; add co-located unit tests (the no-new-tests phase ended with epic #1918). Specced here as FR-220, FR-221, SC-048 and Phase 138 (T807 to T811). The briefing named FR-218 and FR-219, but those numbers were already taken by #2240 and #2202 (Phase 137), so the next free numbers were used.
- Q: Issue #2111 (INFERENCE, not decided): what does the pill count when a path is partially staged, and does the details card change? -> A: INFERENCE: a partially staged path appears in two groups, so the pill counts distinct paths; the Session details card keeps its own read, since #2111 names only the status-line pill. Revisit if the card shows the same defect.
- Q: Issue #360 (one chat line height, Advisor blocks as Markdown): what is the shared value and what does it cover? -> A: Decided (issue #360 body and its `docs/PLAN.md` row, Stuart 2026-11-27): one `--leading-chat` token in `globals.css` (1.625, today's `leading-relaxed`) and its `leading-chat` utility, used by Markdown prose, GFM tables, code blocks, tool-call output text and the Advisor message and guidance. Advisor text renders through the shared `Markdown`; the copy text and the "Ask agent to address this blocker" payload keep the raw text. Specced here as FR-222, FR-223, SC-049 and Phase 139 (T812 to T814). INFERENCE (not decided): table cells grow from `px-2 py-1` to `px-4 py-2` (the nearest spacing-grid values to the 12px/6px first proposed) as the "touch more breathing room" the issue asks for; PR-view (`githubStyle`) cell padding is unchanged. Advisor text loses `whitespace-pre-wrap`, so a single newline in an Advisor note reads as a space, as in agent prose.
- Q: Issue #2320 (Away Mode replies and Refract context lines): how are they styled, and how are they told apart from typed text? -> A: Decided (issue #2320 body and its `docs/PLAN.md` row, Stuart 2026-11-27): an Away reply becomes a notice row with an icon and no bubble, avatar, name or prefix; a mixed message splits into a muted strip above the typed text; one shared prefix list decides, an unknown prefix renders as normal text, and live and reloaded history look the same (FR-225, FR-226, FR-227).
- Q: Issue #2320 (INFERENCE, not decided): which icons, what does the accessible text say, and what happens to a sourced turn? -> A: INFERENCE: Away uses the bell-off icon the Away Mode menu item shows, Checklist hints the list-checks icon and other `[Refract]` lines the info icon; the row's screen-reader label is "Away Mode:" or "Refract:" in place of the severity label; a turn with a `source` is never restyled; only the lines at the very start count; Copy and export keep the original text (FR-225, FR-226).

### Session 2026-11-28 (#2322: Theme file format dialog overflow; Decided Skippy, Stuart away)

- Q: Issue #2322: is the cause the Radix `ScrollArea` viewport's `display: table` wrapper, as the issue guessed? -> A: No. `components/ui/scroll-area.tsx` already overrides that wrapper (`[&>div]:block! [&>div]:min-w-0!`). Reproduced in a scratch Vite page: the dialog is a CSS grid (`grid-rows-[auto_minmax(0,1fr)_auto]`) with no column template, so its one implicit `auto` column grew to the `pre`'s 709 px min-content and the header, viewport and footer measured 721 to 753 px inside a 576 px panel. Fix: `grid-cols-[minmax(0,1fr)]` on the shared `DialogContent` (FR-224), the same defect for every `Dialog`; the Theme file format dialog's own classes do not change.
- Q: Issue #2322 (INFERENCE, not decided): does any other dialog depend on the old column growth? -> A: INFERENCE: no. The panel is `fixed` at a set width, so a wider column only ever drew content outside the background; every consumer either already constrained itself (`min-w-0`, `overflow-x-hidden`) or was overflowing. Specced as FR-224 and SC-050; Phase 140 (T815 to T817).
- Q: Issue #2151: do the rail's two toggles show the state or the action? -> A: Decided Stuart 2026-11-23: the action. The chat toggle shows the close glyph and "Hide chat" while chat shows, the chat glyph and "Show chat" while it is hidden; the Right pane toggle's tooltip becomes "Hide right pane" or "Show right pane". The stale "Pause and Stop" hint goes; a disabled reason stays. Specced as FR-228 and SC-052; Phase 142 (T823 to T825).

### Session 2026-11-29 (#498: Merge dialog default method; Decided Skippy, Stuart away)

- Q: Issue #498 AC5: which method does the Merge dialog preselect, and where does it come from? -> A: Decided (the "Decided (Away Mode, 2026-11-29)" comment on #498): `viewerDefaultMergeMethod` from the existing repository query, preselected when allowed; otherwise today's first-allowed fallback. Specced as FR-239; Phase 152 (T878 to T881). ACs 1 to 4 shipped in PR #583.

### Session 2026-11-27 (epic #1136: `/new <prompt>`, #1827)

- Q: Issue #1827 (Decided Skippy 2026-11-27, delegated by Stuart; #1861 grill 2026-11-17): how does `/new <prompt>` start the new Conversation? -> A: It reuses `start_conversation_then_send` in `src-tauri/src/session/agent/start_with_message.rs` (#1861) rather than calling `start_new_conversation()` and `send()` inline, so a retry never starts a second Conversation. Bare `/new` is unchanged (FR-208, FR-209).
- Q: Issue #1827 (Decided Skippy 2026-11-27): do attachments travel with `/new <prompt>`? -> A: No. The composer refuses them with the existing slash-command attachment message ("Slash commands can't carry attached files. Remove them and try again."); Rust refuses too, so an image is never silently dropped (FR-210).
- Q: Issue #1827 (Decided Skippy 2026-11-27): new spec or amend? -> A: Spec 001 is amended through the converge route; no new spec. Numbers FR-208 to FR-211 and SC-042.
- Q: Issue #1827 (INFERENCE, not decided; open to Stuart's override): what does the developer see if the send fails after the new Conversation exists? -> A: A distinct error says the new Conversation was started but the message was not sent, and the composer restores the prompt as plain text (without `/new `), so pressing Send again sends only the message. This is the only reading of "a retry never starts a second Conversation" that works for a typed command (FR-209).
- Q: Issue #1827 (INFERENCE, not decided): what if the prompt itself begins with `/`? -> A: Not specified here and not tasked; no behaviour is invented.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Start a session and chat with the agent (Priority: P1)

A developer opens Refract, points it at a git repository, and creates a session, either in one click from the repository's default branch or by picking another Base branch from a picker. Refract gives the session its own isolated worktree of that repository. The developer types a request, watches the agent's answer stream in, and can stop a turn that is going the wrong way. Later, they start a fresh conversation in the same session without losing the earlier one, and can reopen it.

**Why this priority**: This is the product. Without a session that holds a live conversation with the agent in its own worktree, nothing else has any value.

**Independent Test**: Add one repository, create one session with the one-click New session button (its Base branch is the repository's default branch), send "list the files in this repo", and see the streamed answer, with each tool call the agent ran shown as a compact row. Send a long request, press stop, and confirm the turn ends and a follow-up message is accepted. Start a new conversation, confirm the earlier one is still reachable as history, and reopen it. Then create a second session through the branch picker and choose a different Base branch.

**Acceptance Scenarios**:

1. **Given** Refract has no sessions, **When** the developer adds a git repository and creates a session with the one-click New session button, **Then** a new worktree exists on disk on a new branch created from the repository's default branch, the session appears in the session list under an automatically generated name and is selected, and the chat pane is ready for a first message.
2. **Given** an open session that is idle, **When** the developer sends a message, **Then** the agent's reply appears progressively as it is produced, along with visible indication of the tools the agent is running, and the session shows as idle again when the turn is finished.
3. **Given** the agent runs one or more tools during a turn, **When** they appear in the chat pane, **Then** each is one compact row, collapsed by default, naming the tool, its target, status, and duration; expanding a row never reveals a boxed arguments/output block (see scenario 16), and a file-edit row's expanded view shows a diff of the change; consecutive calls to the same tool are grouped into one collapsed line that shows the last call's target and a count (for example "+ 2 others") and expands to the individual rows.
4. **Given** the agent produces reasoning before its visible answer, **When** the turn is shown, **Then** the reasoning is a single collapsed line that the developer can expand: "Thinking" with a faint one-line preview while it streams, and "Thought for 5s" (its duration) once done. **Given** the agent produces two or more thoughts back to back with nothing else between them, **When** they are shown, **Then** they collapse into one row reading "Thought process" with the step count and, once every thought's own timing is known, the total elapsed time, expanding to each thought as its own row down a Spine. **Given** a turn has run, **When** it ends, **Then** its activity block ends with a muted line showing the turn's total time (for example "28s" or "1m 14s").
5. **Given** a turn is in progress, **When** the developer presses stop, **Then** the turn ends, the session becomes idle, and a new message can be sent without an "already processing" error.
6. **Given** a turn is in progress, **When** the developer types a message and sends it, **Then** it appears as a removable chip under the running turn instead of being sent immediately; when the turn ends the queued message is sent as the next turn unless the developer removed it first, and a separate "Send now" action on the chip steers the running turn with it instead of waiting.
7. **Given** an open session with a conversation, **When** the developer starts a new conversation, **Then** the same session and worktree are kept, the previous conversation is added to that session's history, and the new one becomes current.
8. **Given** a session's conversation history, **When** the developer opens an earlier conversation, **Then** it becomes the current conversation and the developer can continue it.
9. **Given** the agent's reply contains markdown or code, **When** it is displayed, **Then** it renders as formatted GitHub-flavoured markdown (including tables, task lists, strikethrough, and footnotes), code blocks, and Mermaid diagrams, and never as executable content.
10. **Given** a repository in the session list, **When** the developer uses the branch button next to the New session button, **Then** a picker opens below its field without covering it and lists the repository's branches in two groups, **Branches** (the default branch first and preselected) and **Sessions** (branches Refract created for sessions, each shown with the session's current display name, its branch id as secondary text, and an Archived tag when the session is archived), each group with its own icon, and confirming creates a session on a new branch from the chosen Base branch, selected and opened exactly as in scenario 1; cancelling creates nothing. **Given** a one-click creation is already in progress for that repository, **When** the developer clicks New session again, **Then** no second session is created.
11. **Given** an open session, **When** the message box is shown, **Then** Send and Stop are round, icon-only buttons inside the field with no "Send" or "Stop" text, each with an accessible name and a tooltip on hover and keyboard focus that shows its shortcut as key-cap icons (Send: Enter; Stop: Ctrl+Shift+X), with Stop shown as a solid neutral (never red) fill and Send keeping its own accent fill (gate round 1: a dedicated `--send` token, chromatic in every theme); the field is visibly more transparent than the page surface with text still readable at WCAG AA contrast; and the field's own bottom row shows the Approval mode pill, a Model picker and a Reasoning picker (each a labelled trigger naming the session's current value, using the last known values when the agent is not running, or "Reasoning not reported" for the Reasoning picker once a model is known but no level was reported for a non-Default request), and an Attach button for images (2026-10-15, issue #564). **Given** the session is working or needs-you, **Then** both pickers refuse to open, named "Available once the session is idle." in their accessible name; **Given** the session is stopped (no agent running), **Then** both pickers still show the last-known value but also refuse to open, named with the action needed (for example "Start the agent to change the model."). **Given** a picker's menu is open when its session's status changes to one of the above, **Then** the menu closes itself rather than staying stuck open (gate round 1). (Amended 2026-10-16, issue #927: in Dark and Obsidian the field's fill is fully transparent rather than merely "more transparent than the page surface", with a faint border and a muted focus outline, and the Approval mode/Model/Reasoning/Attach triggers lose their border and fill at rest, showing a hover fill and the same muted focus outline -- Dark (high contrast) keeps this scenario's original wording unchanged: an opaque field, an opaque border, and a full focus ring.)
12. **Given** the message box has focus and the developer is typing a prose word at the end of a line, **When** a suggestion is available, **Then** it appears as dimmed, non-selectable ghost text right after the cursor, and pressing Tab accepts it, inserting exactly the suggested text; typing past a shown suggestion or moving the cursor clears it. **Given** the cursor sits mid-word, is not at the end of its line, or the draft looks like a file path or a slash command, **When** the developer types, **Then** no suggestion is requested or shown. **Given** the suggestion source is unavailable or fails, **When** the developer keeps typing, **Then** the composer stays fully responsive with no ghost text and no visible error.
13. **Given** at least one repository already exists in the session list, **When** the developer clicks the persistent **Add repository** button in the list's footer, **Then** the same add-repository dialog opens with focus trapped inside it, the same validation and error notices apply as on the first-run screen, and on a successful add the new repository appears in the list at once as its own focusable group, with focus restored to the **Add repository** button once the dialog closes.
14. **Given** a repository in the session list owns no Sessions, **When** the developer opens its header menu and chooses **Remove repository…**, **Then** a confirmation dialog names exactly what will happen (the entry in Refract is removed, the folder on disk is left untouched) and, on confirming, the repository's group disappears from the list at once and focus moves to another repository's header or, if none remain, to the first-run readiness screen. **Given** the same repository instead owns one or more Sessions, active or archived, **When** the developer opens the same menu and dialog, **Then** it states how many of each and offers no way to remove the repository, only to close the dialog; the repository stays listed and nothing is removed.
15. **Given** a Session row's own repository, **When** the developer chooses **New session from {branch}** from that row's "..." menu or its matching right-click menu, **Then** a session is created instantly on that repository's default branch with no dialog, selected and opened exactly as the one-click **+** button creates one, and focus moves to its chat pane once ready, provided the developer has not moved focus elsewhere meanwhile. **Given** a create for that repository is already in progress (from the **+** button, this same menu item on another row, or the Base branch dialog), **When** the developer opens the menu again, **Then** the item shows as disabled rather than starting a second create.
16. **Given** the agent runs a `write`, `read`, `bash`, or `edit` tool, **When** the developer expands its row, **Then** no boxed Arguments, Output, or content block appears; a failed call still shows its own error as plain text in the row, a successful `write` shows "Wrote N lines to `<path>`", and a "View full call" link always opens a dialog with Formatted and JSON tabs showing the exact arguments and output. **Given** an `edit` call's diff is taller than about 24rem, **When** the row is expanded, **Then** the diff is capped to that height with its own scroll and an Expand control that shows the whole diff and turns into Collapse; **Given** the diff fits inside that height, **Then** no Expand control is shown.
17. **Given** the agent calls `read` on a `skill://<name>` URL, **When** the call appears in the chat pane, **Then** it renders as its own row reading "Using skill: <name>" with the usual running/done/failed status, never merged into a run of the surrounding `read` calls, and expands exactly like any other `read` row. **Given** a `skill-prompt` custom message arrives for a user-invoked skill, **When** it is shown, **Then** the row reads "Skill invoked: <name>" with its arguments and line count summarised, and the injected skill text stays collapsed behind an explicit expand.
18. **Given** a tool call finishes successfully, **When** its row renders, **Then** the icon and label stay fully neutral with no colour; **Given** a tool call fails, **When** its row renders, **Then** the icon and label show in the error colour and an Error line appears directly under the row -- the call's own error text with control codes stripped (the last non-empty output line for a `bash` call, the first for any other tool) -- visible whether the row is collapsed or expanded, never only inside the expansion. **Given** a multi-call group has one or more failed members, **When** the group is collapsed, **Then** its header shows the most recently failed member's own Error line and an error-coloured "N failed" count in the meta slot; **When** the group is expanded, **Then** the header's own Error line disappears and each failed member shows its own line instead.
19. **Given** an OMP extension raises a `notify` request with level `info`, **When** the notice appears in the chat pane, **Then** it renders with the `Bot` icon and the theme accent text colour in every theme (including high contrast, at 4.5:1 or better against the row), and its screen reader label starts "Extension:". **Given** the same request with level `warning` or `error`, **Then** the row looks as it does for any warning or error. **Given** a lane, pause, startup or command-output notice, **Then** it keeps the muted info look and `InfoIcon`.
20. **Given** the agent calls `refract_ask` with a valid question, **When** the Question card appears, **Then** it is the ordinary Question card with no countdown, it stays until the developer answers or cancels or the turn is aborted, and the agent's tool set in that Session has no native `ask`; **Given** the developer picks options (and, once #1987 lands, adds a note), **When** the card is submitted, **Then** the agent receives the numbered plain-text result of FR-134 and the transcript shows the Asked-user line; **Given** the call breaks an input rule of FR-132, **Then** the agent gets an `invalid_input` error, no card appears, and the next valid call raises one.
21. **Given** a turn whose `task()` calls started several agents, **When** the Subagents card in the chat and the Subagent panel both render, **Then** both show the same Stage titles, agent roles, "N of M done" counts and statuses, because both read the one shared view-model; **Given** the `tiny` role is set and the Stage has just started, **When** its card appears, **Then** it shows the synthesised goal and per-agent roles after the one cached call returns, and re-rendering, reopening the Session or restarting Refract never calls a model again; **Given** the `tiny` role is unset or the call fails, **When** the card renders, **Then** it shows the heuristic Stage title with no role line and no error; **Given** a Session opened from history with no cache entry, **Then** no model call is made. **Given** a running agent has written or edited files, **When** its row is expanded, **Then** a "Files touched" list shows them, and it is a best-effort list, not a complete one (issue #1925, FR-145).
22. **Given** a turn whose `task()` calls produced a mix of settled, running and single-agent Stages, **When** the Subagents card in the chat and the panel render, **Then** every Stage row is the same three-column grid with calm foreground titles and green only on ticks, no agent pill repeats its Stage, no "N done" line appears, a single-agent Stage expands flat, step labels carry no `cd`/`export` boilerplate, and pressing Enter on a focused sub-card opens that agent in the right pane (issue #2318, FR-175 to FR-179).
22. **Given** the developer reopens the Pull requests or Issues view within 60 s of the last fetch with the same filters, **When** it mounts, **Then** the rows show at once and no `gh` call runs; **Given** the data is older, a filter changed, or the developer pressed Refresh, **Then** it fetches. **Given** Refract has started and idled, **When** the developer first opens either view, **Then** the default open list shows without a wait; **Given** a cached list on disk, **When** Refract starts, **Then** its rows show at once, marked stale with a quiet "refreshing" hint, and are replaced when the fresh data arrives (issues #1894 and #1895, FR-180, FR-181).

---

### User Story 2 - Approve tool calls and answer agent questions (Priority: P1)

While working, the agent may ask permission before running tools, depending on the app's current Approval mode, and it always may ask the developer a question. Refract shows each request in the chat pane, the developer decides, and the turn continues.

**Why this priority**: When a request that the current Approval mode requires is not surfaced and answerable, or a question goes unanswered, turns stall and the app is unusable, so this is as critical as chatting.

**Independent Test**: With Approval mode set to Ask, ask the agent to create a file. Confirm an approval request naming the tool and its target appears, approve it, and confirm the file is created. Repeat and deny; confirm the tool does not run and the agent reports the refusal. Ask the agent to ask a multiple-choice question; confirm it can be answered.

**Acceptance Scenarios**:

1. **Given** the current Approval mode requires approval for a tool the agent wants to run, **When** the request arrives, **Then** the chat pane shows what tool and what target it wants, with clear Approve and Deny actions, and the session is marked as needing the developer.
2. **Given** an approval request is showing, **When** the developer approves, **Then** the tool runs and the turn continues; **When** the developer denies, **Then** the tool does not run and the agent is told it was refused.
3. **Given** the agent asks a question with options, **When** the developer picks an option, **Then** that answer is returned to the agent and the turn continues.
4. **Given** the agent asks a question that offers free-text input, **When** the developer types an answer or cancels, **Then** the answer or the cancellation is returned and the turn continues.
5. **Given** a request is waiting in a session the developer is not looking at, **When** they open that session, **Then** the pending request is still there and can be answered.
6. **Given** the developer has answered an agent question, **When** the transcript shows it, **Then** the question is one collapsed line ("Asked user:" followed by the question cut off with an ellipsis) that expands to the full question, and below it, indented, an "Answer:" line shows the answer with the user's name (the git `user.name` of the session's repository, or the Windows user name when git has none); a cancelled question shows "Cancelled" instead of an answer, and the same lines appear when the conversation is reopened later.
7. **Given** the agent asks a multi-line question with a heading-worthy first line, a list, and inline code, **When** the question card renders, **Then** the first line shows as a short heading of medium weight, the rest renders as sanitised markdown body text at normal weight below it, the options stack vertically underneath, and a question long enough to overflow scrolls inside its own maximum-height region rather than pushing the options or Cancel off screen.
8. **Given** the agent asks two or more questions in one call and the structured dialog is available on the connected OMP, **When** the question card renders, **Then** it shows one tab per question, a single-choice question as full-width radio rows and a multiple-choice question as full-width tick-box rows, an always-visible "Other" free-text row on every question, and a footer reading "Next" until every question is complete and "Submit" once it is; choosing an option alone sends nothing until Submit is pressed.
9. **Given** the structured dialog is unavailable on the connected OMP, **When** the agent asks more than one question in a call, **Then** each question still arrives and is answered one at a time as today, and the developer sees one explanatory notice per OMP process launch, not one per card, saying questions on this build arrive separately.
10. **Given** a Question card shows single-choice or multiple-choice rows, **When** the developer hovers an unselected row, selects a row, or the selected row is the recommended one, **Then** the hovered row shows a neutral fill, the selected row shows a `--primary`-tinted fill with a 2px `--primary` left edge (a different fill from the hovered row), a selected recommended row keeps its success tint with the same left edge, and a keyboard-focused selected row still shows its focus ring; under forced colours a selected row shows a `Highlight` border.
11. **Given** a Question card whose options carry per-option recommendations, **When** the question is single-choice with one recommended option that has a reason, **Then** that row shows its reason inline after "Recommended" and is preselected and focused as before; **When** the question is multiple-choice with two recommended options, **Then** each of those rows shows the success tint, the "Recommended" label and its own reason, none is ticked on load, and "Use Recommended" ticks both (keeping any other tick) and submits. **Given** the agent sends a `reason` on an option that is not recommended, **Then** the tool call fails with an `invalid_input` error naming the question and the option and no card shows.
12. **Given** a single-choice Question card with focus on an unpicked option row, **When** the developer presses `N`, **Then** that option is selected, a note editor opens under it with focus inside, typing and pressing Enter saves it as `Note: {text}` in the row, and the card is not submitted; **When** they press `N` with focus in the "Other" text box, **Then** an `n` is typed and no editor opens. **Given** a saved note, **When** they use its Edit or remove control, **Then** the note is changed or removed; **When** they press Escape in the editor, **Then** nothing is saved and focus returns to the row. **Given** a noted option, **When** the developer picks another option and then picks the first again, **Then** its note is hidden while unpicked and shown again when re-picked. **Given** a multiple-choice question with notes on two ticked options and one unticked option, **When** the card is submitted, **Then** the agent's result carries ` Note on A: ...` and ` Note on C: ...` for the two ticked options only. **Given** a note longer than 1000 characters is typed, **Then** the field stops at 1000 characters and a counter is shown near the cap.
13. **Given** OMP v19 sends a `form` request with a text field, a single `select`, a multiple `select`, a `number` and an `email` field, **When** the developer fills the fields and presses submit, **Then** the HTML-form Ask card shows all of them with the usual keys and deadline text, submit is disabled while a required, out-of-range or malformed field is invalid, and one `extension_ui_response` `{id, data}` is sent keyed by control name with a number for the `number` field and an array for the multiple `select`. **When** the developer presses Cancel or Esc, stops the agent or the deadline passes, **Then** `{id, cancelled: true}` is sent and the card closes. **Given** a `form` Refract cannot parse, **Then** it is answered cancelled with the #2144 notice and no card shows. **Given** OMP 18.x, **Then** the per-field route-b answering is unchanged.
14. **Given** a refused send left an error in the form card's footer, **When** the developer edits any field, **Then** the error clears at once and nothing else changes. **Given** a form Refract cannot show whose cancel was refused, **Then** the polite warning notice keeps its role and a separate inline error with Retry appears beside it, and the Question card and the form card share one footer component.
15. **Given** an agent offers a `refract_ask` option labelled `Say "hi"` or carrying a bidirectional control, **When** the call arrives, **Then** it fails as `invalid_input` telling the agent to rephrase and no card appears; **Given** the developer answers or cancels a question that has already closed, **When** the host reports it gone, **Then** an info toast announced assertively appears, and a cancel reads "nothing to cancel" rather than "your answer wasn't sent".

---

### User Story 3 - Control how much the agent can do without asking (Priority: P2)

Approval mode is one app-wide setting: Ask (prompts for file changes and commands), Edit freely (prompts only for commands), or Auto (never prompts); reads are never prompted. The developer sizes it to the task, and changing it never disrupts a turn already underway.

**Why this priority**: Every session's friction depends on this one setting, and a change mid-turn must be safe, so it belongs right after the approval flow it governs.

**Independent Test**: Set Approval mode to Edit freely, ask the agent to edit a file, and confirm it happens with no prompt; ask it to run a shell command and confirm a prompt still appears. Set Approval mode to Auto and confirm neither prompts. While a turn is in progress, switch Approval mode and confirm the running turn finishes untouched before the session reflects the new mode.

**Acceptance Scenarios**:

1. **Given** Approval mode is Ask, **When** the agent wants to change a file or run a command, **Then** each is shown for approval before it runs.
2. **Given** Approval mode is Edit freely, **When** the agent wants to change a file, **Then** it proceeds without a prompt; **When** it wants to run a command, **Then** a prompt still appears.
3. **Given** Approval mode is Auto, **When** the agent wants to run any tool, **Then** it proceeds without a prompt.
4. **Given** a session is mid-turn, **When** the developer changes the app's Approval mode, **Then** the session shows the new mode as pending, the running turn and any pending approval or question finish undisturbed, and only once the session is idle does Refract restart its agent behind the scenes, reattach the same conversation, and start using the new mode.
5. **Given** every session is idle, **When** the developer changes Approval mode, **Then** it applies to each session's very next tool call with no pending state to wait for.

---

### User Story 4 - Come back after restarting the app (Priority: P2)

The developer quits Refract, or it crashes, and reopens it later. Their repositories and sessions are still listed. Opening a session restores its conversations and the developer carries on where they stopped.

**Why this priority**: Worktree sessions are long-lived. A harness that forgets every conversation on restart is a toy, but it is useful before this exists, so it ranks just behind the core loop.

**Independent Test**: Have a two-message conversation in a session, force-quit Refract, reopen it, open the session, and confirm both messages are shown. Send a follow-up that depends on the earlier conversation and confirm the agent answers using it.

**Acceptance Scenarios**:

1. **Given** sessions existed when Refract closed, **When** Refract starts, **Then** every repository and non-archived session is listed, and no agent is running for any of them yet.
2. **Given** a session listed from a previous run, **When** the developer opens it, **Then** its conversations are shown, the one that was current resumes, and a follow-up message continues that same conversation. (Amended 2026-10-23, issue #1205, FR-103: opening it shows the current conversation's history with no agent running; the conversation resumes when the developer sends a follow-up or selects **Start agent**.)
3. **Given** a session's current conversation cannot be found or is empty, **When** the developer opens it, **Then** Refract says so plainly instead of silently showing an empty new conversation.
4. **Given** Refract is closed normally, **When** the developer looks at running processes, **Then** no agent process from Refract remains running; **Given** Refract was force-killed, **When** it is next started, **Then** any agent process left over from the killed run is stopped before new sessions start.
5. **Given** a stopped session (issue #1205), **When** the developer shows it by any passive path (a Session-row click, Ctrl+click into a Split, a notification click, or saved panes restored at Refract start), **Then** its current conversation's history is shown from the saved session file, no agent process starts, no "Starting agent" notice shows, and an "Agent stopped" bar with a **Start agent** button sits above the composer (unless the developer has turned the bar off).
6. **Given** a stopped session shown history-only, **When** the developer types a message and sends it, **Then** the agent starts, the message is sent once the agent is ready, and nothing typed is lost.

---

### User Story 5 - Work in several sessions at once (Priority: P2)

The developer runs a long task in one session, switches to another to start a second task, and returns to the first without losing anything. The session list shows at a glance which sessions are working, idle, need them, or are stopped, and marks any that finished while they were elsewhere.

**Why this priority**: One-worktree-per-session exists so that parallel work is safe. It is the reason for the list, but the app is usable one session at a time, so it follows the core loop.

**Independent Test**: Start a long-running request in session A, switch to session B and send a different request, then switch back to A. Confirm each conversation is intact, neither received the other's messages, and the list showed both as working while they ran. While viewing B, let A finish; confirm A shows the Unread response status until opened, and, with Refract unfocused, confirm a Windows notification appeared for it.

**Acceptance Scenarios**:

1. **Given** two sessions, **When** both have turns in progress, **Then** each keeps streaming in the background and the list shows both as working.
2. **Given** a background session needs an approval or an answer, **When** it does, **Then** the list marks that session as needing the developer.
3. **Given** the developer switches between sessions, **When** they return to a session, **Then** its in-progress text and pending requests are as they left them, and the transcript is scrolled to the end unless the developer had scrolled away from the end before leaving, in which case it returns to that exact position (Clarification, issue #485).
4. **Given** a session finishes while the developer is viewing a different session, **When** they return to the list, **Then** that session shows the Unread response status in place of Idle, which clears once they open it.
5. **Given** Refract is not the focused window, **When** a session starts needing the developer or finishes, **Then** a Windows notification appears; clicking it opens that session. **Given** any other change happens in a session, **Then** no notification fires.
6. **Given** a session in the list, **When** the developer hovers over it or focuses it with the keyboard, **Then**, after a short delay, a details card shows its status, the time since its last activity, its repository, its branch, the folder where its worktree lives, the model name with a muted "via {provider}" line and the reasoning effort (the last known values when its agent is not running), and the files changed with additions and deletions, with Copy path and Open in file explorer buttons; the card stays readable, can be hovered, and can be dismissed with Esc without moving the pointer. **Given** the same session, **When** the developer opens its row menu, **Then** the same two actions are available there, so they work from the keyboard. **Given** a session whose current role is established, **When** the composer renders its bottom row, **Then** a role chip (text plus icon, no colour) sits immediately before the Model picker, reading the role's name, **Custom** while a model was hand-picked for this session, or **Fallback** with an explanatory tooltip once OMP reports it switched models after repeated failures; **Given** the role cannot be established, **Then** no chip is shown at all (issue #741).
7. **Given** the session list, **When** the developer uses the Collapse all / Expand all toolbar above the list, **Then** every Repository group and the Archived group (while shown) collapse or expand together, the choice persists across an app restart, and a collapsed group whose non-archived Sessions include one needing the developer, or one that terminated unexpectedly, or one with an Unread response, shows a single marker naming the most urgent of those three states in that order (issue #735).
8. **Given** the session list's search field, **When** the developer types a query matching a Session's name, branch, or Project name, **Then** only Project groups and Archived rows with a match remain visible, every matching group shows open regardless of its own saved collapsed state, and the result count is announced; **When** they clear the field (the in-field button or Esc), **Then** every group returns to exactly its own saved collapsed or expanded state (issue #559).
9. **Given** a Session that is working or needs the developer, open or in the background, **When** the developer looks at the session list, **Then** the row's second line is its Activity line (for example "Waiting for 2 subagents", "Task 3 of 7 · Port the reader", "Needs your input: Which branch…") in place of the branch, truncated to one line, with the full text in the details card and the row's accessible description; **When** the Session goes idle or stops, **Then** the branch returns (issue #526).
---

### User Story 6 - Archive or delete a session (Priority: P2)

A developer is done with a session for now, or permanently. Archiving gets it out of the main list while keeping the worktree and conversations, and is the default, reversible way to finish. Deleting removes the worktree and conversations for good, and only after a confirmation that names what will be lost.

**Why this priority**: Sessions accumulate as work does; ending them safely is as core to the workspace as creating them.

**Independent Test**: Archive a session and confirm it disappears from the main list but is visible and reopenable from an archived view, with its worktree and conversations intact. Delete a different session that has uncommitted changes and confirm the confirmation names those changes before the session, its worktree, and its conversations disappear.

**Acceptance Scenarios**:

1. **Given** an open session, **When** the developer archives it, **Then** it is hidden from the main session list, its worktree and conversations remain intact, and it can be found and restored from an archived view.
2. **Given** an archived session, **When** the developer restores it, **Then** it reappears in the main list exactly as it was.
3. **Given** a session with uncommitted changes or unpushed commits, **When** the developer starts to delete it, **Then** the confirmation names those specific things before anything is removed.
4. **Given** the developer confirms a delete, **When** it completes, **Then** the session's worktree and conversations are permanently removed and the session no longer appears anywhere.
5. **Given** the Delete confirmation dialog opens for a session whose worktree contains generated folders such as `node_modules`, **When** the background filesystem walk finishes, **Then** the dialog shows those folders by name with their file counts and any other leftover files by path, capped with "and N more", having shown "Checking files…" while the walk ran, with Delete enabled throughout.
6. **Given** a program has a file open inside the session's worktree, **When** the developer confirms delete, **Then** Refract's preflight refuses before stopping the agent, naming the holding program when Restart Manager finds one or else showing the generic "A program has this folder open, for example a terminal or File Explorer window. Close it, then Retry." message, nothing is removed, the session keeps running, and Retry is the same Delete action once the holder closes the file or folder.
7. **Given** a delete pass removed some files and a later bounded retry finds the worktree folder already gone, **Then** the delete counts as a success; **Given** a retry cannot check the folder (an lstat error other than "not found"), **Then** the refusal says Refract could not check it and, after a partial pass, that some files may already have been deleted, never "did not delete anything"; "resolves outside Refract's worktree folder (likely through a link)" appears only for a folder that really is a link or outside the root (issue #1158).
8. **Given** a Delete attempt was refused or only partly done, **When** the dialog re-checks, **Then** the status line shows a spinner and "Rechecking…", the confirm button keeps reading "Retry" while the retry runs, the uncommitted-file count leaves out files already deleted, and every path in the message is a normalized Windows path (issue #1159).

---

### User Story 7 - Use the agent's commands and recover from failures (Priority: P3)

The developer types a slash command and finds the ones the agent offers. If a session's agent stops unexpectedly, Refract says so and lets them recover.

**Why this priority**: It rounds off the workspace but is not needed for the first useful build.

**Independent Test**: Type `/` in the message box and confirm the agent's commands are listed and one runs. Kill a session's agent from outside Refract and confirm the session shows a stopped state with a recover action that restores the conversation.

**Acceptance Scenarios**:

1. **Given** an open session, **When** the developer types `/`, **Then** the commands the agent currently offers that Refract can run are listed, and choosing one runs it and shows its result; a command that cannot work in Refract is not listed.
2. **Given** the developer types a slash command the agent does not offer, **When** they send it, **Then** Refract warns that the command is unknown and does not send it as ordinary chat text.
3. **Given** a session's agent stops unexpectedly, **When** it happens, **Then** the session shows a stopped state with the reason if known, and a recover action reattaches the saved conversation.
4. **Given** a session whose conversation cannot be reattached (for example a missing or mismatched conversation file), **When** it is shown as stopped, **Then** Refract offers both a Retry action and a Start new conversation action, so the session is never left with no way forward.

---

### Edge Cases

- The chosen folder is not a git repository, has no commits, or the chosen Base branch (including the default branch used by one-click creation) no longer exists: Refract refuses to create a session and says why.
- A session with a hand-picked model (pinned) is reopened after a full app restart: the chip still reads **Custom**, not the role OMP's own Session file happens to record for the pin (`role: "default"`) -- the pin is persisted in the Session registry, not only held in memory for the process's life (issue #741).
- OMP marks a `model_change` entry `resolvedModelIsFallback: true` for a Session the developer had already pinned to a hand-picked model: the chip reads **Fallback**, not Custom -- OMP's own automatic recovery after repeated failures is never the user's saved choice (issue #741).
- The worktree cannot be created (name clash, disk full, path too long on Windows): no half-created session is left in the list, and the reason is shown.
- The agent's answer is very long or contains extremely large tool output: the chat stays responsive and scrolls smoothly.
- A question is a single short line: it renders as one line of normal weight, with no separate heading.
- A question's text contains raw HTML (for example a `<script>` tag or an `<img onerror=...>`): it is sanitised away like any other markdown surface, never rendered as live markup, exactly as FR-021/FR-042 already require for the rest of the chat.
- A question's text contains a markdown hard break (two trailing spaces or a trailing backslash at a line end): the renderer's `<br>` plus the paragraph's own preserved newline (`[&_p]:whitespace-pre-line`) together show one extra blank line under it; accepted as a documented edge case.
- A Mermaid diagram that is invalid, very large, or slow to render: the reply keeps its source as a code block with a one-line reason, and the rest of the reply still renders.
- A session's worktree folder was deleted or moved outside Refract: it shows as stopped with the missing path as the reason, offers to recreate the worktree from its branch (only if that branch still exists), archive, or delete, and keeps its conversations readable; it is not silently dropped.
- A session's details card opens while its worktree is missing or git is slow: the path still shows (muted, marked missing), Open in file explorer reports that the folder is missing, files changed shows "Not available", and the card never blocks the list.
- A queued follow-up chip is removed before the running turn ends: nothing is sent for it.
- The Model or Reasoning picker is activated while its Session is working or needs-you: the menu does not open, and the trigger's accessible name states that it is available once the session is idle, rather than opening the menu and letting the underlying `set_model`/`set_thinking_level` call fail silently (2026-10-15, issue #564).
- The Model or Reasoning picker is activated on a stopped Session (no agent running at all): the menu does not open either, showing the last-known value and naming the action needed (for example "Start the agent...") rather than the not-idle wording, since nothing would be refused mid-turn here -- there is no turn (2026-10-15 grill, issue #564, decision 3).
- A Model or Reasoning picker's menu is open when its Session's status changes to working, needs-you, or stopped: the menu closes itself immediately rather than staying stuck open with no way to close it (Escape, an outside click, and selecting an item all work) (gate round 1, 2026-10-15, issue #564).
- `model.setThinkingLevel`'s requested level resolves successfully but OMP's own state does not report a level back: requesting Default (`inherit`) still shows "Default" and survives every later settle and a full app restart (gate round 2 fix); any OTHER requested level shows "Reasoning not reported" (same as a Session where nothing was ever explicitly requested) -- neither ever shows as an error, since the underlying switch itself succeeded (gate round 1, amended by Stuart; "Reasoning not reported" wording from gate round 2).
- A right- or middle-click on a Model picker option (a role or a catalog entry): nothing is applied; selection applies only on a completed primary-button click (press AND release on the same option), never on press alone (gate round 2 fix, WCAG 2.5.2).
- Tab is pressed while focus is in the Model picker's filter field: the popover closes and focus returns to the trigger, rather than leaving the popover open and carrying focus to whatever follows it in the DOM (gate round 2 fix).
- Renaming a session while it is working: the display name changes immediately without affecting the running turn, its branch, or its folder.
- A Session is needs-you but the renderer holds no pending request for it (for example after a renderer reload): its Activity line reads "Waiting for your answer" rather than an empty or stale question (issue #526).
- A Session's activity changes many times a second (a burst of tool calls across several background Sessions): each row changes at most about once a second and holds each text at least 600 ms, and no `session:list-changed` refetch is triggered (issue #526).
- An agent's intent, todo text or question contains control characters, bidi marks or a very long line: the Activity line shows sanitised plain text capped at 160 characters, never live markup, and the text is never written to a log (issue #526, spec 004 FR-038).
- An approval or question is pending and the developer closes Refract: on the next start the request is gone, and the session shows as needing a new turn rather than pretending to still wait.
- The app's Approval mode is changed while every session is idle: it applies to each session's very next tool call, with no pending state or restart to wait for.
- Deleting a session that has neither uncommitted changes nor unpushed commits: confirmation is still required, but without those specific warnings.
- A holder of the session's worktree cannot be detected (not named by Restart Manager, and the rename probe succeeds): Delete proceeds; if an unseen holder still blocks part of the removal partway through, it stops there and Retry finishes it once the holder closes.
- Deleting a session whose worktree is still full of generated files (for example a `node_modules` tree with paths over 260 characters): Refract's own long-path-safe walker removes it, clearing read-only attributes and removing a junction or symlink as a link without ever descending into or deleting its target.
- Two Refract windows or instances point at the same repository: the second one warns rather than corrupting session state.
- The agent is not installed or not signed in: Refract shows an actionable setup message rather than an empty or endlessly loading chat.
- The machine runs low on free memory while several sessions are live: Refract warns the user, says how many agents it is running, and lets them stop agents; it does not stop any on its own.
- Removing a repository while it still owns a Session, running or archived: refused, with the count of active and archived Sessions shown, and the repository stays exactly as it was.
- Removing a repository whose folder is already missing or moved outside Refract: once it owns no Sessions, removal still succeeds -- it only ever touches Refract's own records, never the folder -- but re-adding the same path afterward is refused or succeeds exactly as it would for any other path, depending on whether a git repository is found there.
- Removing the last repository in the list: the session list is empty immediately afterward, and the app shows the first-run readiness screen again rather than an empty workspace.
- A reattach's live `messageCount` comes back below the session's last known count after a healthy Stop or Recover: Refract does not treat this as a failure; it re-baselines the saved count to the observed value and shows a one-time notice, and the session continues normally.
- Removing a repository and then re-adding the same path: treated as a brand-new repository (a fresh id, its default branch re-read from git); nothing from the removed repository's Sessions returns, since those Sessions were already gone before removal was allowed.
- Restoring a detached scroll position (issue #485) restores the raw pixel offset, not a specific row: a live check (quality-gate cycle 2, finding 5) confirmed that for this app's append-only transcript (later turns are only ever added after the recorded position, never inserted above it), the same row does land back at the top across a detach/restore cycle in practice. The underlying limitation is still real and undocumented until now -- the same numeric offset is only guaranteed to mean the same row while every row above the recorded one keeps the exact rendered height it had when the offset was recorded; a `content-visibility:auto` placeholder settling to a measurably different height between the two visits (or, in a future feature, anything that could resize or remove an earlier row) would restore to the wrong row while still reporting the "same" scrollTop. `MessageScroller` already tracks a per-row anchor id and exposes `scrollToMessage`, so anchoring the restore on the first visible row's id instead of its pixel offset is possible later; it was not done in this pass because it would mean redesigning the settle loop (`Transcript.tsx`) that already has to fight the library's own autoscroll and Chromium's scroll anchoring, which was out of scope for a gate-fix pass.
- An expanded tool call's result is long or multi-line (over 200 characters, or more than one line): the row shows nothing extra beyond the "View full call" link -- no partial or truncated line that could be read as the whole result.
- A Session row's **New session from {branch}** menu item is chosen for a repository that already has a create in flight (from the header **+**, another row's same item, or the Base branch dialog): refused by the shared per-repository guard rather than starting a second worktree. On the Manage sessions screen, a row whose repository is not (yet) present in the loaded repositories list omits the item instead of showing it disabled.
- A `read` call's `path` does not start with `skill://`, or a `skill-prompt` custom message's `details` is missing, is not an object, or carries no usable `name`: neither gets the skill-aware treatment -- the `read` renders as an ordinary row and the custom message falls back to the existing generic notice, never a row that claims a name it does not have.
- An `ask` extension_ui_request frame Refract cannot parse (no questions, or a question with no id) is answered as cancelled automatically, and the developer sees a notice that the agent's question could not be shown, rather than a card with nothing in it.
- OMP sends a `cancel` for a still-open structured-dialog question (for example once its own timeout fires): the card closes without the usual "Request withdrawn" notice, since what actually happened is the agent's own recorded answer, not a withdrawal; the answered-question summary (FR-045) is built from that recorded result.
- OMP sends a `form` request whose HTML Refract still cannot parse after FR-141's control support (an unsupported control, or markup with no controls): it is answered `{cancelled: true}` at once with the #2144 notice naming the method, and no card shows. A `form` answered with a field value OMP would reject is prevented, not sent: the card's submit stays disabled while a field is invalid.
- A `bash` call fails with genuinely no stdout or stderr (for example `exit 9`): OMP's own wrapper still returns a placeholder `(no output)` line before its `Wall time:`/`Command exited with code N` footer; the Error line treats `(no output)` as wrapper chrome too and instead shows the exit code OMP itself reported ("Exited with code 9"), never the placeholder (amended issue #570, Clarifications 2026-10-16, gate round 1: the first cut kept the placeholder and dropped the exit code, the opposite of useful). "Failed." is reserved for when there is no output AND no exit/timeout information at all.
- A tool call's error text contains ANSI colour/cursor control sequences (a terminal capture, not OMP's own bash wrapper): they are stripped before deriving the Error line, so a stray escape code never leaks into the plain-text row.
- A multi-call group is still running with one member already failed: the group's own header stays the running (spinner) icon and a neutral label -- it does not turn red until the group settles -- but the error-coloured "N failed" count in the meta slot shows at once, so a mid-run failure is never hidden until the whole group finishes.
- A session-list search query matches zero Sessions: the toolbar and its own scroll area stay mounted, and a compact empty state ("No sessions match", a Clear filter action) replaces the groups rather than leaving a blank scroll area. A Project group that still exists but currently owns no Sessions is never shown as a false match merely because its own Project name happens to match the query.
- A Session is created while a search query is active and its generated name does not match: FR-069/decision 20's own "open the group" step produces no visible row at all (search narrows what is listed; it never reveals a row the list would not otherwise show, FR-071), so this is announced ("Created session {name}, hidden by the session filter") instead of leaving the user with no feedback that anything happened (amended issue #559, gate round 1, ui-architect-v3 finding 9, 2026-10-16: an amendment to decision 20's "auto-open" rule for exactly the case a query hides the newly-opened row).
- A Session is renamed while a search query is active and the new name (together with its branch and Project name) no longer matches: the row unmounts on the next render once the rename lands; if focus was on that row, it moves to the search field rather than `<body>` (issue #559 gate round 2, the `useLayoutEffect`-cleanup-plus-one-`requestAnimationFrame` pattern issue #900 established for a parent-level removal taking focus with it). The same applies when a Project itself is renamed out of a Project-name query: the whole group unmounts, and a focused header rename input gets the identical redirect (issue #559 gate round 3, `useFocusSearchOnStrandedUnmount`, shared by both).
- An advisory card is collapsed, whatever its severity: no left accent bar is drawn (the bar belongs to the expanded body, FR-051, issue #1876), so it never crosses the header line; expanding it shows the bar beside the body only.
- A theme whose accent text fails 4.5:1 on a transcript row's hover fill: the agent-to-agent label and glyph use a lightened step of the accent for that theme only (FR-101, issue #1877); every other theme uses `--accent-text` unchanged, and the contrast check covers both the background and the hover fill.
- An extension `notify` notice repeats as a warning: the repeated-warning collapse (`xN`) keeps the one row's source, so the collapsed row never loses or gains the extension style (issue #2114).
- A `refract_ask` call carries two recommended options on a single-choice question, a `reason` of 201 characters or with a line break, a duplicate question id, or no options: the call fails at once with an `invalid_input` tool error naming the question and the rule, no card appears, and the Session does not enter "needs you" (FR-132).
- The developer cancels a `refract_ask` card: the call returns the plain cancelled result and the turn continues; it is not an error and not a timeout (FR-134).
- The turn is aborted (Stop, a Session stop) while a `refract_ask` card is pending: the host call is cancelled by OMP (`host_tool_cancel`), the card is removed without an answer, no result is sent, and the Session is not left needing the developer (FR-134).
- The app quits, or the agent process dies, while a `refract_ask` card is pending: nothing is persisted, the card is gone on the next launch, and a resumed Session never offers a card for a host call no live process is waiting on (FR-135); how the unanswered call reads in saved history, and whether OMP re-issues it on resume, are checked live (T476).
- A Session with a pending `refract_ask` card has Away Mode turned on or off: Away Mode answers it as it answers a pending native ask, except that a multiple-choice question with several recommended options gets every recommended option (FR-133, FR-137).
- The developer submits an answer whose note is over 1000 characters, names an option that was not picked, or names an option that does not exist: `validate_ask_answers` rejects it, the card stays open with the error, and the call keeps waiting (FR-133).
- OMP refuses `set_host_tools` for a launch (already a logged, non-fatal case for every Refract tool): that Session runs with neither `refract_ask` nor native `ask`, since the overlay is written before the launch and cannot know; the developer still chats and the agent simply has no question tool for that process's life, and the next launch registers again (FR-131).
- `/new <prompt>` is sent with a pending image or file: the composer refuses it with the existing slash-command attachment message and keeps the draft and attachments; no Conversation is started (FR-210).
- `/new <prompt>` is sent on a Stopped Session: the Session launches on the new Conversation and the prompt is its first message, with no running agent needed (FR-208).
- `/new <prompt>` starts the Conversation but the send fails: the old Conversation is already replaced, so the composer keeps the prompt without `/new ` and shows that the new Conversation exists (FR-209).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST be able to add a local git repository to Refract at any time -- from the first-run readiness screen before any repository exists, and from then on from a persistent **Add repository** control in the session list's footer, both reusing the same validation and error notices -- and remove it from Refract without deleting the repository, subject to FR-059's gating on Sessions it still owns. The footer control MUST be keyboard reachable with the accessible name "Add repository"; its dialog MUST trap focus while open and restore it to the control on close; a successfully added repository MUST appear in the session list at once as its own focusable group.
- **FR-002**: Users MUST be able to create a session for a repository in one click from the repository's default branch, or by choosing another Base branch in a picker opened by a separate button, with the repository's default branch preselected there; the session's worktree MUST get a new branch created from that Base branch, and uncommitted edits in the developer's main checkout MUST NOT carry over into it. The picker MUST open below its field without covering it and MUST group branches as Branches and Sessions with distinct icons; a session's entry MUST show its current display name (so a rename is reflected), its branch id as secondary text, and an Archived tag when the session is archived. The new session MUST be selected and opened. Both buttons MUST have accessible names and tooltips, a failure MUST show its reason and leave no half-created session, and a second click while a one-click creation is in progress MUST NOT create a second session.
- **FR-003**: Each new session MUST be given an automatically generated, readable adjective-noun display name; that name is the session's initial display name and also names its worktree's branch and folder, but from creation on the display name and the branch and folder name are independent values: the display name is never derived from or kept in step with the branch or folder.
- **FR-004**: Users MUST be able to rename a session's display name at any time; renaming MUST NOT change its branch or its worktree's folder, which keep their original generated names for the life of the session. A rename MUST show immediately everywhere the session is shown (the session list, chat header, branch picker, details card, delete confirmation, notifications, and low-memory warning), all of which read the one display name.
- **FR-005**: The session list MUST show, per repository, every non-archived session with its display name and a status of working, needs you, stopped, Unread response (idle with an unseen reply), or idle, drawn by the one shared status icon and its word, with no separate unread marker.
- **FR-006**: Refract MUST mark a session's status as Unread response when it finishes work while the developer is viewing a different session or a different app window, and MUST clear it, returning the session to Idle, the next time the developer opens the session.
- **FR-007**: Users MUST be able to send a message in a session and see the agent's reply appear progressively, including which tools the agent is running.
- **FR-008**: Each tool call, except the hidden tools of FR-052, MUST render as one compact row, collapsed by default, naming the tool, its target, status, and duration; expanding a row MUST NOT reveal a boxed Arguments/Output/content block (superseded by FR-061, 2026-10-11: expanding instead shows a file-edit tool call's diff, a failed call's own error text, a successful write's one-line summary, or a short successful result, plus the "View full call" link FR-061 describes). Consecutive calls to the same tool MUST be grouped into one collapsed line that shows the last call's target and a count of the others (for example "echo 'hello world...' + 2 others") (superseded by #632 below); the group's status MUST be running while any call runs and failed when any call failed, and expanding it MUST show each call as its own expandable row. A different tool, a thinking line, or a question between two calls ends a group, and a call that is waiting for approval (FR-016) is never folded into a group: it stays its own visible row until it is decided. A collapsed group that contains a failed call MUST say so in text (for example "+ 2 others, 1 failed"), never by colour alone (superseded by #632 below). Subagents started by the agent's task tool follow FR-067/FR-068 instead of this grouping rule (amended issue #563, Clarifications 2026-10-15: subagent rows are grouped into Stages, superseding this requirement's earlier "never grouped with other subagents"). Expanding a multi-call group MUST show its calls as an ordered list of rows down a neutral Spine (amended issue #565, Clarifications 2026-10-15: one 1px `border-divider` left rule hanging from the group header's own status icon, decorative, with no border on any row itself at any nesting depth); a group of exactly one call MUST show that call's own body directly, with no Spine. (amended issue #570, Clarifications 2026-10-16): a row's own LABEL MUST stay neutral for `running`, `done`, `interrupted`, and `exited` (the running icon alone keeps its own pre-existing working colour, unchanged by this amendment; `done`, `interrupted`, and `exited` stay fully neutral in both icon and label); only a failed (`error`) call's icon and label MUST render in the error colour, and FR-061's own Error line MUST show under that row whether collapsed or expanded. A multi-call group's own header follows the same neutral/error rule keyed to the group's SETTLED status (running still wins over a failed member per this requirement's own worst-state order above), while its "N failed"/"N interrupted" counts (moved from the summary text into the never-shrinking meta slot) show the error colour on "N failed" the instant any member fails, even mid-run; when both counts show they MUST be joined by a visible separator plus an sr-only comma, never bare adjacent text (amended issue #570, Clarifications 2026-10-16, gate round 1). The group's own Error line (FR-061) names the LATEST FAILED member, not necessarily the last call the summary names; when the failing member is not that last call, the line MUST be prefixed with the failing call's own target in muted text (capped short, so a long target never pushes the error text itself out of the two-line clamp) so it is never read as belonging to a call that actually succeeded (amended issue #570, Clarifications 2026-10-16, gate round 1). (amended issue #632, Clarifications 2026-10-17, supersedes this requirement's own "shows the last call's target and a count of the others" wording above): a multi-call group's own header MUST instead read the tool name and the run's own count, with no call's command shown in the header at all (for example "bash ×2"); the group's own total time (the sum of every member's own duration) MUST join the "N failed"/"N interrupted" counts in the meta slot, with the same visible-separator-plus-sr-only-comma grammar gate round 1 established for those two. A call's own row, solo or nested inside a group, MUST show a command-style form for `bash` (a leading `$` plus the first line of the command) and `grep` (`grep "<pattern>"`, plus the search path when the call's own arguments carry one as a plain string); every other tool (`glob`, `find`, `read`, `write`, `edit`) keeps showing its own target untouched. An `edit` call's own row MUST additionally show its own "+N −M" added/removed line stat (the same stat FR-061's dialog already computes from the call's own old/new text) alongside its duration; `write` gets no such stat (no prior content is cached to diff it against).
- **FR-009**: The agent's reasoning MUST be a single collapsed line that the developer can expand; it MUST NOT be shown inline with the visible answer. While the reasoning streams, the line MUST read "Thinking" with a faint one-line preview of its latest text; once done it MUST read "Thought for" and the duration (for example "Thought for 5s"). When a reopened conversation carries no timing for a thought, the line MUST read just "Thought" instead of showing a made-up duration. (amended issue #557, Clarifications 2026-10-16): a run of two or more consecutive thinking items with nothing else between them MUST collapse into one row reading "Thought process" with the step count (for example "3 steps"), additionally showing the total elapsed time as the union of the members' own timed intervals -- never a plain sum, which can overstate the total past the turn total FR-046 shows below it -- whenever every member carries both timing bounds; the shown total MUST be floored at 1 second, the same floor every member's own duration already uses, so the header never reads a total shorter than any one of its own members (gate round 1 fix, 2026-10-16: several thoughts inside one message can genuinely total under 500ms, since Rust stamps each bound from wall-clock delivery time, not reasoning time). The time MUST be omitted, showing the step count alone, while any member still streams or is missing a bound. The run MUST expand to its individual thoughts, each still following this requirement's own per-thought wording above; a run of exactly one thinking item MUST show that thought's own row directly, with no group wrapper.
- **FR-010**: Users MUST be able to stop a running turn, and MUST be able to send the next message as soon as the stop has taken effect. The Stop button MUST NOT show the keyboard chord beside it; the chord (Ctrl+Shift+X) MUST keep stopping the turn, MUST be named in the Stop button's tooltip on hover and on keyboard focus, and MUST be listed in the settings screen and the command palette when those exist.
- **FR-011**: Sending a message while a turn is running MUST queue it as a removable chip shown under the running turn; the queued message MUST be sent as the next turn once the running turn ends, unless the developer removes it first.
- **FR-012**: A queued follow-up chip MUST offer a "Send now" action that steers the currently running turn with that message instead of waiting for the turn to end.
- **FR-013**: Users MUST be able to start a new conversation in an open session; doing so MUST keep the same session and worktree, add the conversation that was current to that session's history, and make the new one current.
- **FR-014**: Users MUST be able to open any earlier conversation from a session's history; doing so MUST make it the current conversation and allow it to continue.
- **FR-015**: Approval mode MUST be a single app-wide setting with three levels — Ask (prompts for file changes and commands), Edit freely (prompts only for commands), and Auto (never prompts) — applying to every session; reads are never prompted; the default is Ask.
- **FR-016**: A tool call the agent wants to run MUST be shown to the user with the tool and its target, and MUST NOT run until approved, whenever the current Approval mode requires approval for it.
- **FR-017**: Users MUST be able to approve or deny each tool request that is shown; a denial MUST be reported back to the agent.
- **FR-018**: When the agent asks a question (choice or free text), Refract MUST show it and return the user's answer or cancellation; no request may be left unanswered without the user being able to see it. The question text MUST render through the same sanitised-markdown renderer as the rest of chat (paragraphs, line breaks, lists, bold, inline code, and fenced code blocks; raw HTML stays unrendered), at normal weight, never inside a bold title. When the question has more than one line, its first line MUST show as a short heading of medium weight with the rest as body text with paragraph spacing, a single-line question MUST show as one line of normal weight with no separate heading. The heading split MUST be suppressed, rendering the whole question as body instead, when the first line itself starts a markdown block (a fence, a list item, a blockquote, a table row, an ATX heading, a thematic break, a setext heading underline on the next non-blank line, or a 4-space/tab indented code line) or when the remaining text would be blank. The question body MUST keep the full column width FR-049 already gives it (no narrower reading width of its own) and MUST have a maximum height with its own internal scrollbar, so a long question never pushes the options or Cancel off screen (WCAG 1.4.10). Options MUST stack vertically at full width, each with its label at medium weight and its optional description beneath it in muted text. This governs the question text of every question shown, whether it is the only one or one tab of a multi-question card (FR-066).
- **FR-019**: Pending approvals and questions MUST stay visible and answerable for as long as the session lives, including while the user is viewing a different session.
- **FR-020**: Changing the app's Approval mode while a session is mid-turn MUST show the new mode as pending on that session; the change MUST take effect only once that session is idle (its turn, any background work, and any pending approval or question have all finished), at which point Refract restarts that session's agent behind the scenes and reattaches the same conversation; an in-flight turn or a pending prompt MUST NOT be interrupted by a mode change.
- **FR-021**: Agent-produced text, tool output, and file contents MUST be displayed as inert content and never executed or loaded as active content.
- **FR-022**: Refract MUST remember repositories and non-archived sessions across restarts and list them on the next start without starting an agent for each.
- **FR-023**: Opening a previously used session MUST restore its conversations, resume the one that was current, and allow it to continue. (Amended 2026-10-23, issue #1205: for a stopped session, "resume" happens on the first explicit action, per FR-103 and FR-104; opening it alone shows the history without starting the agent.)
- **FR-024**: Refract MUST confirm that a reopened session's current conversation is really the saved one and MUST tell the user if it is missing or empty, rather than presenting a blank conversation as if it were the saved one.
- **FR-025**: Each session's agent MUST run inside that session's own worktree.
- **FR-026**: Several sessions MUST be able to work at the same time without their messages, requests, or output mixing.
- **FR-027**: While Refract is not the focused window, a Windows notification MUST fire only when a session becomes needs you or when it finishes; clicking it MUST open that session; no other session state change MUST trigger a notification.
- **FR-028**: Users MUST be able to archive a session, hiding it from the main list while keeping its worktree and conversations intact; archiving MUST be reversible from an archived view.
- **FR-029**: Users MUST be able to delete a session only after an explicit confirmation that names what will be lost — its uncommitted changes and unpushed commits — after which its worktree and conversations are permanently removed. The confirmation dialog MUST additionally run a background filesystem walk of the worktree as soon as it opens and show a leftover-files summary — generated folders (for example `node_modules`) by name with file counts, and other files by path, capped with "and N more" — showing "Checking files…" until the walk finishes; Delete MUST stay enabled throughout, whether or not the walk has finished. Before the agent is stopped, Refract MUST preflight the worktree for a holder: Windows Restart Manager naming a program and pid holding a file open inside it (excluding this session's own recorded agent process ids), then, only if Restart Manager finds nobody, a safe rename probe (renaming the worktree folder to a sibling name inside the worktrees root and straight back) to catch a folder held only as a working directory. A named holder, or an in-use folder with no named holder, MUST refuse the delete with a message identifying the holder where known (otherwise the generic "A program has this folder open, for example a terminal or File Explorer window. Close it, then Retry." wording), delete nothing, and leave the session running so Retry is simply choosing Delete again; a holder that cannot be detected MUST NOT block the delete. Once the preflight passes and the agent and watcher are stopped, Refract MUST remove the worktree's files itself (never relying on a removal that cannot handle a full or long-path Windows tree) without ever following a junction or symlink out of the worktree, and the branch MUST always be deleted the same way as before.
- **FR-030**: Refract's own git use MUST be limited to creating and deleting worktrees, listing branches, reading enough status to warn before a delete, and reading change counts (files changed, lines added and removed, read-only, never staging or altering anything), and reading the configured `user.name` (resolved in the main process, per repository), for the session details card (FR-039) and, in spec 004, the session readout; committing and pushing MUST be done by the user asking the agent in chat, not through dedicated Refract controls, and pull request browsing and review belong to spec 003. Every Refract-owned read that runs git or gh with a Session's worktree as its working directory MUST hold that Session's worktree read guard (bounded to 15 seconds) for that one call, so FR-029's holder check never sees Refract itself as the holder; a refused guard MUST read as "not available", never as an error. (Amended for #1157.)
- **FR-031**: Closing Refract normally MUST NOT leave agent processes running. After Refract is force-killed, agent processes left over MUST be stopped no later than the next Refract start.
- **FR-032**: When the user types `/`, Refract MUST list the slash commands the agent currently offers that Refract is verified to run, and MUST run the chosen one to a visible result (its output, its effect, or the question or approval it raises) without leaving the session stuck. A command that cannot work in Refract, including one OMP offers only for its own terminal interface and one that Refract has not verified on the supported OMP version, MUST NOT be listed. A native command that Refract has not built yet MUST NOT be listed either.
- **FR-033**: Refract MUST NOT send unknown slash-command text to the agent as ordinary chat; it MUST warn the user. A command that is hidden under FR-032 counts as unknown when typed by hand.
- **FR-034**: When a session's agent stops unexpectedly, Refract MUST show the session as stopped with the reason if known, and offer a recover action that reattaches the saved conversation. When the saved conversation itself cannot be reattached (for example a missing or mismatched conversation file, issue #449), Refract MUST additionally offer a Start new conversation action, so the session is never left with no way forward.
- **FR-035**: When a session's worktree folder is found missing, Refract MUST show the session as stopped with the missing path, MUST keep its conversations readable, and MUST offer to recreate the worktree from the session's branch (only if that branch still exists), archive the session, or delete it; it MUST NOT offer a recover action, because the agent cannot run without its worktree.
- **FR-036**: Refract MUST show an actionable setup message when the agent cannot be started (not installed, not signed in, wrong version).
- **FR-037**: Refract MUST show the low-memory condition as a quiet alert row directly under the profile item (FR-072 covers the unverified-OMP-version row the same surface also carries): one line with an icon, the text "Low memory", one text action "Triage", and a small control that dismisses the row for the rest of the run (it reappears only if the condition still holds the next time Refract starts). The row MUST NOT state an agent count of its own (amended 2026-10-17, gate round 2, Code FAIL: the system's own live-agent count includes every non-stopped agent -- idle, working, AND waiting on the user -- while Triage only ever lists idle ones, so a count on the row would promise a number Triage could not match). Triage MUST open a dialog listing every Session whose agent is idle -- MUST NOT list one that is mid-turn or waiting on the user -- stating how many idle Sessions it found, each with its own Stop action, plus one Stop idle action that targets every listed Session at once; stopping an agent MUST always require the user to confirm first, naming the Session, and MUST NOT happen automatically under any condition.
- **FR-038**: Users MUST be able to stop a session's agent without archiving the session; the session stays listed, and reopening it reattaches its current conversation. (Amended 2026-10-23, issue #1205: reopening it shows the current conversation's history without starting the agent, per FR-103; the conversation reattaches on the first explicit action, per FR-104.)
- **FR-039**: The session list MUST show a details card for a session, on hover and on keyboard focus after a short delay, with its status, time since last activity, repository, branch, the absolute folder path of its worktree, the model and reasoning effort (the last known values while the agent is not running, FR-041), and the number of files changed with additions and deletions. The card MUST stay open while the pointer is over it, MUST be dismissible with Esc, and MUST NOT hide the row it describes. Files changed MUST count every file that differs from the session's Base branch (committed edits, uncommitted edits to tracked files, and new untracked files; ignored files are not counted) with the lines added and removed, where the lines of a new untracked text file count as added up to a size cap beyond which the card marks the count as partial; it MUST show a muted "Not available" when the worktree is missing or the count cannot be read within 3 seconds. The card is the only details surface; the chat header does not repeat it. (Amended 2026-10-15, issue #567 decisions 11, 16: the session list row's own relative time is a short, visually distinct form -- "now", "5m", "3h", "2d", then a short date from 7 days on -- redrawn by one shared app-level tick aligned to the minute rather than only when the row happens to redraw, and marked `aria-hidden`; the card above keeps the long "N ago" form. The row's own accessible description, read via `aria-describedby` rather than the row's visible text, states in order: the row's own activity text when its second line is not the branch, the branch and its Base branch, "Last active" with the long time form, and the worktree path.)
- **FR-040**: The message box MUST use round, icon-only Send and Stop buttons placed inside the field, with no "Send" or "Stop" text; each button MUST have an accessible name and a tooltip on hover and on keyboard focus that shows its keyboard shortcut as key-cap icons. The field MUST be more transparent than the page surface while keeping text contrast at WCAG AA. (amended 2026-10-16, issue #927: in Dark and Obsidian the field's fill is fully transparent (shows the chat background through it) with a faint border around the soft divider tone, and the field's own focus outline and the Approval mode/Model/Reasoning/Attach triggers' resting chrome and focus outline are all muted to match -- an accepted WCAG 1.4.11 departure, `docs/design/accessibility.md` "Accepted departures"; Dark (high contrast) is explicitly excluded and keeps its prior opaque fill, opaque border and full focus ring unchanged. Send and Stop themselves are unaffected.)
- **FR-041**: The message box MUST show, inside the field, the session's model provider, model name, and reasoning effort, read from the agent while it runs and kept as last known values per session so they remain visible when the agent is not running; before any value has been seen it MUST show a muted "Model not known yet". A model role MUST be shown only once a verified source for it exists on the supported OMP version. (superseded by FR-064, 2026-10-15, issue #564: the bottom row now offers model and reasoning pickers in place of this read-only line).
- **FR-042**: The chat MUST render markdown in assistant text, user text, and the collapsed Thinking row as GitHub-flavoured markdown: headings, emphasis, lists, task lists (read-only checkboxes), strikethrough, tables, footnotes, autolinks, links, blockquotes, and syntax-highlighted code blocks. Raw HTML in markdown MUST NOT be rendered, and every markdown surface MUST go through the sanitiser.
- **FR-043**: A fenced code block tagged `mermaid` MUST be drawn as a diagram by the MermaidJS library in strict security mode and shown as an inert image, never as inline SVG or other markup injected into the page. The library MUST load only when the first diagram appears, and a diagram MUST be drawn only once its fence is complete (the source shows as a code block while the reply streams). Each diagram MUST have an accessible description and a Show source toggle, and a diagram that is invalid, too large, or too slow MUST fall back to its source with a one-line reason.
- **FR-044**: The details card MUST offer a Copy path button, which puts the worktree's absolute path on the clipboard and confirms it, and an Open in file explorer button, which opens the worktree folder in Windows Explorer or reports that the folder is missing. The session's row menu MUST offer the same two actions so they are reachable from the keyboard. Each button and menu item MUST have an accessible name, and Open in file explorer MUST open only a session's own worktree folder, never a path supplied by the interface.
- **FR-045**: Once an `ask` tool call is answered or cancelled, the transcript MUST show it as one collapsed line per call, starting "Asked user:" followed by its first question cut off by an ellipsis when it does not fit, plus " and N more" when the call asked more than one question; expanding it MUST show each question as its own block (the question, its options, and an indented "Answer:" line with the answer text and the user's name), separated by spacing with no box. A question the call never answered MUST show "Cancelled" for a cancelled call, or "Question not answered" for a call interrupted before OMP recorded an answer. The name MUST be the git `user.name` of the session's repository, falling back to the Windows user name when git has none. The question(s) and answer(s) MUST be kept with the conversation, built from the agent's own recorded `ask` call and its result so that reopening it, including after an app restart, shows them again. A call that is still pending MUST stay the interactive card of FR-018/FR-066. Question and answer text MUST be displayed as inert text (FR-021).
- **FR-046**: Each turn's activity block MUST end with a muted single line showing the turn's total elapsed time (for example "28s" or "1m 14s") (amended issue #1250: once the turn has settled, only when `showFinishedTurnTimes` is on, FR-119; the live line always shows); while the turn runs it MUST update without being announced to assistive technology on every tick. When a reopened conversation does not carry the timing needed for a turn, the line MUST be omitted for that turn rather than show a guess. (amended issue #938, Clarifications 2026-10-17): a `command_output` notice -- a user-run slash command's own reply -- MUST NOT count toward this total; a reply that arrives after a turn's other activity has already ended MUST NOT change that turn's own shown elapsed time, however long after the turn the reply happens to arrive -- including when the session itself becomes busy again processing that later command (gate round 1 fix, 2026-10-18: once a turn's own elapsed time has genuinely settled, a LATER unrelated command's own processing MUST NOT resume the live-ticking display for it).
- **FR-047**: Every kind of chat output other than the user's own messages, the agent's visible answer text, and a request still waiting for the user (FR-018) MUST render by the same baseline: one single line with an icon, a short label, and a one-line summary (plus a status or duration where the output has one), collapsed by default, expandable to the full detail as inert text. Tool calls, tool groups, thinking, answered questions, decided approvals, subagents (grouped into Stages and, for a multi-Stage turn, a Subagent chain summary -- FR-067, FR-068), messages between agents (FR-048), notices, and command output all follow it, and each kind adds only the extras it needs (a diff for edits, a count for groups, an answer line for questions). Any new kind of output MUST start from this baseline. A warning or error line MUST show its message text in the collapsed line, with an icon or text cue and never colour alone. A tool group's, a Stage's, the Subagent chain's, and (amended issue #557, Clarifications 2026-10-16) a Thought run's (FR-009) own member rows MUST hang from one shared Spine per group (amended issue #565, Clarifications 2026-10-15: neutral, never coloured by state or theme); there is no turn-level Spine, and a group of exactly one member has none. (amended issue #570, Clarifications 2026-10-16): for a tool call or tool group specifically, this warning/error line is FR-061's own **Error line** -- derived from the call's error text (ANSI stripped, the LAST non-empty line for `bash`, the FIRST for any other tool, 200-character cap) and linked to the row's trigger by `aria-describedby`, never a second live-region announcement beyond mounting inside the transcript's own existing log region.
- **FR-048**: Each message exchanged between a subagent and the main agent, or between subagents, MUST show as its own single collapsed line naming the sender and the recipient with a one-line preview, expandable to the full message as plain text. Messages MUST NOT be grouped or hidden.
- **FR-049**: All text in the chat transcript (the agent's answer, the user's messages, thinking text, notices, and the question and approval cards) MUST fill the full width of the transcript column, with no narrower reading width of its own; code blocks, diffs, and tables use the same width and scroll sideways only when their content is wider (amended 2026-10-18, issue #554: "the transcript column" is now whichever width FR-073's Chat width setting chooses, Full or Reading column -- in both, no element may add an even narrower measure of its own inside that column).
- **FR-050**: Every code block in the chat (a fenced block in markdown, and the arguments and output of a tool call) MUST show a language indicator in a small header: the language's name, or "text" when none is known. The code MUST be syntax highlighted when its language is known, JSON arguments and JSON output MUST be shown pretty-printed, and an unknown or failed language MUST fall back to plain text under the "text" label without an error. The indicator MUST be readable text and meet WCAG AA contrast. Code is displayed as inert text (FR-021). (amended issue #558, gate round 3): a fence whose info string is the dedicated `advisor-note` token (used only by FR-051's "Ask agent" message, never emitted by any other caller) MUST wrap instead of scrolling sideways, so the advisor's own quoted note stays fully readable without a horizontal scrollbar hiding part of a sentence; every other code block, including an untagged `text` fence, keeps the scroll-sideways rule above unchanged. (amended issue #975, Decided 2026-10-19): a code block's header and body MUST share one literal background -- the active theme's own `--card` colour -- never a fixed colour the chosen Shiki syntax theme ships with; every token colour that syntax theme chooses (keywords, strings, comments, and its own default text colour) MUST still clear 4.5:1 against that `--card` background in every built-in preset, the same floor this app's other body text already meets.
- **FR-051**: Advisory notes that OMP adds to the conversation (`<advisory>` elements with a severity of nit, concern, or blocker, and optionally an advisor name, a turns-ago marker, and guidance) MUST be parsed and shown as baseline lines (FR-047) styled by severity: a blocker in the error colour, a concern in the warning colour, and a nit muted, each also with an icon and the severity word so colour is never the only cue. A line MUST show the advisor name and the turns-ago marker when present and a one-line preview of the note, and expanding it MUST show the full note and its guidance as inert text. One message that carries several advisories MUST show one line each, and raw tag text MUST NOT be shown when parsing succeeds; text that cannot be parsed MUST show as a generic baseline line instead. (amended issue #558, Clarifications 2026-10-16, ui-architect-v3 roundtable decision record; corrected gate round 1 and gate round 2, 2026-10-16): an expanded blocker MUST be expanded by default (live or reopened from history alike, with no focus steal on auto-expansion). The row's own mount into the transcript's `role="log"` IS the one polite announcement decision 9 requires (gate round 2 correction: a gate round 1 attempt at a SEPARATE out-of-log status announcer still re-announced on a Session/Conversation switch and "Load earlier", and still double-read a live arrival alongside the log's own addition -- deleted rather than patched again, matching the existing Error-line precedent); a Session/Conversation switch, a history reopen, and revealing a hidden concern run MUST NOT announce anything (none of those are log additions; a concern-run reveal MUST suppress log announcements for the one frame the reveal commits in, the same mechanism "Load N earlier turns" uses). An expanded blocker row MUST show a 3px left accent bar in the error colour, and an expanded concern row the same bar in the warning colour, each beside the body only and never crossing the header line, with no surrounding box; a collapsed row of any severity MUST show no bar (amended issue #1876, Clarifications 2026-11-12, retroactive: the code in 6278aedd came first). The expanded body, in order, MUST show the full note, the guidance, then any `path:line` (optionally `:column`) location(s) the note or guidance names as monospace, selectable text de-duplicated by path:line pair with `\` and `/` normalised to the same key (none shown when none is found), then a Copy action ("Copy advisory") that copies the note, guidance and every location, and an "Ask agent to address this blocker"/"...concern" action that sends the note, guidance and locations to the agent through the exact same send path a normal user message takes (gated on the Session's own status exactly as the composer's own send control is, including starting a not-yet-started Session first), bounded inside a fenced code block (strictly longer than any backtick run already in the payload, with a length cap) rather than an `<advisory>`-style tag -- which a sanitised Markdown renderer parses as a raw, dropped HTML block -- posted as a real user turn; focus MUST return to the row's own trigger once the send completes, unless the developer has since moved focus elsewhere. A nit MUST NOT get any of this treatment. Every run of consecutive concern-severity advisories in one turn, including a run of one, MUST be grouped identically to a Tool group or Thought run (FR-047): a run of five or fewer renders unchanged with no control; a run of six or more MUST collapse behind a "+ Show N more advisor concerns" control, placed above the rows, that permanently reveals the rest on activation and moves focus to the first newly revealed row. Blockers and nits are never part of a run.
- **FR-052**: The agent's own bookkeeping tool calls MUST NOT be shown in the chat. The list is fixed in one place and starts with `todo`; a hidden call that fails MUST still surface as an error notice, and hidden calls MUST NOT break up a group of consecutive calls to another tool (FR-008) or a run of consecutive thinking items (FR-009, amended issue #557, Clarifications 2026-10-16). This is the only exception to FR-008, FR-009, and FR-047.
- **FR-053**: Every scrollbar in the app (the transcript, tool arguments and output, code blocks, the session list, dialogs, menus, and panels) MUST be thin and use the active theme's colours instead of the system's default light scrollbar, so on a dark theme it is dark, with a thumb that keeps at least 3:1 contrast against its track and the page and is easier to see on hover and while dragging; scrolling with the keyboard, the wheel, and touch MUST behave as before. A list that has no reason to scroll sideways (the slash menu, pickers, and menus) MUST NOT show a horizontal scrollbar: long text truncates with an ellipsis instead.
- **FR-054**: Items that show a choice or the active item MUST have square corners: the options in pickers and menus (including the slash menu), the ask card's tick-box rows for a multiple-choice question, their hover, highlight, and checked states, the selected session row, selected tabs, and toggle segments. Buttons, inputs, popups, dialogs, cards, and chips keep their rounded corners. One shared rule MUST apply this, so a new picker or menu is square without extra work.
- **FR-055**: Nothing the user can read in the app (labels, buttons, tooltips, menus, toasts, notices, errors, empty states, dialogs, notifications, and the window title) MAY refer to project terminology: requirement or task numbers (such as "FR-037" or "T040"), user stories, specs, issues, repository files, the constitution, or build state (such as "not implemented", "lands in a later task", or "wired up"). Text MUST use the product's own terms (Session, Project, Conversation, Base branch). A feature that is not available MUST NOT be shown, or MUST say plainly in terms of what the user wants to do that it is not available. Code comments and developer documentation are not covered.
- **FR-056**: The app MUST NOT have a status bar. The Approval mode (FR-015) MUST show as a pill directly above the message box, labelled with the current mode and its icon, that opens a menu of the three modes, each with an icon, its name, and a one-line description of what it prompts for, the current one marked by a check and text. A mode change that is waiting for the session to go idle (FR-020) MUST show on the pill (for example "Auto after this turn"). The pill and its menu MUST be operable by keyboard, with an accessible name that states the current mode. (amended by FR-065, 2026-10-15, issue #564: the pill moves into the message box's own bottom row, so "directly above the message box" no longer describes where it sits).
- **FR-057**: The window MUST NOT show a menu bar except while the developer holds Alt, when the File, Edit, View, and Window menu appears in the app's top row (as the native menu if the merged title bar still supports it, otherwise as an in-app menu with the same items). The title bar MUST be merged into the app's top row: the window's minimise, maximise, and close buttons MUST sit in the app's own top row in the active theme's colours, the top-right of the window MUST always leave room for those buttons (in a split view, spec 005, that is the header of the right-hand pane), the left nav MUST start at the very top of the window with the app's icon and name in its header, the top rows MUST be draggable to move the window (except their buttons), double-clicking a draggable area MUST maximise or restore the window, and every menu command that has a keyboard shortcut (copy, paste, zoom, reload in development) MUST keep working without the bar.
- **FR-058**: The message box MUST offer inline ghost-text word completion while the developer types, sourced from the agent's own word-completion RPC command, gated to only a prose word at the end of a line (never mid-word, never on text shaped like a path or a slash command). A shown suggestion MUST be dimmed, non-selectable text distinct from the committed draft, and MUST NOT be exposed as part of the textarea's own accessible value; Tab MUST accept it, inserting exactly the suggested text, and any edit or cursor move that leaves a shown suggestion behind MUST clear it. Prediction MUST run only against a Session whose agent is already running, and MUST NOT itself start an agent or any background process for a stopped Session. A prediction failure (including the suggestion source being temporarily unavailable) MUST degrade silently to no ghost text, never a visible error.
- **FR-059**: A repository MUST be removable only once it owns zero Sessions, archived ones included, since even an archived Session still owns a worktree on disk; attempting removal while it owns any MUST be refused with a `has-sessions` error and MUST change nothing. The removal entry point is a **Remove repository…** item in a menu on the repository's header in the session list, reachable by keyboard with an accessible name, following the pattern of a Session row's own menu. Choosing it MUST open a confirmation dialog whose focus is trapped while open: when the repository still owns Sessions, the dialog MUST state plainly how many are active and how many are archived and that they must be deleted first, and MUST offer no destructive action, only a way to close it; when it owns none, the dialog MUST name exactly what removal does -- the repository's entry in Refract is removed, its folder on disk is left untouched -- before asking for confirmation. On a successful removal the repository's group MUST disappear from the session list at once, and focus MUST move to another repository group's header if one remains or, if that was the last repository, to the first-run readiness screen that replaces the workspace once no repository remains (FR-001); on failure the error MUST be reported through the same notification surface used elsewhere and MUST leave the repository listed exactly as it was. No part of this flow MAY convey state through colour alone.
- **FR-060**: A Session row's action menu (the "..." trigger and its matching right-click menu, on both the session list and the Manage sessions screen) MUST offer a **New session from {repository.defaultBranch}** item as its first entry, followed by a separator before Rename; selecting it MUST create a session instantly in that row's own repository on its default branch (the same path FR-002's one-click creation uses), with no dialog and no Base branch choice, and MUST move focus to the new session's chat pane once it is ready unless the developer has since moved focus elsewhere, in which case focus MUST be left where the developer put it. A per-repository in-flight guard MUST be shared by this item, the repository header's one-click **+** button, and the Base branch picker dialog so that only one create can run per repository at a time; while a create is in flight for a repository, every one of those three controls for that repository MUST show as busy (disabled, and the **+** button's spinner) rather than allowing a second concurrent create. A failure MUST return focus to the menu's origin (the "..." trigger, or, for a right-click/Shift+F10 open, the element inside the row that had focus when the menu opened, else the row's open button) unless the developer has since moved focus elsewhere, and MUST show an error that stays until dismissed via a close control; on the Manage sessions screen a successful create switches back to the chat view only while that screen is still showing and the developer has not since moved focus elsewhere (otherwise "Created session {name}" is announced and the view is left alone). On the Manage sessions screen, where a row's repository is not (yet) present in the loaded repositories list, the item MUST be left out of the menu entirely rather than shown disabled.
- **FR-061**: A tool call's expanded row MUST NOT show a boxed Arguments, Output, or content block (2026-10-11, issues #628/#630, amends FR-008): a failed call MUST still show its own error as one or two lines of plain text in the row, since hiding Arguments/Output MUST NOT hide a failure; a successful `write` call MUST show "Wrote N lines to `<path>`"; any other successful call, EXCEPT `bash` (amended issue #632, Clarifications 2026-10-17, gate round 1: an expanded `bash` call shows no output text at all, a failed call's own Error line aside), whose result is a single line of 200 characters or fewer MUST show that result verbatim; a longer or multi-line result MUST show nothing extra in the row. The row MUST always offer a "View full call" text link, with an accessible name including the tool and the target (truncated with an ellipsis, never dropped, once the combined name passes 80 characters), that opens a dialog with a Formatted tab (default: a header naming the tool, target, status and duration, then each argument as its own labelled section -- a string value shown exactly as written with real line breaks, except a `write` call's own `content` that is itself JSON, which MUST be re-parsed and pretty-printed, and a `bash` call's own `command`, which MUST be highlighted as bash; a non-string value is pretty-printed as JSON -- then the output) and a JSON tab (the exact arguments and output, pretty-printed in one block, with a Copy button that copies that exact text); Esc MUST close the dialog and return focus to the link; nothing shown in either tab MAY be rendered as markdown (FR-021). A file-edit tool call's expanded row MUST still show a diff of the change (unaffected by the rule above), capped to about 24rem tall with its own scroll while collapsed; the diff's header MUST show the path, a Copy diff action, and added/removed line counts; an Expand control MUST be offered only when the diff's content is actually taller than that cap, switching to Collapse once activated and showing the whole diff uncapped; a failed edit with no diff that could be built MUST show only its error text and the "View full call" link, never an empty body. This rule MUST NOT apply to the pull request Changes tab's own diff view (spec 003), which keeps showing a whole, uncapped diff. (amended issue #570, Clarifications 2026-10-16, corrected by gate round 1): the failed-call error text above is renamed the **Error line** and is no longer confined to the expanded row -- it MUST render directly under the collapsed row itself, unconditionally (collapsed or expanded), with ANSI control sequences, C0 control characters, and bidi-override characters stripped first. For a `bash` call, only OMP's own `Wall time: Ns` line (and nothing after it, which may include a notice OMP inserted before the exit-code line) is stripped from the end; the exit code or timeout OMP reports on that same trailing section MUST be read before the cut and used as a fallback ("Exited with code N" / "Command timed out after N seconds"), and a lone `(no output)` placeholder left after the cut MUST be treated as wrapper chrome, not content -- when nothing real remains, the fallback is shown instead of the placeholder. The LAST non-empty remaining line is then taken for `bash` (or the FIRST non-empty line for any other tool, unaffected by any of this), cut at 200 characters with an ellipsis; "Failed." is reserved for when there is no output AND no exit/timeout information at all. The expansion's own body MUST NOT repeat it. A multi-call group's own header shows the Error line of its most recently failed member while collapsed, replaced by each failed member's own line once expanded; the line MUST ALWAYS name which call it belongs to (amended issue #632, Clarifications 2026-10-17, gate round 1: the header's own visible summary no longer names any call at all, so this naming is unconditional -- not only "when that member is not the one the header's own visible summary names", which no longer applies to anything). (amended issue #632, Clarifications 2026-10-17): a row's own target text, which this requirement's "View full call" link already exists to show in full, MUST ALSO wrap instead of truncate once the row itself is expanded (the row's existing `summaryWrap` behaviour applied automatically while open, not only for a caller that opts into it for a narrow column), so the full command or path is readable directly in the row without opening the dialog; the dialog itself is unchanged.
- **FR-062**: A `read` tool call whose target is a `skill://` URL MUST render as its own row reading "Using skill: <name>" (the URL's remainder after `skill://`, with any `?query`, `#fragment`, trailing `:<selector>` and trailing `/` removed and control and bidi override characters stripped), with the same status and duration FR-008 gives every tool row, and MUST be a grouping boundary: it MUST NOT be merged into a run of adjacent calls to the same tool on either side (2026-10-07, issue #543, first slice; amends FR-008's grouping rule). Expanding it MUST show the same content FR-061 gives any other `read` row.
- **FR-063**: A `role: 'custom'` message whose `customType` is `skill-prompt`, whose `attribution` is `user`, and whose `display` is `true` MUST render as its own row reading "Skill invoked: <name>", with its arguments and line count (when present) summarised on the row and its injected text rendered as sanitised Markdown collapsed behind an explicit expand, never shown inline by default (2026-10-07, issue #547). A message that matches the type but carries no usable `name` in its `details` MUST fall back to FR-047's generic notice baseline instead of rendering with a guessed or missing name. Amended 2026-11-09, issue #1817 (regression of #547: Refract's Rust transcript never built this row, so a skill invocation showed its raw injected prompt as a notice): the row MUST be built from both the live message and the replayed history message, by one builder, from OMP's `details.name`, `details.args` and `details.lineCount` (`details` also carries `path` and `prompt`, never a description); a missing `attribution` is accepted, any value other than `user` is not a skill invocation row. The row MUST also show a summary of the skill as a tooltip (the shared tooltip, opening on hover and on keyboard focus of the row): the skill's front-matter `description` when the injected text still carries its front matter, otherwise the first prose paragraph of the skill text (headings, rules and the trailing skill-directory line skipped), cut at 280 characters with an ellipsis. With neither, the row has no tooltip. The summary is read from the injected text itself, with no file access.
- **FR-064**: The message box's bottom row MUST offer a Model picker and a Reasoning picker (2026-10-15, issue #564; rebuilt by gate round 1, 2026-10-15), each a labelled trigger naming the Session's current value -- the Model picker reads the same last-known `lastModel` value FR-041 did (provider and model name, "Model not known yet" before any value has been seen); the Reasoning picker reads the same last-known reasoning effort, labelled "Reasoning not known yet" before any value has been seen, or "Reasoning not reported" once a model is known but no non-Default level has ever been explicitly confirmed by this model -- covering BOTH a Session where nothing was ever explicitly requested and one where a non-Default request was made but not confirmed back (gate round 2, corrected by Stuart: "Default" is shown ONLY for an explicitly-confirmed-or-requested `inherit`, never assumed for an untouched Session). A confirmed "Default" MUST survive every later settle and a full app restart (gate round 2 fix, code-reviewer HIGH: the generic settle path previously overwrote it back to unreported on the Session's very next turn or relaunch). The Model picker MUST open as a popover with an accessible name ("Choose model", gate round 2 fix) holding a type-to-filter combobox field with keyboard focus on open and a listbox driven by `aria-activedescendant` (never a text field inside a native `role="menu"`, whose own typeahead cannot coexist with it, gate round 1 rebuild): ArrowUp/Down MUST move the active option, with the active option visibly distinct at 3:1+ (an opaque left border, not `bg-accent` alone, gate round 2 fix, accessibility-auditor HIGH); Enter MUST apply it; Escape and Tab MUST both close the popover and return focus to the trigger (gate round 2 fix: Tab previously left the popover open and carried focus elsewhere). Typing into the filter MUST reset the active option to the first matching catalog model, never a Roles entry the filter does not affect (gate round 2 fix, accessibility-auditor MEDIUM). Selecting an option with the pointer MUST apply on release (`click`), never on press (`mousedown`) alone (gate round 2 fix, WCAG 2.5.2). The listbox MUST show a **Roles** group first listing the Session's roles (`model.listRoles`) with the current one ticked (and named sr-only as current, never `aria-selected`, which belongs to the Models group alone in one listbox, gate round 2 fix), selecting one MUST call `model.applyRole`; below that, a **Models** group lists the catalog (`modelRoles.listCatalog`) filtered by the typed text, current one ticked BY IDENTITY (provider and id, never the display label, gate round 1 fix), selecting one MUST call `model.setModel`, scrolling once the list passes about 12 rows rather than growing unbounded (2026-10-15 grill, decision 6). The Reasoning picker's menu MUST list every one of OMP's thinking levels, in this order, as a radio group whose current level is exposed as `aria-checked` (never a plain item with a decorative check icon, gate round 1 fix): Default (OMP's `inherit`, its configured default), Off, Minimal, Low, Medium, High, Extra high, Max; selecting one MUST call `model.setThinkingLevel`, which Rust MUST refuse with `invalid-argument` for any `level` outside that closed set before sending anything to OMP (gate round 1). Neither picker's successful `set` call MAY ever show an error toast: OMP leaves the reported level out of its state for `inherit` (which still shows as "Default") and for any other level a non-reporting model was asked for (which shows the explicit "Reasoning not reported" state above) -- both are a successful outcome, never a failure (gate round 1, amended by Stuart). Both pickers MUST refuse to open while the Session is working or needs-you, with "Available once the session is idle." in the trigger's accessible name; both MUST ALSO refuse to open, showing the last-known value, while the Session is stopped (no agent running), with a reason naming the action needed (for example "Start the agent to change the model.") in the accessible name, ALSO shown as a visible Tooltip (gate round 2 fix) -- nothing is stored for the next start in that case (2026-10-15 grill, decision 3). A picker menu left open MUST close itself the instant its Session stops being idle or stops running, rather than blocking every close attempt (Escape, an outside click, selecting an item) the way blocking the trigger's own open once also blocked its close (gate round 1 fix). Neither picker MUST ever fail silently once the underlying call itself would have refused. **Gate round 5 amendments** (`agent://Arch877`): the Model picker's VISIBLE trigger text shows the model's bare `name` as the primary text (list rows additionally show the provider as muted secondary text beside it, never combined into one `provider/name` string); the combined `provider/name` form stays in the Tooltip and parenthetically in the accessible name; the popover's own height stays FIXED while open so the list, not the field, absorbs a changing result count; the Roles group is hidden entirely once the filter is non-empty (Roles First holds only with no filter), and a role whose own configured model is unset AND has no documented fallback (`omp://models.md`) is `aria-disabled` and excluded from arrow-key reach, reusing Settings' own "Inherited (...)" wording for a role that DOES have one; the catalog's three real states -- loading, loaded-but-empty, and filtered-to-no-match -- MUST render distinct text, a `Loader2Icon` on the loading row; a cached catalog load error MUST retry automatically on every open and offer an explicit Retry action too, rather than staying failed forever; both pickers MUST show a local pending state for the duration of a `setModel`/`applyRole`/`setThinkingLevel` call (`aria-busy`, the requested value with a `Loader2Icon`, reopening blocked) rather than appearing idle while a request is in flight; every picker's (and the Approval pill's) accessible name MUST start with its own visible text (WCAG 2.5.3, `docs/design/accessibility.md`). **Gate round 6 amendments** (`agent://G564Code`, `agent://Arch877`, `agent://G564A11y`): an unknown model reads the sentence-case "Model not known yet" (a gate round 5 regression showed a lowercase fragment instead), with the ", model" accessible-name suffix dropped when no model is known at all; the catalog-error row is Enter-activatable like every other option, never a `<button>` nested inside one (invalid and unreachable by keyboard), with its own "Retrying…" state, and it never closes the popover on activation; a role with neither a model nor a documented fallback states that reason directly ("Inherited (no fallback)"); `smol`/`slow`'s "Default" fallback wording now reads the exact SAME map Settings itself does (`ROLE_FALLBACK_LABEL`), so the two can no longer drift apart; the Reasoning picker's accessible name and Tooltip no longer double the word "Reasoning" when the trigger's own label already starts with it; the pending state's own parenthetical shows the value actually being applied (a model's provider, or a role's own id), never the stale previous one; the catalog list's height cap is raised to 30rem (24rem measured closer to 9 rows than decision 6's ~12).
- **FR-065**: The Approval mode pill (FR-056) sits in the message box's own bottom row, first, followed by the Model picker, the Reasoning picker (both FR-064), and an Attach button that opens a native file picker for images, feeding each chosen file through the same attachment pipeline a pasted image already uses (spec 009). Send and Stop (FR-040) are unaffected by this row and keep their own position inside the field. Stop MUST be a solid, neutral fill (foreground-on-background inverted) with a square icon, visibly distinct in weight from Send in EVERY built-in theme (gate round 1 fix: Dark and Dark high contrast previously resolved Send's shared `--primary` fill to the same near-white neutral as Stop, so the two were barely distinguishable in 2 of 3 themes); Send's fill MUST instead come from a dedicated `--send`/`--send-foreground` token pair, chromatic (indigo) in every built-in theme and used only by this one button, never by changing `--primary` itself. Stop MUST NOT be the destructive/red colour, since stopping a turn keeps the work done so far and is not a destructive action, and red is reserved for destructive and error states (2026-10-15 grill, decision 5). While the message box is disabled (FR-064's stopped case), the unusable parts -- the text field, Send/Stop, the Model and Reasoning pickers, and the Attach button -- MUST dim as one `opacity-*` layer (2026-10-15, Stuart, reviewing PR #877: the message box's text field previously grew its own grey background while disabled, which "looks bad"), never a Tailwind colour-opacity modifier (for example `bg-x/50`) on any one element inside it; amended gate round 4 (2026-10-15, Stuart: the Approval pill still works while stopped, so dimming it would misrepresent it as unusable) so the box's own border and background, and the Approval pill specifically, are EXCLUDED from this dim and MUST stay at full opacity in every state. The text field's own disabled background and opacity MUST be suppressed so it no longer contributes a second fill under its own dim; any other dimmed control whose own dimming is driven by exactly this same disabled condition (the Attach button; the Model and Reasoning pickers' own opacity specifically for the stopped-and-not-just-started case) MUST apply the same `opacity-60` value directly, so the stopped-agent reason and the independent mid-turn `notIdle` reason never compound into a different-looking dim, while a control dimmed for a reason the box does NOT cover (a picker or Send refusing only because the Session is mid-turn, not stopped) MUST keep its own distinct opacity treatment unchanged. No control's clickability, `aria-disabled` state, or accessible name changes from this -- only the visual weight of the disabled state. The WCAG 1.4.11 3:1 control-edge rule continues to apply to the box's enabled border only; a disabled control is exempt from it. Every control in the row (the Approval pill, both pickers, Attach, Send, and Stop) MUST share ONE opaque 2px focus outline with a 2px offset (`pickerShared.tsx`'s `COMPOSER_FOCUS_CLASS`/`COMPOSER_BUTTON_FOCUS_CLASS`, gate round 5, `agent://Arch877`) -- replacing the mix of `ring`/`outline`/`border-colour` treatments gate rounds 1 and 4 each drew independently -- and MUST each clear 3:1 against `--composer-background` in every built-in theme; the box's own `focus-within` ring is scoped to the TEXTAREA's own `:focus-visible` only (`has-[textarea:focus-visible]`, was any descendant focus), so a focused bottom-row control is never shown with two different focus indicators at once. The Attach button MUST name its own disabled reason (for example "Start the agent to attach images."), matching both pickers, rather than staying "Attach images" in both states. **Gate round 6 fix** (`agent://Arch877` Visual N4): Send and Stop's own gap widened to 8px (was 4px) so the shared 2px focus outline (2px offset) never reaches into the other button's own fill; Send's own refusal for a reason the box does NOT cover (starting, a pending attachment read, empty text) now uses the SAME shared opacity-plus-hover-reset treatment as the pill, both pickers, and Attach, instead of a one-off `opacity-50` with no hover reset.
- **FR-066** (renumbered from FR-064 during the #877/#564 merge, gate round 2, 2026-10-15: #564 claimed FR-064/FR-065 first on `main`; recommended-option sentence amended for #1985, 2026-11-13; several recommended options and reasons amended for #1985 rest, 2026-11-23, FR-137): On a build where OMP confirms its `ask` dialog is enabled (Refract requests this once per OMP process at launch; it counts as unavailable if the request fails, errors, times out, or does not answer `enabled: true`, and Refract never retries for that process's life), a question call with two or more questions MUST render as one Question card with a tab per question at its top, each labelled by the question's own short header or "Question N", wrapping at narrow widths, with an answered tab showing a check mark whose state is also readable by assistive technology; a single question MUST show no tab row. A single-choice question's options MUST be a set of full-width rows offering exactly one pick; a multiple-choice question's options MUST be full-width tick-box rows, any number of which, including none, may be ticked. Every question MUST also always offer a free-text "Other" row with an always-visible input, usable alongside ticked options on a multiple-choice question. A recommended option (an option a `refract_ask` call marks `recommended: true`, or the one OMP's single question-level `recommended` index names on a native or saved ask; an out-of-range index names none; a single-choice question has at most one, a multiple-choice question may have several) MUST be visibly distinct: its row carries a `--severity-success` tinted surface (a theme token, never a literal colour) and, beside its own label, an icon with the word "Recommended", so the cue is never colour alone, and it keeps ", Recommended" for assistive technology. When a single-choice question opens, its recommended option MUST be preselected and its row MUST take focus without scrolling, so Enter on that row accepts the pick and moves to the next question, but the card takes that focus only when focus is on the page body or inside its own Session pane (never from another pane, a menu, a dialog or a list box) and not in a text field that already holds text (a composer the user is typing in), which keeps focus; the initial focus and the Enter-to-accept apply to single-choice questions only, so a multiple-choice question keeps normal focus and Enter behaviour and one key never ticks and submits an unread answer, and a held Enter MUST NOT accept more than one question; a multiple-choice question MUST NOT have any recommended option ticked for the user. When a question has a recommended option, the footer MUST also offer an outline "Use Recommended" button, labelled with its ↵ key hint, between Cancel and the primary button: it picks (single choice) or ticks (multiple choice, every recommended option, keeping other ticks) the recommended option for the open question and then acts as the primary button does, so it submits only when it completes the call. A per-option recommendation and its reason are carried by `refract_ask` (FR-132) and drawn as FR-137 says. The footer MUST offer an outline Cancel at one side and one filled primary button at the other that reads "Next" until every question is complete and "Submit" once it is; the primary button MUST never be disabled, and pressing it while a question is still incomplete MUST move to that question and, if it is already the open one, show an inline message that an option or free text is required. Answers for the whole call MUST be sent only once -- when Submit (or "Use Recommended" completing the call) is pressed, or when OMP's own timeout auto-answers an unanswered question with its recommended (or otherwise first) option -- never when an option is merely chosen; when OMP reports a timeout, the footer MUST show the deadline as a static line, never a counting-down timer. On a build where the dialog is unavailable, a multi-question call MUST instead arrive and be answered one question at a time, exactly as a single question already is (FR-018), each option row answering immediately when chosen as today, with any trailing "(Recommended)" OMP appends to an option's own label removed from what is shown (but kept in what is sent back) and shown instead as the same visible recommended cue; Refract MUST show one explanatory notice per OMP process launch, not per card, that questions on this build arrive separately, naming no implementation or version detail (FR-055).
- **FR-067** (renumbered from FR-064 during the #877/#563 merge, gate round 2, 2026-10-15 -- further renumbered from FR-066 once #572 also independently claimed that number on `main` for its own Ask card restyle, merged first): The subagents started by one `task()` call, or by `task()` calls issued together within the same owning assistant message (a **Stage**, Clarifications 2026-10-15; gate round 2 architect addendum A: keyed on that message's own id, not transcript adjacency), MUST render as one group row: a header combining a status icon, the agent count, a roll-up of non-zero running/finished/failed/cancelled/exited counts, and the Stage's own duration, over the member rows (each still FR-047's own per-subagent baseline line, unchanged). The label MUST read "Stage N" (plus the count and roll-up), never an invented name (the first agent's own name or the task text). A Stage with exactly one agent MUST always render identically to today's single-subagent row, with no group header, regardless of how many Stages the turn has (gate round 2 architect addendum B, supersedes the turn-scoped rule this build shipped with first): its own position ("Stage N of M") is stated only in that row's accessible name, never in the visible label, so nothing is relabelled under the reader as a sibling Stage starts. Every Stage with two or more agents MUST get its own group header (decision 1, Clarifications 2026-10-15), and that header MUST NOT change element type or remount as a second agent or a second Stage streams in.
  > Amended 2026-10-18 by FR-079: one-agent Stages now show the Stage label and the agent's name.
  > Amended 2026-10-18 by FR-087: while a turn has two or more Stages, a Stage row no longer
  > auto-opens while merely running -- only failed, cancelled, or exited still do, as soon as
  > one member settles failed, cancelled or exited (not only once the whole Stage settles).
- **FR-068** (renumbered from FR-065, then from FR-067, see FR-067's own note): A turn with two or more Stages (FR-067) MUST additionally show one **Subagent chain** row at the end of the turn, above the turn-total-time line (FR-046): a collapsed summary line reading the Stage count, the agent count, and non-zero running/failed/cancelled/exited counts, expandable to one line per Stage with that Stage's own agent entries wrapped onto further lines as needed. The row MUST default open while any agent in the turn is running, failed, cancelled, or exited (Clarifications 2026-10-15: cancelled added to the default-open/always-visible set alongside failed/exited), and default collapsed once every agent has finished; activating an agent entry in the chain MUST open that agent in the Subagent panel (spec 004 FR-017) with it selected (Clarifications 2026-10-15: a Stage's own group row does not open the panel -- only the chain's entries do). The chain row MUST NOT show arrows or other connectors implying a dependency between Stages: OMP's data gives only Stage order and each agent's own status and duration, never a true dependency graph.
- **FR-069** (issue #735, UX-architect-v3 roundtable decision record, 2026-10-15; final numbering confirmed once #899/#563 landed FR-067/FR-068 on `origin/main`): The session list MUST show a pinned toolbar row above its scroll area, below Pull requests, offering Collapse all and Expand all icon-only buttons in that order; each MUST collapse or expand every Repository group and the Archived group (while Archived is shown) at once, MUST be `aria-disabled` (never natively disabled) when it would be a no-op, and MUST be keyboard reachable with an accessible name and a tooltip naming its action and, when disabled, the no-op reason. Each Repository's own collapsed state and the Archived group's own collapsed state MUST be saved (`Settings.sessionListCollapse`) and restored on the next app start, so neither resets on restart; a Repository removed from Refract MUST be pruned from the saved state. A closed group whose non-archived Sessions include one needing the developer, or one that terminated unexpectedly, or one with an Unread response, MUST show a single marker naming the most urgent of those three states in that order; the session list MUST NOT otherwise mark a closed group as needing attention, and an archived Session MUST NOT drive this marker, nor the group's own active-session cue, in the Repository it was archived from. The Repository group currently holding the visible non-archived Session MUST show its own active-session cue even while closed. A closed group MUST reopen, and that open MUST be saved, only when a create or a restore from Archived moves a Session into it -- never for a plain selection, a notification, a Split restore, or a status change.
- **FR-070** (new, 2026-10-15, issue #567, ui-architect-v3 roundtable decision record, renumbered from a provisional FR-075 once #570 confirmed FR-069 as the ceiling on origin/main): A Session row MUST be a two-line, 44px square-cornered choice item: line 1 MUST show the shared status icon, the session's display name (truncating; its weight MUST NOT change when the row is selected), and the row's own time at the row's right edge; line 2 MUST show exactly one of, in this order, start-progress text, "Terminated unexpectedly", an archived row's own Project name, or otherwise the session's branch. On hover, on focus inside the row, or while the row's own action menu is open, the time MUST hide and the row's own "..." menu button MUST take its place; under a pointer that cannot hover, both MUST show together. A Session shown in a pane MUST keep the existing 2px active-indicator bar plus its selected fill at all times a pane shows it; hover alone MUST add the fill only, never the bar. A Group header (a Project's own header and the cross-project Archived header) MUST use sentence case, never uppercase or letter-spaced text; the Archived header's own count MUST render as a separate `tabular-nums` figure after the word "Archived", never inside brackets. A Group header's own New-session, branch-picker, and actions buttons MUST be 24px ghost icon buttons, hidden at rest and shown by opacity on hover or focus anywhere in the header, while any of the three is open, while a session is being created in that group, whenever the group has no active Sessions, and always under a pointer that cannot hover. The session list's footer MUST read as one block -- the Add repository entry, then the profile item, then any future alert rows -- separated from the scrollable groups above it by exactly one soft divider.
- **FR-071** (new, 2026-10-16, issue #559, ui-architect-v3 roundtable decision record): The session list MUST offer a search field, between Pull requests and the Collapse all/Expand all toolbar (FR-069), filtering live and case-insensitively against a Session's own name, branch, or its Project's name; a Project group MUST render only once at least one of its own non-archived Sessions matches, showing only the matching rows, and the Archived group MUST be searched the same way (name, branch, or Project name). While the field holds a non-empty query, every Project group with a match and the Archived group (while shown) MUST start open regardless of the user's own saved collapsed/expanded state (FR-069), through state that is never written to `Settings.sessionListCollapse`; the saved layout MUST return exactly unchanged once the query is cleared. Zero matches MUST show a compact empty state naming that nothing matches, with an action that clears the field; the shown-versus-total result count MUST be announced to assistive technology, debounced while the query is being typed. The field MUST be keyboard reachable (Tab reaches it after Pull requests and before the toolbar, per FR-069), clearable by an in-field button and by Esc, and MUST NOT persist its text to disk -- only within the running app, across a Session switch and a Settings/Manage-sessions round trip.
- **FR-072** (new, 2026-10-16, issue #560): Refract MUST show a second quiet alert row, in the same place and shape as FR-037's low-memory row, whenever the running OMP is outside Refract's supported version range: the text "omp {version}: unverified version", one text action "Check", and the same per-row dismiss-for-the-run control FR-037 describes. Check MUST open the existing Health check dialog (spec 008 FR-022), whose own result text states which versions are verified; this row MUST stay visible across the whole session, not only on first run, since the OMP version can change after Refract's own first-run readiness screen has already passed.
- **FR-073** (new, 2026-10-18, issue #554, ui-architect-v3 roundtable decision record): Settings, Appearance MUST offer a "Chat width" choice of Full (default) or Reading column, applying to the transcript only (never the message box, the status line, or any other chat-pane chrome). Full MUST leave the transcript's own column unconstrained, filling the pane; Reading column MUST cap it at 64rem, centred, with wider side padding as the chat pane's own container width (not the window) grows past 40rem/48rem/64rem than Full's own padding (gate round 2 fix M1: a Tailwind v4 container query against the pane's `[container-type:size]` ancestor, not a window media query). The cap is a maximum width, not a minimum: a pane narrower than 64rem (including a Split pane at or near its 360px minimum) MUST show the column simply filling the available width with no horizontal scrolling, never a special-cased breakpoint. The choice MUST be a keyboard-operable, live-previewed control (arrow keys/Home/End move the preview immediately, matching the Theme picker's own interaction model, FR-002/FR-003) committed only by Save, reverted by Cancel, Escape, or navigating away without saving, the same Save/Cancel model FR-004 (spec 007) already gives Theme. The brand watermark (spec 012 FR-001/FR-006) and the scroll-to-end button MUST stay anchored to the full reading area regardless of which width is chosen.
- **FR-074** (new, 2026-10-17, issue #947, decided as delegated while Stuart was away; renumbered from a provisional FR-073 once #966/#554 landed the real FR-073 on `origin/main` first): Typing `/` or further text after it MUST rank every listed command (FR-032) by how well it matches what has been typed so far, not only by whether its name starts with it: an exact match first, then a prefix match, then a match starting right after `-`, `_`, `:` or a space, then a substring match anywhere in the name, then a subsequence match (the typed letters appearing in order with gaps); two commands tied on the same tier MUST keep the order they would otherwise be listed in. A skill command (`skill:<name>`) MUST match on its name with or without the `skill:` prefix, so a skill reachable only by its own name (for example `code-review`) is found without typing the prefix, and typing `skill` alone MUST list every skill. A command's description MUST also be searched, but only for a match starting right after a word boundary or anywhere as a substring (never a subsequence match, amended gate round 1: a subsequence hit against a whole prose sentence barely narrows anything); a description match, with no match in the name or any alias, MUST rank below every command with a name match. The characters of the name that were matched MUST be shown in a heavier weight than the rest of the name, without changing the option's own accessible name, and the shown-versus-total result count MUST be announced to assistive technology, debounced while typing.
- **FR-075** (new, 2026-10-17, issue #938 item 1, gate follow-up from PR #923/#917; renumbered from a provisional FR-074 for the same reason as FR-074 above): Choosing a listed command that has one or more verified subcommands (FR-032) MUST NOT run the bare command immediately; the menu MUST instead show that command's own verified subcommands as a second step -- with `status` listed first when nothing has been typed for it yet, otherwise ranked as FR-074 describes -- and choosing one of those completes the full `name subcommand` invocation. Decided (Skippy, delegated by Stuart 2026-10-18): the subcommand step's own first row MUST always be "Run /<cmd>", which sends the bare command at once regardless of how it is activated (click, Enter, or Tab), restoring the pre-FR-075 "Enter, Enter" path deliberately instead of blindly; separately, when the typed subcommand text is an EXACT, case-insensitive match for one of the listed subcommands, Enter completes AND sends that full invocation at once, while Tab on the same exact match still only completes the text (no regression for a bare command with no subcommands, e.g. `/dump`, `/effort`, `/prewalk`, which are unaffected and still run on their own Enter/Tab exactly as before).
- **FR-076** (new, 2026-10-18, issue #925, ui-architect-v3 roundtable decision record; renumbered
  from a provisional FR-073, then FR-074, once #966/#554 and #954/#947 each merged first and
  claimed those numbers on `origin/main` in turn; amends
  spec 003-pull-request-management FR-009/FR-011 and spec 004-session-readout FR-002's own two
  surfaces, folding in issue #919): Wherever a change-count stat ("N files changed +A -D")
  renders -- the composer status line's Changes readout (spec 004 FR-002), the Session details
  card's identical diff line, the Pull requests Changes tab's own aggregate line (spec 003
  FR-009), its own per-file diff header (`DiffViewFromPatch`, issue #919: never shipped until
  this issue folded it in), and the chat transcript's own expanded `DiffView` header (gate round
  1, M1, Decided, Skippy, delegated by Stuart 2026-10-18: this header used its own raw
  `text-state-working`/`text-destructive` spans before this amendment, a second colouring copy
  that could drift from the rule below) -- the `+N` MUST take the diff view's own green hue once
  N is strictly positive, the `-M` MUST take its own red hue once M is strictly positive, and
  either figure MUST stay muted at exactly zero (a `-0` MUST NOT read as an error). Both hues are
  dedicated `--diff-added`/`--diff-removed` component tokens (`globals.css`) that alias the SAME
  `--state-working`/`--destructive` values `DiffView.tsx`'s own insert/delete gutter already
  colours with (issue #630), never a second, independently-tunable hue; every surface above
  renders through one shared `DiffStatCounts` component, including its own minus glyph (ASCII
  `-`, never the Unicode minus sign the chat header used to draw), so no two surfaces can phrase
  or colour the same figure a different way. The leading +/- glyph remains the non-colour cue in
  every case (WCAG 1.4.1). A tool call's own edit stat (`ToolRow.tsx`/`toolRowLabels.tsx`'s
  `callMeta`) and any Pull requests list row are explicitly OUT of this requirement's scope:
  colouring the former would reopen issue #570 decision 1/3 ("done is neutral on tool rows"),
  confirmed by a ui-architect-v3 ruling not to apply here, and no list row shows a change count
  today.
- **FR-077** (new, 2026-10-18, issue #924; renumbered from a provisional FR-074, then FR-075, the
  same way; amends FR-064's Reasoning picker trigger icon and
  this card's own identical thinking-level icon): The Reasoning picker's trigger icon (FR-064)
  and the Session details card's own thinking-level icon MUST reflect the Session's current
  reasoning level as a gauge needle rather than a fixed glyph: a custom inline SVG reusing
  lucide's own `gauge` arc and stroke style, with the needle drawn at one of 7 even steps across
  that arc -- `off` at its own left tip, `medium` upright (straight up), `max` at its own right
  tip, `minimal`/`low`/`high`/`xhigh` falling evenly between. `inherit`, and a Session with no
  reasoning level reported yet, both draw the same centred, upright needle as `medium` -- no
  field exists, separate from the last-known value FR-064 already reads, to show "the resolved
  level omp reports" for `inherit` specifically. The icon stays decorative (`aria-hidden`) and
  uncoloured in both places, unchanged from FR-064's own rule; the status line's context-usage
  readout (spec 004) keeps its own plain gauge glyph untouched, since it measures context, not
  reasoning.
- **FR-079** (new, 2026-10-18, issue #941, Stuart's own `grill-with-docs` session, 2026-10-15;
  amends FR-067/FR-068's own Subagent chain and Stage rendering): A finished agent or Stage
  (never a tool row or group, FR-061 unchanged) MUST show a green check icon and green name/
  label text, the success token, on the Subagent chain, each Stage row, and the Subagent panel.
  A Stage's own header MUST state a name, regardless of agent count (gate round 2 fix,
  amending issue #563/Gate round 2 architect addendum B's "a one-agent Stage renders
  identically to a bare `SubagentRow`" rule -- see FR-067): the first line of its batch
  `task()` call's own `context` argument (Markdown heading markers and "Goal:" prefixes
  stripped, truncated to about 60 characters), else, for a Stage with two or more agents, the
  agents' own shared name prefix, else, for a Stage with exactly one agent, that agent's own
  name, else (a multi-agent Stage with no context and no shared prefix) a bare "Stage N". A
  one-agent Stage whose name came from its own captured `context` MUST additionally show the
  agent's own name as the row's summary text and in its accessible name; a one-agent Stage
  MUST NOT auto-expand regardless of status (unchanged from the superseded rule's own "renders
  collapsed by default" -- only the header content changed, not this). Expanding ANY Stage with
  a captured `context` MUST show its own full captured context as rendered Markdown (visually
  capped to about 6 lines, a real expand/collapse control past the cap); a Stage with two or
  more agents MUST additionally show each member's own one-line result;
  a Stage's own "Uses:" line MUST name only real `agent://<id>` references its own context or
  tasks make to an agent an EARLIER Stage in the same turn actually started, grouped by that
  Stage, dropping any reference that matches nothing or points at the Stage's own agents or a
  later Stage. Below the Subagent chain, Refract MUST show a muted "Up next" list of the agent's
  own pending Todo phases (OMP `get_state().todoPhases`, name and outstanding task count)
  whenever at least one phase has outstanding work, rendered once per turn in the chat
  transcript only (never inside the Subagent panel tree); hidden entirely when there is no todo
  list, every phase is finished, or the Conversation is reopened history (live state only).

  > Deferred to part 2 (issue #941): the Subagent panel's own green state and Stage grouping,
  > and the Up next list's own UI, are not yet built here -- only the Rust/TS wire data
  > (`context`, `todoPhases`) is in place, unconsumed.

  > Part 2 (issue #941, 2026-10-18): now built -- the Subagent panel groups its own
  > `SubagentSummary[]` by `toolCallId` (its own only correlation key, research.md decision 17),
  > shows green state uniformly (header and member rows alike), and the "Up next" list renders
  > below the Subagent chain (a sibling, not nested inside its own expanded body), gated on
  > `isLastTurn` and at least one Stage.

  > Amended 2026-10-19 by spec 004 FR-030 (issue #700/#701 decision record item 2): the Up
  > next list above is ALSO hidden while the Session's todo list is pinned (spec 004's new
  > `PinnedTodoPanel.tsx`), so the agent's plan never shows twice at once.

- **FR-078** (new, 2026-10-18, issue #937, follow-up to #917/PR #923; renumbered from a provisional FR-076 once #954 landed the real FR-074/FR-075 on `origin/main` first, and #967 claimed FR-076/FR-077): The composer status line MUST show an Advisor readout only while the Session's advisor is on, with no Settings toggle to show or hide it; it MUST NOT show any cost, spend, or token figure. Activating it MUST send `/advisor off`. The Session's advisor on/off state MUST be sourced from `/advisor on`'s and `/advisor off`'s own reply text (authoritative) and, as a best-effort hint only, a silent `/advisor status` probe run once at Session attach or resume; an ambiguous `/advisor status` reply MUST be treated as off/hidden, never guessed on.
- **FR-080** (new, 2026-10-18, issue #672, follow-up to #618: "I like the *Summoning your agent*
  message, but can it be placed centrally in the chat window, and made larger"; renumbered from a
  provisional FR-079 once #941 claimed FR-079 on `origin/main` first): The Session
  start notice MUST use one centred presentation for every Session, not only a brand-new one --
  centred horizontally and vertically in the transcript viewport. For a Session that already has
  history, the transcript behind the notice MUST be blurred (the shared `LoadingOverlay` blur, `blur-sm` on the transcript
  viewport, with no opacity dim; amended 2026-11-13, issue #1892, Stuart's implementation note 2026-11-11) while the notice
  shows, clearing when the start ends or whenever keyboard focus moves into the history; the blur animates in and
  out over about 150ms, or appears and clears at once under `prefers-reduced-motion`;
  the blurred transcript MUST stay fully interactive throughout (scrollable,
  selectable, links still work) -- the notice itself gets a soft, borderless backing panel so
  its own text stays readable against the blur. While keyboard focus is inside that blurred
  history, the notice itself MUST hide (not merely dim) so its panel never sits on top of a
  focused control, reappearing the instant focus leaves the history (for example, by reaching
  Keep waiting or Cancel). A brand-new Session's placement is unchanged (centred over the
  otherwise-empty area, no backing panel needed). The randomly-picked joke
  message and its leading emoji (unchanged pool and once-per-start
  pick) MUST render at about `text-2xl` (24px) and `text-5xl` (48px) respectively, in the normal
  foreground colour, the emoji on its own line above the text, with the elapsed-seconds counter
  small and quiet after the text; on a narrow pane the sizes drop to about `text-xl` (20px) and
  40px so a long message wraps to two lines without clipping instead of overflowing. The queued
  and memory-deferred stages keep their plain truthful text and small spinner, shown at the same
  centred position but at normal size (`text-base`). Keep waiting and Cancel (#512) stay
  reachable, centred under the message with the existing guidance sentence, never pushed off
  screen on a short window. An optional slow bob on the emoji (about a 2.4s loop, default on,
  running a fixed 2 iterations then stopping, under WCAG 2.2.2's 5-second threshold) MUST be
  disabled under
  `prefers-reduced-motion`. The joke and emoji stay `aria-hidden`; only the
  static label and the two existing start/stop announcements are ever announced to screen
  readers.
- **FR-081** (new, 2026-10-18, issue #938 item 2, gate follow-up from PR #923/#917, still open after #954/#947 shipped items 1 and 4; Decided, Skippy, delegated by Stuart 2026-10-18; gate round 1 wording decided by ui-architect-v3): When a slash command is refused as `UnsupportedArguments` (FR-032): if the first word after the command IS one of that command's own verified subcommands but further text follows it (for example `/advisor on now`), the refusal MUST read `/{name} {subcommand} doesn't take more text yet. Try /{name} {subcommand} on its own.`; otherwise, when the matched builtin command carries one or more verified subcommands at all, the refusal MUST list them by name instead of the generic wording: `/{name} takes one of: {sub1}, {sub2}, ....` (for example `/advisor takes one of: on, off, status.`). A command with no verified subcommands at all (an unknown name, or a command like `/switch` whose one argument is a free-form token rather than a fixed table) MUST keep the existing generic refusal (`/{name} doesn't support arguments yet. Try /{name} on its own.`).
- **FR-082** (new, 2026-10-18, issue #938 item 3, gate follow-up from PR #923/#917, still open after #954/#947; ui-architect-v3 roundtable decision record): A short notice (`NoticeRow.tsx`, under the long-notice threshold and carrying no embedded line break) MUST let its one-line summary wrap across lines instead of truncating with an ellipsis, so a notice whose text happens to sit close to that threshold is never cut off; it MUST NOT gain a chevron/expand control (there is nothing behind one once the whole text is already visible wrapped).
- **FR-083** (new, 2026-10-18, issue #938 item 5, gate follow-up from PR #923/#917, still open after #954/#947; Decided, Skippy, delegated by Stuart 2026-10-18; gate round 1 wording decided by ui-architect-v3): The Settings screen's Advisor role description (`ModelRolesSection.tsx`) MUST mention how a Session's advisor is turned on (`/advisor on`), alongside its existing fallback-to-Slow wording: "Reviews a Session's turns while the Advisor is on (/advisor on); falls back to Slow."
- **FR-084** (new, 2026-10-18, issue #991, gate follow-ups from #941 part 1/PR #979; amends
  FR-067's Stage row; renumbered from a provisional FR-081 once #938/PR #996 claimed FR-081 to
  FR-083 on `origin/main` first): A multi-agent Stage row (FR-067) MUST sync its disclosure open
  **upward only** -- it MUST still auto-open while any of its own agents is running, failed,
  cancelled, or exited, but once open (by that auto-open or by the user), it MUST NOT auto-close
  itself again on settling all-success; only the user's own toggle may close it, matching the
  existing per-turn Subagent chain row's rule (FR-068). This also guarantees a keyboard user's
  focus already inside an open Stage's content is never silently dropped to `<body>` by this
  specific automatic collapse (WCAG 2.4.3): the only way the row closes is the user's own
  activation of its own trigger, which already holds focus at that moment. A SEPARATE,
  pre-existing focus-loss path is explicitly OUT OF SCOPE here (gate round 1, 2026-10-18): a
  solo Stage's own body swaps for a member list the instant a second agent streams into the
  same Stage, which can still unmount whatever was focused inside it; tracked as a follow-up
  (issue #1001), not fixed by this requirement. A Stage row's and the Subagent chain row's own
  manual-toggle state MUST survive a remount of the row (a session switch, where a different
  Session's own row set replaces this one through ordinary keyed-list reconciliation), keyed
  per session and per row -- scoped to Stage and chain rows only; a tool-call group row and a
  thought-run row still reset their own disclosure on remount, unchanged by this requirement. A
  user's own manual CLOSE MUST NOT be overridden by that Stage later failing (the user's choice
  wins permanently over any later auto-open condition; the failure still surfaces through the
  closed Stage's own header -- its red icon and "N done, M failed" roll-up show regardless of
  expand state -- the chain row's own roll-up when the turn has 2 or more Stages, and the
  screen-reader-only settle announcement; there is no toast, decided gate round 2). A toggle
  attempted on the chain row before it has mounted with a real row id (the row id is missing
  only while the turn has no Stage at all yet) is dropped by design -- this only ever happens
  while `stages.length < 2`, the same range the chain row renders nothing at all for (FR-068's
  own gate, which also covers a turn with exactly one Stage, where the row id IS already
  defined), so there is never a visible trigger to have toggled either way.
- **FR-085** (new, 2026-10-18, issue #989, filed by the #941 lane from PR #979; amended gate
  round 1, then gate round 2, then gate round 3, `agent://Main`, 2026-10-18): A subagent's
  async-result frame (`details.jobs[]`) MUST only ever resolve the specific `subagent` item that
  issued the matching tool call, never an unrelated item from a different Stage that happens to
  share the same subagent `name`/job `label`/`id` string, for Stages that run one after another.
  A custom `async-result` message's jobs MUST be applied exactly ONCE (on `message_end` only --
  matching the already-once-per-message history replay path), not once per
  `message_start`/`message_end` pair; a `message_end` IS guaranteed for every such message
  (confirmed from the real installed omp binary's own source, not merely assumed from a
  fixture). An async-result message MUST NOT build a Notice/advisory/agent-message item at any
  frame (real omp always sets `display: true` on it, which would otherwise leak a stray Notice
  row). A row only becomes **settled** (permanently ineligible for any further match) once a job
  carrying a REAL result (`resultText`, `errorText`, or `schema.data`) resolves it -- a job with
  none of those (the `wait` tool's bare completion shape) MUST NOT settle the row, so a later,
  genuinely-real job for the same `job_id` can still apply. Among still-unsettled items,
  candidates MUST be ranked by three tiers, each only a tie-break for the one before it: (1) a
  still-Running row beats one already ended by its own batch result (Error/Cancelled/Done
  without ever getting a real async result); (2) a `job_id` match beats a label-only match, but
  ONLY between two rows that are BOTH still Running (a `job_id` match from a non-Running row
  must never out-rank a label-only match); (3) the latest `started_at` wins any remaining tie. A
  single job entry MUST resolve at most one item per async-result frame. **Known, accepted
  limit**: any overlap of two same-name jobs whose own async-result is still outstanding, both
  still Running (tiers 1 and 2 both tie), can still have their results swapped by tier 3's
  best-effort `started_at` guess -- this frame carries no real correlation key to settle it for
  certain; the real fix is #712's `parentToolCallId`, not yet wired up. This requirement's
  guarantee therefore holds for sequential Stages only.
- **FR-086** (new, 2026-10-18, issue #862, bug: the Rust Conversation history list hid any
  Conversation whose first user message started past the build's old fixed 8 KB preview-scan
  window; renumbered from a provisional FR-087 once #1003 claimed FR-085 on `origin/main`
  first): Listing a Session's Conversations MUST show every Conversation file that has at least
  one `role: 'user'` message, whatever byte offset that message starts at and whatever its
  content -- an image-only message, or one with an empty or missing `content`, still counts as
  "found" (Decided, Skippy, delegated by Stuart 2026-10-18, gate round 1): the row MUST still be
  listed, with an empty `preview`, never with the scan instead continuing past it looking for a
  later, text-bearing message. Finding it MUST stream complete JSONL lines (never parse a line
  out of a fixed-size byte buffer that can cut it off mid-record) up to a bounded hard cap on
  total bytes actually read from the file itself (64 KiB, Decided, Skippy, delegated by Stuart
  2026-10-18; research.md decision 21), so a multi-megabyte Conversation file stays cheap to
  list; reading MUST stop the instant the first user message is found rather than continuing on
  to the cap, so the common case is cheaper still. A Conversation whose cap is reached before a
  user message is found MUST still be listed -- its title (OMP's own fixed-width,
  always-first-line `type: "title"` slot, well inside the cap) with an empty preview -- rather
  than being hidden; only a Conversation that reaches real end-of-file within the cap with no
  user message anywhere is skipped, unchanged from the existing "no user message" rule
  (data-model.md). Electron (`src/main/conversations.ts`) is unaffected and gets no fix: it
  is being retired (R13) and keeps its existing fixed-window behaviour.
- **FR-087** (new, 2026-10-18, issue #1000, ui-architect-v3 ruling at PR #999's own gate;
  amends FR-067/FR-084's Stage row; renumbered from a provisional FR-086 once #1006 claimed
  FR-086 on `origin/main` first for issue #862): Once a turn has two or more Stages (FR-068's
  own `totalStages`, read live -- the turn's own currently-known Stage count, which may still
  grow), a Stage row (FR-067) MUST NOT auto-open merely because one of its own agents is
  running. Only a failed, cancelled, or exited MEMBER still auto-opens it, and it MUST do so the
  instant that member settles, even while a sibling member in the same Stage is still running --
  waiting for the whole Stage to finish before opening is not sufficient (Decided, Skippy,
  delegated by Stuart 2026-10-18, UI architect's suggested fix). The per-turn Subagent chain
  row (FR-068) already carries the live running overview for the whole turn once it reaches
  two Stages, so a turn's running agents are no longer shown expanded twice over (once in the
  Stage row in place, again in the chain row). A turn that currently has only one Stage (a
  later Stage has not started streaming yet) is unaffected and keeps FR-067's own existing
  running auto-open, since no chain row exists yet to carry an overview for it; the instant a
  second Stage's own first item streams in, every Stage in the turn, including one already
  auto-opened while running, is reclassified multi-Stage, but FR-084's own upward-only rule
  means an already-open Stage never closes because of that reclassification. Concretely: a
  turn's first Stage always runs alone, so in a genuinely live turn it opens under the
  single-Stage exception and then stays open for the rest of that mount's life once later
  Stages arrive (the upward-only latch); a FRESH mount of the same turn (reopened history, a
  remount) instead renders every Stage already knowing the turn's final Stage count in one
  single render, so a first Stage that never itself had a failed/cancelled/exited member starts
  CLOSED there, same as any other untouched Stage in that turn -- this is not a regression, it
  is the same auto-open condition evaluated once against the turn's own already-known shape,
  with no earlier single-Stage render to have latched anything from. A user's own manual toggle
  on a Stage this requirement exempts from auto-open still opens and closes it exactly as
  before (FR-084 unchanged), and once opened that way also never auto-closes.
- **FR-088** (new, 2026-10-18, issue #911, confirmed live during #570's own gate round 1;
  amends FR-008): A tool call the user Stops mid-flight -- its own `tool_execution_end`
  reporting `isError:true` only because Refract's own per-turn abort-request signal was set
  when it arrived, never because the call's own output happened to match stop-related wording
  -- MUST settle to a NEW, separate `cancelled` status: a stop-circle icon (the same shape
  `subagentStatus.tsx`'s own subagent `cancelled` already uses), a muted "Stopped" label, and
  NO Error line, never FR-008's own `error` status or red treatment a genuine failure gets. A
  multi-call group with a stopped member and no failed member MUST settle its own header to
  the same neutral `cancelled` status (ranked between `interrupted` and `done` in FR-008's own
  worst-state order; a genuine `error` anywhere in the group still wins), with an "N stopped"
  count joining the existing "N failed"/"N interrupted" counts in the meta slot, in the same
  neutral colour "N interrupted" already uses. "Show tool calls" off MUST hide a cancelled-only
  group exactly as it hides a plain `done` one; FR-008's existing force-visible rule for a
  failed/interrupted group is unchanged and does not extend to `cancelled`, since nothing is
  known to have gone wrong. This status is reached only through Refract's own per-turn signal
  (set only while a turn is genuinely in flight -- `Working`/`NeedsYou` status AND an odd
  `turn_generation` -- when the user's own Stop click sends OMP's `abort` command; cleared on
  every new turn, on process exit, on a fresh launch/attach, and if the abort itself failed);
  a genuine tool failure in the same turn or any later turn MUST still settle `error`. A
  subagent still running under a stopped `task` batch call MUST settle `Cancelled` the same
  way (gate round 1, item 4), even when OMP's own per-agent progress entry says nothing of the
  kind. **Known limitation** (gate round 1, item 5, Decided): reopening a Conversation from
  history has no persisted signal for this and MUST NOT guess one from the call's own error
  text -- a Stop-cut-short call reopened from history reads `error`, not `cancelled`. The
  `prompt_result{status:"aborted"}` notice reads "Turn stopped." (gate round 1, item 6,
  Decided), not OMP's own "aborted" term; the subagent `Cancelled` word and the `ask` tool's
  own "Cancelled" wording are unchanged (both have sources other than the user's own Stop
  click, confirmed by code: `map_progress_status`'s own direct OMP-wire-string mapping, and an
  `ask` call cancelled by the process/Conversation ending with no answer, respectively).
- **FR-089** (new, 2026-10-18, issue #1008, ui-architect-v3 gate on PR #1007/#1000; gate round 1
  remediation 2026-10-18, Main; amends FR-079, FR-068): A Stage with ANY member settled `failed`
  MUST show the same error-coloured label text a failed tool call already shows (FR-061's own
  `text-severity-error` rule) -- even while a sibling member is still running (never derived
  from the Stage's own overall running/failed/cancelled/exited priority order, which would
  otherwise delay the red label until the whole Stage settles) -- on both the in-place Stage row
  (FR-067) and the per-turn Subagent chain row's own terse per-Stage summary line (FR-068),
  amending FR-079's green-only rule, which covered only the finished case and left a failed
  Stage's own label the default colour. Each Stage's own "Stage N" text in the chain row
  (FR-068) MUST additionally be a real, keyboard-reachable button with the accessible name "Go
  to Stage N" (plus its own label when one was computed, e.g. "Go to Stage 5, Finish the
  remaining Story559 polish and run the fail probe.") -- gate round 1 fix (item 6): the bare
  "Go to Stage N" form alone did not distinguish two Stages a screen reader user has not yet
  opened either one of. This button MUST render only while its own Stage row is currently
  `'visible'` under the existing "Show tool calls"/"Show thinking" view filters (FR-008's own
  `rowVisibility`) -- gate round 1 fix (item 1, High): "Show tool calls" off can drop a settled,
  problem-free Stage's own row entirely, leaving nothing to jump to; a hidden Stage's own label
  stays the original, non-interactive text instead. Activating the button (click or Enter) MUST
  scroll ONLY the transcript's own scroll viewport (never any other scrollable ancestor) so that
  Stage's own row lands near the viewport's own top edge (a small margin below it, never
  centred -- gate round 1 decision, item 2), open it through the same persisted manual-open
  mechanism FR-084/#991's upward-only disclosure already reads (so a jump counts as the user's
  own deliberate open, surviving exactly as a manual toggle already does, including across an
  unmount/remount the view filters above can themselves cause), and move keyboard focus to that
  Stage row's own trigger without re-triggering the browser's own native focus-scroll.
- **FR-090** (new, 2026-10-19, issue #1001, found by the accessibility auditor at PR #999's own
  gate; amends FR-067): A Stage row (FR-067) that gains a second member while keyboard focus
  sits inside its own one-agent content MUST NOT drop that focus to `<body>` once the content
  swaps from a bare member body to the multi-member Spine list (WCAG 2.4.3). Decided (Skippy,
  delegated by Stuart 2026-10-18, then 2026-10-19, Clarifications above): the Stage's own
  trigger is the fallback focus target when the removed content held focus -- the issue's own
  preferred no-remount alternative (pre-wrapping a one-agent Stage's body in the same Spine-list
  shape a joining second member would need) was considered and rejected: it either draws the
  Spine's own rail/indent for every one-agent Stage (a permanent, unrelated visual regression)
  or leaves the first member looking different from every later one forever, contradicting this
  same requirement's own "never switch element type between solo and multi members" rule. Focus
  MUST be moved synchronously (no externally observable frame where `document.activeElement` is
  `<body>`) the instant the transition is observed with focus known to have been inside the
  removed content.
- **FR-091** (new, 2026-10-19, issue #741, Stuart's own decision record,
  `issuecomment-6266024041`; amends FR-041/FR-064): The message box's bottom row MUST show a
  role chip immediately before the Model picker (FR-064): a small ghost button naming the
  Session's current OMP model role as text plus a provisional per-role icon (`aria-hidden`, an
  `sr-only` "Role: " prefix, a hoverable/focusable tooltip, colour never the only cue -- no role
  colour at all until #714). The chip MUST read **Custom** while the Session is pinned to a
  hand-picked model (`set_model`/`cycle_model`/a direct `/switch <model>` token), and that pin
  MUST be persisted (the Session registry's own `pinnedModel` field, not only held in memory)
  so it survives a full app restart with the same data directory; an old registry with no such
  field reads as not pinned. The chip MUST read **Fallback**, with a tooltip stating OMP
  switched models after repeated failures and this is not the user's saved choice, whenever the
  Session's latest `model_change` entry carries `resolvedModelIsFallback: true` -- this MUST
  outrank a stale pin (a Session OMP has since moved off its hand-picked model is no longer
  showing the user's own choice, whatever the in-memory pin flag still says). The chip MUST
  show nothing at all when the role cannot be established, never a guess. It MUST refresh after
  any model change and after a fallback, not only at attach. It is inert today (no click
  handler; #766 wires it up as the role switcher's own trigger). The Session details card's
  model row (part of FR-041's last-known-values row) MUST additionally show a muted "via
  {provider}" second line under the model name, a friendly map of known provider ids with the
  raw id as fallback, built from the `provider` field, never by splitting a display string on
  `/`. Role names, icons, and the provider map MUST live in one shared module so Settings
  (#714), the icon choice (#717), and the role switcher (#766) read the same data Refract's
  composer chip does, rather than four independent copies that could drift.
- **FR-092** (new, 2026-10-20, issue #1050, Decided Skippy, delegated by Stuart 2026-10-19, away
  mode; amends FR-032/FR-033, reuses FR-058's own mirror-overlay mechanism; gate round 1
  remediation corrected the mechanism, gate round 2 corrected the fill/text tokens, gate round 3
  corrected the masking property, the selection highlight and the stacking order, all below):
  while the draft's own leading token (from `/` through the end of its name, including a
  `skill:` prefix) is a command or skill the composer's own `commands` list recognises (the same
  exact-match logic `chat.send`'s own refusal path already applies, never a hard-coded copy of
  the list or its matching rules), the message box MUST show that token as a subtle pill -- a
  dedicated `--command-pill-bg` fill (gate round 1 MEDIUM: the fill itself must also be visibly
  distinct from the composer surface, >=1.4:1 against the effective composer backdrop; gate
  round 2: `--command-pill-bg` is a plain neutral step in every preset, chosen only to clear
  that floor, with NO text-contrast constraint on it), a small radius following `--radius`, the
  token text in a SEPARATE `--command-pill-fg` token (gate round 2: the same hue as
  `--accent-text`, lightened/desaturated only as far as needed to clear 4.5:1 on the fill, 7:1 in
  Dark (high contrast); a plain alias of `--accent-text` itself in presets where that already
  clears both floors; gate round 3: Dark/Obsidian's own hue had drifted 15-25 degrees off
  `--accent-text`'s real measured hue, corrected), no border -- drawn by a mirror sitting UNDER
  the real `<textarea>` (the "highlight-within-textarea" technique, gate round 1 HIGH: the
  mirror renders the WHOLE draft visibly, the textarea itself goes `[-webkit-text-fill-color:
  transparent]` (gate round 3 HIGH, IME: NOT the `color` property -- masking via `color` also
  hid anything else that reads it, such as an IME composition underline; `color` itself stays
  real) with an explicit `caret-color` and a real `::selection` fill (dedicated `--composer-
  selection-bg`/`-fg` tokens; gate round 3 HIGH: round 1/2's `::selection` rule set only a text
  colour with NO background, which left the highlight completely invisible -- an author
  `::selection` rule leaves any UNSET property at the element's own ordinary value, never the
  UA's special highlight; gate round 5, test review: `--composer-selection-bg` is a TRANSLUCENT
  accent-text tint, not an opaque alias of `--accent` -- the opaque fill happened to measure
  EQUAL to `--command-pill-bg` in Nordic Frost/Cyber Amber, painting an invisible highlight over
  a selected pill; `--composer-selection-fg` stays a plain alias of `--accent-foreground`,
  restored via `color` plus `-webkit-text-fill-color: currentColor`) UNCONDITIONALLY, not only
  while a token is present, so the native caret, the native selection highlight and IME
  composition keep painting on the real control, on top of the mirror -- the original opaque-
  overlay-on-top design hid all three. The Send/Stop button container MUST stay clickable while
  the pill shows (gate round 3 CRITICAL: it previously had no `z-index`, so the textarea's own
  positioned stacking context painted over it); it now carries its own `z-[3]`, above the
  textarea's `z-[1]` and the ghost-text/chip mirrors' `z-[2]`. No line-height change and no caret
  movement; text after the token (the command's own arguments) MUST stay plain. The message box
  MUST also set `spellCheck={false}` for as long as that leading token is recognised, reverting
  the instant it stops matching (deleted, edited into an unrecognised name, or the draft no
  longer starts with `/`) -- a `<textarea>` cannot exclude part of its own text from spellcheck,
  so a recognised command's own arguments go unchecked too while it shows. An unrecognised
  leading token (e.g. `/zzz`) MUST show no pill and leave spellcheck unchanged. This is visual
  only: the textarea's own accessible name and value are unaffected.
- **FR-093** (new, 2026-10-20, issue #1077, Stuart's own grill session, 2026-10-20; amended
  2026-10-20, gate round 1, Main, items 1-2/6-7/9; amends FR-067/FR-068's own Subagent chain and
  Stage rendering, and `SubagentBody`'s own Prompt/Result rendering unchanged by FR-008/FR-061,
  which never applied to subagents): Expanding a Stage row (solo or multi-agent) or a subagent
  row's own member content, wherever `SubagentBody` renders, MUST show only the goal, not the
  full Prompt/Result inline. Inside a Stage, a member's own goal is suppressed only when its OWN
  task() call genuinely carried a batch context (correlated by that call's own id, not by
  checking the member's own item alone -- the wire stamps a call's shared context onto only that
  call's first-listed item, so a later member of the SAME context-bearing call must still
  resolve to "has a context" through that correlation); a Stage with a context MUST show it once
  via `StageContextBrief` (FR-067), ordered before its own "Uses:" line, never duplicated per
  member. A context-less solo Stage's own goal instead renders at the Stage level, in that SAME
  position (before "Uses:") -- the first lines of its own task, Markdown heading markers and a
  leading "Goal:" prefix stripped on the first line, heading markers and blank lines stripped
  throughout every later line, clamped visually to 3 lines (`line-clamp-3`) and capped at 1500
  Unicode code points (a DOM-size guard only, never splitting a multi-code-unit character) --
  with the untruncated task reachable once the toggle below is open. A context-less
  multi-agent Stage's own member likewise shows its own goal, independently of its siblings. A
  failed, cancelled or exited solo Stage MUST additionally keep its own one-line failure reason
  visible next to its goal (the same result-summary text a multi-agent member's own row already
  shows unconditionally), not only reachable behind the toggle. The Prompt and (once known)
  Result MUST sit behind a text link reading "See input & output", "Hide input & output" once
  open, each with an `aria-expanded` and `aria-controls` pointing at their container, and an
  `sr-only` suffix naming the owning agent (every sibling link otherwise reads identical visible
  text, ambiguous to a screen reader user) -- `Markdown.tsx`'s `MermaidBlock` "Show source"
  toggle is the cited, reused disclosure shape (ADR 0003), and gains the same Escape-to-close
  and correct focus ring as every other caller of it. While the agent still has no result, the
  link reads "See input"/"Hide input" (no "& output") instead, matching `resultBlock`'s own
  existing presence gate for the "Result" heading. The toggle MUST start collapsed every time
  its own row (re)mounts, with no remembered state across a collapse-then-reopen. Closing the
  toggle (Escape) while keyboard focus sits on the trigger itself OR deep inside its own content
  MUST move focus back to the toggle link (the same WCAG 2.4.3 hazard issues #991/#1001 fixed
  one level up, for a Stage's own trigger); a nested control's own Escape handling (a Tooltip's
  own dismiss, WCAG 1.4.13) MUST win the first press.
- **FR-094** (new, 2026-10-20, issue #1067, Stuart's own `grill-with-docs` session, 2026-10-20;
  amends FR-011/FR-012; amended gate round 1, Main, 2026-10-20, DECIDED item 1: "blank" now means
  `text === ''` exactly, not merely whitespace-only -- a space or a Shift+Enter-inserted newline
  is a real draft, so Enter never promotes over it): With the composer blank (the exact empty
  string, no pending images, text chips, or file attachments, and no attachment read still in
  flight, PR #723's `pendingAttachmentReads` guard) and at least one queued `followUp` message,
  Enter (no Shift, not composing) MUST send the oldest queued follow-up exactly as its own "Send
  now" chip (FR-012) would, reusing the same single-flight guard so a fast double Enter cannot
  double-send; a repeat Enter MUST send the next queued follow-up. Queued `steering` messages
  MUST be skipped; with only steering queued, Enter on a blank composer MUST do nothing. This
  rule MUST NOT apply while the slash menu is open, an IME composition is in progress, or a
  ghost-text suggestion (FR-058) is showing. While the rule applies, the composer's hint MUST
  read "Enter sends the next queued message" followed by the ordinary hint text, reachable
  through the textarea's `aria-describedby`, and sending this way MUST announce "Sending now…"
  exactly as the chip's own button does. The Send button's own `aria-keyshortcuts` and tooltip
  MUST NOT claim Enter sends the (empty) draft while the rule applies. Shift+Enter is unaffected.
- **FR-095** (new, 2026-10-20, issue #1069, Stuart's own `grill-with-docs` session, 2026-10-20):
  The Model roles section of Settings MUST show one provider segmented control above the
  chat-role list, built from the shared `ToggleGroup` (ADR 0003, the same segmented-filter pattern
  `ManageSessionsToolbar.tsx` already uses), with one segment per provider present in the loaded
  chat model catalog and no "All" segment. The switch MUST start selected on the provider of the
  Default role's current model, or the first provider in catalog order when Default's model is
  unset or not found in the catalog. Changing the selected provider MUST re-filter every chat
  role's own model dropdown (FR-096) to that provider's models only; it MUST NOT affect the five
  model-kind roles (Image, Web, Speech, Dictation, Judge), whose own dropdowns are unfiltered and
  unchanged (FR-099).
- **FR-096** (new, 2026-10-20, issue #1069): A chat role's model dropdown MUST list only the
  selected provider's models (FR-095), each item showing the model's display name alone, with no
  provider shown in parentheses, since the list is already filtered to one provider.
- **FR-097** (new, 2026-10-20, issue #1069): A chat role whose current model belongs to a provider
  other than the one selected on the switch (FR-095) MUST keep showing that model's real display
  name, with a small muted "via {provider}" tag beside it; it MUST NOT be blanked, and MUST NOT
  fall back to a raw, unresolved selector string the way an unrecognised value does today, whenever
  that model can be resolved in the full (unfiltered) catalog. Picking a new model for that role
  still only offers the selected provider's own list (FR-096).
- **FR-098** (new, 2026-10-20, issue #1069; amends FR-041/FR-064's trigger text, Model roles
  section only): Each chat role's model-picker trigger MUST show the model's display name only --
  no provider prefix (superseding today's raw `provider/model:level` fallback for this section) and
  no trailing `:level` suffix; the role's chosen reasoning level is shown only by its own radio
  group (FR-099), never glued onto the trigger text.
- **FR-099** (new, 2026-10-20, issue #1069): Each of the 10 chat roles (Default, Smol, Slow,
  Vision, Plan, Commit, Tiny, Memory, Task, Advisor) -- never the 5 model-kind roles (Image, Web,
  Speech, Dictation, Judge) -- MUST show its own named radiogroup (`aria-labelledby` the role's own
  label) offering seven reasoning levels: Inherit, Off, Minimal, Low, Medium, High, Extra high.
  Inherit MUST always be enabled and MUST write no `:level` suffix; every other level MUST be
  enabled only when the role's current model itself supports it (`reasoning`/`thinking` fields read
  from `omp models --kind chat --json`, threaded through `ModelCatalogEntry`): Off whenever the
  model is `reasoning:true`, and each of Minimal/Low/Medium/High/Extra high only when that model's
  own `thinking` array lists it. A disabled option MUST state why (`aria-describedby`), never a
  silently-greyed control with no explanation. Picking an enabled level MUST write it as the role's
  existing `:level` suffix via the existing suffix helpers (`modelRoleSuffix.ts`); picking Inherit
  MUST clear it. (Amended 2026-10-28, issue #1127: a radio that holds keyboard focus MUST NOT
  unmount, so focus never falls to `<body>` (WCAG 2.4.3): the radio for a stored token outside the
  seven levels stays rendered while it holds focus. Selecting such a token once it is no longer the
  role's stored value MUST be a no-op, never a write. A pick refused because the role's model is
  saving, and a pick refused after a Settings remount while the radios' own write is in flight,
  MUST announce that the role "is still saving" (one wording, true for both causes).)
- **FR-100** (new, 2026-10-22, issue #762): A bare `/models` typed in the message box MUST open
  Settings at the Model roles section, clear the draft, and send nothing to the agent. The slash
  menu MUST list it as a native command ("Open model role settings"); the name MUST stay reserved
  so `chat.send` refuses it and no custom command can claim it.
- **FR-101** (new, 2026-10-22, issue #838; amends FR-048): Each agent-to-agent line MUST show a
  direction glyph (a reply bubble for subagent to main, an outgoing bubble for main to subagent, a
  two-bubble glyph between subagents or for a broadcast) and its sender and recipient in the
  `--agent-message` colour (the theme's accent text colour, `--accent-text`, amended issue #1877; lightened one step only in Dark and Obsidian, where plain accent text misses 4.5:1 on the row hover), with the main agent always named "Main agent" and an sr-only "Agent
  message from X to Y" as its accessible label; the preview and expanded text keep their normal
  colours. The direction MUST come from the message's own `fromParent` flag when OMP reports it
  (`irc:incoming`), falling back to the sender and recipient names. A main-agent
  `write agent://<id>` call with a message MUST render as a main-to-subagent line, ending any run
  of grouped tool calls and never hidden by "Show tool calls"; its status glyph replaces the
  bubble while running, failed, interrupted or stopped, a failed write reads "failed" in the
  error colour, and expansion shows the full message and "View full call".
- **FR-102** (new, 2026-10-23, issue #1200): Opening any pull request, however long its
  description, comments, or review comments (including wide tables, code blocks, and unbroken
  strings), MUST never change the app layout: the app frame MUST always fill the window with no
  band below it, the pull request list column MUST always render, and only the detail column MUST
  scroll, with exactly one vertical scrollbar. Keyboard scrolling MUST stay inside the detail
  column. This MUST be checked on a long pull request at 1920x1080 and 1280x720.
- **FR-103** (new, 2026-10-23, issue #1205; amends FR-023, FR-038): Showing a stopped session
  MUST NOT start its agent. Every passive path follows this rule: a Session-row click, Ctrl+click
  into a Split, a notification click (FR-027), and restoring saved panes at Refract start. The
  session's current conversation history MUST be read from OMP's saved session file (the
  session's `currentConversation` under its `sessionDir`) with no `omp` process, and MUST render
  through the same transcript as a live session. When that file is missing or empty, Refract
  MUST say so plainly (FR-024). The existing stop banners for a crashed, failed, or
  missing-worktree session (FR-034, FR-035) are unchanged.
- **FR-104** (new, 2026-10-23, issue #1205): Only an explicit action MUST start a stopped
  session's agent: **Start agent** (FR-105), sending a message, or the existing **Resume**
  action. Sending a message to a stopped session MUST start the agent, wait until it is ready,
  then send the message, so nothing typed is lost; the composer MUST stay usable while the
  agent is stopped.
- **FR-105** (new, 2026-10-23, issue #1205): While a shown session's agent is stopped (and no
  stop banner from FR-034 or FR-035 applies), a quiet bar directly above the composer MUST read
  "Agent stopped" and offer a **Start agent** button and a **Don't show again** text button. The
  bar MUST be text, never colour alone, and MUST NOT be a live region, so opening a stopped
  session announces nothing extra. **Start agent** MUST be a real button reachable by keyboard.
  The bar MUST disappear once the agent starts. When a FR-034 or FR-035 stop banner applies
  (crashed, failed to start, worktree missing), that banner replaces the bar and the bar MUST
  NOT show alongside it.
- **FR-106** (new, 2026-10-23, issue #1205): The "Starting agent" notice MUST show only while an
  agent is actually being started, never for a session that is only being shown, and starting
  MUST be announced to assistive technology exactly once.
- **FR-107** (new, 2026-10-23, issue #1205): Settings MUST gain a **Sessions** section with a
  toggle "Show the Agent stopped bar", on by default, persisted in `settings.json`. **Don't show
  again** on the bar MUST turn the same setting off and show a toast confirming it, with an
  **Undo** action that turns it back on. The setting MUST only hide the bar (FR-105); it MUST NOT
  change FR-103 or FR-104: a stopped session always opens history-only, and with the bar hidden,
  sending a message or the Session row's **Resume** action starts the agent.
- **FR-108** (new, 2026-10-26, issue #526): While a session is working or needs the developer,
  its session-list row's second line MUST be its **Activity line** in place of the branch, for
  every session including one open in a chat pane; otherwise the line MUST show the branch as
  before. Start progress, Terminated unexpectedly and Archived (#567 decision 9) keep their
  precedence over it. The text MUST come from spec 004's shared `deriveActivity()` (FR-036),
  with the todo line shown whatever the Todo panel's pin state.
- **FR-109** (new, 2026-10-26, issue #526): Main MUST emit `session:activity` with `{ sessionId,
  activity }` for every session with a live agent, not gated by visibility, at most once per
  second per session with a trailing update, and include the same `activity` on
  `SessionSummary` so the first `sessions.list()` is already correct. `activity` holds only
  `runningSubagents`, `todo` (`{ number, total, content }` or `null`), `latestIntent`,
  `latestTool`, `retry` and `compacting`; it MUST NOT carry transcript items, tool output or file
  contents, MUST NOT be logged, and MUST NOT trigger a `session:list-changed` refetch.
- **FR-110** (new, 2026-10-26, issue #526): The Activity line MUST be one line of muted text
  that truncates with an ellipsis and never wraps, MUST hold each text at least 600 ms (shared
  with the banner), MUST NOT be a live region, and MUST NOT animate when `prefers-reduced-motion`
  is set. Its full text MUST lead the Session details card and the row's accessible description
  (#567 decision 16). It MUST NOT rely on colour alone.
- **FR-111** (new, 2026-10-26, issue #526): Settings > Appearance MUST gain "Activity text", a
  Plain | Playful choice, default Plain, persisted in `settings.json` and applied live to both the
  Activity line and spec 004's banner (spec 004 FR-041).
- **FR-112** (new, 2026-10-27, issue #730): The right pane's icon rail, and the launcher shown
  when no panel is open, MUST list the hosted panels in one **panel order**. The default order is
  Git changes, File explorer, Subagents, Side chat, FDB Knowledge, Agent Builder. The tab bar is
  NOT reordered by it: tabs keep their open order (Stuart, 2026-10-27, grill Q1).
- **FR-113** (new, 2026-10-27, issue #730): The user MUST be able to move a rail button by
  pointer drag (after about 6 px of movement, so a plain click still toggles the panel, with an
  insertion marker while dragging and Esc cancelling) and by the keyboard alternative
  `Alt+Shift+Up` / `Alt+Shift+Down` on the focused button (WCAG 2.5.7). A move is announced
  politely ("Git changes, position 1 of 6"), the moved button keeps focus, and reduced motion is
  respected. There is no context menu alternative (grill Q3).
- **FR-114** (new, 2026-10-27, issue #730): The panel order MUST persist as
  `Settings.rightPane.panelOrder` (an array of panel ids) through the existing right-pane writer
  and Rust store (spec 024). On load, saved ids this build does not register are kept in the saved
  array but not rendered, and registered panels missing from the saved list are inserted at their
  default slot, not appended. Only the user's own moves change the saved order.
- **FR-115** (new, 2026-10-27, issue #730): Settings > Right pane MUST offer "Reset panel order",
  restoring the default order.
- **FR-116** (new, 2026-10-27, issue #730): The reorder behaviour (pointer drag, keyboard move,
  announcement, insertion marker) MUST be one list-agnostic hook and component set in
  `src/renderer/components`, so #638 (rearrange repositories) reuses it rather than a second
  implementation. The rail is its first consumer.
- **FR-117** (new, 2026-10-27, issue #1236; amended 2026-11-05, issue #1663): In the chat transcript, a
  short assistant text (at most 3 lines AND at most 280 characters, trimmed) that is
  followed later in the same turn by a tool call, a subagent row, or another assistant text MUST
  render as a closed `CollapsedLine` row labelled "Note", its first line (Markdown markers
  stripped) as the summary, with an icon distinct from the thought row's. A longer assistant text
  renders expanded as a normal reply even when more of the turn follows it. The turn's last assistant
  text, and any text with only thinking after it, renders as a normal reply. The subagent panel's
  own rendering is unchanged.
- **FR-118** (new, 2026-10-27, issue #1236): A block renders as a normal reply while it streams and
  becomes the row when a later item follows it, without moving focus or re-announcing its text. An
  expanded row body over about 8 lines MUST clamp with a keyboard-reachable Show more button
  (`aria-expanded`); the final reply MUST never clamp.
- **FR-119** (new, 2026-10-27, issue #1250; amends FR-046): The settled turn total line MUST be
  shown only when the Setting `showFinishedTurnTimes` is on (default off; Settings > Chat, "Show
  finished turn times"). While the Setting is off, a settled turn renders no total line, visual or
  screen-reader (the sr-only "Turn took Ns" included); the running turn's live-ticking total MUST
  show whatever the Setting says, and disappears when the turn settles. The Setting applies live to
  every open Session and persists with the other settings (`settings.setShowFinishedTurnTimes`,
  contracts/ipc.md). The turn-time readout chip, and per-tool, thought-run and subagent durations,
  are unchanged.
- **FR-120** (new, 2026-10-31, issue #1285; amends FR-103, FR-105): When a turn ends stopped and
  the composer becomes disabled while the textarea (or the page body) holds focus, focus MUST move
  to the first enabled button of the stop banner, or to the banner itself (`tabIndex` -1, labelled)
  when it has none, and MUST NOT stay on `<body>` (WCAG 2.4.3). When the composer is enabled again
  and focus is on the banner or on `<body>`, focus MUST return to the textarea; focus anywhere else
  MUST be left alone. Each transition has one helper and one call site: `stopAndRestore` focuses
  the composer exactly once. The composer's resting and focus outline in Dark (high contrast) were
  measured against 3:1 (WCAG 1.4.11): focus ring 15.42:1, resting border 9.54:1, control border
  5.27:1, so no theme token changes. Converge route; spec 092 records the folder choice.
- **FR-121** (new, 2026-11-05, issue #1648; amends FR-047): A `command-output:` notice (a user-run
  slash command's reply) MUST render its body through the shared chat `Markdown` renderer
  (`variant="chat"`), so code blocks, tables, lists and headings format. Its collapsed summary is the
  first content line with code fences and Markdown markers stripped, never the raw fence. Startup,
  warning and error notices are unchanged, and `computeTurnEnd` still skips command-output notices.
- **FR-122** (new, 2026-11-05, issue #1648): A `command-output:` notice whose text parses as a
  `/usage` reply (a `Usage (4m ago)` header, then provider windows with per-account rows) renders as a card built from the shared
  `Card` and `ProgressStrip`: a header with the fetched-at age, then one row per provider and limit
  window with provider and plan, window, used amount, and a bar with the percentage left whose colour
  follows the state roles (ok, warning near the limit, error at it). The bar is a labelled
  `role="progressbar"` with `aria-valuenow`/`min`/`max` and a visible text label, so state is never
  colour alone. Output that does not parse falls back to the Markdown rendering of FR-121, never raw
  text. The expand/collapse keyboard behaviour of `CollapsedLine` is kept.
- **FR-123** (new, 2026-11-05, issue #758; amends the file-link behaviour of #610): A tool-row write
  path, an edit diff header and Markdown inline code MUST all decide "is this a file link" through
  the one predicate `isLinkableFilePath` in `src/renderer/lib/linkify.ts`, applied inside
  `FileLinkButton` so no caller can bypass it. It is false for an empty string, any `scheme://` target
  (OMP virtual targets such as `xd://`, `agent://`, `local://`, and `file://`), a `~`-prefixed path, a
  `$VAR` or `%VAR%`-prefixed path, and a UNC path (`\\host\share` or `//host/share`); a drive letter
  (`C:/`) is not a scheme. A refused target renders as the plain-text span `FileLinkButton` already
  uses outside the worktree: no underline, no button, not focusable, no tooltip, no toast. Relative and
  in-worktree absolute paths, with or without `:line`, are unchanged. Making virtual targets useful
  links is out of scope.
- **FR-124** (new, 2026-11-09, issue #1741; amends FR-042 and spec 038 FR-006): In the Pull requests
  view, a Markdown image nested in a link (`[![alt](img)](link)`, e.g. the Dependabot badge) MUST go
  through `resolveImage` like any other PR image and render inside the link, so clicking it opens the
  link; the alt text (never a second anchor) is its loading and failure fallback. Without
  `resolveImage` (chat) and while streaming, a linked image stays its alt text. The backend allow-list
  adds `dependabot-badges.githubapp.com` and accepts `image/svg+xml` from that host only (ADR 0004
  amendment); the CSP does not change.
- **FR-125** (new, 2026-11-09, issue #1159; amends FR-029): The Delete flow's refusal and recheck
  behaviour is hardened. (a) Every path in a refusal or holder message is shown through
  `normalize_git_path`, never as a raw `..\` or forward-slash path. (b) A containment lstat failure
  that is not "not found" (`ContainmentCheck::Unreadable`) has its own "could not check" message in
  the holder preflight, never the "resolves outside Refract's worktree folder (likely through a
  link)" wording, and `remove_tree` pins the canonical path resolved on attempt 1 and refuses if a
  later attempt resolves elsewhere, logging each retry with `log::debug!`. (c) The `delete_check`
  uncommitted-file count excludes files git reports as deleted (`D` or ` D`), so a retry after a
  partial delete does not count what Refract itself removed. (d) The leftover-summary walk keeps its
  read guard inside its blocking task, so a dropped IPC future cannot release the guard while the
  walk still runs. (e) In the Delete dialog the open effect starts a new generation, so a stale
  refresh from an earlier open cannot write into a reopened dialog; the confirm label stays "Retry"
  while a retried attempt is deleting; the status line shows a spinner for every busy state and reads
  "Rechecking…" after a refusal; and an unreadable file list reads "Couldn't list the folder's files.
  Delete still removes everything in it." (f) The dialog's error line is the shared `DialogError`
  component in `src/renderer/components`, used by `ConfirmAlertDialog` and `ReviewDialog`.
- **FR-126** (new, 2026-11-11, issue #1856; amends spec 008 FR-020): The Keyboard shortcuts dialog MUST keep
  its header and **Done** button visible at any window height: the shortcut list shrinks to the room left
  inside the dialog's border and scrolls there, through the shared `ScrollArea`, and never draws outside
  it. The list is a tab stop, a named `region`, and scrolls with the arrow, Page, Home, and End keys, with
  its focus ring visible. The shared `ScrollArea` viewport's focus ring is the full-strength `--ring` (3px,
  inset) whenever any `ScrollArea` viewport is focused, so it reaches 3:1 against the dialog backdrop; the shared `DialogContent` is untouched.
- **FR-127** (new, 2026-11-12, issue #1950; amends the #1155 hover Item card): A plain click on a `#123` or
  `owner/repo#123` reference in chat prose whose repository is the Session's Project MUST pin that item in
  the right pane (the Issue panel for an issue, the Pull request panel for a pull request, chosen by the
  looked-up item's kind) and reveal the pane if it is closed, through the same pin path as the header
  controls. Re-pinning the already pinned item focuses the existing pin and opens nothing new. Keyboard
  focus stays in the chat; the pinned panel is never focused by the click. Ctrl-click, Cmd-click or
  middle-click opens the item on GitHub in the system browser and pins nothing. When the lookup fails the
  click opens the item on GitHub. A reference to another repository opens on GitHub. The link carries a type
  icon: neutral until the reference has been looked up (hover, focus or click, or a cached lookup), then
  the issue or pull request icon, coloured by state with the existing tokens. The hover Item card opens with
  the same icon and the word `Issue` or `Pull request`. No lookup runs at render time and none is prefetched
  (#610); lookups stay cached for five minutes per repository and number.
- **FR-128** (new, 2026-11-13, issue #1878, Decided Stuart 2026-11-10 and 2026-11-12; amends FR-091 and
  FR-064's trigger text): The composer's role chip and Model picker trigger are one control
  (`RoleModelPill`). For a Session on a role it MUST show the role's name only (for example **Default**);
  the model name appears nowhere in the visible text and shows only in the control's tooltip, which opens
  on hover and on keyboard focus. A Session whose model the developer picked directly (pinned) MUST show
  that model's name with the pin glyph, never a role name. The **Custom** sentinel (FR-091) is removed: no
  `custom` role id, label, icon or tooltip remains. The control shows the model name only when the role
  cannot be established, never a guess. The role MUST be known from the first paint of a started or
  resumed Session: Rust reads the role from the Conversation file once the process has launched and
  `get_state` has been applied, falling back to the configured `default` when the file names none, and
  emits `session_list_changed`; a pinned Session claims no role. The fix lives in Rust, not in a renderer
  fallback.
- **FR-129** (new, 2026-11-20, issue #2114, Decided Stuart 2026-11-20; amends FR-047): A transcript notice MUST carry an optional source naming where it came from when Refract did not write it. Only a notice raised by an OMP `extension_ui_request` `notify` carries one (`extension`); Refract's own notices carry none. An info notice with source `extension` MUST render with the lucide `Bot` icon and `--accent-text`, and its screen reader level label MUST read "Extension:" instead of "Info:". A warning or error notice keeps its severity styling whatever its source. The source MUST persist on the Rust transcript item for the life of the session, including the launch history merge (`merge_history_with_live` keeps a live extension notice), and serialise on the wire so a renderer reload re-reads it; it does not survive a full app restart or reopening a stopped conversation, because OMP never persists `notify` and Refract keeps no transcript file of its own. A repeated-warning collapse MUST keep it. The classification keys on the request's origin only: no extension name, no Skippy-specific code, and no text matching anywhere in the repo.
- **FR-130** (new, 2026-11-22, issue #2027, Decided Stuart 2026-11-22, epic #1990; amends FR-066 and the #1434 option-row fill): On a Question card (the structured form and the one-at-a-time card alike, through the shared `AskChoiceGroup` option-row classes), a selected option row MUST be distinct from a hovered row and from an unselected one. A selected row takes a `--primary`-tinted fill (a 12% mix of `--primary` into `--muted`) and a 2px inset `--primary` left edge; hovering an unselected row keeps the neutral 5% `--foreground` mix into `--muted`, so selected and hovered never share a fill. A selected row keeps its fill while hovered. A selected recommended row keeps its `--severity-success` tint and gains the same `--primary` left edge, so "recommended" (tint, icon and word) and "selected" (edge and mark) are two independent cues, and an unselected recommended row keeps the tint with no edge. Under forced colours (Windows High Contrast) the edge cannot rely on a shadow or tint, so a selected row draws a `Highlight` border; the radio dot and tick remain the non-colour cue. The keyboard focus ring (3px `--ring`) MUST keep painting on a selected row. Both fills are theme tokens (`--color-option-hover-bg`, `--color-option-selected-bg`), never colour literals, and `scripts/check-theme-contrast.mjs` gates `--foreground` and `--muted-foreground` text on the selected fill in every built-in theme.
- **FR-131** (new, 2026-11-22, issue #1989, Decided Stuart 2026-11-22, ADR 0012; amends FR-066 and the structured-dialog rule of the Question entity): Refract MUST own the agent's blocking question tool as a host tool, `refract_ask`, on the ADR 0007 channel beside `refract_checklist`: it is registered through `set_host_tools` for `Role::Root` (`tools_for`, `host_tool_defs`) and its calls arrive as `host_tool_call` frames. OMP puts no timeout on a host-tool call, and Refract MUST NOT apply `RENDERER_TIMEOUT_MS` (`agent_tools/mod.rs:32`) or `MUTATION_TIMEOUT_MS` to it: the call waits for the developer exactly as the developer-approval card (`ask_developer`) does. Native `ask` MUST be off in every Refract Session: the per-launch `--config` overlay (`agent_tools/overlay.rs`) MUST set `ask.enabled: false` for every access level (not only `Root`) and pre-approve `refract_ask` through `tools.approval`, so OMP's own `Allow tool:` prompt never fires and the Approval mode does not gate the question. Plain `omp` outside Refract keeps native `ask`. The overlay route is verified, not assumed (probe 2026-11-22, omp 18.22.2, scratch `PI_CODING_AGENT_DIR`, no model call): with a global `ask.enabled: true`, `get_state` lists `ask` without the overlay and omits it with the overlay, while `refract_ask` stays registered (OMP `config/settings.ts:1196` layer order puts a `--config` overlay above global; the tool gate is `tools/index.ts:810`, default true at `tools/settings.ts:939-949`). A `--tools` allow-list also works but is not used; it is the fallback only if a later OMP release stops honouring the overlay. The `ask` extension frames of the native tool (`set_ask_dialog`, `method:'ask'`) and every code path that reads them stay, because saved history and an extension's own prompts still use them.
- **FR-132** (new, 2026-11-22, issue #1989; amends FR-131; reason rule added 2026-11-23, issue #1985 rest): The `refract_ask` input is the native `ask` shape: `questions[]`, each `{id, question, header?, options[{label, description?, recommended?, reason?}], multi?}`. A per-option `recommended` (boolean) marks that option as the agent's recommendation and a per-option `reason` is one short line (a single line, at most 200 characters) saying why; a `reason` is allowed only on an option with `recommended: true`. There is no question-level `recommended` index. A single-choice question (`multi` false or absent) MUST have at most one option with `recommended: true`; a multi-select question MAY have several. Input is validated in Rust before any card shows; a violation (no questions, an empty or duplicate question `id`, an empty question text, no options on a choice question, a duplicate option label within a question, two recommended options on a single-choice question, a `reason` over 200 characters or containing a line break, a `reason` on an option that is not recommended) MUST return a tool error with code `invalid_input` whose message names the question and the rule broken (the option too, for a reason rule) so the model can correct it and call again; no card is shown and no developer time is spent. `recommended` and `reason` are carried through the pending request to the card; FR-137 says how the card draws them.
- **FR-133** (new, 2026-11-22, issue #1989; amends FR-066 and the answer path of the Question card): A valid `refract_ask` call MUST raise the existing Question card (`kind:'ask'`) with no new card, no new component and no `deadlineAt`: the Rust pending request is a variant keyed by the host-call id, joining the card where native OMP `ask` frames enter (`session/agent/requests.rs`, the `"ask"` arm of `classify_dialog`), so the renderer, `AskChoiceGroup`, the Away Mode policy for an ask request and the session-needs-you status treat it as they treat a native ask today (Away Mode's one change, for several recommended options on a multiple-choice question, is FR-137). The developer answers through `chat.answer` with `{answers: [{id, selectedOptions, customInput?, notes?}]}`; `notes` is a new optional list of `{option, text}` entries naming an option by its label, at most 1000 characters per note, and is accepted only for an option that is in `selectedOptions`. `validate_ask_answers` stays the one validator and gains the note rules (unknown option, option not picked, over 1000 characters); a rejected answer leaves the call waiting. When the answer validates, Refract completes the waiting host call with the result of FR-134 and removes the card. The foundation carries notes through the answer and the result; the note editor that produces them is #1987.
- **FR-134** (new, 2026-11-22, issue #1989, Decided Stuart 2026-11-22; amends FR-131): The `refract_ask` result is numbered plain text. First line: `The developer answered N questions.` (`question` when N is 1). Then one line per question in request order, `K. <question text> Picked: <L> "<label>"` with `(recommended)` after a picked option the agent marked recommended, several picks separated by `, `, and `Typed: "<text>"` for free text (after the picks on a multi-select that has both), each line ending with a full stop. A note sits on its own line under its question, ` Note on <L>: <text>`, `<L>` being the option's letter (A for the first option) and the host rejects a note over 1000 characters and the result text is never truncated, with line breaks replaced by spaces so the numbering stays parseable. A cancelled card (developer cancel) returns the plain, non-error result `The developer cancelled the questions.`; a turn abort or `host_tool_cancel` drops the waiting call (the router stops the `serve` future and removes the card, as it does for `ask_developer`) and sends no result. There is no timer: the card waits until answered, cancelled or the turn is aborted, so a new ask has no timed-out outcome (old transcripts that carry `timedOut` still render it). The result is sent as the raw text of the tool result, not JSON-quoted, and is exempt from the router's `MAX_RESULT_BYTES` cap and `result_too_large` error: the developer has already answered, so the answer is never discarded for size (it is bounded in practice by the 4096-character `customInput` and 1000-character note caps).
- **FR-135** (new, 2026-11-22, issue #1989; amends FR-131, FR-133): A pending `refract_ask` request is never persisted. When the process exits (app quit, Recover, Stop agent, an Approval mode restart) the card is dropped with the usual notice and the host call dies with the process (`drop_all`); a Session reopened or resumed afterwards never shows a card that can no longer be answered. A Session restarted for an Approval mode change waits for the pending ask as it waits for any pending request (FR-020). The **Asked-user line** renders both a native ask (history, and any extension prompt) and a `refract_ask` row: while the app runs, from the structured answers Refract recorded for that host call; from saved history, from the result's numbered text shown as the row's plain text, because saved history carries only the text. How saved history shows a `refract_ask` call that never got a result, and whether OMP re-issues a dangling host-tool call when a Session with a pending ask is resumed, are unverified and are checked live (T476), not assumed.
- **FR-136** (new, 2026-11-22, issue #1986, Decided Stuart 2026-11-22; amends FR-066): On the Question card, and on each choice field of the HTML-form card, a bare digit 1-9 pressed while focus is inside the card and not in a text field, input-method composition, or a Ctrl/Meta/Alt chord, acts on the option at that position: a multiple-choice question toggles it, a single-choice question selects it without submitting; focus moves to that option's row so assistive technology reads its new state. Enter on the recommended row accepts it; Enter on any other option row submits like the primary button; Ctrl/Alt/Meta+Enter on a row does nothing. Options past the ninth have no digit and stay reachable by click or arrow keys. A multiple-choice question MUST show a "Select all that apply" label and a `{n} selected` counter (ticked options plus a typed "Other" answer) in a polite live region; a single-choice question MUST show neither. The first nine option rows expose their digit through `aria-keyshortcuts`; there is no visible digit hint (Decided Stuart 2026-11-22), so screen readers get the digits and sighted users do not.
- **FR-137** (new, 2026-11-23, issue #1985 rest, Decided Stuart 2026-11-23, epic #1990; amends FR-066 and FR-132): The Question card MUST read recommendations per option, not from one question-level index: every option the pending request marks `recommended` is a recommended option (a question-level `recommended` index on an old transcript or a native ask still marks its one option, and an option the index does not name is not recommended). Each recommended row shows the FR-066 success tint and its "Recommended" label. When a recommended option has a `reason`, the row's 11px sub-label continues `· {reason}` after "Recommended", in muted text, in full and wrapping, with no ellipsis and no tooltip, and the reason is part of that row's accessible description; an option with no reason shows none. On a single-choice question the one recommended option is preselected, focused and accepted by Enter exactly as FR-066 says. On a multiple-choice question several options may be recommended: none is ticked on load, focus and Enter behave as for any multiple-choice question (FR-136 is unchanged), and "Use Recommended" ticks every recommended option, keeping the ticks already made, and then acts as the primary button; its accessible name lists every recommended label, joined with `; ` because a label may contain a comma, when there are several. Away Mode answers a multiple-choice question with several recommended options by selecting all of them, as "Use Recommended" does (`working_mode/away.rs` `ask_answers`); a single-choice question and a multiple-choice question with no per-option flag still take the question-level pick. Colours are theme tokens only (`--severity-success`, `--muted-foreground`) and the rows read in Dark, Light and High Contrast. The HTML-form card, whose options carry no recommendation, is unchanged.
- **FR-138** (new, 2026-11-23, issue #1987, Decided Stuart 2026-11-23, epic #1990; amends FR-066, FR-134 and FR-136): The Question card MUST let the developer attach a note to a listed option. A bare `N` or `n` pressed while focus is on an option row (or on that row's note controls), and not in a text field, input-method composition, a Ctrl/Meta/Alt chord or an auto-repeat, acts on that row: if the option is not picked it is picked first (selected on a single-choice question, ticked on a multiple-choice one, without submitting), then an inline note editor opens under the row with focus in it. The picked or hovered row shows a `Note` button with a visible `N` key chip, which reads `Edit note` once the row has a note; the footer hint reads `Press N to add a note to selected option`. A note belongs to a picked option and only to a listed option, never to the typed "Other" answer. A saved note renders inside its option as `Note: {text}` (12px, top hairline divider, `--severity-warning` accent on `--severity-warning-bg`, theme tokens only, the label rather than the colour carrying the meaning) with inline Edit and remove controls. The editor is a single line of text that wraps visually: Enter saves (an empty text removes the note) and never submits the card, Escape cancels and returns focus to the row, the field stops at 1000 characters (the FR-134 host cap) and a counter appears near the cap; buttons are labelled and editor focus is managed. Unpicking an option keeps its note in the card's draft, hidden, and picking the option again shows it again; Submit sends only the notes of picked options, as the `notes` of that question's answer (FR-134 renders them). Transcript display of a note is #1988 and not part of this requirement; Away Mode answers without notes. No timer: notes travel in the numbered-text result (ADR 0012).
- **FR-139** (new, 2026-11-23, issue #1988, Decided Stuart 2026-11-23, epic #1990; amends FR-045, FR-066, FR-134 and the read-only HTML-form answers card; replaces the "Asked user:" row of FR-045): Every finished ask (a `refract_ask` call, an OMP-native `ask` call in an old saved transcript, and an HTML-form ask) MUST render as one shared read-only card, the Asked-user line, from one component fed by three adapters; a field a source lacks (notes, recommendation) is omitted. Collapsed (the default) it shows a header button (`aria-expanded`, text `Expand` or `Collapse`) reading `Questions from the agent · {n} answered`, and one digest line per question: the prompt truncated on the left and `→ {answer}` on the right (option labels, or the typed Other text), any option note in `--severity-warning`, and a `--severity-success` `✦` with a screen-reader text label when a chosen option was recommended. Expanded it shows each question with its full verbatim answer, a checkmark per pick on a multiple-choice question, `✦ Recommended` beside a recommended pick, and `Note: {text}` under the answer. There is no per-row peek, no Revise or Edit and no recommendation counter; colours come from theme tokens. Status goes in the header: `{n} answered by Away Mode` when Away Mode answered, `cancelled`, `timed out, recommended answers applied`, or `not answered` when the Session stopped first; a row then shows the applied answer or `→ no answer`. Away Mode attribution is persisted: the Away Mode path answers a `refract_ask` call with an explicit marker, so every entry of the result `details.results` carries `byAway: true` and the numbered text begins `Away Mode answered N questions.` (`question` when N is 1) in place of `The developer answered N questions.`; the transcript parses that line back, so a reloaded Session still reads `answered by Away Mode`. A result without the marker, including every old transcript and every native or HTML-form ask (OMP's result carries no marker), reads as answered by the developer. A pending request is never shown by this card (FR-135).
- **FR-140** (new, 2026-11-24, issue #2091, Decided Stuart 2026-11-24; amends FR-007 and FR-008's row label, and the current-work banner and Session Activity line of spec 004 FR-035 to FR-040): Refract MUST keep a tool call's intent on OMP v19 and later, where RPC intent tracing is off by default: the per-launch `--config` overlay MUST set `tools.intentTracing: true` for every Session, always on and with no Settings toggle. Wherever a tool call's intent is shown as a label (the tool row, the current-work readout and Session Activity line, and the subagent progress line), Refract MUST show the intent's **brief label**, derived exactly as OMP's `toolIntentLabel` (pi-wire 19.1.1) derives it: split the raw intent at the first `:` that is followed by whitespace or the end of the intent (so `http://x` is not split), then trim the text before it; an intent with no qualifying colon, or a prefix that is blank after trimming, MUST show in full (the untrimmed intent is returned, and a call site that needs it trimmed trims it). The tool row and the subagent row keep the label's trailing full stops, as OMP's own rows do; the current-work readout and Session Activity line alone MUST also remove trailing full stops from the label and trim again, as OMP's working message does, falling back to the next readout source when nothing is left. The label is derived once, in the renderer, by one shared helper; the Rust side passes the full intent unchanged and no frame carries a label. The full intent MUST show in the expanded tool row and MUST be part of the row's accessible name, never hover-only. The existing fallback (frame intent, then the tool's `i` argument, then the tool's verb) is unchanged.
- **FR-141** (new, 2026-11-24, issue #2140, Decided Stuart 2026-11-24 (Q6 to Q8); amends FR-066, FR-139 and the unknown-blocking-method rule of issue #2144; Away Mode sentence amended by FR-151): Refract MUST handle OMP v19's whole-form dialog. A blocking `extension_ui_request` with `method: "form"`, an `id`, an `html` string and an optional `timeout` (milliseconds, converted to a `deadlineAt` epoch-ms field as for `ask`) needs no opt-in; Rust classifies it (`session/agent/requests.rs`, a `"form"` arm of `classify_dialog` before the unknown-method fallback) as a pending request of `kind:'form'` keyed by the frame `id`, joining the card where the `ask` request enters. It renders in the existing HTML-form Ask card, with no new card and no new component, keeping the same keys (FR-136), the deadline text and the recommended handling. Submitting sends exactly one `extension_ui_response` `{id, data}`, where `data` is keyed by control `name` and each value is a string, a number or an array of strings: a radio or single `select` gives its value (omitted when unchosen), a checkbox group or multiple `select` gives an array, text, email and url give a string, `number` and `range` give a number, and a hidden input echoes its value. Cancel, Esc, Stop and the deadline each send `{id, cancelled: true}`. The card MUST validate a field client-side exactly as OMP 19.1.1's `parseFormDialogResponse` does (required, `min`/`max`, `minlength`/`maxlength`, email, url and `pattern`) and MUST NOT enable submit while a field is invalid, because OMP throws on an unknown field name, a wrong type or a field error. To make that possible `parseAskHtml` and the card MUST support `select` (single and multiple), `number`, `range`, `email` and `url`; a form that still cannot be parsed is answered `{cancelled: true}` with the #2144 notice and no card shows. Away Mode answers a `form` request with its default values and the Away reason steer, never `{cancelled: true}` (FR-151). A pending `form` request is never persisted and is dropped with the process, as in FR-135. Every other unknown blocking method keeps the #2144 behaviour (answered `{cancelled: true}` at once with a warning notice); `form` is the only method that changes. The #1938 route-b per-field answering of `select`, `input` and `editor` frames stays unchanged while OMP 18.x is supported; native `ask` stays off in every Refract Session through the ADR 0012 overlay.
- **FR-142** (new, 2026-11-24, issue #2141, Decided Stuart 2026-11-24; amends FR-007 and FR-008's tool row, and spec 021 FR-004 and FR-046): OMP v19 renamed `tools.xdev` to `tools.commands` (boolean, default true) and runs a rarely-used tool as a tool command, a `bash` call whose command is `<tool> <args>` (omp 19.1.1 `src/tools/settings.ts:1122`, `src/exec/tool-command-host.ts`), instead of `write xd://<tool>`. Refract MUST (a) show such a `bash` call as a row for the named tool, grouped exactly as `write xd://<tool>` is today, matching only a first word that is one of the rare tool names Refract knows (an ordinary shell command stays a `bash` row), (b) keep the `write xd://<tool>` handling for old and 18.x transcripts, and treat a `help://<tool>/<topic>` doc read like an `xd://<tool>/<topic>` read, and (c) write the **Load rare tools on demand** toggle (name and meaning unchanged) to the global OMP config as `tools.commands` when the installed omp is 19 or newer and as `tools.xdev` on 18.x, taking the version from the same `omp --version` parse readiness uses, and remove the other key from the global `config.yml` when the choice switches so only one key is ever written. Refract still starts on omp 18.6.3 and newer.
- **FR-143** (new, 2026-11-25, issue #2195, Decided Stuart 2026-11-25; amends FR-141, polishing the #2140 form card): The HTML-form Ask card's chrome MUST be shared, not private to one feature. The card shell (`AskFormShell`) and the footer (`AskFormFooter`: error, deadline line, status note, Cancel and Submit) live in `src/renderer/components/`, with slots for a title and for the submit and cancel labels, and the Question card's footer (`AskCard`) adopts the footer instead of keeping its own markup. The unshown-form notice (#2144, FR-141) keeps one warning Alert whose role never changes; a refused cancel adds a separate inline destructive Alert (role `alert`) with the Retry button beside it, so the polite notice is never swapped for an assertive one. A disabled-while-sending Select trigger takes its `aria-disabled` look from the shared `SELECT_TRIGGER_CLASS`, not from a per-call class string. A footer error that follows a refused send MUST clear as soon as the developer edits a field, since it described the previous attempt. `docs/design/components.md` documents the shell, the footer, `UnshownFormNotice` and the `readOnly` plus `aria-disabled` text-field convention.
- **FR-144** (new, 2026-11-25, issue #2135, Decided Stuart 2026-11-25; amends FR-134, FR-139 and the `refract_ask` option-label rule): The `refract_ask` tool MUST reject, as `invalid_input` with a message telling the agent to rephrase, an option label that contains a double quote (the numbered answer text wraps each label in double quotes and `readNumberedAnswers.ts` reads it back with a quote-delimited pattern) or a bidirectional control (U+202A to U+202E, U+2066 to U+2069); a tab and U+0085 stay rejected as control characters. The renderer's invisible-character list (`readNumberedAnswers.ts`) and Rust `is_invisible_format` MUST be checked against one shared JSON table (`src/shared/invisible-format.json`) that a vitest test and a Rust test both read. A late answer or cancel on an already-closed question MUST raise an info toast with the normal duration and an assertive live-region announcement, and the Question card's cancel path MUST word it as nothing to cancel, not as an unsent answer. A run of adjacent failed `refract_ask` calls groups like any failed tool call, while the native `ask` and a skill read stay out of a run.
- **FR-145** (new, 2026-11-26, issue #1925, Decided Skippy 2026-11-26, delegated by Stuart, ADR 0013; amends FR-064, FR-065 and spec 004 FR-023 to FR-026): Refract MUST build the Subagents card's data once. (a) One pure module, `src/renderer/features/subagents/viewModel/`, MUST produce a typed view-model (`ChatScenario`, `StageItem`, `SubAgentItem`, the shape of `docs/design/subagents-redesign/src/data/chatScenarios.ts`) through two entry points that share one set of derivation helpers and return the same types: `fromTranscript` for the chat card, which turns the transcript's `kind:'subagent'` items, overlaid with the readout `SubagentSummary` entries matched on `toolCallId` plus `specIndex`, into the view-model; and `fromSummaries` for the Subagent panel, which has no transcript items and builds from the `SubagentSummary` entries in `useReadoutStore` alone. Both surfaces MUST render from it and neither MAY derive titles, counts, `isParallel` or a single-agent layout itself. The Stage title strips worktree paths and `Rules (HARD)` boilerplate; `outcomeSummary` comes from `extractResultSummary` with no model cost; `triggeredBy` comes from the existing "Uses:" parse; `liveDetail` and `subSteps` come from the heartbeat. (b) Rust MUST synthesise `overallGoal` (a Stage's, at most 120 characters) and `role` (an agent's, at most 40 characters) with one batched, one-shot model call on the `tiny` role per `task()` call, when its arguments are first seen, with at most 2,000 characters of task text per agent and 4,000 of shared `context`, worktree paths and `Rules (HARD)` boilerplate stripped first. The result MUST be cached on disk in the Session's data folder keyed by `toolCallId`; replay and restart MUST read the cache, and a history item with no cache entry MUST NOT be synthesised. Nothing MAY call a model on render or re-render. If the `tiny` role is unset, or the call fails or times out, `role` and `overallGoal` MUST be omitted, the card MUST fall back to the heuristic Stage title, and the call MUST NOT fall back to the `default` or `smol` role and MUST NOT retry in a loop. No new setting gates the call. (c) Rust MUST accumulate **Files touched** per agent across heartbeat frames (the path of each write or edit entry in `recentTools`, deduplicated, at most 50, first-seen order) and expose the latest at most 5 `recentSteps`; the UI MUST label the files "Files touched" and never claim the list is complete. (d) Because the panel reads only the summary, `role`, `overallGoal`, `filesTouched` and `recentSteps` MUST all be present on the summary entry that reaches `SubagentSummary`; a transcript item carries only `role` and `overallGoal`, and only when already cached. (e) The way subagents run MUST NOT change: the synthesis is a side call, never part of an agent's turn. The Rust-to-renderer field contract is in ADR 0013 and `tasks.md` Phase 109.
- **FR-151** (new, 2026-11-26, issues #2031 and #2236, Decided Stuart 2026-11-26 (grill), ADR 0014; amends spec 112 (#433, #479) Away Mode, FR-141's Away Mode sentence, and the Away Mode answers of FR-133, FR-137 and FR-139): Away Mode MUST answer every request that needs the developer and MUST NOT cancel one or stop the turn, except where there is nothing to answer with (see (h)). (a) A native `select` request (OMP `PendingRequest::Question`) is answered with the safe (negative) option, else the first. A label is first NFKC-normalised, stripped of leading zero-width and other format characters, and compared case-insensitively. A label is negative when it is, or starts on a word boundary with, No, Nope, None, Never, Not now, Not yet, Deny, Decline, Disallow, Refuse, Reject, Block, Cancel, Abort, Stop, Dismiss, Skip, Later, Stay, Refine, Don't, Do not or Keep. A whole-label negative ("No", "Deny") beats a longer phrase that merely starts with one ("Skip tests and deploy"); otherwise the first negative wins, and with none the first option is taken (so `Yes`/`No` gets No, `Approve`/`Decline` gets Decline, `Skip tests and deploy`/`No` gets No, `Approve and execute`/`Refine plan` gets Refine plan, `Staging`/`Production` gets Staging); a `confirm` request is answered No; neither is answered `{cancelled: true}`. (b) An approval request is denied at once with the existing denial reason; the five-minute wait and `REFRACT_AWAY_APPROVAL_TIMEOUT_MS` are removed. Refract adds no dangerous-command detector: the Approval path remains the gate, and Away Mode never approves. (c) A `form` request is submitted with default values: for each choice field (a radio group or a single select) the negative option by the rule in (a) when an enabled option reads as negative, else the marked option, else the first; a radio option is named by its `<label for>`, a wrapping `<label>` or the text after it; a pre-checked checkbox stays unticked unless the form marks it required; and the Away fallback text for an empty text field. (d) After each answer or denial Refract sends the agent one reason steer: "[Automatic, Away mode] Answered by Away Mode: the user is away. Proceed on your best judgement." for an answer, and "[Automatic, Away mode] Not approved by Away Mode: the user is away. Pick a safe alternative or skip this step and continue." for a denial. Only one steer is in flight at a time and the slot is released even if the sender panics; while one is in flight, further replies in the same burst are coalesced, and when it ends Refract sends one more steer of the strongest kind that was missed (denied over cancelled over answered). A `refract_ask` call and an `input` or `editor` dialog keep their existing Away answers (FR-133, FR-137, FR-139), followed by the same steer. (e) While Away Mode is on, the hidden Away instruction (`decorate_prompt` in `src-tauri/src/session/working_mode/mod.rs`, today sent only in Grill mode) MUST be added to every prompt sent while idle. It tells the main agent that it is unattended, that it MUST NOT use the ask tool, that it acts on its best recommendation or consults a subagent or does research, that it stops only for a genuinely dangerous or irreversible operation, and that it puts "you are unattended, do not ask" in every subagent brief. Reason steers go to the main agent, because request frames carry no agent id. (f) Every automatic answer, denial or submission MUST be recorded as an "Automatic (Away mode)" transcript notice naming the original question, and MUST appear in the "While you were away" summary when Away Mode is left; no Away path may be silent. The log keeps at most 200 entries (the summary ends "+N more" past that) and each logged title or outcome is cut at 200 characters. (g) No Away path ends, cancels or aborts the turn, except (h). (h) The only exceptions are the dialogs with nothing to answer with: a `select` with no options, a malformed `ask`, an unsupported dialog method, and a `form` with no html. Each is still cancelled (`{cancelled: true}`), recorded as a cancelled entry and followed by a reason steer saying it was cancelled because nothing could answer it.
- **FR-152** (new, 2026-11-26, issues #2116 and #1946, Decided Stuart 2026-11-26 and 2026-11-12, Decided Skippy 2026-11-26 for `ast_edit` and the Plan-role fallback; amends spec 112 (#433) plan mode, #695's launch overlay and the model-role rules of #766 and #1878): Plan mode MUST be enforced and MUST switch the Session to the Plan role. (a) A plan launch adds an approval overlay to omp's `--config` (`omp/plan_overlay.rs`, a file `plan-mode-approval.yml` written atomically beside the token-guard overlays) with `tools.approval.write`, `.edit` and `.ast_edit` set to `deny` and `tools.approval.bash` set to `prompt`; no other launch carries it, and it holds in every approval mode. (b) The hidden Plan instruction (`PLAN_INSTRUCTION`, chosen by `instruction_for(mode)` with Grill and Away) is added by `decorate_prompt`, skipped for a slash command, and cut off the transcript. (c) `session/model/plan_role.rs` owns the role swap through a pure `step()` over the launch: `Enter` on the first plan launch records the displaced role or pinned model and queues the Plan role when it is not already current and `modelRoles.plan` resolves; `Leave` on the first non-plan launch queues the displaced target back; `Forget` drops the record when the developer chose another role or model meanwhile; a launch inside the stint, such as the plan-mode restart, changes nothing and does not read the role map. (d) The role pill (`RoleModelPill`) shows the Plan role with the ClipboardList icon while the switch applies, as for any role. (e) The `plan.defaultOnStartup` entry is removed from the generated launch overlay; the Settings "Start in plan mode" toggle (#695) remains and is read only to choose a new Session's starting mode. (f) A live check in a scratch instance proves a file is not created and the call is refused.
  (g) Amends (a) (review 2026-11-26): besides the `deny` keys, the overlay sets `prompt` for every other tool omp 18.22.2 declares at the `write` or `exec` tier (`bash`, `eval`, `browser`, `computer`, `task`, `github`, `debug`, `lsp`, `hub`, `security_scan`, `security_publish`, `manage_skill`, `learn`, `context_notes`, `new_context`, `generate_image`, `tts`, `vibe_spawn`, `vibe_send`; `ssh` is not a tool in that version, and `task` prompts by design); the full key set is pinned by a test. If the overlay cannot be written the launch fails with an error and never starts in plan mode without the deny. (h) Plan mode is a strong default, not a sandbox: a tool the user allowlisted in omp's settings, a remembered `bash` approval, `ssh://` reads, or an MCP, extension or `xd://` tool that writes can still change files (ADR 0015). (i) A displaced role of `temporary` (omp's ad-hoc switch mark), `fallback`, empty or absent is unknown and `Leave` restores `default`, including a pinned Session with no recorded last model and an app restart that left the mode persisted as plan; a role or model the developer queued while the Session was stopped is folded into the restore, not overwritten by the plan launch; only one plan restart runs at a time, and a crashed or aborted restart frees its slot.
- **FR-153** (new, 2026-11-27, issue #2189, Decided Stuart 2026-11-24; amends spec 023 FR-010's trailing slot): Every transcript row that ends in a status icon MUST end in the same trailing slot, so the icons line up in one column. The slot is, left to right: optional text (an edit's "+N -M", a group's "2 steps" or "1 failed", a subagent's status word), the status icon, then a fixed-width right-aligned duration column that stays in the markup when the row has no duration yet (a running call) and grows only for a value wider than the column ("1m 32s"). Tool rows, tool-group rows, the subagent row, the Stage group row and the Stage header all build it from the one `RowTrailing` component in `toolRowParts.tsx`; no row styles its own duration.
- **FR-154** (new, 2026-11-27, issue #1875, Decided Skippy 2026-11-27, Stuart away): A collapsible row MUST show an expand control only when expanding adds something. `CollapsedLine` takes `bodyAddsContent` (default true). A row whose body only repeats its summary (a Note) sets it false from its text (more than one meaningful line, skipping blank, code-fence and rule lines, is true), and is then expandable only while its summary is visually truncated (`scrollWidth > clientWidth`, observed with a `ResizeObserver` and re-measured after every render) or while it is already open. Otherwise it renders the non-expandable row: no button, no chevron, no `aria-expanded`, no body; the chevron and action columns stay reserved so the summary width does not change when the control appears.
- **FR-155** (new, 2026-11-27, issue #1758, Decided Skippy 2026-11-27, Stuart away): `transcriptDisplay.toolTargets` is `hide`, `hover` or `show`, default `hover`; an unknown stored value falls back to `hover`. It is written through its own `settings.setToolTargets` channel (the three-way value is not a boolean flag), persisted and broadcast like the other display settings, and shown in Settings > Chat as a segmented Hide / Hover / Show control. `show` puts the target chip in the row summary; `hover` keeps it out of the row and appends it to the row's existing tooltip (`<tool id>: <target>`, which opens on hover and keyboard focus and closes on Escape); `hide` shows it nowhere in the row. Every mode keeps the target in the row's accessible name, in the failed-group detail line and in the full call dialog. A skill name is not a target and always shows.
- **FR-156** (new, 2026-11-27, issue #2058, Decided Skippy 2026-11-27, Stuart away; amends the code-font ligature rule of issue #1246): Code ligatures MUST NOT paint over an adjacent token. Geist Mono's upstream `liga` glyphs (`===`, `!==`, `=>`, `->` and the rest) keep a one-cell advance and are drawn leftwards from their origin, so a browser paints them over the previous character. The bundled `GeistMono-Variable.woff2` therefore carries each ligature glyph with an advance of one cell per replaced character and its outline shifted right by the same amount (`scripts/fix-geist-mono-ligature-advances.py`, recorded in `src/renderer/assets/fonts/PROVENANCE.md`), so `parsed === undefined` renders without overlap on every weight. Ligatures stay on by default, the Settings > Chat > Code ligatures toggle still turns them off, and the font stays bundled and loaded from the app, with no reliance on an installed copy.
- **FR-157** (new, 2026-11-27, issue #1745, Decided Stuart 2026-11-06; amends spec 094 (#1315) and reverses #1524 item 3): In the chat header the touched, branch-PR and linked-issue badges MUST be the click target, and the View, View PR and View issue buttons MUST be removed. (a) One shared component, `HeaderRefBadge` in `src/renderer/components/`, renders each badge as a button with the header controls' hover, focus-visible (forced-colours aware) and pressed states. (b) With one item, clicking the badge or pressing Enter or Space opens it (`openTouched`, or `pin('pull-request')` or `pin('issue')`); with "+N", the badge is the trigger of the existing list menu, and the "..." overflow trigger in the touched cluster stays. (c) The accessible name starts with the visible text, then the state, the overflow count and the action ("#1738, open, and 1 more: show pull requests and issues"; WCAG 2.5.3), the PR checks status is folded into that name and the tooltip (`pullRequestBadgeStatus.ts`), and the separate focusable checks `role="img"` is removed. (d) The tooltip names the action and the item title. (e) Closing a pinned panel returns focus to the badge.
- **FR-158** (new, 2026-11-27, issue #459, Decided Skippy 2026-11-27, Stuart away; builds on #485 and the scroll-restore rules of FR-045): The transcript MUST follow the end consistently. (a) While attached it stays at the end through streamed text, late height changes (Shiki swap, Mermaid render, tool-group merge) and viewport resizes (panel open, window resize). (b) An upward user gesture detaches it and nothing moves the view until the user returns to the end or presses Scroll to end; a row the user expands while detached is not new content. (c) Content that grows after a detach shows a dot on the Scroll to end button and a polite "New messages" status, cleared on re-attach. (d) A send always re-attaches. (e) Scroll to end glides only when the end is at most two viewport heights away and `prefers-reduced-motion` is off, otherwise it jumps at once. The policy lives in `chat/scrollFollow.ts`, free of React, and is proven by `scrollFollow.test.ts`. #1021 and #453 are out of scope.
- **FR-159** (WITHDRAWN 2026-11-27, issue #1021, Decided Skippy 2026-11-27, Stuart away): was a hold on a jump away from the end while the turn streams. Withdrawn because the drift is not reproducible on main: a jump already sets `autoScroll` off (`setAutoScrollSuppressed(true)`, `autoScroll={!autoScrollSuppressed}`), and a live check showed 0 px drift with the hold on or off. FR-158 (c)'s new-content dot still applies to a jump away from the end; the settled-turn jump (#1008) is unchanged.
- **FR-160** (new, 2026-11-27, issue #2235, Decided Stuart 2026-11-26; amends FR-146 to FR-150): The Subagents card (chat and right pane) MUST keep exactly one border, the card's outer one. The Stage spine line and elbow ticks, the expanded agent box border and the Prompt and Result code-block borders MUST be removed. Nesting reads through the existing surface tokens instead: card (`--chat-card-bg`), then the expanded agent panel (`bg-surface-subtle`), then the code block (`bg-code-block`, no outline, no divider under its header). Status stays on the glyph and word only; the running Stage keeps its tint (FR-147). The shared `CodeBlock` and `Markdown` gain an `embedded` option for a block already inside an outlined card; nothing is restyled one-off.
- **FR-161** (new, 2026-11-27, issue #2242, Decided Stuart 2026-11-26; amends FR-147, FR-148 and FR-150): An agent's result text MUST render through the shared sanitised `Markdown` component, never as raw text and never through a second renderer. OMP's `<task-result ...>` wrapper tags are stripped before display, in the Stage outcome line, the agent's "what it did" line, the expanded Result section and the panel detail pane. Block markers (`#`, `>`, list bullets) are dropped from a one-line summary, inline emphasis and code survive, and the line is clamped to the card's line limit (one line for a Stage outcome, two for an agent). A clamped summary renders links inert so no control nests inside the row's click target; the full Result and the panel detail keep links live. Tooltips and accessible names use the plain-words form. A structured result (a diff or JSON) keeps its code block.
- **FR-162** (new, 2026-11-27, issues #1749 and #1750, epic #2222): A bash call shows what OMP did to its output and offers two static views of its command. (a) A bash row and its dialog show a Truncated badge when OMP cut the output (`details.meta.truncation` or the flat `elidedLines`, `elidedBytes`, `columnTruncatedLines`, `columnMax`; the column-cut line count falls back to `meta.limits.columnTruncated.lines`, `last - first + 1`) and a Minimized badge when the minimizer filtered it (`details.meta.minimized`); the tooltip and the dialog's "Output notes" list carry the same sentence, and the row's accessible name carries it too. (b) The command section offers Raw (default) and Pseudo. Pseudo is a static reading of the command text only, with no values, state or replay, and the command is read only while Pseudo is selected. It refuses, and the section shows the Raw text with a status note, for substitution, `${`, arithmetic `((`, heredocs, loops, functions, `>&` or `<&` to anything but a descriptor or `-`, and commands over 20,000 characters or 400 steps. A step nested inside a condition or subshell is prefixed "Level N" for screen readers, and a caption states that shell expansions are not evaluated.
- **FR-163** (new, 2026-11-27, issue #1852, Decided Skippy 2026-11-27, Stuart away; epic #2222): The shared `Slider` MUST follow Material Design 3 with a vertical bar handle. (a) The handle is a 4 px wide, 44 px tall bar with rounded ends in `--primary`, narrowing to 2 px while pressed; the thumb is a transparent 24 by 44 px hit target around it, so the target is at least 44 px tall and 24 px wide. (b) The track is 16 px thick with rounded outer ends, a 6 px gap each side of the handle, the active part in `--primary` and the rest in `--muted`; step dots show only when `step` gives 10 stops or fewer; a `trackBackground` gradient replaces the split track and the handle gets a 2 px background halo. (c) The 2 px focus ring stays visible on the handle and `forced-colors` keeps `Highlight` and `GrayText`; keyboard and drag behaviour stay as on Radix (arrows, Page Up, Page Down, Home, End). `ColorPicker`, `ScaleControl` and the Ask form get it through the shared component.
- **FR-164** (new, 2026-11-27, issue #1882, Decided Skippy 2026-11-27, Stuart away; epic #2222): Every chart MUST show each point's value in a tooltip. (a) Hovering a column of the stacked bar chart shows that bucket's label, one line per series and a Total line; hovering a sparkline snaps to the nearest point and shows its label and value; hovering a bar row shows its label and value. The values read through the chart's `formatValue`. (b) Each chart is one tab stop: the arrow keys, Home and End move the cursor, Escape clears it, focus-visible shows the 3 px focus ring, and a polite status line announces the same text the tooltip shows when the keyboard moved the cursor (hover stays silent). (c) Callers pass a `labels` array to `Sparkline` (Spend: bucket labels; Frustration: day). The shared `chart-tooltip.tsx` owns the cursor, the tooltip and the announcement, so every chart uses one implementation (ADR 0003).
- **FR-165** (new, 2026-11-27, issue #1850, Decided Skippy 2026-11-27, Stuart away; epic #2222): A changed filter or toggle MUST persist until the app closes and never be written to disk. (a) Filters are held in per-view in-memory stores (`view-store.ts`, `usage-store.ts`, `session-list-store.ts`, `pull-requests-store.ts`, `issues-store.ts`, `filter-bar-store.ts`); leaving a view and coming back finds them as left, and a relaunch starts at the defaults. (b) The Usage filters leave IPC `usage.setPrefs`; only the Jokes preference, the session-usage scope and range, and the chart type stay saved. (c) Show hidden in the Session list and every Filters toggle (Session list, Pull requests, Issues) are in memory; `showHidden` leaves the saved collapse layout, and a file saved with it on reads as off. (d) `Clear filters` and `Reset` restore the defaults in memory.
- **FR-166** (new, 2026-11-27, issue #137, Decided Stuart 2026-11-02 (grill); amends FR-056 and FR-037 and spec 006 "Installer and updates"): No screen (startup, main, Settings, Usage) MUST show a bottom status bar. `StatusBar` and its 36px footer are deleted and the chat clearance comment no longer mentions it. Update status lives in the profile menu and on the profile avatar, all three reading the one wording in `src/renderer/lib/updateStatus.ts`. (a) The shared `UserAvatar` takes a decorative `badge` (`accent` or `danger`) drawn as the shared avatar badge on its corner; the profile avatar shows `accent` while an update is available, downloading or downloaded and `danger` after a failure, and no dot while idle, checking, installing or when the only news is an "unavailable" reason. (b) The profile button's accessible name gains the state (`update available`, `downloading update`, `update ready to install`, `update failed`), because the dot is decorative. (c) The menu's single update item keeps the bar's actions: **Download update** (available), a disabled busy line (checking, downloading, installing), **Restart to update** (downloaded; it asks to confirm, then installs now through the shared `useUpdateNow`) and **Check for updates** or **Update failed. Check again** otherwise. (d) The `status-bar-*` theme tokens stay for now (themes are out of scope of this change).
- **FR-167** (new, 2026-11-27, issue #1848 first slice, Decided Skippy 2026-11-27, Stuart away): A screen that is loading MUST show one loading indicator centred both ways in the visible scroll area and skeleton blocks where content will be, never a dashed-border `Empty`. (a) `LoadingOverlay`'s card is a zero-height sticky anchor at `top-1/2` with the card at `left-1/2` and `-translate-x-1/2 -translate-y-1/2`, so it stays centred while the content scrolls, over blurred content, with one spinner. (b) `ScreenSection` while `loading` renders `Skeleton` blocks (decorative; the section's `aria-busy` and the caller's status line carry the state), and `SortableTable` while `loading` renders skeleton rows in its column shape; the empty text only shows after a finished load. (c) `Skeleton` pulses with opacity only and stops under reduced motion. (d) Applied to the Usage screen first; Sessions, Pull requests, Issues, Git, Settings and the chat pickers follow, one PR each, in that order. Spinners inside a button and toast spinners stay small and inline.
- **FR-168** (new, 2026-11-27, issue #566, Decided Skippy 2026-11-26, Stuart away; amends `docs/design/foundations-motion.md`): Settings > Appearance MUST offer a "Reduce motion" switch, a user-reachable pause path for every looping animation (WCAG 2.2.2). (a) It is stored as `reduceMotion` (default off; absent or non-boolean reads as off), written through `settings.setReduceMotion(enabled)` and broadcast on `settings:changed`. (b) Off follows the OS `prefers-reduced-motion` setting; on applies the same rest state as the OS setting whatever the OS says, live with no restart. (c) The renderer mirrors the setting as `data-reduce-motion="on"` on the root element; `globals.css` collapses every animation and transition under it exactly as under the OS media query (one 0.01 ms iteration, so a loop rests on its final frame, the static glyph, while its words stay), turns off the status-text shimmer and hides the Holiday ambient layer. (d) JS-driven motion asks `isMotionReduced()` (`src/renderer/lib/reducedMotion.ts`), true for either signal: `FadeCollapse`, the scrollbar-map sampling, the side-chat panel, the Holiday ambient scheduler and `ShimmerText`. (e) The switch never removes information: colour, icon and `sr-only` text stay as before. Settings > Appearance "Animated status text" stays as the shimmer-only control.
- **FR-169** (new, 2026-11-27, issue #2171, Decided Stuart 2026-11-24; epic #2229): Every built-in theme id MUST exist in both the renderer (`src/shared/themes.ts`) and the Rust `ThemeId` enum (`src-tauri/src/store/theme_id.rs`), because `theme.set` parses the id into that enum and rejects anything else. `pnpm check:theme-ids` (a CI step, so `pnpm ci:local` runs it) fails when the two lists differ in either direction, and a Rust test fails when a `themes.ts` id does not parse as a `ThemeId`. `AmberObsidian` was the missing variant.
- **FR-170** (new, 2026-11-27, issue #552, Decided Stuart 2026-11-26, option (a); epic #2229): Dark (high contrast) MUST keep its colour-coded glyphs, with text at 7:1 and every edge and divider at 4.5:1 on every surface it sits on, soft dividers off, borders rather than tone carrying depth. The focus ring is 2px in every preset and 3px in Dark (high contrast), through one `--focus-ring-width` token read by every `focus-visible` ring (`button.tsx` included); forced colors keep their outline. `scripts/dark-hc-contrast-pairs.mjs` adds the 7:1 and 4.5:1 pairs for that preset alone, and `pnpm check:theme-contrast` fails when one is missed.
- **FR-171** (new, 2026-11-27, issues #2272 and #2273, Decided Skippy 2026-11-27, Stuart away; epic #2229): A pane's one-line inline status MUST render through the shared `InlineStatus`, and a combobox filter MUST render through the shared `SearchField`, never hand-built markup. (a) `AskCard`, `IssueDetail`, `PullRequestDetail`, `ChangesTab`, `UsageFilters`, `ProjectListPane` and `MermaidBlock` pass the tone that matches their meaning (`error` for a failure, `notice` for a quiet background note, `loading`, `info`), so the live-region role stays `alert` for errors and `status` for loading and notices. (b) The model picker filter is `SearchField` with its `combobox` slot (`listboxId`, `activeDescendantId`) and the field's own radius, with no arbitrary `rounded-[...]` class.
- **FR-172** (new, 2026-11-27, issue #1848 remaining slices and #2274, Decided Skippy 2026-11-27, Stuart away; extends FR-167): The remaining screens MUST show skeleton blocks, not a dashed `Empty`, bare "Loading…" text or a spinner row, on their first load. (a) Pull requests and Issues use `ListRowsSkeleton` for the list and `DetailPaneSkeleton` for the detail; their empty states use the shared `ui/empty.tsx` (#2274). (b) The Sessions list shows `ListRowsSkeleton` until its persisted state is restored, and the Clone dialog repository list shows `SkeletonLines`. (c) The Git changes list and the diff view show `DetailPaneSkeleton` with their own label. (d) Settings Models shows `SkeletonLines` for the roles page and for each catalog kind still loading; the chat model picker shows `SkeletonLines` for an unloaded catalog and for the roles row. (e) Every skeleton names the load once in sr-only text and hides its blocks from assistive tech.
- **FR-173** (new, 2026-11-27, issue #1885, Decided Stuart 2026-11-10, epic #2229; amends spec 078 and ADR 0002): Theme files MUST have a JSON Schema and a format help page. (a) `src/shared/theme.schema.json` lists every token in `theme-tokens.json` with its layer and a description, plus `$schema`, `version`, `name`, `base` (the built-in preset ids) and the colour grammar Rust enforces; it is generated by `pnpm theme-schema` from the token list, `theme-token-docs.json` and the `ThemeId` union, and a test fails when the committed file differs from the generated one or a token has no docs entry; a Rust test fails when the schema and the allowlist differ. (b) Every exported theme file, custom or a starter copy of a built-in, starts with `"$schema"` set to the schema's URL (`THEME_SCHEMA_URL`); an import that carries `$schema`, or none, works, and any other unknown key is still refused. (c) Settings > Appearance shows a **Theme file format** button beside **Import theme...** that opens a dialog with an annotated example, the rule that omitted tokens fall back to `base`, the schema address and a pointer to **Export a copy...** on each built-in row.
- **FR-174** (new, 2026-11-27, issues #1980 and #1733, Decided Skippy 2026-11-27, Stuart away; epic #2229): Rust tests MUST NOT depend on load or on the developer's machine. (a) A test whose outcome would otherwise ride a production timeout passes its own bound: `delete_check_for_session_within` takes the timeout and `delete_check_for_session` passes `READER_TIMEOUT` (15 s, unchanged). (b) Every git a test spawns, through `build_git_command` under `cfg(test)` or one of the four test `run_git` helpers (`git/test_support.rs`, `git/remote.rs`, `ipc/repositories_tests.rs`, `tests/contract_replay.rs`), runs with `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1` (`test_scratch::GIT_ISOLATION_ENV`). (c) `pnpm ci:local` warns before its cargo steps when an exe under `<CARGO_TARGET_DIR>/debug/deps` is still held by a running process (the LNK1105 / error 1224 cause); `docs/rust-build.md` records the rest (antivirus).
- **FR-175** (new, 2026-11-27, issue #2318, Decided Stuart 2026-11-27; amends FR-147 (a), (c), (d) and FR-146 (c); epic #2222): The Subagents chat card and the right-pane Subagents panel MUST draw every Stage row, from the shared `StageHeader`, as one three-column grid (`grid-cols-[16px_1fr_auto]`, insets on the 8px spacing grid): column 1 holds only the status icon; column 2 (`min-w-0`) holds the Stage number, title and quiet inline metadata; column 3 holds the tabular-number duration and one chevron, so no inline chip can push against the duration column. Stage rows are separated by hairline dividers, not vertical gaps. A settled Stage title uses the foreground colour: success colour is limited to the tick and the running state uses the working tint, never a coloured whole title (removes the "wall of green"; `SUBAGENT_SUCCESS_TEXT_CLASS` is no longer applied to titles). The header's thick progress blocks are replaced by a slim (`h-1`) segmented bar beside "X/Y stages done". The "N parallel" pill of FR-147 (c) becomes a quiet fork glyph with the count, with no border.
- **FR-176** (new, 2026-11-27, issue #2318, Decided Stuart 2026-11-27; amends FR-147 (b), FR-148; epic #2222): Agent pills MUST NOT repeat the Stage name or its tick; an agent is shown once, as a compact, unbordered chip or sub-card. A Stage whose only agent is named the same as the Stage title (compared after trimming and ignoring case) shows no agent name at all. A completed parallel Stage adds no "N done" subline (the count lives in the header only). The row of a turn with a single Stage (rendered in place, not in the chain card) uses the same shared `StageHeader` grid and hairline dividers as the chain card, with no "N done" roll-up text. An expanded Stage with exactly one agent renders flat, in the chat card and in the right-pane Subagents drawer alike: the agent's body sits under the Stage row with a left guide line and does not nest a second card that repeats the header and task. Expanded parallel Stages keep the compact sub-card grid of FR-148.
- **FR-177** (new, 2026-11-27, issue #2318, Decided Stuart 2026-11-27, ADR 0013; amends FR-148 (c) file chips; epic #2222): Shell boilerplate (`cd ... &&`, `export X=...;`, environment prefixes) MUST be stripped from step labels in the shared view model (`viewModel/derive.ts` `stepLabel()` and `chat/stageMeta.ts` `extractContextLabel`), never in a component, so the chat card and the panel show the same clean label; the panel's detail pane keeps the raw command. File and tool chips are deduplicated by basename, ignore bare numeric fragments, and render without heavy borders.
- **FR-178** (new, 2026-11-27, issue #2318, Decided Stuart 2026-11-27; supersedes the inline "See input & output" disclosure added by #2307 (closed, folded into #2318), amends FR-148 and FR-067 (whose sub-agent row it changes; the old "FR-064" in FR-145 and FR-146 means FR-067, renumbered), and supersedes the per-sub-card panel icon button of #1930; epic #2222): Each compact sub-card in an expanded Stage MUST be a single native `<button>` covering the whole card, in normal Tab order, with a visible focus ring and the accessible name "<agent>, <status>, open in Subagents panel". Enter and Space (native button behaviour) open that agent in the right-pane Subagents panel through the existing `openHostedPanel('subagents', sessionId, { selectSubagentId, selectSubagentKey, opener })` call; no new drawer or IPC is added. The inline "See input & output" disclosure and the panel icon button are removed from the sub-card. The chat card has no roving focus; the panel keeps its tree (FR-150).
- **FR-179** (new, 2026-11-27, issue #2318, Decided Stuart 2026-11-27; epic #2222; ADR 0003): The redesign MUST be built from shared components in `src/renderer/components/` and the card primitives in `features/subagents/card/`, extending them rather than adding one-off styling, and MUST map every colour to a theme token (not the mockup's zinc and emerald values). Foreground and muted text, status icons, hairlines and the focus ring MUST meet WCAG 2.1 AA in all 25 themes; `scripts/theme-contrast-pairs.mjs` gains the card's pairs so the check fails if a theme regresses.
- **FR-180** (new, 2026-11-27, issue #1894, epic #1901): The Pull requests and Issues lists MUST NOT refetch on mount while their rows are fresh. (a) Each list records `fetchedAt` per list key (tab, state, Project set, applied query). (b) On mount, when the key is unchanged and `fetchedAt` is under 60 s old, the list shows its held rows at once and makes no `gh` call. (c) A stale entry, a changed filter, an explicit Refresh and Show more still fetch. (d) One shared freshness rule serves both lists.
- **FR-181** (new, 2026-11-27, issue #1895, Decided Stuart 2026-11-11, epic #1901; builds on FR-180): The default open Pull requests and Issues lists MUST be warm before the developer opens them. (a) After first paint (FR-184), on idle, Refract prefetches the default open list (state `open`, all Projects, no query) for both views into memory; a mount reuses it under FR-180. (b) Refract persists the last good result of each default list to the app data directory (the **List cache**). (c) On a cold start the cached rows show at once marked stale with a quiet "refreshing" hint, and are swapped for the fresh result when it arrives. (d) Only the default open lists are prefetched and persisted; every other filter fetches on demand and never touches the cache.
- **FR-182** (new, 2026-11-27, issue #1896, epic #1901): The `gh` rate-limit probe MUST NOT run before every list search. `ensure_search_budget` skips the probe for 60 s after a healthy result, and probes again once that is older or after a search hit a rate limit; a failed probe is never cached.
- **FR-183** (new, 2026-11-27, issue #1897, Decided Skippy 2026-11-27, Stuart away, epic #1901): The sidebar PR count MUST NOT cost a second search. (a) Once the default open PR list has loaded, the count derives from it and follows its refreshes; a filtered refresh does not change it. (b) Until then the sidebar and the list share one in-flight request for the same key, so one `gh search prs` serves both.
- **FR-184** (new, 2026-11-27, issue #1898, Decided Skippy 2026-11-27, Stuart away, epic #1901): Startup MUST show the window before non-visual work. (a) Rust: theme bootstrap, the settings that pick theme and layout stay before the window shows; other setup work, including `start_at_launch`, runs in tasks spawned after setup. (b) Renderer: after the first frame paints, `initStores` starts remote detection, the PR count, the FR-181 prefetch and background refreshes. (c) No feature that needs that data on first paint regresses.
- **FR-185** (new, 2026-11-27, issue #1899, Decided Skippy 2026-11-27, Stuart away, epic #1901; expected already met by FR-172 (a), recorded for traceability): A Pull requests or Issues list loading with no rows MUST show `ListRowsSkeleton`, never "Loading" text. The lane verifies this on `main`; it adds skeletons only if a gap is found.
- **FR-186** (new, 2026-11-27, issue #2161, Decided Stuart 2026-11-23, epic #2225): A developer MUST be able to delete a Conversation from the Conversation history list. (a) Delete removes its `.jsonl` file and artifact folder, only after a confirmation. (b) It runs in the background like Delete Session and the row leaves the list. (c) Every removal goes through `fs::remove_tree` with canonical literal paths inside the OMP sessions folder and no link following. (d) The space reclaimed is reported after each delete.
- **FR-187** (new, 2026-11-27, issue #2161, Decided Skippy 2026-11-27, Stuart away, epic #2225): Delete MUST refuse a Conversation that is being written: the Session's `currentConversation`, or any Conversation of a Session whose status is not idle or stopped. The refusal says why. The current Conversation is never deletable, in any status.
- **FR-188** (new, 2026-11-27, issue #2161, epic #2225): Every Conversation in the history list MUST show its size on disk (its `.jsonl` plus its artifact folder), and the list MUST show the Session's total.
- **FR-189** (new, 2026-11-27, issue #2161, Decided Stuart 2026-11-23, epic #2225): A Settings option MUST delete Conversations untouched for N days. (a) Off by default. (b) Before its first run it lists what it would delete and waits for confirmation. (c) It never deletes a Session's current Conversation and obeys FR-187. (d) It reports the space reclaimed.
- **FR-190** (new, 2026-11-27, issue #2161, Decided Stuart 2026-11-23, epic #2225): Deleting a Session MUST also delete its OMP session log folder through `fs::remove_tree`. A one-off sweep MUST remove session log folders whose Session no longer exists, only where Refract can tie the folder to a deleted Refract Session (an encoded folder name under a registered Project's worktrees root that no Session in the registry owns; [INFERENCE] rule built on `encode_cwd`, to be verified in the lane); folders for plain `omp` runs and other repositories are left alone. The sweep reports the space reclaimed.
- **FR-191** (new, 2026-11-27, issue #440, Decided Skippy 2026-11-27, Stuart away, epic #2225): Every Conversation in the history MUST have a title derived once from its first user message: a single-line, truncated cut of that text, set where the list rows are built in `src-tauri/src/ipc/conversations.rs`. It is not re-derived on later messages and needs no migration or model call. The preview line stays under the title. "Untitled conversation" remains only for a file with no user message.
- **FR-192** (new, 2026-11-27, issue #1760, Grilled Stuart 2026-11-06, epic #2225): The Session details card MUST open after the pointer rests on a row for 1200 ms (was 750 ms). After a click on the row it stays closed until the pointer leaves the row and returns. Focus caused by a mouse or touch click never opens it; keyboard focus still opens it and Escape closes it. Placement (`side="right"`, `align="start"`) is unchanged. The click suppression is an opt-in prop on the shared `hover-card.tsx`.
- **FR-193** (new, 2026-11-27, issue #1854, epic #2225): A collapsed Project header holding at least one active Session (started and not idle: working, waiting for subagents, waiting for an answer, paused mid-turn) MUST show a count badge of those Sessions. (a) The badge's tooltip, on hover and focus, lists each active Session's name and status line as its row shows it. (b) The count and list join the trigger's accessible name. (c) It is hidden when the group is expanded or has no active Session, updates live, and does not move the waiting marker's column. The waiting marker stays.
- **FR-194** (new, 2026-11-27, issue #472, Decided Skippy 2026-11-27, Stuart away, epic #2225): Each Session row MUST have a nested Conversation list, one level deep. (a) Collapsed by default, opened by a chevron button, with a count badge beside the chevron; the expanded state is remembered per Session across restarts. (b) Each entry shows the FR-191 title, a relative date and a current marker that is not colour alone. (c) Clicking an entry switches to it (and selects the Session) under today's rules: disabled with a visible reason such as "The agent is working" while the Session is working or needs the developer. (d) A New conversation item (first item; [INFERENCE]) uses `conversations.startNew`. (e) Entries also show the FR-188 size and the FR-186 delete action. (f) Not shown for Archived Sessions in v1; no Ctrl+click or split-open in v1; the header New conversation button and history dialog stay.
- **FR-195** (new, 2026-11-27, issue #472, epic #2225): The nested list MUST load lazily: read when a Session is first expanded, then refreshed when its turn finishes, a Conversation is created, deleted or switched, and on re-expand; never for every Session at startup and never by polling. It shows a "Loading" row and an error row with retry, and caps a long history (the 5 most recent, then "Show all (N)"; the 5 is the issue's example).
- **FR-196** (new, 2026-11-27, issue #472, epic #2225): The nested list MUST be keyboard and screen-reader operable: the chevron has `aria-expanded`, `aria-controls` and a name "Show conversations for <Session>"; entries are buttons named with title, with `aria-current` on the current one; a disabled entry exposes its reason; it adds no tab stop to the Session row and leaves Ctrl+1 to Ctrl+9 and the focus fallback after archive or delete unchanged; colours come from tokens at 4.5:1 and motion respects `prefers-reduced-motion`.
- **FR-197** (new, 2026-11-27, issue #696, Decided Skippy 2026-11-27, Stuart away, epic #2225): A developer MUST be able to view the current Conversation's tree (OMP `get_tree`), opened from the Conversation switcher, and to label entries (`set_label`), with labels shown in the tree. Tree, Rewind and Fork are probed live on OMP 18.13.3 first.
- **FR-198** (new, 2026-11-27, issue #696, epic #2225): Rewind to here MUST call `navigate_tree` in the same Conversation. Rewinding past a user message puts it back in the composer (`editorText`); an optional "Summarise the abandoned branch" checkbox sends `summarize: true` and a Cancel action calls `abort_branch_summary`. The confirmation says "Files in the worktree are not changed."
- **FR-199** (new, 2026-11-27, issue #696, epic #2225): Fork from here MUST call `fork` with the message `entryId`, update the registry to the new file before treating the Session as attached, rebuild the transcript from `get_messages`, keep the original Conversation, and list both. Reattach verification MUST accept the deliberate `sessionFile` change and the #449 lower-count notice MUST NOT fire for a fork. Labels say Fork or Rewind, never Undo.
- **FR-200** (new, 2026-11-27, issue #696, epic #2225): Rewind and Fork MUST be offered only while the Session is idle. Refusals (`session_busy`, `entry_not_found`, `ask_reanswer_unsupported`) show as inline errors on the action, not toasts. Branch on user messages is out of v1. `src/shared/slash-commands.ts` (`/fork` reserved as native-only) and constitution II ("absent over RPC") are corrected when this lands.
- **FR-201** (new, 2026-11-27, issue #1085, Decided Skippy 2026-11-27, Stuart away, epic #1272): The composer Subagents pill MUST show only while at least one subagent runs ("N running"). If the current turn's last Stage had a failed or exited agent it MUST show that ("1 failed", "1 exited") until the next turn starts, so a failure is never silent. It MUST NEVER show an "N finished" or a parked count and is otherwise hidden. It is a status chip: its appearing and disappearing is not announced, and the failure state keeps text, not colour alone. Supersedes spec 004 FR-007's wording (issue #536) and #1098 decision 3.
- **FR-202** (new, 2026-11-27, issue #1085, epic #1272): At each turn start (`agent_start`) Refract MUST drop from its memory, and so from the Subagents panel, every Stage whose agents are all settled (a parked agent counts as settled) and that belongs to an earlier turn. A Stage with any running agent MUST stay whole, including across a turn boundary (background Stage); it then follows this rule once all are done. An agent whose output is no longer available (settled "No live output" after a reattach, or its stream already freed) MUST be removed at once, with its whole Stage if all its agents are. The transcript's Stage rows and Subagent chain MUST keep every agent.
- **FR-203** (new, 2026-11-27, issue #1085, epic #1272): Each Subagent summary MUST carry its Stage key, the owning message id that `groupSubagentStages.ts` groups by, so Rust prunes by Stage and not only on a Conversation reset. `subagentCount` MUST count the retained list only. If the removed row was the panel's selection, the selection MUST clear, and focus moves to the panel heading only when focus was inside the removed row; removing rows never steals focus from elsewhere.
- **FR-204** (new, 2026-11-27, issue #490, Decided Stuart 2026-10-06; Decided Skippy 2026-11-27, epic #1272): The Agents panel MUST be always available in the right-pane shell and closed by default when idle. Its icon-rail entry MUST never be removed and MUST show the running count as text. It MUST NOT open itself when an agent starts or close itself when the last one finishes; there is no "open when an agent starts" setting in v1. Closing returns focus to the rail entry. This supersedes spec 013's answer that the hosted panel stays per-Session.
- **FR-205** (new, 2026-11-27, issue #490, epic #1272): The Agents panel MUST list every live Session, visible or not, as one group per Session headed by its name, repository and status, with that Session's subagents as the rows and its main agent as the header only. A row shows name or task, status (icon plus word), elapsed time and, where known, model or cost. Groups with running agents sort first, groups with nothing to show are hidden, a Session that is archived, deleted or stopped drops out, and an idle app shows "No agents running". A start, finish or failure is announced once in a polite live region, not on every progress tick.
- **FR-206** (new, 2026-11-27, issue #490, epic #1272): Each group MUST list only its running agents plus its current turn's finished ones, by FR-202. v1 has no clear action and no notification for a background Session's subagent failure.
- **FR-207** (new, 2026-11-27, issue #490, epic #1272): Selecting a row MUST open that agent's stream, reusing the Subagent panel's stream view, and jump to its Session. The Subagents pill MUST remain as a shortcut that opens the Agents panel at that Session's group. The rail entry takes its place in the `HOSTED_PANELS` order of the #393 shell, merged with a saved order by FR-112 to FR-116. A hidden Session's agents MUST reach the panel through one aggregated, coalesced `agents:update` that does not depend on which Session is on screen.
- **FR-208** (new, 2026-11-27, issue #1827, epic #1136): `/new <prompt>` (a non-empty `<prompt>` after `/new`) MUST start a new Conversation in the Session and send `<prompt>` as that Conversation's first message, as given and never wrapped, through `start_conversation_then_send` (#1861). It MUST work on a Stopped Session without a running agent, as bare `/new` does. Bare `/new` MUST behave exactly as before.
- **FR-209** (new, 2026-11-27, issue #1827, epic #1136): A failure before the new Conversation exists (`BeforeNew`) MUST leave the Session as it was and keep the draft. A failure after it exists (`AfterNew`) MUST return a distinct error naming that stage, and the composer MUST restore the prompt as plain text without `/new `, so a retry sends only the message and never starts a second Conversation.
- **FR-210** (new, 2026-11-27, issue #1827, epic #1136): `/new <prompt>` MUST NOT carry attachments. With any pending image or file the composer MUST refuse with the existing message "Slash commands can't carry attached files. Remove them and try again.", keeping the draft, and `chat.send` MUST refuse a `/new <prompt>` that arrives with images, starting no Conversation.
- **FR-211** (new, 2026-11-27, issue #1827, epic #1136): `new` MUST stay in `NATIVE_RESERVED_COMMANDS` in both `src-tauri/src/session/agent/commands.rs` and `src/shared/slash-commands.ts`, so `/new` is never forwarded to OMP; the menu entry stays and its description says a first message may follow.
- **FR-212** (new, 2026-11-28, issue #2296, Decided Skippy 2026-11-28, epic #1272): A background `task` call MUST produce a Subagents card in the transcript at the turn that started it, with its agents running, updating live from the Subagent summaries until each settles. A summary with no item still never adds a card (ADR 0013 Q2).
- **FR-213** (new, 2026-11-28, issue #1774, epic #1272): After FR-212 the composer-above stack MUST NOT show the background-agents banner or the "Waiting for N subagents" row. Each agent row of the card MUST have a Show button that opens the Agents panel on that agent, and the single polite settle announcement MUST come from the card.
- **FR-214** (new, 2026-11-28, issue #2299, epic #1272): The Subagents card, the Agents panel (header and Stage list) and the composer pill MUST take Stage numbers and counts from one shared derivation. A Stage's number is its position in the Session in start order, assigned once and never reused; a running agent MUST NOT be missing from any surface.
- **FR-215** (new, 2026-11-28, issue #1756, amends FR-149, epic #1272): A Stage title MUST NOT be capped at 60 characters; CSS truncation fits it to the row and the full title is the tooltip. A Stage with a failed or stopped agent MUST open by default and stay open when it settles; a manual toggle still wins.
- **FR-216** (new, 2026-11-28, issue #2300, epic #1272): The shared `ProgressStrip` MUST accept an optional per-segment label. Hovering a segment shows a shared `Tooltip` ("Stage 3 · Fix1980b · Done · 13m 53s"), and the bar's single `progressbar` role gets an accessible description listing every Stage. Numbers follow FR-214.
- **FR-217** (new, 2026-11-28, issue #2308, epic #1272): Rust MUST write a one- or two-line plain-text summary (at most 160 characters) per agent with two `tiny` calls (start and finish), cached per `toolCallId` and `specIndex`, within the Session's synthesis concurrency limit and never on render. A Settings switch (default on) MUST turn it off. With `tiny` unset, the switch off or a failure the card MUST use a fallback that strips markup and `<task-result>` tags and never shows the raw brief, and MUST NOT use `default` or `smol`. The card prefers `cardSummary` over `resultSummary` and `taskSummary`. This amends ADR 0013 Q8.
- **FR-218** (new, 2026-11-28, issue #2240, epic #1272): The Agents panel MUST use stepped background tints instead of nested borders, give the selected row the same horizontal padding as other rows, and use one vertical scroll bar per region with no horizontal scroll; long paths and branch names wrap or truncate with a tooltip.
- **FR-219** (new, 2026-11-28, issue #2202, epic #1272): A message from one Session to a busy target (Working or NeedsYou) MUST be delivered with `streamingBehavior: "steer"`. An idle target gets a plain prompt, a paused target still holds the message, and checklist items and held-message drains keep `followUp`. The `sessions` tool text MUST say the message is steered into the turn in progress.
- **FR-220** (new, 2026-11-28, issue #2111, epic #1136): The composer status line's Changes pill (`ComposerStatusLine.tsx` through `DiffStatLine`, `sessionDisplay.tsx`) MUST be fed from the working-tree `changes_status` source (`git/changes_status.rs`, the Changes panel's source), not from the branch-vs-base `diff_stat` that `session/readout.rs:434` reads today. Its file count is the number of distinct paths across the Conflicts, Staged, Changes and Untracked groups (a partially staged path counts once); its additions and deletions are the sums over the rows that were scored. A clean working tree reads `0 files changed` even when the branch is ahead of its Base branch. The Session details card (FR-039) keeps its own read; this requirement changes only the pill's feed.
- **FR-221** (new, 2026-11-28, issue #2111, amends the "(partial)" suffix of FR-030 and spec 004 FR-002, epic #1136): The pill MUST keep the 200-file cap (`MAX_FILES` in `git/changes_status.rs`, which mirrors `git/diff_stat.rs:11`) so the read's cost stays bounded. When any row was not scored because of the cap, the pill MUST show `200+` in place of the file count and drop the " (partial)" suffix; its accessible description says "more than 200 files changed". A result of 200 files or fewer shows the exact count.
- **FR-222** (new, 2026-11-28, issue #360, epic #2222): The chat MUST have one body line height, the `--leading-chat` token declared in `src/renderer/styles/globals.css` and used through the `leading-chat` utility. `Markdown` (so prose, lists and GFM tables), `CodeBlock` (the code pane and its line-number gutter), the tool-call body paragraphs (`ToolRow.tsx`), the Advisor message and guidance, and the multi-line plain-text bodies of the agent-message and agent-steer rows (`AgentMessageRow.tsx`) and the notice row (`NoticeRow.tsx`) MUST use it; no per-component `leading-relaxed` or `leading-[1.6]` remains in those files. The `StopBanner` start-failure details are excluded: they are a monospace `pre` of diagnostic output, not chat prose. Tables inherit the size and leading from the `Markdown` root rather than setting their own `text-sm`, and chat-variant table cells use `px-4 py-2` (`overflow-x-auto` on tables and the code block's scroll regions keep working).
- **FR-223** (new, 2026-11-28, issue #360, epic #2222): An Advisor row's message and guidance (blocker, concern and nit bodies alike) MUST render through the shared `Markdown` component with the `chat` variant, so `code` spans, lists and emphasis render instead of showing as raw characters. A single line break in the message or guidance MUST still show as a break (the paragraphs use `whitespace-pre-line`, as the ask and request cards do). The row's Copy text and the "Ask agent to address this blocker" payload (`buildCopyText`, `buildAskAgentMessage`) MUST keep the raw text.
- **FR-224** (new, 2026-11-28, issue #2322, epic #2229): The shared `DialogContent` (`components/ui/dialog.tsx`) MUST lay its children out in a single `minmax(0, 1fr)` grid column, not the implicit `auto` column, so no child's min-content width (a long unwrapped `pre` line, a URL) can widen the column past the dialog's own width and push the header, body, footer divider and footer buttons past the panel's background. The fix lives in the shared component, not in the Theme file format dialog (ADR 0003). A code block inside a dialog scrolls sideways inside its own box; text wraps at the dialog's inner edge.
- **FR-225** (new, 2026-11-28, issue #2320, epic #2222): A user message whose text is entirely made of Refract-written lines (an Away Mode reply, a Checklist hint, a failed-handoff note) MUST render as a muted notice row, not a user bubble: `NoticeRow` with the line's own icon (Away: the bell-off icon the Away Mode menu item shows; Checklist: the list-checks icon; other `[Refract]` lines: the info icon), no avatar, no name, no bubble, and none of the prefix text. The row's accessible text MUST name where the line came from ("Away Mode:" or "Refract:"). A turn with a `source` (From Session, Checklist item) is never restyled. The saved text is untouched: Copy, "Ask agent" and HTML export carry the original text with its prefix.
- **FR-226** (new, 2026-11-28, issue #2320, epic #2222): A user message that starts with one or more Refract-written lines followed by text the developer typed (`session/agent/handoff_queue.rs` puts the `[Refract]` hint in front of the typed text) MUST render those lines as a muted strip with their icons above the bubble's text, and the bubble MUST hold only the typed text, in the normal user style (`features/chat/ContextLineStrip.tsx`). Only lines at the very start of the message count; a known prefix further in, a prefix without its trailing space, an empty line after a prefix and any other bracketed prefix are ordinary text. Live rendering and reloaded history MUST look the same, because both are decided from the saved text alone. A context line that is the whole message renders as a notice row (FR-225); one followed by typed text renders as a strip above the bubble; both forms are deliberate.
- **FR-227** (new, 2026-11-28, issue #2320, epic #2222): The recognised prefixes MUST live in one list shared by the renderer (`src/shared/contextLines.ts`: `[Automatic, Away mode] ` and `[Refract] `, the latter with `Checklist ` text typed as a Checklist line). `pnpm check:context-prefixes` (`scripts/check-context-prefixes.mjs`, in `ci-local`, `pr-fast` and `test:fast`) MUST fail when the list names a prefix the Rust no longer writes (`working_mode/away.rs`, `session/agent/handoff_queue.rs`) or the Rust writes a bracketed prefix the list lacks. The muted text and icons use existing notice tokens and MUST keep WCAG 2.1 AA contrast in every bundled theme.
- **FR-228** (new, 2026-11-28, issue #2151, Decided Stuart 2026-11-23, epic #2227): The two fixed rail toggles MUST show the action a click performs and name it in their tooltip. (a) Chat toggle: while chat shows, `MessageSquareXIcon` and the tooltip "Hide chat"; while chat is hidden, `MessagesSquareIcon` and "Show chat"; both carry `Ctrl+Shift+H`. (b) Right pane toggle: the existing `PanelRightCloseIcon` or `PanelRightOpenIcon`, with the tooltip "Hide right pane" or "Show right pane" and `Ctrl+Shift+B`. (c) The chat toggle's tooltip adds a second line only when it has a disabled reason (FR-015, FR-033); the "Pause and Stop stay in the command palette" fallback is removed. (d) Accessible names stay "Chat pane" (with the needs-you count) and "Right pane", and both keep `aria-expanded`, because the state is carried there and a verb in the name would announce it twice. (e) Both tooltips are built from the shared `RailIconButton` and `Kbd`.
- **FR-239** (new, 2026-11-29, issue #498 AC5): The Merge dialog MUST preselect the repository's default merge method instead of always the first allowed one. The default is GitHub's `viewerDefaultMergeMethod` (the viewer's last-used method, or the repository default), read in the same `gh repo view --json` call that already reads `mergeCommitAllowed`, `squashMergeAllowed` and `rebaseMergeAllowed`, so no extra `gh` call runs; the detail carries it as `viewerDefaultMergeMethod` (`merge`, `squash`, `rebase` or `null`). The dialog preselects it only when it is among the allowed methods; when it is missing, `null` or not allowed, it keeps the first allowed method in merge, squash, rebase order. The developer can still pick any allowed method.

### Key Entities

- **Repository**: A local git repository registered with Refract; has a path and owns zero or more sessions.
- **Session**: One worktree together with the conversations held in it; has a display name (renamed independently of its branch and folder), a status of working, idle, needs you, or stopped, an archive state of active or archived, and the last known model and reasoning effort. A repository has many sessions; a session has exactly one worktree. Unread response (issue #731) is a display status derived from idle plus the unread flag, not a stored status: idle sessions whose unseen reply has not been opened show it in place of Idle.
- **Worktree**: The isolated checkout created for a session; has a folder path, a branch name, and the base branch it was created from.
- **Base branch**: The branch a new session's worktree branches from, chosen at creation; one-click creation uses the repository's default branch, and the picker preselects it; any local branch may be chosen, including the branch of an existing (even archived) session.
- **Conversation**: One continuous exchange with the agent inside a session; a session has many conversations, one of which is current, and earlier ones stay reachable as history; stored so it survives restarts.
- **Approval mode**: The single app-wide setting controlling how much the agent may do without asking — Ask, Edit freely, or Auto; applies to every session; a change made mid-turn is pending on that session until its turn ends.
- **Approval request**: A pending request from the agent to run a tool, raised only when the current Approval mode requires it; shows the tool and target and has an Approve and Deny outcome.
- **Question**: A pending request from the agent for one or more choice or free-text answers, submitted together as one card on a structured-dialog build or one at a time otherwise, with an answer or a cancel outcome. A Question raised by the `refract_ask` host tool (FR-131 to FR-135) is the same card, keyed by the host-call id, with no deadline and per-option notes.
- **Stage**: The subagents started by one `task()` call, or by `task()` calls issued together with nothing else in the transcript between them, numbered in turn order (FR-067).
- **Subagent chain**: The per-turn summary row listing a turn's Stages and their agents with status and duration, shown only for a turn with two or more Stages (FR-068).
- **Activity line**: The second line of a Session row while the Session is working or needs the developer: one short derived sentence about what the agent is doing now, otherwise the branch (FR-108 to FR-111).
- **Panel order**: The user's saved left-to-right (top-to-bottom) order of the right pane's hosted panels, shared by the icon rail and the launcher and persisted as `Settings.rightPane.panelOrder` (FR-112 to FR-116).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A first-time user can add a repository, create a session, and receive a first streamed answer in under 2 minutes, without reading documentation.
- **SC-002**: A newly created session is ready to accept its first message within 30 seconds on the reference machine (Windows 11).
- **SC-003**: After a full app restart, 100% of previously listed non-archived sessions reopen with their conversations intact, and continuing the current conversation with a follow-up that depends on earlier content is answered correctly.
- **SC-004**: Every approval request and question the agent raises is visible to the user within 1 second of being raised, and answering it resumes the turn within 2 seconds.
- **SC-005**: With 5 sessions working at once on a machine with enough free memory, no message, request, or output appears in the wrong session across a 30-minute run.
- **SC-006**: After a normal exit, zero agent processes started by Refract remain running. After a forced kill, zero remain within 10 seconds, or any that do are stopped at the next start before a session opens.
- **SC-007**: Pressing stop ends the visible turn within 3 seconds, and the next message sent afterwards is accepted 100% of the time.
- **SC-008**: A turn with 30 tool calls renders only single-line rows, collapsed by default and grouped where the same tool runs consecutively; the developer can read every tool's name and status without expanding any row.
- **SC-009**: A mid-turn Approval mode change never interrupts the running turn; it takes effect with zero lost conversation messages once the session next goes idle.
- **SC-010**: The low-memory warning appears within 10 seconds of free memory falling below the threshold, and stopping an agent from it frees that agent's memory without changing the session's saved conversation.
- **SC-011**: Every command shown in the slash menu runs to a visible result and leaves its session able to take the next message, 100% of the time on the supported OMP version.
- **SC-012**: Opening a Session whose Subagents cards were built before #1925, or whose `tiny` role is unset, makes zero model calls for the Subagents card and renders every card with its heuristic title, 100% of the time; a Session whose Stage's `toolCallId` has a cache entry reads it from disk with zero model calls, on every re-render, replay and restart (issue #1925, ADR 0013).
- **SC-013**: One `task()` call makes at most one synthesis call, on the `tiny` role, with a prompt of at most 2,000 characters per agent plus 4,000 characters of shared context; the chat card and the Subagent panel show the same Stage title, agent role, counts and status for the same Stage, because both read one selector, 100% of the time (issue #1925, ADR 0013).
- **SC-021**: In the Subagents chat card and the right-pane panel, every settled Stage title uses the foreground colour (success colour appears only on the status tick and, in the header, the running duration), every Stage row is the same three columns so durations and chevrons share one x, and a settled parallel Stage adds no "N done" line, 100% of the time (issue #2318, FR-175, FR-176).
- **SC-022**: No Stage or sub-step label in either surface starts with `cd `, contains `export `, or is a bare env-assignment prefix, and no file chip is a bare number or a duplicate basename; the panel detail still shows the raw command, 100% of the time (issue #2318, FR-177).
- **SC-023**: Every colour the redesigned card and panel use is a theme token, and each text and icon pair clears WCAG AA (4.5:1 text, 3:1 icons and focus ring) in all 25 themes (checked by `scripts/check-theme-contrast.mjs`); every sub-card is reachable by Tab, shows a visible focus ring, has an accessible name "<agent>, <status>, open in Subagents panel", and Enter and Space open the agent in the right pane (issue #2318, FR-178, FR-179).
- **SC-024**: Reopening the Pull requests or Issues view within 60 s of the last fetch with unchanged filters shows rows at once and makes zero `gh` calls; after 60 s, with a changed filter or on Refresh it makes one, 100% of the time (issue #1894, FR-180).
- **SC-025**: After startup and an idle period, first opening the default Pull requests or Issues view shows rows with zero `gh` calls on open; on a cold start with a cache file the rows show marked stale before any `gh` call returns, then swap to the fresh rows; no other filter reads or writes the cache (issue #1895, FR-181).
- **SC-026**: Back-to-back list searches within 60 s make one rate-limit probe; the next search after 60 s, or after a rate-limit error, probes again (issue #1896, FR-182).
- **SC-027**: Opening the app with the PR list in view makes one `gh search prs`, not two; the sidebar count follows the list on refresh and does not change on a filtered refresh (issue #1897, FR-183).
- **SC-028**: The window's first frame paints, in the right theme and layout, before any remote refresh, PR count, prefetch or usage start (issue #1898, FR-184).
- **SC-029**: A cold Pull requests or Issues list shows skeleton rows and no "Loading" text, 100% of the time (issue #1899, FR-185).
- **SC-030**: A report with measured numbers (`gh` spawn cost, list blank-on-refresh, `start_at_launch` and theme bootstrap first-paint cost, long-transcript render cost) is posted on #1900, with a follow-up issue for each path worth optimising. No FR: the spike changes no behaviour (issue #1900).
- **SC-031**: Deleting a non-current Conversation of an idle or stopped Session removes its `.jsonl` and artifact folder and its row, after a confirmation, and reports the bytes freed; deleting the current Conversation, or any Conversation of a working Session, is refused with a reason 100% of the time (issue #2161, FR-186, FR-187).
- **SC-032**: Each Conversation row shows its size and the list shows a Session total equal to the sum, 100% of the time (issue #2161, FR-188).
- **SC-033**: With retention off nothing is deleted; with it on, the preview lists exactly the Conversations a run then deletes, and the current Conversation is never among them (issue #2161, FR-189).
- **SC-034**: Deleting a Session removes its OMP session log folder; the sweep removes only folders tied to a deleted Refract Session and leaves a folder for a plain `omp` run untouched, in tests of both cases (issue #2161, FR-190).
- **SC-035**: Every Conversation with a user message shows a title cut from it and none shows "Untitled conversation", 100% of the time (issue #440, FR-191).
- **SC-036**: After a click on a Session row its details card does not open until the pointer leaves and returns; a resting pointer opens it at 1200 ms; Tab focus opens it (issue #1760, FR-192).
- **SC-037**: A collapsed group with two working Sessions shows a `2` badge naming both in its tooltip; expanded or all-idle groups show none (issue #1854, FR-193).
- **SC-038**: Expanding a Session reads its Conversations once; no Session's list is read at startup; Tab order of Session rows is unchanged; switching from an entry reattaches cleanly (issue #472, FR-194 to FR-196).
- **SC-039**: On OMP 18.13.3, Fork from a mid-Conversation message yields a new Conversation with the earlier history, the original unchanged and a clean reattach after restart; Rewind restores the message to the composer; neither is offered while the Session is not idle (issue #696, FR-197 to FR-200).
- **SC-040**: In a turn with a Stage of one finished and four running agents, the finished one stays until all five are done and a new turn has started; the pill reads "4 running", then disappears, or shows "1 failed" only until the next turn starts; it never reads "N finished"; the transcript still lists all five (issue #1085, FR-201 to FR-203).
- **SC-041**: With two live Sessions of which one is hidden, the closed-by-default Agents panel is reachable from its rail entry, shows a group per Session with each Session's running agents, shows "No agents running" when idle, and opens or closes only by user action (issue #490, FR-204 to FR-207).
- **SC-042**: Typing `/new summarise the open PRs` in an idle Session ends the old Conversation, shows an empty Conversation that receives that prompt as its first message, and leaves the old one in history; the same text with a pasted image is refused with the attachment message and starts nothing; a send that fails after the new Conversation exists leaves "summarise the open PRs" in the composer and one retry sends it without a second Conversation (issue #1827, FR-208 to FR-211).
- **SC-043**: A Stage with one failed agent stays open after it settles, an all-succeeded Stage collapses, and a 90-character Stage title shows in full in its tooltip (issue #1756, FR-215).
- **SC-044**: A hover on each progress-bar segment shows "Stage N · title · status · duration", and the bar's description lists every Stage (issue #2300, FR-216).
- **SC-045**: With two background agents running, the transcript shows a Subagents card for them, the composer has no per-agent rows, and the card, panel and pill show the same Stage numbers and running count (issues #2296, #1774, #2299, FR-212 to FR-214).
- **SC-046**: A started agent shows a tiny-written summary of one or two lines, a finished one shows what it found, a re-render makes no model call, and with the setting off or `tiny` unset the card shows a clean fallback (issue #2308, FR-217).
- **SC-047**: The panel has no nested borders and no horizontal scroll bar with a 120-character branch name, and a message sent to a working Session reaches it during its turn instead of after it (issues #2240 and #2202, FR-218, FR-219).
- **SC-048**: With uncommitted edits and nothing committed, the status-line pill shows the number of changed files and the lines added and removed, matching the Changes panel; with a clean tree it shows `0 files changed`; with more than 200 changed files it shows `200+ files changed` and the read stays within its existing time bound (issue #2111, FR-220, FR-221).
- **SC-049**: An Advisor note containing `` `pnpm test` `` and a numbered list shows a code chip and a list, its text has the same line height as agent prose, and Copy and "Ask agent" still carry the raw backticks; a transcript with prose, a table, a code block and an expanded tool call reads at one line height in light and dark themes (issue #360, FR-222, FR-223).
- **SC-050**: At the default window width and at 400 px, the Theme file format dialog's header, body, bullets, footer divider and **Done** button all sit inside the dialog's background in a dark and a light theme, and the example's long lines scroll sideways inside the focusable code block; no other `Dialog` is wider than before the change (issue #2322, FR-224).
- **SC-051**: An Away Mode reply in the transcript, live and after a reload, is a muted one-line notice with the Away icon, no avatar, no name and no `[Automatic, Away mode]` text; a message made of a `[Refract]` Checklist hint followed by typed text shows the hint in a muted strip above a normal user bubble holding only the typed text; a `[Refract]` line in the middle of a message, or an unknown bracketed prefix, stays ordinary text; Copy and HTML export carry the original text; the Rust prefixes and the renderer's list cannot drift apart (`pnpm check:context-prefixes`), and the muted text passes WCAG 2.1 AA in every bundled theme (issue #2320, FR-225, FR-226, FR-227).
- **SC-052**: In the running app, with chat showing, the rail's chat toggle shows the close glyph and its tooltip reads "Hide chat Ctrl+Shift+H"; with chat hidden it shows the chat glyph and "Show chat Ctrl+Shift+H"; the Right pane toggle's tooltip reads "Hide right pane" or "Show right pane" with `Ctrl+Shift+B`; the text "Pause and Stop stay in the command palette" appears nowhere; a toggle with a disabled reason still shows that reason under the verb (issue #2151, FR-228).

## Assumptions

- The user is one developer on Windows 11 with git and the agent (OMP 18.4.x or 18.5.x) installed and signed in; other platforms, other agent versions, and multi-user use are out of scope.
- The user's existing agent skills, extensions, and MCP servers apply to every session unchanged.
- Worktrees are created in a folder next to the repository (`<repo>/../pinion-worktrees/<repo>/<generated-name>`), following the one-worktree-per-session convention of GitHub Copilot desktop; the same generated name is used for the session's branch and as its initial display name. The user does not choose either name at creation, only the Base branch; afterward the display name is theirs to change, and the branch and folder never change.
- Ending a session normally means Archive: it hides the session from the main list while keeping its worktree and conversations, and is reversible from an archived view. Delete is a separate, explicit action that only proceeds after a confirmation naming the uncommitted changes and unpushed commits that will be lost.
- Model choice, thinking level, and other agent settings come from the agent's own configuration; a settings screen for those is out of scope, though the single Approval mode setting described here is in scope.
- The right pane (git changes, file browser, side chat), plan mode, forking sessions, image attachments, and subagent progress views are out of scope and get their own specs. Refract's own git use in this spec is limited to creating and deleting worktrees, listing branches, reading status to warn before a delete, and read-only change counts for display (FR-030); commit and push controls and the changes pane belong to that later spec, and until then those actions happen only by asking the agent in chat; pull request management has its own spec (003).
- Sessions are only started when the user opens them, not when Refract starts. A cold start took about 16 seconds to the first answer token on the reference machine (3 runs, 2.2 to 3.9 seconds to ready). (Amended 2026-10-23, issue #1205: opening a stopped session no longer starts it either; only an explicit action does, per FR-103 and FR-104.)
- Each live session costs roughly 1.1 to 1.7 GB on the reference machine, mostly the developer's own tool servers running under the agent, and about 1.9 GB while answering. Refract does not limit live agents (a decision by the developer); it warns when memory is low and lets the developer stop agents.
- Approval mode sits on top of the agent's own per-tool settings: a tool the developer has configured to always prompt (or deny) in the agent's own configuration still prompts (or is denied) even in Auto.
- Spec 005 (split chat pane) lets two sessions be on screen at once. Wherever this spec says the developer is "viewing" a session or that a session is the visible one (for example FR-006's unread rule), a session shown in either pane counts as viewed.
- Spec 006 (installer and updates) turns the first-run readiness screen's fix hints for a missing Git or OMP into Install actions; until then (FR-036) the screen only says what to install.
- A killed Refract cannot clean up after itself. The transport spike found that the agent and its tool servers exit within seconds when their parent is killed, but a subprocess the agent launched for a tool keeps running. The plan therefore puts every agent in a kill-on-close process group (a Windows Job Object), which was proven to stop the whole tree.
- The prototype phase applies (see the constitution): verification is by running the app and exercising the scenarios above, not by an automated suite.

# Product

<!-- impeccable:product-schema 1 -->

> Drafted without an interview: Stuart delegated init's answers to a worker, who derived them from `CONTEXT.md`, `README.md`, `docs/design/*.md`, `docs/agent-rules.md` and `.specify/memory/constitution.md`. Facts the docs do not state outright are marked **[inferred]**. Stuart reviews this file in the PR.

## Platform

web

Refract is a Tauri v2 desktop app for Windows 11. Init treats a web-wrapped native shell as `web`; the UI is React and Tailwind running in WebView2.

## Users

- **Primary:** an individual developer on Windows 11 who delegates coding work to AI agents and runs several at once, each against its own local git checkout. They are at their desk, often with a diff or a terminal beside Refract. Their job is to watch the agents, steer them, approve or refuse what they want to do, and review the result. **[inferred]** They are technical, comfortable with git and OMP, and use the app in long sessions.
- **Same person, different surface:** the Personal Agent, a general-purpose chat agent for side questions that belongs to no project.
- No secondary audience is confirmed.

## Product Purpose

Refract is a desktop harness for OMP (oh-my-pi), a coding agent. It hosts one OMP process per Session, and each Session owns one git Worktree, so parallel units of work never share a checkout. It exists so the developer never has to open a Session to learn whether it needs them, and so a dense turn with many tool calls stays readable. Success: the developer can keep many agents busy, see at a glance which one needs a decision, and act on it quickly. **[inferred]** Success is measured by throughput and trust, not by time spent in the app.

## Positioning

- Refract is the driver and OMP is the engine. Refract drives OMP only through `omp --mode rpc-ui`, so the developer's skills, extensions, MCP servers, rules and slash commands keep working. It does not embed the OMP SDK or reimplement what OMP exposes over RPC.
- One Session per Worktree, with Child Sessions, a Session tree and Subagents, makes agent parallelism a first-class structure, not a list of chats.
- Approvals, questions and Session status are surfaced where the developer already looks, so nothing waits unseen.
- Refract owns every OMP setting it exposes and writes it to OMP's global config. A user's existing OMP config is not authoritative.

## Operating Context

- Windows 11 desktop, Node 24 or newer, Git for Windows, and `omp` on `PATH`, signed in.
- A three-region window: a session list on the left, an agent chat pane in the middle, and a right pane for git changes, files, pull requests and side chat. Panes are often narrow and sit beside code, diffs or a transcript.
- State lives under `%APPDATA%\refract-tauri`, never in the repository. Worktrees live next to each Project.
- Specs are managed with Spec Kit; work items are GitHub issues in `stuarthopwood/refract`.
- Refract's own agents build Refract: developer-facing copy and docs are read by both people and agents.

## Capabilities and Constraints

- **Security and architecture:** the Tauri v2 security baseline (Constitution Principle V) is binding. Secrets such as API keys live in Windows Credential Manager, and Rust, not the renderer, opens network connections to cloud services.
- **OMP as runtime:** every launch loads OMP's full feature set and passes `--approval-mode` explicitly from Refract's Approval mode setting. Refract sends only slash commands OMP lists or the native set the constitution names.
- **Layout:** narrow-pane rules R1 to R10 in `docs/design/layout-rules.md`. A collapsed row takes at most two lines, the title line belongs to the title, and each concern has its own trigger. Reviewers apply the pre-merge layout gate.
- **Reusable components first:** every UI element comes from a shared component in `src/renderer/components/`. A use case that needs more extends the component with a prop or slot; no one-off controls (ADR 0003).
- **Theme token system:** colours resolve through three layers (palette, semantic roles, component tokens). Components use only layers 2 and 3, with no hex literals, no Tailwind palette colours and no opacity modifiers. Themes are data files with import and export, no in-app colour editor. Built-in themes include Dark, Dark (high contrast), Obsidian, Nordic Frost, Cyber Amber, Light and others.
- **Vocabulary:** `CONTEXT.md` is the shared glossary (Project, Session, Worktree, Conversation, Personal Agent, Child Session, Lane and so on). UI text uses its preferred terms and avoids the listed alternatives. UI copy follows Google developer documentation style, sentence case, verb first for actions.
- **Density:** the 8px spacing grid; Chat row spacing offers Tight, Compact (default) and Comfy.
- **Destructive actions** name what will be lost before they happen. Every action has a visible button; shortcuts are a second way, never the only way.
- **Distribution:** Refract ships as a Windows installer (`Refract_<version>_x64-setup.exe`) on GitHub Releases, with in-app updates. The right pane is built: git changes, files, pull requests, side chat, checklist, terminal and the other panels.

## Brand Commitments

- Name: Refract (formerly Pinion; the data folder and worktree folders keep the old name).
- A Refract logo and a brand violet used for the agent-working spinner; the Personal Agent has a configurable display name (default "My Agent"), an animated Agent orb and an optional animated Character.
- No other voice or identity rules are recorded. Visual direction is not part of this file; the design system in `docs/design/` is the incumbent.

## Evidence on Hand

- `CONTEXT.md`: the domain glossary.
- `docs/design/`: the design system (tokens, typography, icons, motion, components, patterns, accessibility, layout rules, product chat, first run and settings).
- `docs/spike/FINDINGS.md`: the OMP transport findings.
- `specs/`: Spec Kit specs per feature, and `docs/adr/` for decisions.
- No user research, usage analytics, testimonials or benchmarks are on hand; do not invent any.

## Product Principles

1. Show state at a glance; never make the developer open a Session to learn whether it needs them.
2. A dense turn stays readable: many tool calls must not bury the answer.
3. The agent does the work; Refract is the place to watch, steer and approve it.
4. Refract is the driver and OMP is the engine; never reimplement what OMP provides.
5. Every action has a visible button, and every destructive action names what will be lost.

## Accessibility & Inclusion

WCAG 2.2 AA is the required standard (`docs/design/accessibility.md`):

- Normal text at least 4.5:1, control edges and focus rings at least 3:1.
- Colour is never the only signal; pair it with a shape and a word.
- Pointer targets at least 24 by 24 CSS px, with a keyboard route for every drag.
- `prefers-reduced-motion` disables transitions and replaces spinners with a static glyph plus the word.
- A Dark (high contrast) theme raises text to 7:1 and every edge to 4.5:1.
- Open gaps: 2.2.2 pause path for looping animations and 2.4.11 focus not obscured are not yet decided or audited.

# Layout rules for narrow panes

Decided by Stuart, 2026-12-08, from an external UI layout kit corrected against Refract's own design docs.

This page covers the rules for every sidebar, drawer, list row, checklist and chat card: the session list, the Checklist panel, the Subagents card and the right pane panels. Each is narrow, sits beside code, diffs or a transcript, and loses scannability when stories add one more badge, bell or toggle. The ten rules below cap how much a row, header or drawer may hold. The three blueprints apply them to the surfaces that drift most, and the gate at the end is what a reviewer checks.

This page does not restate tokens, colours or components. For those, see [Tokens and theming](foundations-tokens-theming.md), [Typography and spacing](foundations-typography-spacing.md) and [Components](components.md). It is separate from the Spec Kit constitution in `.specify/memory/constitution.md`.

## Rules

### R1. A collapsed row has two lines

A collapsed row in a sidebar list (a Session, a Checklist item, a Stage) takes at most two lines. (Checklist row exception: R2, FR-862.)

- **Line 1** is identity: the status icon or checkbox, the full title, and one right-aligned value (a relative time or an owner word).
- **Line 2** is a quiet metadata rail: one line of secondary context joined by ` · `.
- Never stack an avatar, a status, a dependency count, a parent name and a chevron on four or five separate lines.
- The action rail on line 2 (FR-869) may wrap to one more line as a unit when the pane is too narrow; it never truncates a label or splits a word.

The Session row is a 44px two-line row (#567, [Product layout](product-layout.md)). A new row type fits the same budget; it never grows to a third line to make room for a new badge.

### R2. The title line belongs to the title

In a pane narrower than 420px, line 1 holds the title, its leading status glyph and one trailing value, nothing else.

- The title keeps at least 65% of the row's content width.
- Persona names, roles, subagent counts, lane counts, worktree names and a Hidden marker go on line 2.
- The checklist action rail (FR-869) is the one place line 2 may wrap onto a second line, as a unit.
- **Checklist row exception (FR-862).** The row is a container. Below a container content width of 320px (about 336px of row width) the owner marker and the Next chip move to the line under the title, left-aligned, so the title keeps the full width; at 320px and wider they stay on line 1.

```text
Line 1: [icon] chore: Deploy alert manifest and patched versions        3h
Line 2: Reviewer, Manager · 1 subagent · 2 lanes
```

### R3. Each concern has its own trigger

Never bury unrelated controls inside one catch-all toggle, such as Schedule settings inside "Ask or provide a value". Each concern opens from the metadata that shows it:

- Schedule, overdue time and the bell open only the Schedule drawer.
- Dependencies and "Waiting on" open only the Dependencies drawer.
- Ask and Value open only the Ask or Value drawer.

Opening one drawer on a row closes its siblings, so the row stays under 220px tall. #2756 owns the Checklist drawers.

### R4. Indentation replaces wrapper rows and parent labels

When a list already shows hierarchy by indentation:

1. A child under a parent never prints a separate "from {parent}" line.
2. Never render a permanent wrapper row, such as "Conversations", under every Session. It costs the row height times the number of Sessions and hides which ones have extra content.
3. Show the extra content through a trigger on the row that appears only when the content exists. Refract uses a History icon that opens a popover, placed before the row's ellipsis menu (#2483). Do not expand conversations inline.

### R5. Two to four options use one segmented row

A vertical stack of radio buttons wastes height in a narrow pane.

- Use a single-row segmented control (`ToggleGroup`, [Components](components.md)) for two to four exclusive options.
- Show only the fields the active segment needs. For a Schedule, None shows no inputs, Duration shows minutes, Due shows a date and time, and Window shows a start and an end.
- Put the binary toggle, the short numeric input and the primary button on one footer line.

### R6. Quiet structure: dividers, unboxed metadata, no card in a card

- **Name tokens, never values.** Use `border-divider` and `divide-divider` for structural lines between rows, headers and sections. Use `border` (the control edge) only on controls. A theme can change both values, so no rule, test or screenshot may depend on a particular hex or alpha. See "Surface ladder and edge classes" in [Tokens and theming](foundations-tokens-theming.md).
- **Metadata is plain text.** Show tags, worktree names, counts and times as unboxed text joined by ` · `. Reserve `bg-command-pill-bg text-command-pill-fg` for command and file tokens and for values a user supplied.
- **One box per card.** An expansion inside a card or drawer separates itself with a `border-t border-divider` and indentation. It never sits in a second bordered box. Carve-out: an embedded leaf code, table or Mermaid block keeps the host fill and its 1px `border-divider` hairline; that is a soft separator, not a nested card, and it does not claim WCAG 1.4.11.
- **No coloured accent stripes on rows.** The neutral `border-divider` Spine that hangs Stage members in the Subagents card is allowed. The persistent selected-item bar is the one accent bar ([Product look and feel](product-look-and-feel.md)).

### R7. Fixed columns and tabular numerals

- Lay a row out on grid tracks, for example `grid-cols-[18px_1fr_auto]`, with `min-w-0` on the middle track. Right-aligned times, durations and counts then form one straight column down the list.
- Apply `tabular-nums` to every time, duration, ratio, byte counter and count. Use `font-code` only for identifiers such as a branch.
- Sizes come from each surface's documented type ladder, never a bare `text-[13px]`. The session list uses only `text-sm` and `text-xs`, with no 10px or 11px text, so `text-micro` is out. `text-readout` belongs to the status line (`ReadoutItem.tsx`) alone. See [Typography and spacing](foundations-typography-spacing.md).

### R8. One-row headers, one reveal rule, grouped menus

- **One-row section headers.** The title sits on the left and the icon controls sit on the right, in the same row. Never put the title on one row and its toolbar on a second.
- **One reveal rule.** At rest a row shows its quiet time or count. Hover, focus inside the row or an open menu swaps in the quick actions (the row's `⋮` menu, a project's `+`) in the same slot (#567 decision 12). Under a touch pointer both show.
- **Grouped menus.** A menu with more than five items groups them in this order, with a separator between groups: Lifecycle, Workspace, Visibility, Destructive. Destructive items come last and use the destructive colour.

### R9. Calm colour

Colour marks attention and state, with one exception: the structural-label colour `--accent-secondary`, which marks no state.

- **State** uses the state roles through the shared `StateIcon`: working, idle, needs you, stopped and unread response. Every state also has its own icon, so colour is never the only signal. See "State colour roles" in [Product look and feel](product-look-and-feel.md).
- **Selected** uses the persistent selected indicator, the 2px square `--active-indicator` bar, never an `--accent-text` colour on the title. `--accent-text` is for links and primary fills, never a state ([Tokens and theming](foundations-tokens-theming.md)).
- **Error and overdue** use `text-severity-error`.
- **Structural labels** may use `--accent-secondary` (`text-accent-secondary`) only in the four placements in [Tokens and theming](foundations-tokens-theming.md#secondary-accent-token-2979-spec-007-fr-024). It never marks state. The Next chip stays on `--accent-text`. Colour only, so the label's size, weight and position still follow R1, R2 and R8.
- **Text weight** steps down: `text-foreground` for the primary title, `text-chat-foreground` for chat prose, and `text-muted-foreground` for times, branches and separators. A finished row is quiet, not struck through.

### R10. Readable units, explicit ownership, quiet empties

- **Durations read as people say them.** Show 3381 minutes as `2d 8h` and keep the exact minutes in the `title` tooltip. Show "Task 1 of 10" as `1/10` in a narrow rail.
- **Ownership is explicit.** Where a surface mixes human and agent work, show Human, Shared or Agent as a word beside the avatar. An open Shared or Agent item gets a one-click **Run with agent** (#2755, #2757): shown on an open Shared or Agent item; disabled with its reason when waiting, the agent is stopped or a value is missing; hidden on Human and done items. "Disabled" here means `aria-disabled`: the button stays focusable, and the reason shows as a tooltip plus screen-reader-only text, visible inline only when the item's form is open. While the agent works the item, the same button stays in place as the in-flight indicator (busy, disabled), so focus is not lost.
- **Empty states stay quiet.** An empty, collapsed group shows `0` beside its name. It does not add a permanent "No sessions yet" row.

## Blueprints

Each blueprint applies the rules to one surface. A bullet that names an issue is owned by that issue.

### A. Session list (280px to 360px)

- **Personal Agent row.** Stays on the 44px row. It does not shrink to a shorter special row. The character may grow the Personal Agent entry beneath the 44px row; the slot is bounded by the height budget (25% of the list's height, nothing below 32px), so the list keeps room for Projects.
- **Projects header (R8).** One row: the Projects label and the count of Projects shown on the left, the icon controls on the right.
- **Project group row.** Chevron, project icon, name and the group's own count, including `0`, on the left. Hover or focus reveals `+` and `⋮` in their fixed slot. An empty group stays collapsed and shows `0` (R10).
- **Session row (R1, R2, R4, R7).** Line 1 is the status icon, the title (`min-w-0 truncate`) and a relative time that the `⋮` button replaces on hover. Line 2 is one slot, first match wins, as [Product layout](product-layout.md) defines it. Persona and role, subagent count and lane count join by ` · ` on line 2; they never appear on line 1. A task ratio waits for a data source.
- **Conversations (R4).** A History icon opens a popover before the ellipsis (#2483). There is no wrapper row and no inline "2 threads" expansion.
- **Session menu (R8).** Lifecycle, Workspace, Visibility, Destructive, once "New conversation" replaces "New session from main" (#2484). A Project menu's Pull item keeps its slot (#2717).
- **Sort.** A control for recent, name and status order.

### B. Checklist panel (300px to 420px)

Panel and row layout: #2755. Drawers: #2756. Row action: #2757.

- **Header.** The title, one summary line (`26/29 · 90%`), a thin progress bar and the filter control.
- **Collapsed row (R1, R3, R10).**
  - Each item is a borderless card (`bg-chat-card-bg`, rounded, a gap between cards, no divider lines); no checklist renders inside the Subagents card; if one is ever placed there it must stay flat (R6). The Next card keeps its `--checklist-next-bg` fill, and in forced colours every card keeps a border.
  - Line 1: the tick, `#id` and the full title, and the owner word. The computed Next row has a resting `--checklist-next-bg` fill and an accent-coloured **Next** chip (a fill, never a stripe: R6). A waiting `upcoming` row has a muted title; In progress, Blocked and Next stay bright, and Next wins when both apply. A done row's tick is a green circle-check that swaps to the empty box on hover and focus (Space reopens it).
  - Line 2, left: direct triggers for the item's metadata (overdue time as `2d 8h`, `4 deps` or "Waiting on #17" with `+N` for more while a dependency is open, a supplied value), then the tools in this order: **Schedule** (a `CalendarPlusIcon` icon button; the armed AutoRun chip uses `CalendarClockIcon`), **Dependencies**, **Ask** or Value and an icon-only **Run now** (`FastForwardIcon`, tooltip "Run now"). The metadata takes only the width it needs; the tools follow the metadata, and Run with agent sits alone at the end. The metadata triggers and tools use the quiet `ghost-muted` variant and brighten on hover, focus and open.
  - Line 2, right, alone: **Run with agent** (`PlayIcon` and its text, bright). It is shown on an open Shared or Agent item; disabled with its reason when waiting, the agent is stopped or a value is missing; hidden on Human and done items. In the working state the button stays as the in-flight indicator (busy, disabled). Disabled and its reason work as in the Ownership rule above. At 300px the tools wrap before the run action loses its text (R1, R3).
- **Drawers (R3, R5).** Schedule, Dependencies and Ask or Value open one at a time.
  - Ask or Value: a two-way segmented control, a compact text field, and the byte counter (`0/4096 B`, `tabular-nums`) beside Send on one footer line.
  - Schedule: a four-way segmented control and the fields for the chosen mode, with the bell toggle, the warning lead time and Save on one footer line.
  - Dependencies: the prerequisite items with live status icons and a jump control.

### C. Subagents card (480px to 720px)

Shipped by #2318; the Spine and green-done rules come from [Product chat](product-chat.md) (#941, #1436).

- **Card (R6).** The card is the recorded exception to "no boxes" (#1436). Rows inside it separate with `divide-divider`.
- **Stage header (R7).** Three columns, `grid-cols-[18px_1fr_auto]`: the status icon, `Stage N · name` with an unboxed agent id (omitted when it repeats the name) or a parallel count, and a right-aligned `tabular-nums` duration with the chevron. No duplicate checkmark and no bordered agent pill (R6).
- **Finished stages (R9).** One row each, with no "3 done" sub-line. A finished Stage keeps the green check the Subagents rules define.
- **Expansion (R6).** A single-agent Stage hangs its live checklist from the neutral Spine, with no second card.
- **Telemetry (R10).** Show the human action, not shell boilerplate. Deduplicate file chips by file name, and make an expanded sub-card clickable as a whole instead of adding a "See input and output" link.

### Chat blocks

- **Code, table and Mermaid blocks.** Borderless on the shared chat card fill (`--chat-card-bg`). Embedded blocks keep the host's fill (`bg-transparent`) and a uniform 1px `border-divider` hairline in every theme; there is no inset token and `--surface-3` is not used (`chatBlockFill.ts`). Tables have faint row dividers and no cell borders. The embedded hosts are the Ask card and Ask form, approval details, the tool-call dialog, the Subagents StageContextBrief and ResultMarkdown, and the asked-user line, each passing `chat` and `embedded`. Ask option descriptions, the composer preview and the document editor's locked blocks pass `embedded` alone and keep their earlier look: code blocks keep the code fill with no outer border, tables stay outlined, and Mermaid keeps its earlier fill. Option descriptions do so because syntax colours miss their contrast floor on the muted and success option-row fills.

## Pre-merge layout gate

Check every item before you merge a UI change to a sidebar, drawer, list row, checklist or chat card. `.github/pull_request_template.md` carries a short version of this list.

- [ ] **Two lines.** Every collapsed row stays within two lines at pane widths from 280px to 390px (R1; checklist row exception: R2, FR-862).
- [ ] **Title width.** The title keeps at least 65% of the row width (R2; checklist row exception: R2, FR-862).
- [ ] **Direct triggers.** Each concern opens from its own trigger, one drawer at a time (R3).
- [ ] **No dead rows.** No permanent wrapper row, empty-state row or "N done" sub-line (R4, R10).
- [ ] **No parent echo.** An indented child never repeats its parent's name (R4).
- [ ] **Segmented controls.** Two to four options sit in one horizontal row (R5).
- [ ] **Quiet structure.** Structural lines use `border-divider`, metadata is unboxed, and no card sits inside a card (R6).
- [ ] **Straight columns.** Times, durations and counts align on grid tracks and use `tabular-nums` (R7).
- [ ] **One-row headers.** A section title and its toolbar share one row (R8).
- [ ] **Grouped menus.** A menu with more than five items follows Lifecycle, Workspace, Visibility, Destructive (R8).
- [ ] **Calm colour.** State uses the state roles, selection uses the selected indicator, and `--accent-text` marks no state (R9).
- [ ] **Structural label colour.** `--accent-secondary` appears only as `text-accent-secondary` on a label or glyph that keeps its own word or shape, and marks no state (R9).
- [ ] **Readable units.** Durations read as `2d 8h`, owners are named, and an empty group shows `0` (R10).
- [ ] **Shared components.** Every control comes from `src/renderer/components/` ([Reusable components first](components.md#reusable-components-first)).

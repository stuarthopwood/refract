# Quickstart: verifying the core session workspace

Refract is a prototype with no automated tests. Each check below is a manual run of the app. Requirement and story numbers refer to [spec.md](spec.md); data and protocol details are in [data-model.md](data-model.md) and [contracts/](contracts/).

## Prerequisites

- Windows 11, Git for Windows, Node 24 or newer, `pnpm`.
- `omp` 18.4.x or 18.5.x on `PATH` and signed in (`omp --version` prints `omp/18.4.x` or `omp/18.5.x`).
- A scratch git repository with at least one commit and a `main` branch:
  `git init scratch && cd scratch && git commit --allow-empty -m init`.
- Budget memory: each live Session uses about 1.1 to 1.9 GB (FINDINGS item 13). Close other heavy `omp` sessions before the multi-session checks.

## Run

```
pnpm install
pnpm dev          # Electron with hot reload
pnpm typecheck    # must pass before a change lands on main
pnpm build        # must pass before a change lands on main
```

## Checks per story

**Story 1: start a session and chat (FR-001 to FR-012)**

1. First launch shows the readiness checklist; **Add repository** is enabled only when git, `omp` 18.4.x or 18.5.x, and sign-in all pass.
2. Add the scratch repository and click its **+** button. Expect: a folder under `<scratch>/../pinion-worktrees/scratch/<name>` on a new branch of the same name created from the default branch, and the Session in the list under a generated name, selected and open. Double-click **+**: exactly one more Session. Click the branch button, pick another Base branch, and choose **Create session**: the new Session starts from that branch and is selected and open; **Cancel** creates nothing and returns focus to the branch button. Rename the default branch in the scratch repository (`git branch -m main trunk`) and click **+**: a toast says `Base branch not found: main` and no Session is added.
3. Add a second repository from the session list's own footer (not the first-run screen, which is gone once a repository exists): click **Add repository** below the repository groups. Expect: the same add-repository dialog opens, keyboard-reachable with the accessible name "Add repository"; submitting a valid path adds its group to the session list at once, focusable like any other repository group, and closing the dialog returns focus to the **Add repository** button.
4. Send "List the files in this repo". Expect: text streams in, tool calls appear as one compact row each (consecutive calls to the same tool collapse into one "+ N others" row; a different tool or a Thinking line ends the run), a Thinking line (if any) shows "Thought for Ns" once done, the turn ends with a muted total-time line, and the Session returns to idle. A `todo` call the agent makes along the way never appears as its own row (its state still reads back later), and never splits the surrounding tool calls' own run apart even if it fails; expanding a tool call's Arguments/Output shows a small header naming the language ("json" for arguments, pretty-printed; "bash" for a `bash` call's own command; "diff"/"json"/"text" for output, inferred from its shape).
5. Send a reply-provoking message and ask for a fenced code block, e.g. "reply with a short TypeScript snippet in a ```ts fence". Expect: the fence renders with a small "ts" header and syntax highlighting; a reply with an untagged fence (no language after ```) shows a "text" header with no highlighting and no error.
6. Send a long request, press **Ctrl+Shift+X**. Expect: the turn ends within 3 s and the next message is accepted with no "already processing" error. Send and Stop are round icon-only buttons inside the bottom-right corner of the message box (no "Send"/"Stop" words anywhere); hovering or keyboard-focusing either shows its shortcut as key-cap icons (Send: **Enter**; Stop: **Ctrl**+**Shift**+**X**), never plain text; while the turn runs, Stop is visibly filled and Send stays outline (2026-10-15, issue #564).
7. While a turn runs, type a second message and press Enter. Expect: a chip under the turn; **Send now** steers the turn; removing the chip before the turn ends sends nothing.
8. Run `/new`. Expect: same Session and worktree, empty transcript; the earlier Conversation is in the history and opens and continues.
   Then run `/new <a message>` (2026-11-28, issue #1827). Expect: a new empty Conversation in the same Session, and the message sent as its first message. With an image or file attached, the message box refuses and keeps the draft.
9. Look at the message box's bottom row (2026-10-15, issue #564, supersedes T063's read-only readout; rebuilt by gate round 1). Expect: the Approval mode pill first, then a Model picker and a Reasoning picker, each a labelled trigger naming the Session's current value (the provider and model name for the Model picker, the reasoning effort for the Reasoning picker), using the last known values once a turn has run (surviving the agent stopping or the app restarting) or "Model not known yet"/"Reasoning not known yet" before any turn ever has, then an Attach button. Activate the Model picker: expect a popover with a type-to-filter field focused, ArrowDown/Up moving a highlighted option, Enter applying it and Escape closing the popover; a Roles group then a Models group, each with a check on the current one; choosing a different one calls `model.setModel` and the picker's own label updates once the Session confirms it. A right- or middle-click on an option applies nothing. Activate the Reasoning picker the same way for `model.setThinkingLevel` (a radio group, the current level `aria-checked`); picking Default always shows "Default" once applied, and any other level the model does not report back shows "Reasoning not reported", never an error toast. While a turn is running, expect both pickers to show as unavailable (not opening on activation) with an accessible name stating they are available once the session is idle; open one, then start a turn in another window/tab if possible (or stop the agent) -- expect the open menu to close itself rather than stay stuck. Above the box, confirm the status line (not the box) now carries the Changes/Todo/Context/Turn-time/Subagents/Pull-request/Current-time readouts at the chat's full width, with no Approval pill in that row.
10. Rename the Session (F2 on its row, or the row `⋮` menu). Expect: the new name appears at once in the session list, the chat header, the Base branch picker, the details card, a Delete confirmation, and the next Windows notification; `git branch --list` and the worktree folder name are unchanged; its Conversations still open and continue.
11. Reopen a Conversation whose recorded history carries one blocker, one concern, and one nit `<advisory>` note (OMP appends these outside the normal turn flow, so a live one needs an advisor configured; a recorded history file is the practical way to see all three). Expect: three baseline lines in the error, warning, and muted colours respectively, each with its own icon shape and the severity word ("Blocker"/"Concern"/"Nit", never colour alone), the advisor name and a "T-N" marker when present, and a one-line preview; expanding one shows the full note and its guidance as plain text, never raw `<advisory>` tag text.
12. With the scratch repository's group showing no Sessions (delete or archive every Session in it first), open its header's **…** menu and choose **Remove repository…**. Expect: a dialog naming exactly what happens (the entry in Refract goes, the folder on disk is untouched); confirming removes the group from the list at once, and a quick look at the scratch folder on disk shows it untouched. Add a second repository, then with at least one Session still in it, open the same menu and dialog on that repository: expect it to state how many Sessions are active and how many are archived and offer no way to remove it, only to close the dialog. Delete or archive every Session in that second repository, remove it the same way, and confirm its folder is also untouched afterward. Re-add the same path: expect it to appear again as a brand-new repository with no Sessions. Finally, with only the original scratch repository left, remove it too: expect the list to go empty and the first-run readiness screen to reappear, exactly as on a brand-new install. Repeat the whole sequence once more using only the keyboard (Tab/Shift+Tab to reach the **…** menu, Enter to open it and to choose the item, Tab inside the dialog, Enter on its button) and confirm every step above still works and focus never lands on `<body>`.
13. Delete and tidy Conversations (#2161, #440, #472, #696). Give a Session two or more Conversations. Expect: its row opens a nested Conversation list (collapsed for a new Session, remembered per Session, not changed by a search), each entry with its title and size. Delete a non-current Conversation: its `.jsonl` and artifact folder leave disk and the freed size shows. Try the current Conversation, and one while a turn runs: both are refused inline (`current-conversation`, `not-idle`), nothing is removed. In Settings, turn on Conversation retention with a number of days: the preview lists only older, non-current Conversations of idle or stopped Sessions, and running the cleanup deletes just those; the log cleanup likewise lists and removes only the log folders of deleted Sessions. Open the Conversation tree dialog from the Conversation switcher: Rewind on an earlier message returns to it with that message in the composer (files in the worktree unchanged), Fork creates a new current Conversation while the original stays listed, and a label set on a message shows in the tree and clears when emptied. Rewind and Fork are refused while a turn runs.

**Story 2: approvals and questions (FR-015 to FR-019, FR-066)**

1. With Approval mode **Ask**, request "create a file hello.txt". Expect: an approval card naming the tool and target; Deny leaves no file; repeat and Approve creates it. Reads (for example listing files) never prompt.
2. Ask the agent to ask you a multiple-choice question. Expect: the question renders as sanitised markdown at normal weight (a multi-line question shows its first line as a heading with the rest as body text, scrolling inside a maximum height if long) and the options stack vertically; the answer reaches the agent; once answered, the question collapses to "Asked user:" plus the question cut to one line, expanding to the full question, its options, and (indented below, with your initials and git/Windows account name) "Answer:" the chosen option; a cancelled question shows "Cancelled" instead.
3. Ask the agent to ask two or more questions in one call, mixing a single-choice and a multiple-choice question with a recommended option on at least one. On a build where the structured dialog is confirmed available: expect one card with a tab per question, single-choice options as radio rows and multiple-choice options as tick-box rows, an always-visible "Other" free-text row, the recommended option shown as muted text (not preselected), and a footer reading "Next" until every question is answered and "Submit" once it is, sending nothing until pressed; once answered, the transcript shows one collapsed "Asked user:" line naming the first question "and N more", expanding to every question's own block. On a build where it is unavailable: expect each question to still arrive and be answerable one at a time as in step 2, plus one notice (shown once per OMP process launch, not per card) explaining that questions on this build arrive separately.
4. Switch to another Session while a request is pending. Expect: the first Session shows **needs you** and the request is still there when you return.
5. (#1989, FR-131 to FR-135) In a Refract Session ask the agent to use its question tool with one single-choice question where one option is recommended, one multi-select question, and one free-text answer. Expect: the agent's tool list shows `refract_ask` and no native `ask`; the same Question card appears with no countdown and stays open for as long as you leave it; answering returns the numbered text (`The developer answered 3 questions.`, `Picked: B "Postgres" (recommended).`, `Typed: "orbit".`) and the transcript shows the "Asked user:" line. Start another question and press Stop: the card disappears and the turn ends with no result. Start another and cancel the card: the agent continues with "The developer cancelled the questions." A recommended-twice single-choice call is refused with an error the agent can fix. Run plain `omp` outside Refract: native `ask` is still there.

**Story 3: Approval mode (FR-015, FR-020, SC-009)**

1. Start a long turn in Ask, then switch the status bar to **Auto**. Expect: the header shows a pending chip and the turn is not interrupted.
2. When the Session goes idle it restarts by itself and reattaches: the transcript is unchanged, and the next write tool call is no longer prompted.

**Story 4: restart the app (FR-022 to FR-024, SC-003, SC-006)**

1. Have a two-message conversation, then kill Refract from Task Manager (End task on the Refract process).
2. Expect: within 10 s no `omp.exe` started by Refract remains (Job Object; check with `Get-Process omp`, ignoring your other sessions by parent pid).
3. Relaunch. Expect: the Session is listed and no agent is running. Open it: both messages are shown, and a follow-up that depends on them is answered correctly.
4. Delete the Session's conversation file on disk, reopen the Session. Expect: a clear "conversation missing" message, not a blank chat.
5. Open stopped Sessions without starting them (FR-103 to FR-107, issue #1205). With a stopped Session that has a saved conversation, click its row. Expect: the history shows, no new `omp.exe` appears in `Get-Process omp`, no "Starting agent" notice shows, and an "Agent stopped" bar with **Start agent** and **Don't show again** sits above the composer. Repeat with Ctrl+click into a Split, a notification click, and a restart of Refract with that Session in a saved pane: same result each time.
6. Select **Start agent**. Expect: the "Starting agent" notice shows, the start is announced once to a screen reader, the agent reaches idle, and the bar disappears. Stop the agent, reopen the Session, type a message and send it without starting first. Expect: the agent starts, the message is sent once it is ready, and the draft is never lost.
7. Select **Don't show again** on the bar. Expect: the bar hides, a toast confirms it with **Undo**, and Settings > Sessions shows "Show the Agent stopped bar" off; **Undo** turns it back on. With the bar off, reopen a stopped Session. Expect: still history-only, no agent; sending a message starts it.
8. Keyboard and screen reader: Tab reaches **Start agent** and **Don't show again** as real buttons; opening a stopped Session announces nothing extra.

**Story 5: several sessions (FR-005, FR-006, FR-026, FR-027, FR-039, FR-044, SC-005)**

1. Start a long turn in Session A, switch to Session B and send a different request. Expect: both show working; each conversation stays separate.
2. Focus another app. Expect: a Windows notification when a Session needs you or finishes, and none for anything else; clicking it opens that Session.
3. Hover a Session row's open button (or give it keyboard focus). Expect: a details card after about 500 ms showing status, relative time, repository, branch and Base branch, the worktree's absolute path, and a files-changed count that matches a direct `git diff --numstat` against the merge-base plus any new untracked files; moving the pointer onto the card keeps it open; Esc dismisses it; it never covers the row. Copy path puts the path on the clipboard; Open in file explorer opens it in Explorer; both are also on the row `⋮` menu.
4. Delete that Session's worktree folder outside Refract, then hover the row again after the app next re-lists Sessions (or restart Refract). Expect: the card marks the path missing and shows "Not available" for files changed instead of a stale count.

**Story 6: archive and delete (FR-028, FR-029)**

1. Archive a Session: it leaves the main list and appears under **Archived**; Restore brings it back with its conversations.
2. Make an uncommitted edit in a Session's worktree, then Delete. Expect: a confirmation that names the uncommitted change; nothing is removed until you confirm.
3. Delete a Session's worktree folder by hand. Expect: the Session shows stopped with the missing path and offers Recreate (branch exists), Archive, or Delete; its conversations stay readable (FR-035).

**Story 7: commands and recovery (FR-032 to FR-036)**

1. Type `/`. Expect: the menu lists only the commands Refract has verified work (the fixed supported set in `src/shared/slash-commands.ts`, built from the probe table in `docs/spike/FINDINGS.md` item 23 and `contracts/omp-usage.md`) -- never OMP's raw, unfiltered list, and never a native command Refract has not built yet. Run each listed command one by one: each shows a visible result (its own output line, the dialog it raises answered through the ordinary request cards, or an error notice) and the Session returns to idle ready for the next message, never stuck. Send `/notacommand` (unknown to OMP) and a hidden command typed by hand (one the probe denylisted, or OMP's own, e.g. `/mcp`): both get the same unknown-command warning and nothing is sent. Adding a newly-probed command to the menu is a code change (rerun the probe, record it, add the name to `SUPPORTED_OMP_COMMANDS`), not a setting.
2. Kill a Session's `omp.exe` by pid from Task Manager. Expect: the Session shows stopped; **Recover** reattaches and the history is intact.
3. Force a Session into `start-failed` (for example point its registry at a renamed/missing conversation file, issue #449). Expect: the stop banner offers both **Retry** and **Start new conversation**; either one brings the Session back to a usable state, never a dead end (FR-034). Separately, reopen a Session whose saved conversation's live `messageCount` comes back lower than last recorded (constitution Principle III v1.9.0, FINDINGS item 44) -- for example after it was Stopped mid-turn: the Session still reaches idle with no failure, and a one-time notice in the transcript names the old and new counts.

**Story 8: ghost-text word completion (FR-058)**

1. In the message box, type a partial prose word at the end of a line (e.g. "The quick brown fox jumped over the laz") and pause. Expect: after a short debounce, a dimmed suggestion appears inline right after the cursor (e.g. "y"), not selectable and not part of the box's own text.
2. Press **Tab** while the suggestion shows. Expect: exactly the suggested text is inserted and the cursor lands right after it; the dimmed text is gone.
3. Repeat step 1, then press **Esc**. Expect: the suggestion disappears and the typed text is unchanged (Esc does not clear the whole box while a suggestion is showing).
4. Repeat step 1, then keep typing past the suggested letters instead of accepting it. Expect: the suggestion disappears as soon as the draft no longer matches what it was shown for.
5. With nothing suggested, press **Tab**. Expect: normal focus movement out of the field (e.g. to the Send button), never swallowed.
6. Move the cursor back into the middle of an existing word and type a letter; separately, type a path-like string (e.g. "see src/components/Foo"); separately, type a slash command (e.g. "/mo"). Expect: no suggestion ever appears in any of these three cases.
7. Type an extra letter immediately after a first edit, before the debounce could fire for the first one. Expect: at most the latest draft's suggestion ever appears -- never a suggestion for an earlier, already-superseded draft.
8. Open a Session that has never been started (status not-started) and type a qualifying partial word in its message box. Expect: no agent starts just from typing -- the Session's status stays not-started/stopped throughout (confirm nothing new appears in `Get-Process omp`); a suggestion may or may not appear depending on whether the shared prediction daemon elsewhere on the machine is already warm, but typing alone must never launch this Session's own agent.
9. Stop a live Session's agent mid-turn and keep typing a qualifying word in its composer. Expect: no error toast and no visible crash; the composer stays fully usable, simply without a suggestion.

**Performance: first frame and fast lists (FR-180 to FR-185, issues #1894 to #1898)**

1. Cold start. Expect: the window shows before remote detection, the sidebar PR count and the idle list prefetch begin (they start after the first frame, FR-184); no blank window while `gh` spawns.
2. Open **Pull requests**, then switch to **Issues** and back within 60 s. Expect: the rows show at once and no `gh` call runs while the list is fresh; **Refresh**, **Show more** and any filter change still fetch (FR-180).
3. Quit and reopen Refract. Expect: both default open lists show their cached rows at once with the quiet "refreshing" hint instead of the Loading card, then swap to the fresh rows (FR-181).
4. Watch the sidebar PR count. Expect: it comes from the loaded default list, or shares the list's one in-flight request, never a second `gh search prs` (FR-183); `gh api rate_limit` is probed at most once per 60 s (FR-182).

**Subagents card, panel and peer messages (FR-212 to FR-219, FR-841, SC-043 to SC-047, SC-209, issues #1756, #1774, #2202, #2240, #2296, #2299, #2300, #2308, #2557)**

1. Ask the agent to start two background (async) subagents. Expect: the chat shows a **Subagents** card with both agents running at once (FR-212); the card header, the panel header and the composer pill give the same Stage and agent counts, and a Stage keeps one Session-wide number everywhere (FR-214).
2. Let one Stage fail or stop. Expect: it stays expanded while the Stages whose agents all succeeded collapse to one line with a sticky chevron toggle, and a long Stage title is cut by CSS with the full title in a tooltip (FR-215).
3. Hover, or focus with the keyboard, a progress bar segment. Expect: a tooltip with "Stage N · title · status · duration", also announced to a screen reader through the `progressbar` (FR-216).
4. With **Summarise agent cards with the tiny model** on (Settings > Sessions), watch an agent card. Expect: a one or two line `cardSummary` from the brief at start, replaced by one from the result at finish; with the switch off, the card shows the result's first sentence or latest step as plain text and no `tiny` call is made (FR-217, `cardSummary`, `summariseAgentCards`).
5. Open the Subagents panel and narrow it. Expect: tinted rows instead of nested borders, one vertical scroll bar per split region, none on the panel, no horizontal scroll, and long paths wrap or truncate with a tooltip (FR-218). The composer has no separate agent list; **Show** on a card agent opens the panel on that agent (FR-213).
6. From a second Session, send a message to a Session that is `Working`. Expect: it is delivered as a steer into the turn in progress, not queued for **Send now**; a paused target still holds it, and a developer-typed message still goes to the follow-up queue (FR-219).
7. With the `tiny` role set, start two `task()` calls that share one context preamble but give their agents different assignments. Expect: each Stage first shows its agent names, then its own short title; the two titles differ, the header tooltip and the screen reader name read the same title, and the preamble's first line appears nowhere. With `tiny` unset, or a failing reply, the agent names stay and nothing falls back to another model (FR-841, SC-209).

**AI commit message (FR-470 to FR-479, SC-103, issue #1060)**

1. In a scratch repository Session with uncommitted changes (never your own checkout), open Settings > Sessions and switch **AI commit message** on. Expect: it is off by default, with a line saying the diff goes to the commit model's provider (FR-477).
2. Open the Git changes panel. Expect: a **Generate** ghost button with a sparkles icon beside the Commit subject, the resolved model name (`commit` role, else `default`) and no model call yet (FR-473, FR-478).
3. Plant an `.env` file, then press **Generate**. Expect: a spinner, **Cancel**, the approximate size sent, a notice naming the skipped `.env`, then the subject and body filled and editable; `git status` shows the same index as before (FR-470, FR-471, FR-474).
4. Press **Generate** then **Cancel**. Expect: the process stops, no `omp` child remains and the fields are unchanged (FR-475). Force a failure (no `omp` sign-in): an error toast, fields unchanged (FR-472).

**Amend, push and open PR (FR-480 to FR-488, SC-104, issue #1061)**

1. In a scratch repository Session (a local bare `origin`, never your own checkout) with one unpushed commit, tick **Amend last commit** in the Git changes panel. Expect: the Commit subject and Description fill with HEAD's message and a screen reader hears "Loaded last commit message"; unticking puts your typed draft back (FR-480, FR-481). Commit. Expect: HEAD is rewritten rather than a new commit added, and a message-only amend works with nothing staged.
2. Push, then tick **Amend last commit** again and commit. Expect: a dialog "Amend a pushed commit?" warns that the next push needs a force push; confirm and the **Push** button becomes **Force push** (FR-482).
3. On a branch with no upstream, press **Push**. Expect: the branch is pushed to `origin` under its own name with `--set-upstream`, and a branch tracking a differently named remote branch is repointed, never pushed to that other name. Credentials come from your git credential helper and git never prompts (FR-483).
4. Press **Force push**. Expect: a second dialog "Force push with lease?"; confirming runs `git push --force-with-lease` only when the upstream is a remote branch of the same name. A new commit on the remote since your last fetch makes git refuse. On the repository's default branch a force push is refused, and there is never a bare `--force` (FR-484).
5. Make `origin` move ahead so a plain push is rejected. Expect: the push shows git's refusal and **Push** offers **Force push**. Switch the Session to another branch. Expect: the offer is dropped and the button reads **Push** again (FR-484).
6. Press **Open PR** on a pushed branch. Expect: a dialog with the title filled from HEAD's subject, an optional Description and **Draft** on; a blank title leaves **Open PR** disabled with "Write a title". Submit with stacked pull requests on and `gh stack` ready. Expect: the branch is pushed and the pull request opens through `gh stack`; with the setting off, or when `gh stack` exits 9, it opens through `gh pr create` instead (FR-485, FR-486).
7. Expect after success: the **Open PR** button is replaced by the pull request link, and a pull request that already exists is returned instead of a second one. While a push or pull request runs for the Session, the other controls are inert and a second request is refused with `worktree-busy` (FR-486, FR-487).
8. Keyboard and screen reader: every control is reachable by Tab with its name, Escape and outside clicks are ignored while a request runs, and the result or error is announced as text (FR-488, SC-104).

**Session cleanup (FR-268 to FR-278, SC-059, issue #476)**

1. Open Settings > Sessions > **Session cleanup**. Expect: **Archive merged sessions** and **Delete archived sessions** selects, each with "Never" and a number of days, each described in one line, and a **Clean up now…** button with a "Last cleanup" line below it (FR-277).
2. Set **Archive merged sessions** to 1 day, with a scratch repository, `gh` signed in and a Session whose pull request merged, then choose **Clean up now…**. Expect: a dialog with a table listing that Session as **Archive** (title, branch, date), a separate **Skipped** table with a plain-text reason for each skipped Session, and a confirm button that names the live counts; a Session with an open pull request is listed nowhere (FR-274).
3. Untick a row. Expect: the confirm button's counts fall by one. Press Escape. Expect: nothing runs. Reopen and confirm. Expect: the Session is archived and one quiet notice reads "Archived 1 session whose pull request merged"; the Last cleanup line updates (FR-275).
4. Set **Delete archived sessions** to a period. Expect: nothing is deleted until **Clean up now…** has been opened once; a Session Refract archived itself is then listed as **Delete**, a dirty one is skipped with its reason, and a Session you archived yourself is never listed (FR-271, FR-272).
5. Keyboard and screen reader: Tab reaches both selects and the button with their labels; the dialog traps focus and returns it to **Clean up now…**; the counts are announced after loading and the result after the run; an error or `cleanup-running` is shown as text (SC-059).

**Memory (FR-037, FR-038, SC-010)**

1. Open Sessions until free memory drops below the threshold in `src/main/memory.ts`. Expect: a warning within 10 s naming the number of live agents; **Stop agent** on an idle Session frees its memory and the Session stays listed and reopens with its conversation.

**Settings theme picker columns (FR-350 to FR-354, SC-087, issue #2311)**

1. Open Settings > Appearance at the default window size. Expect: **Light** and **Dark** side by side, each about 10 rows tall and scrolling on its own with its heading staying in view, and **Import theme...** visible without scrolling the page; with a custom theme present a third **Custom** column, and none once it is removed (FR-350).
2. Narrow the window. Expect: the columns stack by themselves as the Settings pane shrinks, down to one column with no horizontal page scroll (FR-351). Live check at 900 px: two columns; at 700 px: one.
3. With a dark theme selected, reopen Settings. Expect: it is in view in the Dark column and the page has not moved (FR-352).
4. Press Down at a column's last row (nothing moves), Right and Left across columns (same row in the neighbouring column, clamped to its last row, and select that theme), Home and End; repeat Right and Left with the columns stacked. Expect: every move selects and saves the theme, Home and End go to the first row of Light and the last row of the last column, and Tab enters and leaves the picker in one stop, landing on the selected row (FR-353).
5. Tab through every row in a light, a dark and the Dark (high contrast) theme. Expect: the focus ring is not clipped at the scroll edges, and a screen reader names each column as its own radiogroup (FR-354, SC-087).
6. Open a custom theme's **More actions for <theme name>** menu, choose **Remove…** and confirm. Expect: the theme file is deleted, a built-in theme stays selected, and with no custom theme left the Custom column and its heading are gone and Light and Dark remain (FR-350).

**Ask card answers in the accent colour (FR-355 to FR-357, SC-088, issue #2303)**

1. Finish an ask with a recommended single-choice answer, a multiple-choice answer, a long recommended answer that wraps to three lines, an unanswered question and a note. Collapsed, expect each answer in the accent colour after its arrow and each question in the body colour, a long row truncating without losing the arrow (FR-355).
2. Expand the card. Expect: the same split, the question bold and the answer regular; on the wrapped recommended answer the **Recommended** text sits on the first line's baseline and the check icon on the first line; the unanswered row stays muted (FR-356).
3. Switch the OS to a forced-colors theme. Expect: the arrow and the weight still separate question from answer (FR-357).
4. Read the answer text against the card in a light, a dark and the Dark (high contrast) theme. Expect: it passes 4.5:1 (SC-088).
5. Keyboard: Tab to the **Questions from the agent** header button. Expect: a visible focus ring, and Enter and Space each toggle the card between collapsed and expanded.

**Reference links without a doubled hash (FR-370, FR-371, SC-091, issue #2043)**

1. In a Session, have the agent write "see #1860 and owner/repo#12" (or send it through a recorded frame). Expect: the first link is the type icon then `1860` with no `#` after it, the second shows `owner/repo#12` whole (FR-370).
2. Turn on a screen reader or read the accessibility tree. Expect: the first link reads "Issue #1860" (or "Pull request #1860" once its type is known), the second "owner/repo#12"; hover or focus still opens the Item card, click still opens it in the right pane (FR-371).
3. Select the message text and copy it. Expect: the clipboard holds `#1860`, with the hash (FR-371).

**INFERENCE tags as an icon (FR-372 to FR-375, SC-092, issue #2044)**

1. Have the agent write "[INFERENCE] the cache is probably stale", then the same text in `inline code` and in a fenced block, then "inference" and "[inference]" in plain text. Expect: an icon replaces only the exact tag in prose; the code and the lowercase forms stay literal (FR-372, FR-374).
2. Hover the icon, then Tab to it. Expect: a tooltip "Inferred, not directly observed" both times and a visible focus ring; a screen reader names it the same (FR-373).
3. While the message is still streaming, Tab through it. Expect: the icon is not a tab stop yet and has no tooltip (FR-373).
4. Select the sentence and copy it, and export the Session. Expect: both contain the literal `[INFERENCE]` (FR-374).
5. Read the icon in a light, a dark and the Dark (high contrast) theme, and run `pnpm check:theme-contrast`. Expect: the icon is visible and the gate passes (FR-375, SC-092).
**One action at a time in the chat pane (FR-380 to FR-388, SC-093, issue #2072)**

1. Make a Session stop (kill its agent from outside Refract). Click **Resume** and, while it runs, click **Resume** again and every other banner button. Expect: only the first click acts, every other banner button is `aria-disabled` and dimmed, and **Resume** reads **Resuming...** until the banner clears (FR-381, FR-387).
2. Repeat with **Recover** (then **Retrying...**) and with **Start new conversation** (then **Starting...**) on a start-failed Session. Expect: the same, and **Retry** is disabled while **Start new conversation** runs (FR-382, FR-387).
3. During an action switch to another Session and back. Expect: the other Session shows no busy label and its buttons work; the first Session still shows the running action (FR-386).
4. Click a banner button right after switching to a Session (its open is still in flight). Expect: the click does nothing, and the button works once the open settles (FR-381, FR-385).

**Scroll to top (FR-389 to FR-391, SC-094, issue #468)**

1. Open a Session with more than a screen of messages, at the top. Expect: no **Scroll to top** button and it is not a Tab stop (FR-389).
2. Scroll down. Expect: the **Scroll to top** button fades in at the top-right edge, **Scroll to end** stays at the bottom edge, in a light and a dark theme (FR-389).
3. Press it with the mouse and again with Tab then Enter. Expect: the first message sits at the top of the transcript, a screen reader hears "Message 1 of N", focus stays where it was, and the button fades out (FR-390).
4. In a long Session whose earliest turns were windowed out, press it. Expect: the first message is revealed and shown (FR-390).

**Reference hover card prefetch and refresh on open (FR-430 to FR-444, SC-099, SC-100, issue #1947)**

1. In a Project whose repository has an open pull request and an open issue, have the agent write a message naming both (`#<pr>` and `#<issue>`). Let the message scroll into view and wait a moment. Expect: one `itemRefs.lookupMany` call, and both references already show their type icon (FR-430, FR-436, SC-099).
2. Hover each reference. Expect: the card shows at once with no "Loading" text (FR-430).
3. Write a long Session with the same references in a message far off screen, and one in a message that is still streaming. Expect: no lookup for either until it is on screen and complete (FR-433).
4. Merge the pull request on GitHub, wait ten seconds, and hover its reference again. Expect: the old card shows at once, then changes to Merged in place (FR-441, FR-442, SC-100).
5. Turn the network off and hover a cached reference after ten seconds. Expect: the stale card stays and no error appears (FR-443).
6. Hover a reference to an issue you cannot read. Expect: "Could not load", and the next hover looks it up again (FR-435, FR-444).

**Worktree delete ordering (FR-555 to FR-562, SC-123, issue #657)**

1. On a scratch build with its own data dir, make a Session whose worktree has an uncommitted file and delete it. Expect: the confirm shows the uncommitted count (FR-555).
2. Confirm, and kill the app while it deletes. Restart. Expect: the delete resumes and the row goes, or shows **Delete incomplete** naming what is left (FR-556, FR-558).
3. Hold a Conversation file open and delete another Session. Expect: **Delete incomplete** with `conversation` residue; close the file and press **Retry**; the row goes (FR-556, FR-557).

**Leftover worktrees (FR-563 to FR-570, SC-124, issue #657)**

1. Create a folder under the scratch worktrees root with no Session, one with an uncommitted file, a folder outside the root and a branch `my-branch`. Open Settings > Sessions. Expect: the first two and no others are listed under **Leftover worktrees** (FR-563, FR-565, FR-568).
2. Press **Remove** on the dirty folder. Expect: a confirm with the same counts, and nothing is removed until you confirm (FR-566).
3. Remove a Project's last Session. Expect: its empty worktrees root goes too (FR-567).

**Temp hygiene (FR-571 to FR-576, SC-125, issue #657)**

1. In a scratch data dir plant a two-hour-old `registry.json.1.1.tmp`, five `registry.json.corrupt-<millis>` files and, in a scratch temp folder (`TMP` set), a two-hour-old `refract-omp-config-<uuid>` folder and a 5-minute-old one. Start the app. Expect: the old temp file, the two oldest quarantine files and the old folder are gone and everything else stays (FR-571 to FR-573).

**Auto-prewalk setting (FR-590 to FR-592, SC-130, issue #2563)**

1. On a scratch build with its own data dir and agent dir, open Settings > Models on a fresh install. Expect: an **Auto-prewalk** row with **Off**, **Suggest** and **On**, **On** selected (FR-590, FR-591).
2. Choose **Suggest**. Expect: `prewalk.auto` is `suggest` in the scratch OMP config; start a new Session and it launches with `suggest`. A Session that was already running does not pick the change up, because the setting applies to Sessions started afterwards (FR-591).
3. Seed a config whose `prewalk.auto` is `off` with no marker and start the app. Expect: it becomes `on` once and never again after you set it back (FR-591). Turn **Start Sessions with prewalk** off. Expect: the Auto-prewalk choice does not change (FR-592).

**Auto-prewalk armed row (FR-593 to FR-595, SC-131, issue #2563)**

1. With Auto-prewalk **On** on a scratch build, send a prompt the judge arms, then arm another Session with the Prewalk composer pill and a third with `/prewalk`. Expect: each chat shows one styled row with **Plan** -> **Task** chips and "I'll plan this first, then hand the build to a cheaper model." (FR-593, FR-595).
2. Hover each row. Expect: the tooltip holds OMP's raw text and the target model (FR-595).
3. Send a prompt the judge decides is direct. Expect: no row appears (FR-595).

**Auto-prewalk suggest rows (FR-596, FR-597, SC-132, issue #2563)**

1. Set Auto-prewalk to **Suggest** on a scratch build and send prompts the judge scores as direct, primary, prewalk and below threshold. Expect: each shows its own styled row, the score is in the tooltip, and no row claims the Session is armed (FR-596).
2. Expect: the prewalk row asks "I feel this should be planned out first then implemented. Would you like me to do that?" with **Yes** and **No** (FR-596).
3. With the fake-omp harness, emit a prewalk-source notice Refract does not recognise. Expect: OMP's text shows unchanged in the generic info row (FR-597).

**Auto-prewalk Yes and No (FR-600 to FR-603, SC-134, issue #2563)**

1. In **Suggest** mode with an agent running, trigger the suggested row and press **Yes**. Expect: the turn stops, `/prewalk` is sent unless the Session is already armed, the same prompt is resent as a new user message, and the transcript shows OMP's armed row. OMP does not suggest again for the resent prompt (FR-601).
2. Repeat and press **No**. Expect: the buttons go, the turn finishes and nothing is sent (FR-601).
3. Expect: after either answer the row shows "You chose Yes" or "You chose No" with no buttons, and the answer survives scrolling (FR-603).
4. With no running agent, an active goal, a finished turn, or a prompt with attachments, open a suggested row. Expect: both buttons are disabled and a visible reason says why (FR-602).

**Director mode (FR-680 to FR-699, SC-170 to SC-175, issue #2672)**
1. On a scratch build with its own data dir, open a Session and type `/director`. Expect: the mode chip reads Director, `omp` restarts once after the turn settles, and the Session's active tool list (ask the agent to list its tools, or read `get_state`) has `read`, `task`, `wait`, `todo` and the Refract host tools but no `edit`, `write`, `ast_edit` or `bash` (FR-680, FR-684, SC-170, SC-172).
2. Ask the Director to add a line to a scratch file. Expect: it starts a `task` Staff subagent, the Subagents card shows it, the file changes, and the Director's own tool list is unchanged (FR-686, FR-688, SC-170).
3. Turn **Strict Director** on in Settings > Sessions and restart the Session. Expect: the Director lists no `read`, `grep`, `glob`, `find`, `ast_grep` or `web_search`; with Strict off it lists them again after the next launch (FR-685, SC-171).
4. Set **Director**, **Manager** and **Staff** in Settings > Models. Expect: each stores and reads back, **Staff** left blank shows that it follows **Task**, and entering Director mode switches to the Director model and `/director off` restores the earlier one (FR-689 to FR-691, SC-173, SC-174).
5. Break the launch on purpose (a scratch build with the tool list builder forced to fail). Expect: no `omp` process starts and the reason shows (FR-684, SC-175).

**Message actions (FR-577 to FR-589, SC-126 to SC-129, issue #2536)**

1. On a scratch build, open a Session with three exchanges. Hover and then Tab to your second message. Expect: Rewind to here, Fork from here, Copy and Edit and resend with names, not covering the text; an agent reply shows only Copy and Fork from here (FR-577 to FR-579, FR-588).
2. Choose **Edit and resend**, confirm. Expect: the Conversation ends before that message, its text sits unsent in the focused composer, files unchanged. **Rewind to here** leaves a typed draft untouched (FR-583 to FR-585).
3. Choose **Fork from here** on a message. Expect: a new current Conversation up to it; the original is still in the switcher (FR-586).
4. Send a long task and open a message's actions while it runs. Expect: Rewind, Fork and Edit are disabled with the not-idle reason, Copy works (FR-582, FR-587).

**Checklist time boxes, alarms and time groups (FR-640 to FR-659, SC-152 to SC-156, issue #2643)**

1. On a scratch build with its own `REFRACT_DATA_DIR`, open a Session with a checklist of three steps. Give the first a **Duration** of 2 minutes, the second a **Due time** 3 minutes away and the third a **Window** starting in 1 minute, each from the row's form. Expect: each row shows a chip in text ("Starts in 1 min" on the window, "N min left" once a step runs), amber when the warning time is reached and red once it is past, with no reload; clearing a time box from the row, or through `refract_checklist`, removes its chip (SC-152, FR-640 to FR-648).
2. Press the **Bell for …** button beside a timed step's chip (it is shown pressed when the bell is on and swaps to a crossed bell when off, and is absent on a step with no time box or one already complete), set **Warn me** to 1 minute in the step's form, and minimise the window until the warning time arrives. Expect: pressing the bell flips it at once and keeps the warning time; one OS notification titled with the Session name; restore the window and a toast shows **Snooze 5 min**, **Snooze 15 min** and **Open**. **Open** switches to the Session and reveals the step. The due instant raises one more notification (SC-153, FR-648 to FR-650).
3. Choose **Snooze 5 min** on a toast. Expect: the toast closes and the alert comes again about five minutes later; a bell-off step raises nothing at either instant (SC-153, FR-651, FR-652).
4. Start a timed step, quit Refract, wait until its box has expired and start again. Expect: the step shows **Overdue** with no notification, while a box that has not expired still counts down and a saved snooze still fires at its time (SC-154, FR-644, FR-649, FR-652).
5. Take one step from in progress to complete. Expect: its row shows "Took N min" (against its box when it has one, with "N min over" when late); a step ticked without ever being in progress shows no time taken (SC-155, FR-643, FR-645).
6. In a checklist with an overdue step, a step due later today, a step due tomorrow and a step with no date, open **To do**. Expect: the headings **Overdue**, **Today**, **Later** and **No date** in that order, the overdue step first, and no headings at all when no unfinished step has a time box (SC-156, FR-653, FR-654).
7. Make a step with no date a dependency of an overdue step. Expect: it moves up under **Overdue**, above its dependent, never below it; two independent steps that share a layer but sit under different headings are not drawn as one **Can run in parallel** group (SC-156, FR-653, FR-659).
8. Switch to **Mine**. Expect: only your steps and the shared ones are listed, grouped by the same headings, and the **Next** badge is still on the same step as under **All**, because Next follows the stored order and not the time headings (FR-659).
9. With an overdue step in the active Session, look at the Checklist icon in the right-pane rail. Expect: a count badge in the error tone and the accessible name "N overdue"; the count disappears when the step completes or its box is cleared (SC-156, FR-655).
**One checklist per Session tree (FR-720 to FR-739, SC-182 to SC-187, issue #2674)**
1. On a scratch build, put a Session in Director mode and have it start two Manager Sessions (needs #2673), then open each Session's Checklist panel. Expect: one list, the same in all three, each step showing its Manager's avatar and name and the open Session's own steps marked "Yours" (FR-720, FR-725, FR-738).
2. Ask Manager A to finish its step. Expect: the step is complete in the Director's panel and Manager B's panel within one second (FR-730, SC-182).
3. Ask Manager A to complete one of Manager B's steps. Expect: the call is refused with `not-assignee` and no step changes (FR-726, SC-183).
4. Have a Manager start a `task` Staff subagent and ask it to call `refract_checklist`. Expect: it has no such tool, reports so, and the list is unchanged (FR-728, SC-184).
5. From Manager B's panel, tick a step assigned to Manager A. Expect: every panel shows it within one second (FR-729, SC-185). Edit a step as the developer, call `get` as Manager A, then as the Director: the Director's `userChanges` still lists the edit (FR-731, SC-186).
6. Archive Manager A, then type `/director off`. Expect: A's steps read "Ended Manager" and the Director can reassign them; after `/director off` the list stays on the former Director and Manager B shows its own earlier checklist (FR-736, FR-737, SC-187).
**Managers (FR-700 to FR-719, SC-194 to SC-199, issue #2673)**

1. On a scratch build in Director mode with **Use Managers** on, ask the Director to start a lane on its own branch. Expect: a child Session appears under it with the **Manager** badge, its own Worktree, the `manager` model when one is set, and a tool list with no `edit`, `write`, `bash` or `refract_ask`; ask the Manager to create a Session and expect `manager_cannot_create`; turn the setting off and expect `managers_off` and Staff-only delegation (FR-700 to FR-710, SC-194 to SC-196).
2. In that Manager's Session type a question and press Enter. Expect the accent border and **Ask without steering**, an answer in the chat and the side chat, and no new turn for the Manager. Type an instruction and click **Tell the Director**. Expect it in the Director's Session with its reply there; stop the Director and expect the button to report it and send nothing (FR-712 to FR-716, SC-197 to SC-199).
**Agent personas (FR-740 to FR-759, SC-188 to SC-193, issue #2675)**
1. On a scratch build with its own data dir, leave **Agent personas** on with **Tone** Normal, open a Session and ask it to run three `task` subagents. Expect: it calls `refract_staff_names` first, the Subagents card, panel and chat rows show names such as "Priya Shah, Test lead", no two share a first name, and after one finishes a later agent can take its name (FR-742 to FR-746, FR-751, FR-752, SC-190).
2. Switch **Tone** to Silly and then Serious, reserve names for the same agent types. Expect: visibly different names and titles each time and the running agents keep theirs; switch **Agent personas** off. Expect: the next flow shows the original names and the tool returns no names (FR-740, FR-741, FR-748, FR-749, SC-190, SC-193).
3. Start a subagent with no name so OMP gives it `Flake2668`-style. Expect: it shows a persona and hovering shows the OMP id; a subagent started with a name the agent chose keeps it (FR-750, SC-191). With a Manager Session, expect its row to show the persona in the line-2 rail and, on omp 19.4.3 or newer, `--agent-name <taskName>` in the child's command line; on 19.4.1 it starts without it (FR-753 to FR-755, SC-192). Superseded by FR-947 (2026-12-11): the persona name and title now show only in the row's line-2 rail, not on line 1.

**Advisor off until chosen (issue #2631, FR-848, SC-212)**
1. On a scratch build with a fresh `REFRACT_DATA_DIR` and no advisor chosen, open Settings > Models. Expect: the Advisor row reads "Uses Slow when on" (the advisor itself stays off until turned on in Settings > Agent > Second opinion), and `omp config list` shows no `modelRoles.advisor` and no `advisor.reviewMode` written by Refract. Choose an advisor. Expect: both keys are written (`agent-end` for the review mode) and the next Session uses it. Reset the row. Expect: "Uses Slow when on" again. With an advisor stored before the update, expect it unchanged, and "Optimise token usage" to leave it alone.

## First-task gates

These OMP or platform facts are unverified and are checked before the work that depends on them:

- `koffi` loads in Electron's main process and the Job Object kills a spawned child when Refract is force-killed.
- electron-vite's preload output runs with `sandbox: true`.
- The `result.details` of a real `edit` tool call, to choose the diff source.
- The signal for "OMP is signed in".

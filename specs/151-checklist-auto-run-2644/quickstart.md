# Quickstart: verify checklist auto-run (#2644)

Used by the join task (T041). Run on a scratch build in isolation (skill `refract-tauri-live-check-isolation`: own data dir, own WebView2, never Stuart's profile or `C:\Users\shopwood\Refract\refract-tauri.exe`).

1. Open a Session, ask the agent for a checklist with one agent-capable step. Set its time box to **Due** in 2 minutes. Turn on **Run automatically**, **At due time**. The chip reads "Runs at HH:MM".
2. **Idle**: leave the agent idle. At HH:MM the chat shows the "complete this step" card labelled **Scheduled** within 5 s.
3. **Asleep**: repeat; before HH:MM wait for (or force) the idle timeout so the Session shows Stopped. At HH:MM the Session leaves Stopped and the turn arrives.
4. **Busy**: start a long turn (for example "count slowly to 200, one number per tool call"). At HH:MM the card appears as a steer in the running turn, not queued.
5. **Busy on a subagent**: ask the agent to start a subagent that sleeps 90 s and wait for it. The turn arrives within 5 s of HH:MM, not after the 90 s.
6. **After**: do nothing; the agent stops at the normal idle timeout (not early).
7. **Off / by hand**: arm another step, turn **Run automatically** off, pass the time: nothing sent. Arm one more, complete it by hand: nothing sent.
8. **Missed**: arm a step for 2 minutes ahead, quit Refract, reopen after the time: the step shows **Missed** and **Run now**, the agent got nothing. Press **Run now**: the turn arrives labelled **Run now**. Repeat with a Session you do not open after launch.
9. **Failed run**: arm a step in a Session whose agent was stopped by the user; at the time the step shows **Missed**, not a retry loop.

Capture one screenshot per case (chip, card label, Missed row) into the PR for the implementation story, not this docs PR.

Automated before the join: `cargo test -p refract checklist` (scheduler with the fake clock, wake, steer, paused hold, failed run, missed, file version 4 read, 5 round trip) and `pnpm vitest run src/renderer/features/right-pane/checklist src/renderer/state src/shared/checklist.test.ts`.

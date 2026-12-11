// Live scenarios of verify-tauri-2644-real.mjs that need a parked omp turn or an app restart: a step due while a subagent
// is running, a second idle stop after a woken turn, and a Missed step after a relaunch. Each takes the run's shared `ctx`.
import { sleep } from './verify-tauri-cdp.mjs';
import { waitForSessionStatus } from './verify-tauri-560-helpers.mjs';
import { IDLE_DEADLINE_MS, wholeSecond, isoZ, promptFrames, modelRequestsFor, steerVerdict, childRequestHeld, lastTurnEnd, idleReStopVerdict, quietVerdict, runNowVerdict } from './verify-tauri-2644-real-helpers.mjs';

const J = JSON.stringify;
/** How long Refract may take to hand a due step to a busy agent, from the moment it falls due. */
const STEER_MAX_LATE_MS = 10_000;
/** How long a Missed step must stay unsent after the relaunch. */
const MISSED_GRACE_MS = 20_000;
const rowSel = (id) => `document.querySelector('[data-checklist-item=${J(id)}]')`;
const chipState = (id) => `${rowSel(id)}?.querySelector('[data-slot="checklist-run-chip"]')?.getAttribute('data-run-state')`;

/** A step falls due while the parent turn waits on a held subagent: it must be steered into the turn promptly, then reach the model once the subagent is released. */
export async function subagentSteerScenario(ctx) {
  const { check, wait, mock, wire, A, evidence } = ctx;
  await ctx.show(A);
  const since = Date.now();
  // Why: the mock turns this into a `task` tool call; the subagent's own first request carries HOLD and is parked, so the parent turn blocks on it.
  const call = { tool: 'task', args: { context: 'Live check of scheduled steps.', tasks: [{ task: 'HOLD wait here until released, then reply done.', solutionSpace: 'one reply, no tools' }] } };
  await ctx.sendPrompt(`TOOL_JSON:${J(call)}`);
  const parked = await wait(() => childRequestHeld(mock.requests, 'HOLD', since), 'subagent request parked', 90_000);
  const working = (await ctx.row(A))?.status === 'working';
  check(!!parked && working, '5. The parent turn is waiting on a subagent whose model request is parked', { parked: !!parked, status: (await ctx.row(A))?.status, heldCount: mock.heldCount(), tools: mock.requests.at(-1)?.tools });
  if (!parked) return mock.release();
  const due = wholeSecond(Date.now() + 20_000);
  const itemId = await ctx.addArmed('Complete while a subagent runs', due);
  const frame = await wait(() => promptFrames(wire(), { itemId, trigger: 'scheduled', since })[0], 'steer prompt frame', due - Date.now() + 60_000);
  const verdict = steerVerdict(frame, due, { maxLateMs: STEER_MAX_LATE_MS });
  const stillHeld = mock.heldCount();
  await ctx.getCdp().screenshot(`${evidence}/05-subagent-steer.png`).catch(() => {});
  check(verdict.ok && stillHeld >= 1, `5. The due step reached the busy agent as a steer within ${STEER_MAX_LATE_MS / 1000} s of its moment while the subagent was still held`, { itemId, due: isoZ(due), deliveredMinusDueMs: verdict.deliveredMinusDueMs, streamingBehavior: verdict.streamingBehavior, heldCount: stillHeld, problems: verdict.problems });
  mock.release();
  const delivered = await wait(() => modelRequestsFor(mock.requests, itemId, 'scheduled', since).length > 0, 'steer reached model', 90_000);
  check(!!delivered, '5. After the subagent was released the model received the step with trigger="scheduled"', { itemId, requests: modelRequestsFor(mock.requests, itemId, 'scheduled', since).length });
  await waitForSessionStatus(ctx.getCdp(), A, 'idle').catch(() => {});
}

/** After the woken turn ends and the Session is left unwatched, it must idle-stop again from the idle timeout, then a plain send must start it again. */
export async function idleReStopScenario(ctx, { wakeSince }) {
  const { check, wait, wire, A, B } = ctx;
  await waitForSessionStatus(ctx.getCdp(), A, 'idle').catch(() => {});
  const turnEndAt = lastTurnEnd(wire(), wakeSince);
  await ctx.show(B);
  const stopped = await wait(async () => {
    const r = await ctx.row(A);
    return r?.status === 'stopped' ? r : null;
  }, 'A idle-stopped again', IDLE_DEADLINE_MS, 5000);
  const stoppedAt = stopped ? Date.now() : null;
  const verdict = idleReStopVerdict({ turnEndAt, stoppedAt, stopReason: stopped?.stopReason });
  check(verdict.ok, '2b. After the woken turn ended the Session idle-stopped again with stopReason idle-timeout, after the 5 minute limit and within the reaper deadline', { turnEndAt: turnEndAt && isoZ(turnEndAt), stoppedAt: stoppedAt && isoZ(stoppedAt), quietMs: verdict.quietMs, stopReason: stopped?.stopReason, problems: verdict.problems });
  await ctx.show(A);
  await ctx.sendPrompt('Say hello');
  const restarted = await wait(async () => ((await ctx.row(A))?.status === 'stopped' ? null : true), 'A started by a send', 60_000);
  await waitForSessionStatus(ctx.getCdp(), A, 'idle').catch(() => {});
  check(!!restarted, '2b. A plain message to the idle-stopped Session started it again', { row: await ctx.row(A) });
}

/** A step armed to fall due while the app is closed shows Missed with Run now after the relaunch and sends nothing by itself; Run now then starts the not-started Session with exactly one runNow turn. */
export async function missedRunNowScenario(ctx) {
  const { check, wait, mock, A, evidence } = ctx;
  const text = 'Complete after a missed moment';
  const due = wholeSecond(Date.now() + 70_000);
  const itemId = await ctx.addArmed(text, due);
  await sleep(1500);
  const stoppedAt = Date.now();
  const quit = await ctx.stopApp(ctx.quit, '6');
  await sleep(Math.max(0, due + 3_000 - Date.now()));
  await ctx.relaunch('app4.log');
  const cdp = ctx.getCdp();
  const missed = await wait(async () => (await cdp.evaluate(chipState(itemId))) === 'missed', 'missed chip', 30_000);
  const runNowSel = `${rowSel(itemId)}?.querySelector('button[aria-label=${J(`Run now: ${text}`)}]')`;
  const hasRunNow = await cdp.evaluate(`!!${runNowSel}`);
  const notStarted = await ctx.row(A);
  await cdp.screenshot(`${evidence}/06-missed-after-relaunch.png`).catch(() => {});
  check(quit.stopped.ok && !!missed && hasRunNow && notStarted?.status === 'stopped', '6. A step due while the app was closed shows Missed with Run now after the relaunch, and its Session is not started', { itemId, due: isoZ(due), missedChip: !!missed, runNowButton: hasRunNow, row: notStarted });
  await sleep(MISSED_GRACE_MS);
  const quiet = quietVerdict(mock.requests, stoppedAt, Date.now());
  check(quiet.ok && (await ctx.row(A))?.status === 'stopped', `6. Nothing was sent for the missed step by itself in the ${MISSED_GRACE_MS / 1000} s after the relaunch`, quiet);
  const pressedAt = Date.now();
  await cdp.click(runNowSel);
  await wait(() => modelRequestsFor(mock.requests, itemId, 'runNow', pressedAt).length > 0, 'runNow request', 90_000);
  // Why: a duplicate turn would arrive after the first, so the count is taken after a quiet period.
  await sleep(8_000);
  const verdict = runNowVerdict(mock.requests, itemId, stoppedAt);
  const afterRow = await ctx.row(A);
  await cdp.screenshot(`${evidence}/06-after-run-now.png`).catch(() => {});
  check(verdict.ok && afterRow?.status !== 'stopped', '6. Run now started the not-started Session and sent exactly one turn with trigger="runNow" for the missed step', { itemId, ...verdict, sentAfterPressMs: pressedAt && modelRequestsFor(mock.requests, itemId, 'runNow', pressedAt)[0]?.at - pressedAt, row: afterRow });
}

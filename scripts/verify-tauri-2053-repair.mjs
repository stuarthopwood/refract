#!/usr/bin/env node
// Live CDP check for #2053 (C-40): auto-repair of `refract_*` tool arguments, the `refract-repaired:` notice on success
// results, and the Usage screen's caption and Repaired column. A fake omp replays `host_tool_call` frames from a scratch
// file and records each `host_tool_result`, so the repair proofs are on the wire the real omp reads. The Usage proofs
// then run on a session file built from those real result frames (the ingest reads omp's session files, not the wire).
// Usage: CARGO_TARGET_DIR=<shared target dir> REFRACT_2053_ROOT=<scratch task dir> REFRACT_2053_SHOTS_DIR=<evidence dir> node scripts/verify-tauri-2053-repair.mjs

import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget, switchTheme } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2053_ROOT || tmpdir();
const SHOTS_DIR = process.env.REFRACT_2053_SHOTS_DIR || path.join(ROOT, 'evidence');
mkdirSync(SHOTS_DIR, { recursive: true });

const NOTICE_PREFIX = 'refract-repaired:';
const PR_ARGS = { panelId: 'pull-request', action: 'open_pull_request' };
const steps = [];
const shots = [];
const step = (id, label, status, detail) => {
  steps.push({ id, label, status, ...(detail === undefined ? {} : { detail }) });
  console.log(`verify-2053: ${status.toUpperCase()} ${id} ${label}${detail === undefined || status === 'pass' ? '' : ` ${JSON.stringify(detail)}`}`);
};
const check = (id, label, ok, detail) => step(id, label, ok ? 'pass' : 'fail', ok ? undefined : detail);

async function main() {
  const dirs = [];
  let child, targetPid, cdp, exeDir, exeHash = null;
  const gitHeadSha = gitHead(REPO_ROOT);
  try {
    const buildDir = requireSharedCargoTarget(REPO_ROOT);
    const mk = (name) => {
      const dir = mkdtempSync(path.join(ROOT, `${name}-`));
      dirs.push(dir);
      return dir;
    };
    const shimDir = mk('shim');
    const dataDir = mk('data');
    const sessionsDir = mk('omp-sessions');
    const importSourceDir = mk('import');
    const repoDir = makeScratchRepo(mk('repo'), 'verify-2053');
    exeDir = mk('exe');
    const launcherDir = mk('launcher');
    const repoName = path.basename(repoDir);
    const recordFile = path.join(exeDir, 'host-tools.jsonl');
    const callsFile = path.join(exeDir, 'host-calls.jsonl');
    writeFileSync(recordFile, '');
    writeFileSync(callsFile, '');
    const port = await getFreePort();
    console.log(`verify-2053: git HEAD ${gitHeadSha}; shots ${SHOTS_DIR}; CDP port ${port}`);

    buildOmpShim(shimDir);
    const launcherExe = buildLauncher(launcherDir);
    const built = buildAndCopyExeFresh(exeDir, buildDir, REPO_ROOT, { label: 'verify-2053' });
    exeHash = built.hash;
    const launched = await launchBuiltExeWithEnv(launcherExe, built.dest, {
      port,
      dataDir,
      importSourceDir,
      pathPrepend: shimDir,
      logFile: path.join(exeDir, 'app.log'),
      extraEnv: {
        REFRACT_OMP_SESSIONS_DIR: sessionsDir,
        REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
        REFRACT_FAKE_OMP_NODE: process.execPath,
        REFRACT_FAKE_OMP_SCENARIO: 'session-tools-1858',
        REFRACT_FAKE_OMP_DEBUG_LOG: path.join(exeDir, 'fake-omp-invocations.log'),
        REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
        REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile
      }
    });
    child = launched.child;
    targetPid = launched.targetPid;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${targetPid}`);
    check('S0', 'launched exe is this run\'s own copy (sha recorded) and owns the CDP port', true);
    await cdp.waitFor(`!!document.querySelector('[data-readiness-primary]')`, { timeoutMs: 30_000, label: 'Readiness mounted' });
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });

    const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const resultFor = async (id) => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const hit = records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id);
        if (hit) {
          const parts = hit.frame.result.content;
          return { isError: hit.frame.isError === true, parts, texts: parts.map((p) => p.text), body: JSON.parse(parts[0].text) };
        }
        await sleep(150);
      }
      throw new Error(`no host_tool_result for ${id} within 20s`);
    };
    let n = 0;
    const call = async (toolName, args, pid) => {
      const id = `hc-${++n}`;
      appendFileSync(callsFile, `${JSON.stringify({ type: 'host_tool_call', id, toolCallId: `t-${n}`, toolName, arguments: args, __pid: pid })}\n`);
      return { id, toolCallId: `t-${n}`, toolName, args, ...(await resultFor(id)) };
    };
    const shot = async (name) => {
      await cdp.screenshot(path.join(SHOTS_DIR, name));
      shots.push({ name, sha256: createHash('sha256').update(readFileSync(path.join(SHOTS_DIR, name))).digest('hex') });
    };

    await addRepository(cdp, repoDir);
    await createSessionViaQuickCreate(cdp, repoName);
    const sessionA = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, sessionA.id, 'idle');
    const pidDeadline = Date.now() + 30_000;
    let pidA;
    while (!pidA && Date.now() < pidDeadline) {
      pidA = records().find((r) => r.frame.type === 'set_host_tools')?.pid;
      if (!pidA) await sleep(200);
    }
    if (!pidA) throw new Error('no omp process registered its host tools within 30s');

    // 1. Repairable slips: each must run, and the result must carry the notice as a second content part.
    const listRepaired = await call('refract_list_sessions', { include_archived: 'true' }, pidA);
    const noticeOf = (r) => r.texts.slice(1).find((t) => t.startsWith(NOTICE_PREFIX));
    check(
      'S1',
      'list_sessions with include_archived:"true" (boolean string) runs and the success result has a 2nd part starting "refract-repaired:" naming include_archived',
      !listRepaired.isError && Array.isArray(listRepaired.body.sessions) && listRepaired.parts.length === 2 && /include_archived/.test(noticeOf(listRepaired) ?? ''),
      listRepaired
    );
    const invokeRepaired = await call('refract_invoke_panel_action', { ...PR_ARGS, input: '{"number":"9"}' }, pidA);
    check(
      'S2',
      'invoke_panel_action with a JSON-string input object runs (not invalid_input) and the result carries the notice naming input',
      !invokeRepaired.isError && invokeRepaired.parts.length >= 2 && /input/.test(noticeOf(invokeRepaired) ?? ''),
      invokeRepaired
    );

    // 2. Clean call: no notice.
    const clean = await call('refract_list_sessions', {}, pidA);
    check('S3', 'a clean call returns one content part and no notice', !clean.isError && clean.parts.length === 1 && !noticeOf(clean), clean);

    // 3. Unrepairable slips: original invalid_input error, no notice, no side effect.
    const bad = await call('refract_invoke_panel_action', { ...PR_ARGS, input: { number: 'abc' } }, pidA);
    check(
      'S4',
      'a non-numeric number is not repaired: isError, code invalid_input, a single content part and no notice',
      bad.isError && bad.body.error?.code === 'invalid_input' && bad.parts.length === 1 && !noticeOf(bad),
      bad
    );
    const unknownKey = await call('refract_invoke_panel_action', { ...PR_ARGS, input: { number: '7', bogus: 1 } }, pidA);
    check(
      'S5',
      'an unknown input key is never repaired: isError invalid_input and no notice',
      unknownKey.isError && unknownKey.body.error?.code === 'invalid_input' && !noticeOf(unknownKey),
      unknownKey
    );
    await shot('00-app-after-calls.png');

    // 4. Seed the session file from the real result frames, then ingest and read the Usage screen.
    const now = Date.now();
    const iso = (offset) => new Date(now - 60_000 + offset).toISOString();
    const line = (value) => `${JSON.stringify(value)}\n`;
    const assistant = (id, toolCalls, offset) =>
      line({
        type: 'message',
        id,
        timestamp: iso(offset),
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'calling tools' }, ...toolCalls.map((c) => ({ type: 'toolCall', id: c.toolCallId, name: c.toolName, arguments: c.args }))],
          timestamp: now - 60_000 + offset,
          model: 'claude-sonnet',
          provider: 'github-copilot',
          usage: { input: 100, output: 50, cacheRead: 200, cacheWrite: 0, totalTokens: 350, cost: { input: 0.01, output: 0.01, cacheRead: 0, cacheWrite: 0, total: 0.02 } }
        }
      });
    const result = (c, offset) =>
      line({
        type: 'message',
        id: `r-${c.toolCallId}`,
        timestamp: iso(offset),
        message: { role: 'toolResult', toolCallId: c.toolCallId, toolName: c.toolName, isError: c.isError, content: c.parts }
      });
    const calls = [listRepaired, invokeRepaired, clean, bad];
    const folder = path.join(sessionsDir, '--C--Work-verify2053proj--');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, '--C--Work-verify2053proj--_s1.jsonl'),
      line({ type: 'session', id: 's1', timestamp: iso(0), cwd: 'C:\\Work\\verify2053proj' }) +
        line({ type: 'model_change', id: 'm1', timestamp: iso(1), model: 'github-copilot/claude-sonnet' }) +
        assistant('a1', calls, 100) +
        calls.map((c, i) => result(c, 200 + i)).join('')
    );
    const usage = async (method, ...args) => {
      const r = await cdp.evaluate(`window.refract.usage.${method}(${args.map((a) => JSON.stringify(a)).join(', ')})`);
      if (!r || r.ok !== true) throw new Error(`usage.${method} failed: ${JSON.stringify(r)}`);
      return r.value;
    };
    await usage('start');
    let summary;
    const sumDeadline = Date.now() + 30_000;
    do {
      await sleep(400);
      summary = await usage('summary', { range: 'all' });
    } while (!(summary.refractResolved >= 4) && Date.now() < sumDeadline);
    const expectRepaired = (listRepaired.parts.length >= 2 ? 1 : 0) + (invokeRepaired.parts.length >= 2 ? 1 : 0);
    check(
      'S6',
      `usage.summary counts 4 resolved refract calls, ${expectRepaired} repaired and 1 error`,
      summary.refractResolved === 4 && summary.refractRepaired === expectRepaired && summary.refractErrors === 1,
      summary
    );

    const section = `section[aria-label="Usage"]`;
    const text = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '')`;
    await cdp.clickByText('Usage');
    await cdp.waitFor(`${text(section)}.includes('Tool error rate')`, { label: 'Usage headline cards render' });
    await cdp.waitFor(`/Refract/.test(${text(section)})`, { label: 'Refract caption renders' });
    const captionFinder = `Array.from(document.querySelectorAll('${section} p')).find((el) => /repaired/i.test(el.textContent))`;
    const caption = await cdp.evaluate(`${captionFinder}?.textContent ?? null`);
    check(
      'S7',
      'the headline caption names Refract\'s own tools, the error rate and the repaired count',
      typeof caption === 'string' && caption.includes(`${expectRepaired} repaired`) && /Refract/.test(caption),
      caption
    );
    const toolTable = `Array.from(document.querySelectorAll('${section} table')).find((t) => Array.from(t.querySelectorAll('th')).some((th) => th.textContent.trim() === 'Repaired'))`;
    await cdp.waitFor(`!!(${toolTable})`, { label: 'By-tool table with a Repaired column' });
    const rows = await cdp.evaluate(`(() => { const t = ${toolTable}; const heads = Array.from(t.querySelectorAll('th')).map((th) => th.textContent.trim()); const ri = heads.indexOf('Repaired'); return { heads, rows: Array.from(t.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => td.textContent.trim())), ri }; })()`);
    const repairedByTool = Object.fromEntries(rows.rows.map((r) => [r[0], r[rows.ri]]));
    check(
      'S8',
      'the By-tool Repaired column shows the repaired count on the refract rows',
      rows.ri > 0 && Number(repairedByTool.refract_invoke_panel_action ?? 0) + Number(repairedByTool.refract_list_sessions ?? 0) === expectRepaired,
      rows
    );

    // 5. Light and dark screenshots: one with the headline caption in view, one with the By-tool table in view.
    for (const [id, name, capFile, tableFile] of [
      ['light', 'Light', '01a-usage-light-caption.png', '01b-usage-light-by-tool.png'],
      ['dark', 'Dark', '02a-usage-dark-caption.png', '02b-usage-dark-by-tool.png'],
    ]) {
      await switchTheme(cdp, id, name);
      await cdp.clickByText('Usage');
      await cdp.waitFor(`!!(${captionFinder}) && !!(${toolTable})`, { label: `Usage caption and table in ${name}` });
      await cdp.evaluate(`(${captionFinder}).scrollIntoView({ block: 'center' })`);
      await sleep(300);
      const visible = await cdp.evaluate(`(() => { const el = ${captionFinder}; const r = el.getBoundingClientRect(); return { captionVisible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight, colour: getComputedStyle(el).color, dark: document.documentElement.classList.contains('dark') }; })()`);
      check(`S9-${id}`, `${name} theme applied (html.dark ${id === 'dark'}) and the caption is on screen`, visible.captionVisible && visible.dark === (id === 'dark'), visible);
      await shot(capFile);
      await cdp.evaluate(`(${toolTable}).scrollIntoView({ block: 'center' })`);
      await sleep(300);
      await shot(tableFile);
    }

    // 6. Keyboard pass over the By-tool headers (SC-006, SC-007): Tab reaches the next header button, Enter sorts, aria-sort follows.
    const headerButton = (label) => `Array.from((${toolTable}).querySelectorAll('th button')).find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
    await cdp.evaluate(`${headerButton('Errors')}.focus()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: 9, key: 'Tab', code: 'Tab' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 9, key: 'Tab', code: 'Tab' });
    const focused = await cdp.evaluate(`document.activeElement?.textContent?.trim() ?? null`);
    check('S10', 'Tab from the Errors header moves keyboard focus to the Repaired header button', focused === 'Repaired', focused);
    const outline = await cdp.evaluate(`(() => { const cs = getComputedStyle(document.activeElement); return { outline: cs.outlineStyle + ' ' + cs.outlineWidth, shadow: cs.boxShadow }; })()`);
    check('S11', 'the focused header shows a visible focus indicator (outline or ring)', (outline.outline && !outline.outline.startsWith('none')) || (outline.shadow && outline.shadow !== 'none'), outline);
    await shot('03-usage-header-focus-dark.png');
    await cdp.pressEnter();
    await cdp.waitFor(`(${toolTable}).querySelector('th[aria-sort="descending"]')?.textContent.trim() === 'Repaired'`, { timeoutMs: 8_000, label: 'Repaired sorted descending' });
    const top = await cdp.evaluate(`Array.from((${toolTable}).querySelector('tbody tr').children).map((td) => td.textContent.trim())`);
    check('S12', 'Enter on the Repaired header sorts descending (aria-sort) and puts a repaired row first', Number(top[rows.ri]) >= 1, top);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: 32, text: ' ', key: ' ', code: 'Space' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 32, key: ' ', code: 'Space' });
    await cdp.waitFor(`(${toolTable}).querySelector('th[aria-sort="ascending"]')?.textContent.trim() === 'Repaired'`, { timeoutMs: 8_000, label: 'Repaired sorted ascending' });
    check('S13', 'Space on the focused Repaired header flips the sort to ascending', true);
  } catch (err) {
    step('CRASH', 'run crashed', 'fail', String(err?.stack ?? err));
  } finally {
    const known = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9-light', 'S9-dark', 'S10', 'S11', 'S12', 'S13'];
    for (const id of known) if (!steps.some((s) => s.id === id)) steps.push({ id, label: 'not reached', status: 'not-run' });
    const failures = steps.filter((s) => s.status === 'fail').map((s) => s.id);
    const verdict = failures.length || steps.some((s) => s.status === 'not-run') ? 'FAILED' : 'DONE';
    try {
      writeFileSync(path.join(SHOTS_DIR, 'Live2053-report.json'), JSON.stringify({ gitHead: gitHeadSha, exeSha256: exeHash, verdict, steps, shots }, null, 2));
      for (const name of ['app.log', 'fake-omp-invocations.log', 'host-tools.jsonl', 'host-calls.jsonl']) if (exeDir && existsSync(path.join(exeDir, name))) copyFileSync(path.join(exeDir, name), path.join(SHOTS_DIR, name));
    } catch {}
    console.log(`\nverify-2053: ${verdict}. Evidence: ${SHOTS_DIR}`);
    process.exitCode = verdict === 'DONE' ? 0 : 1;
    if (cdp) cdp.close();
    if (child) await stopLauncher(child).catch(() => {});
    for (const dir of dirs) await safeRmSync(dir);
  }
}

main();

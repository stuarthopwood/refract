// #691 T001: does flipping a curated OMP setting change a running `omp --mode rpc-ui` process, only a new one, or nothing?
// Usage: node docs/spike/omp-settings-probe.mjs [--only key,key] [--scratch <dir>]
// Output: <scratch>/result.json plus a Markdown table on stdout for docs/spike/FINDINGS.md.
//
// ISOLATION IS MANDATORY (same posture as docs/spike/config-watch-role-probe.mjs and scripts/token-guard-probe/host.mjs):
// - every omp process gets its own PI_CODING_AGENT_DIR, HOME/USERPROFILE/APPDATA and cwd under a scratch dir in os.tmpdir();
// - the child env is an allowlist, so no real credential can reach it; the only model is a scripted local OpenAI-compatible
//   server (scripts/token-guard-probe/provider.mjs), so a run spends zero tokens;
// - the real ~/.omp/agent is only listed before and after; any change aborts the run with exit 3.
//
// Method per key: arm A starts with the key at `from`; arm B flips it with `omp config set` while A's process keeps running;
// arm C starts a fresh process with the key at `to`. Each arm records the same fingerprint (selected get_state fields,
// get_available_commands, the tool names and normalised system prompt of the provider request, the frame types of one short
// prompt, and a key-specific driver observable). Verdict: A->B changed and B equals C = "Applies now"; only A->C changed =
// "Applies to new Sessions"; nothing changed anywhere = "Ignored"; anything else = "Inconclusive".
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modelSelector, modelsYml, startProvider } from '../../scripts/token-guard-probe/provider.mjs';

const OMP = 'omp';
const ENV_ALLOWLIST = new Set(['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS']);
const FORBIDDEN = 'FORBIDDEN691';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const argValue = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const SCRATCH = path.resolve(argValue('--scratch') ?? path.join(os.tmpdir(), 'scratch', 'omp-settings-probe-691'));
const ONLY = argValue('--only')?.split(',');

const REAL_AGENT = path.join(os.homedir(), '.omp', 'agent');
const snapshotRealAgent = () => {
  if (!fs.existsSync(REAL_AGENT)) return 'absent';
  const cfg = path.join(REAL_AGENT, 'config.yml');
  const st = fs.existsSync(cfg) ? fs.statSync(cfg) : null;
  return JSON.stringify({ entries: fs.readdirSync(REAL_AGENT).sort(), config: st && { size: st.size, mtimeMs: st.mtimeMs } });
};

const setDotted = (obj, dotted, value) => {
  const parts = dotted.split('.');
  let cur = obj;
  for (const p of parts.slice(0, -1)) cur = cur[p] ??= {};
  cur[parts.at(-1)] = value;
  return obj;
};

const SKILL = `---\nname: probe-691\ndescription: Probe skill used only to see whether skill commands are listed.\n---\nNothing to do.\n`;
const RULE = `---\ndescription: probe rule\ncondition:\n  - "${FORBIDDEN}"\n---\nDo not write ${FORBIDDEN}.\n`;

/**
 * `from`/`to`: values for arm A and arms B/C; `from: undefined` leaves the key unset (the default). `base`: keys seeded in
 * every arm. `driver`: extra observable. `single`: the observable is consumed by its first use (a once-per-session rule), so arm A measures once before and once after the flip, arm C once, and only `facets` are compared. `tuiOnly`: no frame or request can show it, so unchanged = Ignored. `undriven`: needs a real edit after a plan or a native judge that the scripted provider cannot supply, so unchanged = Inconclusive.
 */
const PROBES = [
  { key: 'advisor.enabled', to: true, base: { 'modelRoles.advisor': modelSelector() }, driver: 'advisor' },
  { key: 'prewalk.enabled', to: true, driver: 'edit', undriven: true },
  { key: 'prewalk.auto', to: 'on', driver: 'edit', undriven: true },
  { key: 'ttsr.enabled', from: false, to: true, files: { '.omp/rules/forbid-691.md': RULE }, driver: 'ttsr', single: true, facets: ['ttsrEvents'] },
  { key: 'async.widgets', to: false },
  { key: 'recap.enabled', to: false, base: { 'recap.idleSeconds': 1 }, waitMs: 4000 },
  { key: 'recap.idleSeconds', from: 1, to: 3600, base: { 'recap.enabled': true }, waitMs: 4000 },
  { key: 'lsp.enabled', to: false },
  { key: 'skills.enableSkillCommands', to: false, files: { '.omp/skills/probe-691/SKILL.md': SKILL } },
  { key: 'goal.enabled', to: false, driver: 'goal' },
  { key: 'tui.reactions', to: false, tuiOnly: true },
  { key: 'composer.predictions', to: false, tuiOnly: true },
  { key: 'composer.shape', to: 'compact', tuiOnly: true },
  { key: 'composer.tokenRate', to: true, tuiOnly: true },
  { key: 'composer.providerIcon', to: true, tuiOnly: true },
];

function childEnv(agentDir, homeDir) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => ENV_ALLOWLIST.has(k.toUpperCase())));
  return Object.assign(env, {
    PI_CODING_AGENT_DIR: agentDir,
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: path.join(homeDir, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(homeDir, 'AppData', 'Local'),
  });
}

function assertInsideScratch(dir) {
  const rel = path.relative(SCRATCH, path.resolve(dir));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`refusing ${dir}: outside scratch ${SCRATCH}`);
}

/** Starts one isolated rpc-ui process with a scripted provider; `config` is a dotted-key map written to config.yml (JSON is YAML). */
async function launch({ label, config, files = {} }) {
  const runDir = fs.mkdtempSync(path.join(SCRATCH, `${label.replace(/[^\w.-]/g, '_')}-`));
  const [agentDir, homeDir, repoDir] = ['agent', 'home', 'repo'].map((d) => path.join(runDir, d));
  for (const d of [agentDir, homeDir, repoDir]) {
    assertInsideScratch(d);
    fs.mkdirSync(d, { recursive: true });
  }
  const git = (a) => spawnSync('git', ['-C', repoDir, ...a], { encoding: 'utf8', windowsHide: true });
  git(['init', '-q', '-b', 'main']);
  git(['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init']);
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(repoDir, rel);
    assertInsideScratch(target);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }

  let replyOnce = null;
  const provider = await startProvider({
    script: () => {
      const text = replyOnce ?? 'ok';
      replyOnce = null;
      return { type: 'text', text };
    },
  });
  // Why: the provider default window is 8000 tokens, which makes omp warn that compaction cannot create headroom and skews every first turn.
  fs.writeFileSync(path.join(agentDir, 'models.yml'), modelsYml({ port: provider.port, contextWindow: 200_000 }));
  const seeded = { modelRoles: { default: modelSelector() } };
  for (const [k, v] of Object.entries(config)) setDotted(seeded, k, v);
  fs.writeFileSync(path.join(agentDir, 'config.yml'), JSON.stringify(seeded, null, 2));

  const env = childEnv(agentDir, homeDir);
  const child = spawn(OMP, ['--mode', 'rpc-ui', '--model', modelSelector()], { cwd: repoDir, env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
  const frames = [];
  const stderr = [];
  const waiters = [];
  let pending = '';
  let exited = false;
  let nextId = 1;
  const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (data) => {
    pending += data;
    let at;
    while ((at = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, at).trim();
      pending = pending.slice(at + 1);
      if (!line) continue;
      let frame;
      try {
        frame = JSON.parse(line);
      } catch {
        continue;
      }
      frames.push(frame);
      if (frame.type === 'extension_ui_request') {
        // Why: dialogs must not stall the probe; confirm what asks to confirm, cancel the rest.
        if (frame.method === 'confirm') send({ type: 'extension_ui_response', id: frame.id, confirmed: true });
        else if (['select', 'input', 'editor', 'ask'].includes(frame.method)) send({ type: 'extension_ui_response', id: frame.id, cancelled: true });
      }
      for (const w of [...waiters]) if (w.predicate(frame)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(frame));
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => stderr.push(d));
  const exitPromise = new Promise((resolve) =>
    child.once('exit', (code) => {
      exited = true;
      for (const w of waiters.splice(0)) w.reject(new Error(`omp exited (${code}) while waiting for ${w.label}\n${stderr.join('').slice(-600)}`));
      resolve(code);
    }),
  );

  function waitFor(predicate, { from = 0, timeoutMs = 60_000, label: what = 'frame' } = {}) {
    const hit = frames.slice(from).find(predicate);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(entry), 1);
        reject(new Error(`timed out after ${timeoutMs}ms waiting for ${what}\n${stderr.join('').slice(-600)}`));
      }, timeoutMs);
      const entry = {
        predicate: (f) => frames.indexOf(f) >= from && predicate(f),
        label: what,
        resolve: (f) => (clearTimeout(timer), resolve(f)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      };
      waiters.push(entry);
    });
  }
  await waitFor((f) => f.type === 'ready', { label: 'ready frame' });

  /** Resolves with the raw response frame; `success: false` is data here (a disabled feature answers that way). */
  async function command(cmd, timeoutMs = 30_000) {
    const id = `p691-${nextId++}`;
    const from = frames.length;
    send({ ...cmd, id });
    return waitFor((f) => f.type === 'response' && f.id === id, { from, timeoutMs, label: `response to ${cmd.type}` });
  }

  /** One prompt to `session_settled`; returns the frame window it produced. */
  async function prompt(message, { reply } = {}) {
    const from = frames.length;
    const reqFrom = provider.requests.length;
    replyOnce = reply ?? null;
    const id = `p691-${nextId++}`;
    send({ type: 'prompt', id, message });
    await waitFor((f) => f.type === 'prompt_result' && f.id === id, { from, timeoutMs: 90_000, label: 'prompt_result' }).catch((err) => {
      if (frames.slice(from).some((f) => f.type === 'response' && f.id === id && f.data?.agentInvoked === false)) return;
      throw err;
    });
    await waitFor((f) => f.type === 'session_settled', { from, timeoutMs: 90_000, label: 'session_settled' }).catch(() => {});
    return { frames: frames.slice(from), requests: provider.requests.slice(reqFrom) };
  }

  /** `omp config set` as Refract does, then a pause for omp's config watcher. */
  async function setConfig(key, value) {
    const r = spawnSync(OMP, ['config', 'set', key, String(value)], { env, cwd: repoDir, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`omp config set ${key} failed: ${r.stderr || r.stdout}`);
    await sleep(2500);
  }

  async function stop() {
    if (!exited) {
      child.stdin.end();
      const killer = setTimeout(() => child.kill(), 10_000);
      await exitPromise;
      clearTimeout(killer);
    }
    await provider.close();
  }

  return { runDir, repoDir, env, frames, provider, command, prompt, setConfig, stop, stderr: () => stderr.join('') };
}

const NOISE_STATE = /count|session|token|time|usage|file|message|queue|todo|goal/i;
const stateSig = (data) => Object.fromEntries(Object.entries(data ?? {}).filter(([k, v]) => !NOISE_STATE.test(k) && typeof v !== 'object'));

const normaliseSystem = (text, runDir) =>
  text
    .split(runDir)
    .join('<run>')
    .split(runDir.replaceAll('\\', '/'))
    .join('<run>')
    .replace(/\d{4}-\d{2}-\d{2}[T ]?[\d:.]*Z?/g, '<time>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '<time>')
    .replace(/[A-Za-z]:\\\S*/g, '<path>');

const requestFacts = (requests, runDir) => {
  const systems = requests.map((r) =>
    normaliseSystem(
      (r.body?.messages ?? [])
        .filter((m) => m?.role === 'system' || m?.role === 'developer')
        .map((m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p?.text ?? '').join('')))
        .join('\n'),
      runDir,
    ),
  );
  const tools = [...new Set(requests.flatMap((r) => (r.body?.tools ?? []).map((t) => t.function?.name ?? t.name)))].sort();
  return { count: requests.length, tools, systemLines: [...new Set(systems.flatMap((s) => s.split('\n')))].sort() };
};

const QUIET_FRAMES = new Set(['message_update', 'message_start', 'message_end', 'response', 'prompt_result']);

/** The fingerprint an arm records; every field is a plain JSON value so arms compare by equality. */
async function fingerprint(h, probe) {
  const state = (await h.command({ type: 'get_state' })).data;
  const commands = (await h.command({ type: 'get_available_commands' })).data;
  const commandNames = (Array.isArray(commands) ? commands : (commands?.commands ?? [])).map((c) => c.name ?? c).sort();
  const reply = probe.driver === 'ttsr' ? `${FORBIDDEN} is in this reply` : undefined;
  const reqFrom = h.provider.requests.length;
  const turn = await h.prompt('Say ok.', { reply });
  // Why: recap fires after the prompt settles, so its request lands after `turn.requests` was cut; count what the provider saw.
  if (probe.waitMs) await sleep(probe.waitMs);
  const reqs = requestFacts(h.provider.requests.slice(reqFrom), h.runDir);
  const frameTypes = [...new Set(turn.frames.map((f) => f.type))].filter((t) => !QUIET_FRAMES.has(t)).sort();
  const sig = {
    state: stateSig(state),
    commands: commandNames,
    tools: reqs.tools,
    systemLines: reqs.systemLines,
    requestCount: reqs.count,
    frameTypes,
    notices: turn.frames.filter((f) => f.type === 'notice').map((f) => JSON.stringify(f).slice(0, 200)),
  };
  if (probe.driver === 'ttsr') sig.ttsrEvents = turn.frames.filter((f) => f.type === 'ttsr_triggered').length;
  if (probe.driver === 'goal') {
    const g = await h.command({ type: 'goal', op: 'get' });
    sig.goalGet = { success: g.success, error: g.success ? undefined : String(g.error).slice(0, 120) };
  }
  if (probe.driver === 'edit') sig.models = [...new Set(turn.requests.map((r) => r.body?.model))].sort();
  return sig;
}
const FACETS = ['state', 'commands', 'tools', 'systemLines', 'requestCount', 'frameTypes', 'goalGet', 'models', 'ttsrEvents'];
const changedFacets = (a, b, facets = FACETS) => facets.filter((f) => JSON.stringify(a[f]) !== JSON.stringify(b[f]));
const lineDiff = (a, b) => ({
  added: b.systemLines.filter((l) => !a.systemLines.includes(l)).slice(0, 3).map((l) => l.slice(0, 140)),
  removed: a.systemLines.filter((l) => !b.systemLines.includes(l)).slice(0, 3).map((l) => l.slice(0, 140)),
});

function verdict(probe, live, fresh, equal) {
  if (!live.length && !fresh.length) return probe.tuiOnly ? 'Ignored' : 'Inconclusive (no observable moved in either arm)';
  if (live.length && !equal.length) return 'Applies now';
  if (!live.length && fresh.length) return 'Applies to new Sessions';
  return 'Inconclusive';
}

function readDefault(key, env, cwd) {
  const r = spawnSync(OMP, ['config', 'get', key, '--json'], { env, cwd, encoding: 'utf8', windowsHide: true });
  try {
    return JSON.parse(r.stdout).value;
  } catch {
    return `<unreadable: ${(r.stderr || r.stdout).slice(0, 80)}>`;
  }
}

async function runProbe(probe) {
  const base = { ...(probe.base ?? {}) };
  const withKey = (value) => (value === undefined ? base : { ...base, [probe.key]: value });
  // Why: two measures before the flip expose facets that drift between prompts alone, so they are excluded from every comparison.
  const pre = probe.single ? 1 : 2;
  const a = await launch({ label: `${probe.key}-A`, config: withKey(probe.from), files: probe.files });
  const sigsA = [];
  try {
    for (let i = 0; i < pre; i += 1) sigsA.push(await fingerprint(a, probe));
    await a.setConfig(probe.key, probe.to);
    sigsA.push(await fingerprint(a, probe));
  } finally {
    await a.stop();
  }
  const c = await launch({ label: `${probe.key}-C`, config: withKey(probe.to), files: probe.files });
  const sigsC = [];
  try {
    for (let i = 0; i < (probe.single ? 1 : pre + 1); i += 1) sigsC.push(await fingerprint(c, probe));
  } finally {
    await c.stop();
  }
  const facets = probe.facets ?? FACETS;
  const noise = probe.single ? [] : changedFacets(sigsA[0], sigsA[1], facets);
  const keep = (list) => list.filter((f) => !noise.includes(f));
  const aPre = sigsA[pre - 1];
  const aPost = sigsA[pre];
  const cPre = sigsC[probe.single ? 0 : pre - 1];
  const cPost = sigsC.at(-1);
  const live = keep(changedFacets(aPre, aPost, facets));
  const fresh = keep(changedFacets(aPre, cPre, facets));
  const equal = keep(changedFacets(aPost, cPost, facets));
  return {
    key: probe.key,
    from: probe.from,
    to: probe.to,
    verdict: verdict(probe, live, fresh, equal),
    noiseFacets: noise,
    liveFacets: live,
    newSessionFacets: fresh,
    liveVsNewFacets: equal,
    systemDiffLive: lineDiff(aPre, aPost),
    systemDiffNew: lineDiff(aPre, cPre),
    sigs: { A: sigsA, C: sigsC },
  };
}

async function main() {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const before = snapshotRealAgent();
  const omp = spawnSync(OMP, ['--version'], { encoding: 'utf8', windowsHide: true }).stdout.trim();

  const probeDir = path.join(SCRATCH, 'defaults');
  fs.mkdirSync(path.join(probeDir, 'agent'), { recursive: true });
  const defEnv = childEnv(path.join(probeDir, 'agent'), path.join(probeDir, 'home'));
  const defaults = Object.fromEntries(PROBES.map((p) => [p.key, readDefault(p.key, defEnv, probeDir)]));

  const results = { omp, defaults, probes: [], isolation: 'unchanged' };
  let failed = false;
  for (const probe of PROBES.filter((p) => !ONLY || ONLY.includes(p.key))) {
    try {
      results.probes.push(await runProbe(probe));
    } catch (e) {
      failed = true;
      results.probes.push({ key: probe.key, verdict: 'Inconclusive', error: e.message.slice(0, 300) });
      console.error(`${probe.key} FAILED:`, e.message);
    }
  }
  if (snapshotRealAgent() !== before) {
    results.isolation = 'BREACHED';
    console.error('ISOLATION BREACH: the real ~/.omp/agent changed');
  }
  fs.writeFileSync(path.join(SCRATCH, 'result.json'), JSON.stringify(results, null, 2));
  console.log(`omp ${omp}`);
  console.log('| key | default | verdict | evidence |\n|---|---|---|---|');
  for (const p of results.probes) {
    const evidence = p.error ?? `live: [${(p.liveFacets ?? []).join(', ')}]; new: [${(p.newSessionFacets ?? []).join(', ')}]; noise: [${(p.noiseFacets ?? []).join(', ')}]`;
    console.log(`| \`${p.key}\` | ${JSON.stringify(defaults[p.key])} | ${p.verdict} | ${evidence} |`);
  }
  console.log(`\nresult: ${path.join(SCRATCH, 'result.json')}`);
  process.exit(results.isolation === 'BREACHED' ? 3 : failed ? 1 : 0);
}

await main();

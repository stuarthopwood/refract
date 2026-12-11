// Stands in for `omp` (via verify-tauri-omp-shim.exe): runs the REAL omp binary against a scratch HOME and profile,
// passing frames through line by line while teeing each to a wire log.
// Env: REFRACT_2644_OMP_EXE, REFRACT_2644_OMP_HOME, REFRACT_2644_WIRE_LOG, REFRACT_2644_SPAWN_LOG, REFRACT_2644_MODEL, REFRACT_2644_PROFILE.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { buildWrapperEnv, spawnRecord } from './verify-tauri-2644-real-helpers.mjs';

const { REFRACT_2644_OMP_EXE: exe, REFRACT_2644_OMP_HOME: home, REFRACT_2644_WIRE_LOG: wireLog, REFRACT_2644_SPAWN_LOG: spawnLog, REFRACT_2644_MODEL: model, REFRACT_2644_PROFILE: profile } = process.env;
if (!exe || !home || !wireLog || !spawnLog || !model || !profile) {
  console.error('verify-tauri-2644-omp-wrapper: missing REFRACT_2644_* environment');
  process.exit(1);
}

const args = process.argv.slice(2);
const isRpc = args.includes('rpc-ui');
if (isRpc) args.push('--model', model);

// Why: the child gets an allowlisted environment with every per-user location in the scratch home, so no real credential or profile reaches it.
const childEnv = buildWrapperEnv(process.env, home, profile);
const child = spawn(exe, args, {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
  env: childEnv
});
// Why: the run asserts from this log that every real omp, including the short `omp config get` ones, ran in the scratch home and was handed no path into Stuart's own .omp.
appendFileSync(spawnLog, JSON.stringify(spawnRecord(childEnv, exe, child.pid, args)) + '\n');

function wire(dir, frame) {
  // Why: Refract also runs short `omp config get` children through this wrapper; only the RPC process is evidence.
  if (isRpc) appendFileSync(wireLog, JSON.stringify({ at: Date.now(), pid: child.pid, dir, frame }) + '\n');
}

/** Calls `onLine(line)` for each complete line; the partial tail waits for its newline so a frame is never split. */
function lines(source, onLine) {
  source.setEncoding('utf8');
  let pending = '';
  source.on('data', (data) => {
    pending += data;
    let at;
    while ((at = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      if (line.trim()) onLine(line);
    }
  });
}

const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return line;
  }
};

lines(child.stdout, (line) => {
  wire('omp->refract', parse(line));
  process.stdout.write(line + '\n');
});
lines(process.stdin, (line) => {
  wire('refract->omp', parse(line));
  child.stdin.write(line + '\n');
});
process.stdin.on('end', () => child.stdin.end());

// Why: a wrapper killed or abandoned by the app must not leave the real omp running against the scratch profile.
const killChild = () => {
  try {
    child.kill();
  } catch {
    // The child is already gone.
  }
};
process.stdin.on('close', killChild);
process.on('exit', killChild);
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    killChild();
    process.exit(1);
  });
}

child.on('error', (err) => {
  console.error(`verify-tauri-2644-omp-wrapper: ${err.message}`);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 1));

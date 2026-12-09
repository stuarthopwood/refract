// Stands in for `omp` (via verify-tauri-omp-shim.exe): runs the REAL omp binary against a scratch HOME and profile,
// passing frames through line by line while teeing each to a wire log.
// Env: REFRACT_2644_OMP_EXE, REFRACT_2644_OMP_HOME, REFRACT_2644_WIRE_LOG, REFRACT_2644_MODEL, REFRACT_2644_PROFILE.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';

const { REFRACT_2644_OMP_EXE: exe, REFRACT_2644_OMP_HOME: home, REFRACT_2644_WIRE_LOG: wireLog, REFRACT_2644_MODEL: model, REFRACT_2644_PROFILE: profile } = process.env;
if (!exe || !home || !wireLog || !model || !profile) {
  console.error('verify-tauri-2644-omp-wrapper: missing REFRACT_2644_* environment');
  process.exit(1);
}

const args = process.argv.slice(2);
const isRpc = args.includes('rpc-ui');
if (isRpc) args.push('--model', model);

// Why: scratch HOME alone leaves COPILOT_HOME/APPDATA pointing at real data, and real credentials must not reach the child.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/TOKEN|KEY/i.test(k)));
const child = spawn(exe, args, {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), COPILOT_HOME: path.join(home, 'copilot'), OMP_PROFILE: profile }
});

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

child.on('error', (err) => {
  console.error(`verify-tauri-2644-omp-wrapper: ${err.message}`);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 1));

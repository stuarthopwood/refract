// `omp -p` print mode for the recorded-frame fake `omp`: stands in for the one-shot `tiny`-role calls (Stage title synthesis).
// `REFRACT_FAKE_OMP_PRINT_LOG` (scratch file) gets one JSON line per call: `{ kind, model, agents, hasContext, answered }`.
// `REFRACT_FAKE_OMP_PRINT_REPLIES` (scratch JSON) maps a synthesis call's FIRST agent name to `{ reply, delayMs? }`; `null`
// or a missing key makes the call exit 1, like a model call that failed. Without the file every call fails.

import { readFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';

const SYNTHESIS_MARKER = 'Label a group of coding sub-agents';
const CARD_MARKER = 'Summarise one coding sub-agent';

function readScript(file) {
  if (!file) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/** True for an `omp -p ...` one-shot call (print mode has no `--mode`). */
export function isPrintMode(args) {
  return args.includes('-p') && !args.includes('--mode');
}

export async function runPrintMode(args, env) {
  const modelArg = args.find((a) => a.startsWith('--model='));
  const fileArg = args.find((a) => a.startsWith('@'));
  const prompt = fileArg ? readFileSync(path.resolve(process.cwd(), fileArg.slice(1)), 'utf8') : '';
  const kind = prompt.includes(SYNTHESIS_MARKER) ? 'synthesis' : prompt.includes(CARD_MARKER) ? 'card' : 'other';
  const agents = [...prompt.matchAll(/^Agent \d+ \((.*)\):$/gm)].map((m) => m[1]);
  const entry = kind === 'synthesis' ? readScript(env.REFRACT_FAKE_OMP_PRINT_REPLIES)[agents[0]] : null;
  if (env.REFRACT_FAKE_OMP_PRINT_LOG) {
    const line = { kind, model: modelArg ? modelArg.slice('--model='.length) : null, agents, hasContext: prompt.includes('\nContext:\n'), answered: Boolean(entry) };
    appendFileSync(env.REFRACT_FAKE_OMP_PRINT_LOG, `${JSON.stringify(line)}\n`);
  }
  if (!entry) {
    process.stderr.write(`verify-tauri-fake-omp: print call (${kind}, first agent ${agents[0] ?? 'none'}) has no scripted reply\n`);
    process.exit(1);
  }
  if (entry.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, entry.delayMs));
  process.stdout.write(`${typeof entry.reply === 'string' ? entry.reply : JSON.stringify(entry.reply)}\n`);
  process.exit(0);
}

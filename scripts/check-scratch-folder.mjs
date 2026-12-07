// Fails when production Rust creates scratch outside the `scratch` module: any `temp_dir` use (call or
// function value) in `src-tauri/src` that is not in the table below, or a row whose count no longer matches.
// Test code is skipped: whole test files, and everything from the first `#[cfg(test)]` that opens a `mod`.
// Usage: node scripts/check-scratch-folder.mjs
// Exit: 1 on a stray call or a stale row, 0 otherwise.

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Each row is a `temp_dir()` that only names a neutral working directory and creates no file.
// `scratch.rs` owns the scratch root itself. A new row needs a stated reason.
export const ALLOWED = [
  { file: 'scratch.rs', count: 1, reason: 'owns the scratch root' },
  { file: 'scratch/legacy_sweep.rs', count: 1, reason: 'names the temp folder whose old `refract-*` children it sweeps by exact pattern, creates no file' },
  { file: 'github/cli.rs', count: 1, reason: 'neutral cwd for `gh`, creates no file' },
  { file: 'github/gh_stack_state.rs', count: 1, reason: 'neutral cwd for `gh stack`, creates no file' },
  { file: 'github/repo_clone.rs', count: 1, reason: 'neutral cwd for `git clone`, which makes its own target' },
  { file: 'github/repo_list.rs', count: 1, reason: 'neutral cwd for `gh repo list`, creates no file' },
  { file: 'ipc/readiness.rs', count: 2, reason: 'neutral cwd for the `git` and `gh` version probes' },
  { file: 'updates/checker.rs', count: 1, reason: 'neutral cwd for the updater probe, creates no file' },
  { file: 'usage/project_label.rs', count: 1, reason: 'compares a cwd against the temp folder, creates no file' },
];

const TEST_FILE = /(\.test\.rs|_tests\.rs)$/;
const CALL = /\btemp_dir\b/g;
const DEFINITION = /\bfn\s+temp_dir\b/;
const TEST_ATTRIBUTE = /^\s*#\[cfg\(\s*(?:all\(\s*)?test\s*[,)]/;
const MODULE = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+/;

function* rustFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'tests') yield* rustFiles(full);
    } else if (entry.name.endsWith('.rs') && !TEST_FILE.test(entry.name) && !entry.name.startsWith('test_')) {
      yield full;
    }
  }
}

/** True when the `#[cfg(test)]`-style attribute at `index` opens a `mod` block (not a lone test-only item). */
function opensTestModule(lines, index) {
  let next = index;
  while (next < lines.length && /^\s*#\[/.test(lines[next])) next += 1;
  return next < lines.length && MODULE.test(lines[next]);
}

/** The 1-based line numbers of each production `temp_dir` use in one file's source. */
export function findCalls(source) {
  const lines = source.split('\n');
  const end = lines.findIndex((line, index) => TEST_ATTRIBUTE.test(line) && opensTestModule(lines, index));
  const production = end === -1 ? lines : lines.slice(0, end);
  const found = [];
  production.forEach((line, index) => {
    if (line.trimStart().startsWith('//') || DEFINITION.test(line)) return;
    for (const _ of line.matchAll(CALL)) found.push(index + 1);
  });
  return found;
}

/** `files` maps a path relative to `src-tauri/src` to its source. Returns the problems found. */
export function scan(files, allowed = ALLOWED) {
  const problems = [];
  const rows = new Map(allowed.map((row) => [row.file, row]));
  const seen = new Set();
  for (const [file, source] of Object.entries(files)) {
    const calls = findCalls(source);
    if (calls.length === 0) continue;
    seen.add(file);
    const row = rows.get(file);
    if (!row) {
      for (const line of calls) {
        problems.push(`${file}:${line} calls temp_dir(); route scratch through scratch::ScratchDir or add an allowlist row with a reason`);
      }
    } else if (row.count !== calls.length) {
      problems.push(`${file} has ${calls.length} temp_dir() calls but the allowlist says ${row.count}`);
    }
  }
  for (const row of allowed) {
    if (!seen.has(row.file)) problems.push(`${row.file} is allowlisted for ${row.count} temp_dir() calls but has none`);
  }
  return problems;
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const srcRoot = path.join(repoRoot, 'src-tauri/src');
  const files = {};
  for (const file of rustFiles(srcRoot)) {
    files[path.relative(srcRoot, file).split(path.sep).join('/')] = readFileSync(file, 'utf8');
  }
  const problems = scan(files);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-scratch-folder: ${problem}`);
    process.exit(1);
  }
  console.log(`check-scratch-folder: ${Object.keys(files).length} Rust files, every temp_dir() call is allowlisted.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

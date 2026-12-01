// Fake `gh` for verify-2341-home-refresh.mjs: serves the calls one Home refresh makes (auth status, the search rate limit,
// `search prs`, `issue list`, the closed-branch `pr list`) and appends one line per call to REFRACT_2341_GH_LOG with its start and
// end time. REFRACT_2341_GH_DELAY_MS holds each call, so a real network round trip is stood in for and the overlap between calls shows
// in the log. Anything else fails loudly, so a call the refresh makes that this does not know cannot pass as an empty answer.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const LOGIC = `'use strict';
const fs = require('node:fs');
const args = process.argv.slice(2);
const started = Date.now();
const NOW = '2026-12-01T09:00:00Z';
const valuesOf = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
const finish = (code, body) => {
  if (body !== undefined) process.stdout.write(JSON.stringify(body));
  fs.appendFileSync(process.env.REFRACT_2341_GH_LOG, JSON.stringify({ start: started, end: Date.now(), args: args.join(' ').slice(0, 160), code }) + '\\n');
  process.exit(code);
};
const route = () => {
  const joined = args.join(' ');
  if (args[0] === 'auth' && args[1] === 'status') {
    return finish(0, { hosts: { 'github.com': [{ state: 'success', active: true, host: 'github.com', login: 'octotest' }] } });
  }
  if (args[0] === 'api' && args[1] === 'rate_limit') return finish(0, { resources: { search: { remaining: 30 } } });
  if (args[0] === 'search' && args[1] === 'prs') {
    const reviewing = args.includes('--review-requested');
    return finish(0, valuesOf('--repo').map((slug, i) => ({
      number: reviewing ? 200 + i : 100 + i,
      title: (reviewing ? 'Review the parser change in ' : 'Add the picker to ') + slug,
      state: 'open', isDraft: false, author: { login: reviewing ? 'octoreviewer' : 'octotest' }, updatedAt: NOW,
      repository: { nameWithOwner: slug, name: slug.split('/')[1] }
    })));
  }
  if (args[0] === 'issue' && args[1] === 'list') {
    const slug = valuesOf('--repo')[0];
    return finish(0, [{ number: 31, title: 'Crash when saving a draft in ' + slug, state: 'OPEN', url: 'https://github.com/' + slug + '/issues/31', labels: [], assignees: [{ login: 'octotest' }], author: { login: 'octotest' }, comments: [], updatedAt: NOW }]);
  }
  if (args[0] === 'pr' && args[1] === 'list') return finish(0, []);
  process.stderr.write('fake gh 2341: unhandled: gh ' + joined + '\\n');
  return finish(1);
};
setTimeout(route, Number(process.env.REFRACT_2341_GH_DELAY_MS || 0));
`;

/** Compiles the `gh.exe` launcher (the #1121 one: a `.cmd` shim is invisible to the app) and writes the logic beside it; returns the dir to put on PATH. */
export function buildFakeGh2341(destDir) {
  mkdirSync(destDir, { recursive: true });
  writeFileSync(path.join(destDir, 'fake-gh-logic.cjs'), LOGIC);
  const result = spawnSync('rustc', ['--edition', '2021', '-O', path.join(__dirname, 'verify-1121-fake-gh-launcher.rs'), '-o', path.join(destDir, 'gh.exe')], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`buildFakeGh2341: rustc failed:\n${result.stderr}`);
  return destDir;
}

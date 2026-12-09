import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { exeHeadDiff } from './verify-tauri-2644-exe-head.mjs';

// Why: this folder is scratch by the repo's rule; the after-hook removes it by its literal path.
const REPO = 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-fix5/exe-head-repo';
const git = (...args) => {
  const r = spawnSync('git', ['-C', REPO, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (rel, text) => {
  mkdirSync(`${REPO}/${rel.split('/').slice(0, -1).join('/') || '.'}`, { recursive: true });
  writeFileSync(`${REPO}/${rel}`, text);
};
const commit = (message) => {
  git('add', '-A');
  git('commit', '-m', message);
  return git('rev-parse', 'HEAD');
};

let base;
before(() => {
  rmSync('C:/Users/shopwood/AppData/Local/Temp/scratch/2644-fix5/exe-head-repo', { recursive: true, force: true });
  mkdirSync(REPO, { recursive: true });
  git('init', '-q');
  put('src/a.ts', 'export const a = 1;\n'.repeat(20));
  put('docs/readme.md', '# docs\n');
  put('package.json', '{"name":"x","scripts":{"t":"a"}}');
  base = commit('base');
});
after(() => {
  rmSync('C:/Users/shopwood/AppData/Local/Temp/scratch/2644-fix5/exe-head-repo', { recursive: true, force: true });
});

test('moving a src/ file into docs makes the exe stale, because the old src path is listed', () => {
  git('mv', 'src/a.ts', 'docs/a.md');
  const head = commit('move');
  const { stale } = exeHeadDiff(REPO, base, head);
  assert.deepEqual(stale, ['src/a.ts']);
});

test('a diff that only touches docs and scripts passes', () => {
  const from = git('rev-parse', 'HEAD');
  put('docs/more.md', 'x\n');
  put('scripts/s.mjs', 'x\n');
  const head = commit('docs only');
  assert.deepEqual(exeHeadDiff(REPO, from, head).stale, []);
});

test('a non-ASCII src file name is reported unquoted and makes the exe stale', () => {
  const from = git('rev-parse', 'HEAD');
  put('src/é.ts', 'export {};\n');
  const head = commit('unicode');
  const { changed, stale } = exeHeadDiff(REPO, from, head);
  assert.deepEqual(changed, ['src/é.ts']);
  assert.deepEqual(stale, ['src/é.ts']);
});

test('a package.json script-only edit passes and any other edit is stale', () => {
  const from = git('rev-parse', 'HEAD');
  put('package.json', '{"name":"x","scripts":{"t":"b"}}');
  assert.deepEqual(exeHeadDiff(REPO, from, commit('script')).stale, []);
  const mid = git('rev-parse', 'HEAD');
  put('package.json', '{"name":"y","scripts":{"t":"b"}}');
  assert.deepEqual(exeHeadDiff(REPO, mid, commit('name')).stale, ['package.json']);
});

test('an unknown exe head fails closed instead of reading as no change', () => {
  assert.throws(() => exeHeadDiff(REPO, '0000000000000000000000000000000000000000', git('rev-parse', 'HEAD')), /git diff .* failed/);
});

test('the same commit is not stale and needs no git call', () => {
  assert.deepEqual(exeHeadDiff('C:/does/not/exist', 'abc', 'abc'), { changed: [], stale: [] });
});

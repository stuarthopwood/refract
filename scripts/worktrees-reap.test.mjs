import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const reapScript = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worktrees-reap.mjs');
const isWindows = process.platform === 'win32';
const VOICE_EXE = 'src-tauri/binaries/refract-voice-x86_64-pc-windows-msvc.exe';

// Fixtures live only under the OS temp dir, and each test's folder is removed by the path mkdtemp returned.
// Canonical, because git reports real paths and some assertions compare against them (CI's temp dir is an 8.3 short path).
const scratchParent = path.join(fs.realpathSync.native(os.tmpdir()), 'scratch', '2995');
fs.mkdirSync(scratchParent, { recursive: true });
const bases = [];

afterAll(() => {
  for (const base of bases) fs.rmSync(base, { recursive: true, force: true });
  if (fs.readdirSync(scratchParent).length === 0) fs.rmdirSync(scratchParent);
});

function run(cwd, cmd, args) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// One repo with a single merged, clean worktree; `seed` writes its ignored content.
// `viaAlias` hands the script a junction to the fixture instead of its real path.
// `registryViaAlias` lists the worktree in the Session registry through that junction.
function mergedWorktree(seed, { viaAlias = false, registryViaAlias = false } = {}) {
  const base = fs.mkdtempSync(path.join(scratchParent, 'reap-'));
  bases.push(base);
  const repo = path.join(base, 'repo');
  const root = `${repo}-worktrees`;
  const wt = path.join(root, 'lane-a');
  fs.mkdirSync(repo);
  fs.mkdirSync(root);
  run(repo, 'git', ['init', '-q', '-b', 'main']);
  run(repo, 'git', ['config', 'user.email', 'fixture@example.invalid']);
  run(repo, 'git', ['config', 'user.name', 'fixture']);
  write(path.join(repo, '.gitignore'), 'src-tauri/binaries/\nsrc-tauri/binaries-old/\nsrc-tauri/binaries.bak\n.env\n');
  write(path.join(repo, 'a.txt'), 'a\n');
  // A tracked file keeps git from collapsing the ignored paths to `src-tauri/`, as in the real repo.
  write(path.join(repo, 'src-tauri', 'Cargo.toml'), '[package]\n');
  run(repo, 'git', ['add', '-A']);
  run(repo, 'git', ['commit', '-q', '-m', 'init']);
  run(repo, 'git', ['worktree', 'add', '-q', '-b', 'lane/a', wt, 'main']);
  const tip = run(wt, 'git', ['rev-parse', 'HEAD']);
  const prFile = path.join(base, 'prs.json');
  fs.writeFileSync(prFile, JSON.stringify({ 'lane/a': { state: 'MERGED', headRefOid: tip } }));
  seed(wt, base);
  let scriptBase = base;
  if (viaAlias || registryViaAlias) {
    scriptBase = path.join(base, 'alias');
    fs.symlinkSync(base, scriptBase, 'junction');
  }
  const registryArgs = ['--no-registry'];
  if (registryViaAlias) {
    const registryFile = path.join(base, 'registry.json');
    const sessions = [{ worktreePath: path.join(scriptBase, 'repo-worktrees', 'lane-a') }];
    fs.writeFileSync(registryFile, JSON.stringify({ sessions }));
    registryArgs.splice(0, 1, '--registry', registryFile);
  }
  const repoArg = viaAlias ? path.join(scriptBase, 'repo') : repo;
  const rootArg = viaAlias ? path.join(scriptBase, 'repo-worktrees') : root;
  const r = spawnSync(
    process.execPath,
    [reapScript, '--apply', ...registryArgs, '--repo', repoArg, '--root', rootArg, '--pr-fixture', prFile],
    { cwd: os.tmpdir(), encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: '' } },
  );
  return { repo, wt, base, out: r.stdout + r.stderr, status: r.status };
}

// The script lists processes through powershell.exe and deletes through cmd.exe, so it only runs on Windows.
describe.skipIf(!isWindows)('worktrees:reap ignored-folder allow-list', () => {
  it('reaps a merged worktree whose only ignored content is the voice sidecar binaries', () => {
    const { wt, out, status } = mergedWorktree((dir) => write(path.join(dir, VOICE_EXE), 'bin'));
    expect(out).toMatch(/REAP\s/);
    expect(fs.existsSync(wt)).toBe(false);
    expect(status).toBe(0);
  }, 60_000);

  // git lists real paths, so a --repo/--root given through a junction or an 8.3 short name must still match them.
  it('reaps a merged worktree when --repo and --root are given through a junction alias', () => {
    const { wt, base, out, status } = mergedWorktree((dir) => write(path.join(dir, VOICE_EXE), 'bin'), { viaAlias: true });
    expect(out).toMatch(/REAP\s/);
    expect(fs.existsSync(wt)).toBe(false);
    expect(fs.existsSync(base)).toBe(true);
    expect(status).toBe(0);
  }, 60_000);

  it('skips a worktree that the Session registry lists through a junction alias', () => {
    const { wt, out, status } = mergedWorktree((dir) => write(path.join(dir, VOICE_EXE), 'bin'), { registryViaAlias: true });
    expect(out).toMatch(/SKIP\s.*registry Session/);
    expect(fs.existsSync(wt)).toBe(true);
    expect(status).toBe(0);
  }, 60_000);

  it('skips a worktree that holds the binaries plus another ignored file', () => {
    const { wt, out } = mergedWorktree((dir) => {
      write(path.join(dir, VOICE_EXE), 'bin');
      write(path.join(dir, '.env'), 'SECRET=1\n');
    });
    expect(out).toMatch(/SKIP\s.*ignored files present: .*\.env/);
    expect(fs.existsSync(wt)).toBe(true);
  }, 60_000);

  // Git reports an ignored folder once, with a trailing slash, and an ignored file by its own path.
  it.each([
    ['src-tauri/binaries-old/x.exe', 'src-tauri/binaries-old/'],
    ['src-tauri/binaries.bak', 'src-tauri/binaries.bak'],
  ])(
    'skips a worktree whose ignored content is %s, since only the exact binaries folder is allowed',
    (ignored, reported) => {
      const { wt, out } = mergedWorktree((dir) => write(path.join(dir, ignored), 'x'));
      expect(out).toMatch(/SKIP\s/);
      expect(out).toContain(`ignored files present: ${reported}`);
      expect(fs.existsSync(wt)).toBe(true);
    },
    60_000,
  );

  it('never deletes the target of a junction inside the binaries folder', () => {
    const { repo, wt, base, out } = mergedWorktree((dir, scratch) => {
      const outside = path.join(scratch, 'outside-target');
      write(path.join(outside, 'keep.txt'), 'keep\n');
      write(path.join(dir, VOICE_EXE), 'bin');
      fs.symlinkSync(outside, path.join(dir, 'src-tauri', 'binaries', 'outlink'), 'junction');
    });
    expect(out).toMatch(/REAP\s/);
    const listed = run(repo, 'git', ['worktree', 'list', '--porcelain']);
    expect(listed).toContain(repo.replaceAll('\\', '/'));
    expect(listed).not.toContain(wt.replaceAll('\\', '/'));
    expect(fs.readFileSync(path.join(base, 'outside-target', 'keep.txt'), 'utf8')).toBe('keep\n');
  }, 60_000);
});

import * as realFs from 'node:fs';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { currentIdentity, ensureFreshRefractCrates, parseMarker, planClean, workspaceMembers } from './cargo-target-guard.mjs';

const MEMBERS = ['refract-tauri', 'refract-voice'];
const memberId = (name) => `path+file:///repo/src-tauri/${name}#${name}@0.1.0`;
const thirdParty = { name: 'serde', id: 'registry+https://github.com/rust-lang/crates.io-index#serde@1.0.200', version: '1.0.200' };

function metadataJson(names) {
  const packages = names.map((name) => ({ name, id: memberId(name), version: '0.1.0', dependencies: [] }));
  packages.splice(1, 0, thirdParty);
  return JSON.stringify({ packages, workspace_members: names.map(memberId), target_directory: '/shared/target' });
}

describe('parseMarker', () => {
  it('returns worktree and tree for a valid marker and ignores extra fields', () => {
    expect(parseMarker('{"worktree":"c:/a","tree":"abc","note":"x"}')).toEqual({ worktree: 'c:/a', tree: 'abc' });
  });

  it.each([
    ['empty text', ''],
    ['invalid JSON', '{"worktree":'],
    ['a JSON array', '["c:/a","abc"]'],
    ['JSON null', 'null'],
    ['a missing worktree', '{"tree":"abc"}'],
    ['a missing tree', '{"worktree":"c:/a"}'],
    ['a numeric field', '{"worktree":"c:/a","tree":7}'],
    ['an empty-string field', '{"worktree":"","tree":"abc"}'],
  ])('treats %s as corrupt', (_label, text) => {
    expect(parseMarker(text)).toBeNull();
  });
});

describe('currentIdentity', () => {
  const gitFor = (top, tree) => (args) => {
    const command = args.join(' ');
    if (command === 'rev-parse --show-toplevel') return top;
    if (command === 'rev-parse HEAD:src-tauri') return tree;
    throw new Error(`unexpected git ${command}`);
  };

  it('trims the tree id and resolves the worktree to forward slashes', () => {
    const identity = currentIdentity({ repoRoot: '/repo', git: gitFor('/Work/Tree\n', 'abc123\n'), platform: 'linux' });

    expect(identity).toEqual({ worktree: '/Work/Tree', tree: 'abc123' });
  });

  it('keeps the case of the path off win32', () => {
    const identity = currentIdentity({ repoRoot: '/repo', git: gitFor('/Work/Tree', 'abc'), platform: 'linux' });

    expect(identity.worktree).toContain('Work/Tree');
  });

  it('keeps the case of a Windows-style path on linux', () => {
    const identity = currentIdentity({ repoRoot: 'C:\\r', git: gitFor('C:\\X', 'abc'), platform: 'linux' });

    expect(identity.worktree).toContain('C:\\X');
  });

  it('gives one identity to the same folder spelled two ways on win32', () => {
    const a = currentIdentity({ repoRoot: 'C:\\r', git: gitFor('C:\\Repo\\Wt', 'abc'), platform: 'win32' });
    const b = currentIdentity({ repoRoot: 'C:\\r', git: gitFor('c:/repo/wt', 'abc'), platform: 'win32' });

    expect(a).toEqual({ worktree: 'c:/repo/wt', tree: 'abc' });
    expect(b).toEqual(a);
  });

  it('throws naming the failing command when git throws', () => {
    const git = (args) => {
      if (args.includes('HEAD:src-tauri')) throw new Error('fatal: invalid object name');
      return '/work/a';
    };

    expect(() => currentIdentity({ repoRoot: '/repo', git, platform: 'linux' })).toThrow(/HEAD:src-tauri/);
  });

  it.each([
    ['toplevel', gitFor('', 'abc'), /show-toplevel/],
    ['tree', gitFor('/work/a', '  \n'), /HEAD:src-tauri/],
  ])('throws naming the command when git prints nothing for the %s', (_label, git, message) => {
    expect(() => currentIdentity({ repoRoot: '/repo', git, platform: 'linux' })).toThrow(message);
  });
});

describe('workspaceMembers', () => {
  it('returns only the workspace members, skipping a dependency listed in packages', () => {
    expect(workspaceMembers(metadataJson(MEMBERS))).toEqual(MEMBERS);
  });

  it('returns an empty list when the workspace has no members', () => {
    expect(workspaceMembers(JSON.stringify({ packages: [thirdParty], workspace_members: [] }))).toEqual([]);
  });

  it('throws when the text is not JSON', () => {
    expect(() => workspaceMembers('error: could not find Cargo.toml')).toThrow();
  });
});

describe('planClean', () => {
  const current = { worktree: 'c:/a', tree: 't1' };

  it('does nothing when the marker matches on both fields', () => {
    expect(planClean({ marker: { ...current }, current, members: MEMBERS })).toEqual({ clean: false, crates: [], reason: 'marker matches' });
  });

  it.each([
    ['worktree changed', { worktree: 'c:/b', tree: 't1' }],
    ['tree changed', { worktree: 'c:/a', tree: 't2' }],
    ['worktree and tree changed', { worktree: 'c:/b', tree: 't2' }],
  ])('cleans every member when the %s', (reason, marker) => {
    expect(planClean({ marker, current, members: MEMBERS })).toEqual({ clean: true, crates: MEMBERS, reason });
  });

  it('cleans when the marker is missing or unreadable', () => {
    expect(planClean({ marker: null, current, members: MEMBERS })).toEqual({ clean: true, crates: MEMBERS, reason: 'marker missing or unreadable' });
  });
});

describe('ensureFreshRefractCrates', () => {
  const START = 1_800_000_000_000;
  const MIN = 60_000;
  const repoRoot = '/work/a';
  let dir = '';
  let markerPath = '';
  let lockPath = '';

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'cargo-guard-'));
    markerPath = path.join(dir, '.refract-build-owner.json');
    lockPath = path.join(dir, '.refract-build-owner.lock');
  });
  afterEach(() => {
    // Only ever remove the mkdtemp dir created above; an empty path must never reach rmSync.
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    dir = '';
  });

  // Builds the injected world: fake git/cargo `run`, a fake clock and `sleep`, a spying real `fs` on the temp dir.
  function setup({ toplevel = repoRoot, tree = 't1', members = MEMBERS, failOn, gitFails = false, metadataFails = false, renameFails = false, unlinkError, targetDir = dir, onSleep, onClean } = {}) {
    const clock = { t: START };
    const events = [];
    const logs = [];
    const sleeps = [];
    const cargo = [];
    const run = (command, args, options = {}) => {
      const text = args.join(' ');
      if (command === 'git') {
        events.push(`git ${text}`);
        if (gitFails) return { status: 128, stdout: '', stderr: 'fatal: not a git repository' };
        if (text === 'rev-parse --show-toplevel') return { status: 0, stdout: `${toplevel}\n`, stderr: '' };
        if (text === 'rev-parse HEAD:src-tauri') return { status: 0, stdout: `${tree}\n`, stderr: '' };
        throw new Error(`unexpected git ${text}`);
      }
      cargo.push({ command, args, options });
      if (args[0] === 'metadata') {
        events.push('metadata');
        if (metadataFails) return { status: 1, stdout: '', stderr: 'error: no manifest' };
        return { status: 0, stdout: metadataJson(members), stderr: '' };
      }
      if (args[0] === 'clean') {
        const crate = args[args.indexOf('-p') + 1];
        const label = `clean:${crate}${args.includes('--release') ? ':release' : ''}`;
        events.push(label);
        onClean?.(label);
        if (label === failOn) return { status: 101, stdout: '', stderr: 'error: could not remove' };
        return { status: 0, stdout: '', stderr: '' };
      }
      throw new Error(`unexpected cargo ${text}`);
    };
    const touched = [];
    const spyFs = {
      ...realFs,
      writeFileSync: (p, ...rest) => {
        touched.push(String(p));
        events.push(`write:${path.basename(String(p))}`);
        return realFs.writeFileSync(p, ...rest);
      },
      openSync: (p, ...rest) => {
        touched.push(String(p));
        return realFs.openSync(p, ...rest);
      },
      renameSync: (from, to) => {
        events.push(`rename:${path.basename(String(from))}->${path.basename(String(to))}`);
        if (renameFails) throw new Error('EXDEV: rename failed');
        return realFs.renameSync(from, to);
      },
      unlinkSync: (p) => {
        if (unlinkError && String(p) === lockPath) throw new Error(unlinkError);
        return realFs.unlinkSync(p);
      },
    };
    const sleep = (ms) => {
      sleeps.push(ms);
      if (sleeps.length > 5000) throw new Error('sleep loop did not terminate');
      clock.t += ms;
      onSleep?.(clock);
    };
    const call = () => ensureFreshRefractCrates({ repoRoot, targetDir, run, log: (line) => logs.push(line), now: () => clock.t, fs: spyFs, sleep });
    const identity = () =>
      currentIdentity({ repoRoot, git: (args) => run('git', args).stdout.trim() });
    return { call, clock, events, logs, sleeps, cargo, touched, identity };
  }

  const writeMarker = (value) => writeFileSync(markerPath, typeof value === 'string' ? value : JSON.stringify(value));
  const cleans = (events) => events.filter((e) => e.startsWith('clean:'));
  const expectedCleans = MEMBERS.flatMap((m) => [`clean:${m}`, `clean:${m}:release`]);
  const readMarker = () => JSON.parse(readFileSync(markerPath, 'utf8'));

  describe('when the marker names another worktree or tree', () => {
    it.each([
      ['another worktree', (id) => ({ worktree: 'c:/elsewhere', tree: id.tree })],
      ['another tree', (id) => ({ worktree: id.worktree, tree: 'old-tree' })],
    ])('cleans dev then release for each member in order for %s, then writes the marker last', (_label, makeMarker) => {
      const w = setup();
      writeMarker(makeMarker(w.identity()));
      w.events.length = 0;

      const result = w.call();

      expect(result).toEqual({ cleaned: true, crates: MEMBERS });
      expect(w.events.filter((e) => e === 'metadata')).toHaveLength(1);
      expect(cleans(w.events)).toEqual(expectedCleans);
      expect(w.events.indexOf('metadata')).toBeLessThan(w.events.indexOf(expectedCleans[0]));
      expect(readMarker()).toEqual(w.identity());
      const lastClean = w.events.lastIndexOf(expectedCleans.at(-1));
      expect(w.events.slice(lastClean + 1).filter((e) => e.startsWith('rename:') || e.startsWith('write:.refract-build-owner.json'))).toEqual([
        expect.stringMatching(/^write:\.refract-build-owner\.json\..+/),
        expect.stringMatching(/^rename:\.refract-build-owner\.json\..+->\.refract-build-owner\.json$/),
      ]);
    });

    it('runs each clean through the shared target dir from the repo root with a literal argument array', () => {
      const w = setup();
      writeMarker({ worktree: 'c:/elsewhere', tree: 't1' });

      w.call();

      const clean = w.cargo.filter((c) => c.args[0] === 'clean');
      expect(clean.map((c) => c.args)).toEqual([
        ['clean', '-p', 'refract-tauri', '--manifest-path', 'src-tauri/Cargo.toml'],
        ['clean', '-p', 'refract-tauri', '--release', '--manifest-path', 'src-tauri/Cargo.toml'],
        ['clean', '-p', 'refract-voice', '--manifest-path', 'src-tauri/Cargo.toml'],
        ['clean', '-p', 'refract-voice', '--release', '--manifest-path', 'src-tauri/Cargo.toml'],
      ]);
      for (const c of clean) {
        expect(c.command).toBe('cargo');
        expect(c.options.cwd).toBe(repoRoot);
        expect(c.options.env.CARGO_TARGET_DIR).toBe(dir);
      }
      expect(w.cargo.find((c) => c.args[0] === 'metadata').args).toEqual([
        'metadata', '--no-deps', '--format-version', '1', '--manifest-path', 'src-tauri/Cargo.toml',
      ]);
    });

    it('logs exactly one line naming the crates and both builds', () => {
      const w = setup();
      writeMarker({ worktree: 'c:/elsewhere', tree: 'old-tree' });

      w.call();

      const id = w.identity();
      expect(w.logs).toEqual([`cargo-target: cleaning refract-tauri, refract-voice (last build c:/elsewhere @ old-tree; this build ${id.worktree} @ ${id.tree})`]);
    });

    it('leaves no lock or temp file behind', () => {
      const w = setup();
      writeMarker({ worktree: 'c:/elsewhere', tree: 't1' });

      w.call();

      expect(readdirSync(dir).sort()).toEqual(['.refract-build-owner.json']);
    });
  });

  describe('when the marker is missing or corrupt', () => {
    it('cleans and logs the missing wording when there is no marker file', () => {
      const w = setup();

      const result = w.call();

      expect(result.cleaned).toBe(true);
      expect(cleans(w.events)).toEqual(expectedCleans);
      expect(w.logs).toEqual([`cargo-target: cleaning refract-tauri, refract-voice (build marker missing; this build ${w.identity().worktree} @ t1)`]);
      expect(readMarker()).toEqual(w.identity());
    });

    it.each([['bad JSON', '{not json'], ['an empty file', ''], ['a missing field', '{"worktree":"x"}']])(
      'cleans and logs the unreadable wording for %s',
      (_label, text) => {
        const w = setup();
        writeMarker(text);

        w.call();

        expect(cleans(w.events)).toEqual(expectedCleans);
        expect(w.logs).toEqual([`cargo-target: cleaning refract-tauri, refract-voice (build marker unreadable; this build ${w.identity().worktree} @ t1)`]);
        expect(readMarker()).toEqual(w.identity());
      },
    );
  });

  describe('when the marker matches', () => {
    it('starts no cargo process, rewrites nothing, logs nothing and keeps the marker bytes', () => {
      const w = setup();
      const text = `${JSON.stringify(w.identity())}\n`;
      writeMarker(text);
      w.events.length = 0;

      const result = w.call();

      expect(result).toEqual({ cleaned: false, crates: [] });
      expect(w.cargo).toEqual([]);
      expect(w.logs).toEqual([]);
      expect(w.events.filter((e) => e.startsWith('rename:') || e.startsWith('write:.refract-build-owner.json'))).toEqual([]);
      expect(readFileSync(markerPath, 'utf8')).toBe(text);
      expect(existsSync(lockPath)).toBe(false);
    });

    it('stays silent on a second consecutive call after a cleaning first call', () => {
      const w = setup();

      const first = w.call();
      const cargoAfterFirst = w.cargo.length;
      const second = w.call();

      expect(first.cleaned).toBe(true);
      expect(second).toEqual({ cleaned: false, crates: [] });
      expect(w.cargo).toHaveLength(cargoAfterFirst);
      expect(w.logs).toHaveLength(1);
    });
  });

  describe('lock', () => {
    const writeLock = (acquiredAt, worktree = 'c:/other-lane') => writeFileSync(lockPath, JSON.stringify({ pid: 4242, worktree, acquiredAt }));

    it('waits for a held lock and proceeds once it is released, cleaning once', () => {
      const w = setup({
        onSleep: (clock) => {
          if (clock.t >= START + 3000) realFs.rmSync(lockPath, { force: true });
        },
      });
      writeLock(START);

      const result = w.call();

      expect(result.cleaned).toBe(true);
      expect(w.sleeps.length).toBeGreaterThanOrEqual(1);
      expect(w.sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(3000);
      expect(w.sleeps.reduce((a, b) => a + b, 0)).toBeLessThan(10 * MIN);
      expect(cleans(w.events)).toEqual(expectedCleans);
      expect(existsSync(lockPath)).toBe(false);
    });

    it('replaces a lock older than 15 minutes, names the old holder in one extra log line, and releases it', () => {
      const w = setup();
      writeLock(START - 16 * MIN, 'c:/crashed-lane');

      const result = w.call();

      expect(result.cleaned).toBe(true);
      expect(w.sleeps).toEqual([]);
      expect(w.logs).toHaveLength(2);
      expect(w.logs.filter((line) => line.includes('c:/crashed-lane'))).toHaveLength(1);
      expect(w.logs.filter((line) => line.startsWith('cargo-target: cleaning'))).toHaveLength(1);
      expect(existsSync(lockPath)).toBe(false);
    });

    it('does not treat a 14-minute-old lock as abandoned', () => {
      const w = setup({
        onSleep: () => realFs.rmSync(lockPath, { force: true }),
      });
      writeLock(START - 14 * MIN);

      w.call();

      expect(w.sleeps.length).toBeGreaterThanOrEqual(1);
      expect(w.logs.some((line) => line.includes('c:/other-lane'))).toBe(false);
    });

    it('falls back to the file modification time when the lock content is unreadable', () => {
      const w = setup();
      writeFileSync(lockPath, 'garbage');
      utimesSync(lockPath, (START - 16 * MIN) / 1000, (START - 16 * MIN) / 1000);

      const result = w.call();

      expect(result.cleaned).toBe(true);
      expect(w.sleeps).toEqual([]);
      expect(existsSync(lockPath)).toBe(false);
    });

    it('falls back to the file modification time when acquiredAt is in the future', () => {
      const w = setup();
      writeLock(1e300);
      utimesSync(lockPath, (START - 16 * MIN) / 1000, (START - 16 * MIN) / 1000);

      const result = w.call();

      expect(result.cleaned).toBe(true);
      expect(w.sleeps).toEqual([]);
      expect(existsSync(lockPath)).toBe(false);
    });

    it('leaves a lock that carries another holder token in place on release', () => {
      const other = JSON.stringify({ pid: 1, worktree: 'c:/other-lane', acquiredAt: START, token: 'someone-else' });
      const w = setup({ onClean: () => writeFileSync(lockPath, other) });

      w.call();

      expect(readFileSync(lockPath, 'utf8')).toBe(other);
    });

    it('logs a failed release and still propagates the original clean error', () => {
      const w = setup({ failOn: 'clean:refract-voice', unlinkError: 'EPERM: busy' });

      expect(() => w.call()).toThrow(/101/);

      expect(w.logs).toContain(`cargo-target: could not release lock ${lockPath}: EPERM: busy`);
    });

    it('fails after 10 minutes of waiting on a fresh lock, naming the lock path and age, without running cargo', () => {
      const w = setup();
      writeLock(START);

      expect(() => w.call()).toThrow(new RegExp(lockPath.replaceAll('\\', '\\\\').replace(/[.*+?^${}()|[\]]/g, '\\$&')));

      const waited = w.clock.t - START;
      expect(waited).toBeGreaterThanOrEqual(10 * MIN);
      expect(waited).toBeLessThan(11 * MIN);
      expect(w.cargo).toEqual([]);
      expect(existsSync(lockPath)).toBe(true);
    });

    it('holds the lock while cargo clean runs and removes it after success', () => {
      const heldDuring = [];
      const w = setup({ onClean: () => heldDuring.push(existsSync(lockPath)) });

      w.call();

      expect(heldDuring).toEqual([true, true, true, true]);
      expect(existsSync(lockPath)).toBe(false);
    });
  });

  describe('failures', () => {
    it('throws before taking the lock when git fails, and runs no cargo', () => {
      const w = setup({ gitFails: true });

      expect(() => w.call()).toThrow(/git/);

      expect(w.cargo).toEqual([]);
      expect(w.touched.filter((p) => p.includes('.lock'))).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    });

    it.each(['clean:refract-voice', 'clean:refract-voice:release', 'clean:refract-tauri:release'])(
      'throws naming the crate and exit status when %s fails, leaves the existing marker bytes alone and releases the lock',
      (failOn) => {
        const w = setup({ failOn });
        const original = '{"worktree":"c:/elsewhere","tree":"old"}';
        writeMarker(original);

        expect(() => w.call()).toThrow(new RegExp(`${failOn.split(':')[1]}[\\s\\S]*101|101[\\s\\S]*${failOn.split(':')[1]}`));

        expect(readFileSync(markerPath, 'utf8')).toBe(original);
        expect(existsSync(lockPath)).toBe(false);
        expect(readdirSync(dir)).toEqual(['.refract-build-owner.json']);
      },
    );

    it('writes no marker when a clean fails and there was none before', () => {
      const w = setup({ failOn: 'clean:refract-voice' });

      expect(() => w.call()).toThrow();

      expect(readdirSync(dir)).toEqual([]);
    });

    it('keeps --release in the failure message only for a release clean', () => {
      const dev = setup({ failOn: 'clean:refract-voice' });
      expect(() => dev.call()).toThrow(/`cargo clean -p refract-voice` failed/);

      const release = setup({ failOn: 'clean:refract-voice:release' });
      expect(() => release.call()).toThrow(/`cargo clean -p refract-voice --release` failed/);
    });

    it('throws and writes no marker when cargo metadata fails', () => {
      const w = setup({ metadataFails: true });

      expect(() => w.call()).toThrow(/cargo metadata/);

      expect(readdirSync(dir)).toEqual([]);
    });

    it('creates a target dir that does not exist yet and writes the marker', () => {
      const targetDir = path.join(dir, 'new');
      const w = setup({ targetDir });

      const result = w.call();

      expect(result.cleaned).toBe(true);
      expect(readdirSync(targetDir)).toEqual(['.refract-build-owner.json']);
    });

    it('leaves no temp file when the marker rename fails', () => {
      const w = setup({ renameFails: true });

      expect(() => w.call()).toThrow(/rename failed/);

      expect(readdirSync(dir)).toEqual([]);
    });

    it('cleans again on the next call after a failed clean', () => {
      const failing = setup({ failOn: 'clean:refract-voice' });
      expect(() => failing.call()).toThrow();

      const next = setup();
      const result = next.call();

      expect(result.cleaned).toBe(true);
      expect(cleans(next.events)).toEqual(expectedCleans);
    });

    it('throws and writes no marker when the workspace has no members', () => {
      const w = setup({ members: [] });

      expect(() => w.call()).toThrow();

      expect(existsSync(markerPath)).toBe(false);
      expect(cleans(w.events)).toEqual([]);
      expect(existsSync(lockPath)).toBe(false);
    });
  });
});

// Puts the speech sidecar and its native libraries where `tauri.conf.json` expects them (ADR 0022, #2500).
// Writes `src-tauri/binaries/{refract-voice-x86_64-pc-windows-msvc.exe, sherpa-onnx-c-api.dll, onnxruntime.dll}`,
// all gitignored. `tauri-build` refuses to compile `src-tauri` while any of them is missing, so run
// `pnpm voice:build` once per checkout and again after the sidecar's own source changes.
// `--debug` builds the sidecar in the dev profile, which `ci:local` shares with its test and lint steps.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureFreshRefractCrates } from './cargo-target-guard.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BINARIES_DIR = path.join(REPO_ROOT, 'src-tauri', 'binaries');
const SIDECAR_FILE = 'refract-voice-x86_64-pc-windows-msvc.exe';

// The shared (DLL) MD release without the text-to-speech lib set; the version is pinned in the URL, never `latest`.
const ARCHIVE_ROOT = 'sherpa-onnx-v2.0.3-win-x64-shared-MD-Release';
export const ARCHIVE = {
  url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/${ARCHIVE_ROOT}.tar.bz2`,
  bytes: 27162680,
  sha256: 'dd1eea0b1f88733aefebd8397412b7f17d00fa1d44140f4c69d11f060c0156d5',
};

// Only these two are used. `onnxruntime.dll` must ship beside the executable: Windows' own System32 copy is older
// and aborts sherpa-onnx, and `engine.rs` loads the library so that its imports are looked up beside it first.
export const DLLS = [
  {
    name: 'sherpa-onnx-c-api.dll',
    member: `${ARCHIVE_ROOT}/lib/sherpa-onnx-c-api.dll`,
    bytes: 5105152,
    sha256: 'b8671426ee248d5f4ee37b26df457a14453bb32b03d463059c01294b372233da',
  },
  {
    name: 'onnxruntime.dll',
    member: `${ARCHIVE_ROOT}/lib/onnxruntime.dll`,
    bytes: 17136128,
    sha256: '422d776ab0e3218260f7f628fcb84606aaa5c21116f720c8619a6da5e0b2e0f9',
  },
];

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Throws, and deletes the file, unless it has exactly the pinned size and hash: a corrupt or swapped download is never kept.
export function verifySha256(file, { bytes, sha256 }) {
  const data = readFileSync(file);
  const problem =
    data.length !== bytes
      ? `is ${data.length} bytes, expected ${bytes}`
      : sha256Hex(data) !== sha256
        ? `has a different SHA-256 than the pinned ${sha256}`
        : null;
  if (problem === null) return;
  rmSync(file, { force: true });
  throw new Error(`${path.basename(file)} ${problem}; it was deleted.`);
}

async function download(url, file) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`GET ${url} failed: ${response.status} ${response.statusText}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

// Windows' own `tar.exe` (bsdtar) reads bzip2; a `tar` first on PATH from Git for Windows may not.
function tarExe() {
  return process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status ?? result.error?.message}).`);
}

function dllsInPlace() {
  return DLLS.every((dll) => {
    const target = path.join(BINARIES_DIR, dll.name);
    return existsSync(target) && sha256Hex(readFileSync(target)) === dll.sha256;
  });
}

async function fetchDlls() {
  if (dllsInPlace()) {
    console.log('fetch-voice-binaries: sherpa-onnx DLLs already in place.');
    return;
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'refract-voice-'));
  try {
    const archive = path.join(scratch, 'sherpa-onnx.tar.bz2');
    console.log(`fetch-voice-binaries: downloading ${ARCHIVE.url}`);
    await download(ARCHIVE.url, archive);
    verifySha256(archive, ARCHIVE);
    run(tarExe(), ['-xjf', archive, '-C', scratch, ...DLLS.map((dll) => dll.member)]);
    for (const dll of DLLS) {
      const extracted = path.join(scratch, ...dll.member.split('/'));
      verifySha256(extracted, dll);
      copyFileSync(extracted, path.join(BINARIES_DIR, dll.name));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function buildSidecar(debug) {
  // Unset, cargo builds into a worktree-local target that no other worktree shares.
  if (process.env.CARGO_TARGET_DIR) {
    ensureFreshRefractCrates({ repoRoot: REPO_ROOT, targetDir: path.resolve(process.env.CARGO_TARGET_DIR) });
  }
  run('cargo', ['build', ...(debug ? [] : ['--release']), '--manifest-path', path.join(REPO_ROOT, 'src-tauri', 'Cargo.toml'), '-p', 'refract-voice'], {
    cwd: REPO_ROOT,
  });
  const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(REPO_ROOT, 'src-tauri', 'target');
  const built = path.join(targetDir, debug ? 'debug' : 'release', 'refract-voice.exe');
  if (!existsSync(built)) throw new Error(`cargo reported success but ${built} does not exist.`);
  copyFileSync(built, path.join(BINARIES_DIR, SIDECAR_FILE));
}

async function main() {
  if (process.platform !== 'win32') throw new Error('The speech sidecar is built for Windows only.');
  mkdirSync(BINARIES_DIR, { recursive: true });
  await fetchDlls();
  buildSidecar(process.argv.includes('--debug'));
  console.log(`fetch-voice-binaries: ready in ${BINARIES_DIR}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`fetch-voice-binaries: ${error.message}`);
    process.exit(1);
  });
}

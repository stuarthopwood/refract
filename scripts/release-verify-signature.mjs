#!/usr/bin/env node
// Release gate (spec 146 FR-008): the signed installer must carry exactly the committed CI certificate, and
// `signature.rs` must already pin it, or every client would reject the update. Exits 0 only then; otherwise
// prints one reason line and exits 1.
//   node scripts/release-verify-signature.mjs --installer <setup.exe> --cer <.cer> --pins <signature.rs> [--import-root]

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PIN_LIST_RE = /pub\s+const\s+SIGNING_CERT_SHA256_PINS\s*:\s*&\[\s*&str\s*\]\s*=\s*&\[([^\]]*)\]\s*;/;
const PIN_ENTRY_RE = /^"([0-9a-fA-F]{64})"$/;

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// The pin list is the updater's trust anchor, so anything unexpected throws instead of yielding a partial list.
export function parsePins(signatureRsText) {
  const match = PIN_LIST_RE.exec(signatureRsText);
  if (!match) throw new Error('signature.rs has no SIGNING_CERT_SHA256_PINS list');
  const body = match[1].replace(/\/\/[^\n]*/g, '');
  const entries = body.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('SIGNING_CERT_SHA256_PINS in signature.rs is empty');
  return entries.map((entry) => {
    const pin = PIN_ENTRY_RE.exec(entry);
    if (!pin) throw new Error(`SIGNING_CERT_SHA256_PINS in signature.rs has a malformed entry: ${entry.slice(0, 80)}`);
    return pin[1].toLowerCase();
  });
}

// `signature` is what `readAuthenticode` returns: { status, statusMessage, signerSha256, hasTimestamp }.
// The pin check comes first so a certificate the updater would reject never reaches the slower signature check.
export function decideSignature({ cerSha256, pins, signature }) {
  if (!pins.includes(cerSha256)) {
    return {
      ok: false,
      reason: `the CI certificate (SHA-256 ${cerSha256}) is not in SIGNING_CERT_SHA256_PINS, so the updater would reject this release`,
    };
  }
  if (signature.status !== 'Valid') {
    return { ok: false, reason: `Authenticode status is "${signature.status}", expected "Valid": ${signature.statusMessage}` };
  }
  if (signature.signerSha256 !== cerSha256) {
    return {
      ok: false,
      reason: `the installer's signer certificate (SHA-256 ${signature.signerSha256 || 'none'}) is not the CI certificate (${cerSha256})`,
    };
  }
  if (!signature.hasTimestamp) {
    return { ok: false, reason: 'the signature has no trusted timestamp, so it would expire with the certificate' };
  }
  return { ok: true, reason: `Valid, signer is the pinned certificate ${cerSha256}, timestamped` };
}

const USAGE = 'usage: release-verify-signature.mjs --installer <setup.exe> --cer <.cer> --pins <signature.rs> [--import-root]';

export function parseArgs(argv) {
  const args = { installer: null, cer: null, pins: null, importRoot: false };
  const valueFlags = { '--installer': 'installer', '--cer': 'cer', '--pins': 'pins' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--import-root') args.importRoot = true;
    else if (arg in valueFlags) {
      const value = argv[(i += 1)];
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value. ${USAGE}`);
      args[valueFlags[arg]] = value;
    } else throw new Error(`unknown argument ${arg}. ${USAGE}`);
  }
  const missing = Object.keys(valueFlags).filter((flag) => !args[valueFlags[flag]]);
  if (missing.length > 0) throw new Error(`missing ${missing.join(', ')}. ${USAGE}`);
  return args;
}

const SYSTEM_ROOT = process.env.SystemRoot || 'C:\\Windows';
const POWERSHELL_EXE = path.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
// A PowerShell 7 `Modules` dir in `PSModulePath` makes powershell.exe 5.1 fail to load
// `Microsoft.PowerShell.Security` (duplicate type data), breaking `Get-AuthenticodeSignature`.
const RESTRICTED_PSMODULEPATH = [
  path.join('C:\\Program Files', 'WindowsPowerShell', 'Modules'),
  path.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules'),
].join(';');

// Paths travel in the environment: `-Command` pastes trailing arguments into the script text, which would
// make a path with a quote or a space part of the code.
const POWERSHELL_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "if ($env:REFRACT_VERIFY_CER) { Import-Certificate -FilePath $env:REFRACT_VERIFY_CER -CertStoreLocation Cert:\\LocalMachine\\Root | Out-Null }",
  '$sig = Get-AuthenticodeSignature -LiteralPath $env:REFRACT_VERIFY_INSTALLER',
  "$signer = ''",
  "if ($sig.SignerCertificate) { $signer = ([System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash($sig.SignerCertificate.RawData)) -replace '-', '').ToLower() }",
  '@{ status = [string]$sig.Status; statusMessage = [string]$sig.StatusMessage; signerSha256 = $signer; hasTimestamp = [bool]$sig.TimeStamperCertificate } | ConvertTo-Json -Compress',
].join('; ');

// `rootCer` is imported into the machine Root store first when given: the CI certificate is self-signed, so a
// fresh runner reports it `UnknownError` until it is trusted.
export function readAuthenticode({ installer, rootCer }) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
  Object.assign(env, { PSModulePath: RESTRICTED_PSMODULEPATH, REFRACT_VERIFY_INSTALLER: installer });
  delete env.REFRACT_VERIFY_CER;
  if (rootCer) env.REFRACT_VERIFY_CER = rootCer;
  const result = spawnSync(POWERSHELL_EXE, ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_SCRIPT], {
    env,
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0) {
    const detail = (result.error?.message ?? result.stderr ?? '').trim().split(/\r?\n/)[0];
    throw new Error(`PowerShell could not ${rootCer ? 'trust the CI certificate and ' : ''}read the signature: ${detail}`);
  }
  return JSON.parse(result.stdout.trim());
}

// `rootCer` (a path, or null) is trusted before the signature is read; `read` is injectable so tests need no PowerShell.
export function verifyBytes({ cerBytes, pinsText, installer, rootCer }, read = readAuthenticode) {
  const cerSha256 = sha256Hex(cerBytes);
  const pins = parsePins(pinsText);
  // A certificate the updater does not pin fails before PowerShell can touch the machine's Root store.
  if (!pins.includes(cerSha256)) return decideSignature({ cerSha256, pins, signature: null });
  return decideSignature({ cerSha256, pins, signature: read({ installer, rootCer }) });
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    const { ok, reason } = verifyBytes({
      cerBytes: readFileSync(args.cer),
      pinsText: readFileSync(args.pins, 'utf8'),
      installer: path.resolve(args.installer),
      rootCer: args.importRoot ? path.resolve(args.cer) : null,
    });
    if (ok) console.log(`release-verify-signature: ${reason}`);
    else console.error(`release-verify-signature: ${reason}`);
    process.exit(ok ? 0 : 1);
  } catch (err) {
    console.error(`release-verify-signature: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();

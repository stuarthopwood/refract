import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decideSignature, parseArgs, parsePins, readAuthenticode, sha256Hex, verifyBytes } from './release-verify-signature.mjs';

const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'release-verify-signature.mjs');

const OLD_PIN = '3eb35b51305f032a9678eb5628912f951ec3ed7ccdb59d61503263f069ed8e83';
const CI_BYTES = Buffer.from('ci certificate der');
const CI_PIN = sha256Hex(CI_BYTES);

const rs = (list) => `pub const SIGNATURE_REJECTED_MESSAGE: &str = "x";\n${list}\nfn other() {}\n`;
const SINGLE = rs(`pub const SIGNING_CERT_SHA256_PINS: &[&str] =\n    &["${OLD_PIN}"];`);
const MULTI = rs(
  `/// Accepted pins.\npub const SIGNING_CERT_SHA256_PINS: &[&str] = &[\n    "${OLD_PIN}", // old cert\n    "${CI_PIN.toUpperCase()}",\n];`,
);

const valid = { status: 'Valid', statusMessage: 'Signature verified.', signerSha256: CI_PIN, hasTimestamp: true };

describe('sha256Hex', () => {
  it('hashes the bytes, not their text form', () => {
    expect(sha256Hex(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('parsePins', () => {
  it('reads a single pin that follows the type on a new line', () => {
    expect(parsePins(SINGLE)).toEqual([OLD_PIN]);
  });

  it('reads a multi-line list, ignoring comments and lower-casing every pin', () => {
    expect(parsePins(MULTI)).toEqual([OLD_PIN, CI_PIN]);
  });

  it('rejects a file without the list', () => {
    expect(() => parsePins(rs('pub const OTHER: &[&str] = &["abc"];'))).toThrow(/no SIGNING_CERT_SHA256_PINS/);
  });

  it('rejects an empty list, so a gutted pin list cannot pass', () => {
    expect(() => parsePins(rs('pub const SIGNING_CERT_SHA256_PINS: &[&str] = &[];'))).toThrow(/empty/);
    expect(() => parsePins(rs('pub const SIGNING_CERT_SHA256_PINS: &[&str] = &[ // none\n];'))).toThrow(/empty/);
  });

  it('reads a CRLF file the same as an LF one', () => {
    expect(parsePins(MULTI.replace(/\n/g, '\r\n'))).toEqual([OLD_PIN, CI_PIN]);
  });

  it('does not return a commented-out pin line', () => {
    const pins = rs(`pub const SIGNING_CERT_SHA256_PINS: &[&str] = &[\n    "${OLD_PIN}",\n    // "${CI_PIN}",\n];`);
    expect(parsePins(pins)).toEqual([OLD_PIN]);
  });

  it('parses a list whose comments hold a `]`, a block comment or a quoted pin', () => {
    const pins = rs(
      `pub const SIGNING_CERT_SHA256_PINS: &[&str] = &[ // legacy ] list\n    /* retired ] "${CI_PIN}" */ "${OLD_PIN}", /* nested /* ] */ still comment */\n];`,
    );
    expect(parsePins(pins)).toEqual([OLD_PIN]);
  });

  it('ignores a commented-out earlier declaration and reads the live one', () => {
    const stale = `// pub const SIGNING_CERT_SHA256_PINS: &[&str] = &["${CI_PIN}"];\n/*\npub const SIGNING_CERT_SHA256_PINS: &[&str] = &["${CI_PIN}"];\n*/\n`;
    expect(parsePins(`${stale}${SINGLE}`)).toEqual([OLD_PIN]);
    expect(() => parsePins(stale)).toThrow(/no SIGNING_CERT_SHA256_PINS/);
  });

  it('rejects a malformed entry instead of dropping it', () => {
    const short = rs(`pub const SIGNING_CERT_SHA256_PINS: &[&str] = &["${OLD_PIN}", "abc123"];`);
    const unquoted = rs(`pub const SIGNING_CERT_SHA256_PINS: &[&str] = &[${OLD_PIN}];`);
    expect(() => parsePins(short)).toThrow(/malformed entry: "abc123"/);
    expect(() => parsePins(unquoted)).toThrow(/malformed entry/);
  });
});

describe('decideSignature', () => {
  const pins = [OLD_PIN, CI_PIN];

  it('accepts a valid, timestamped signature by the pinned CI certificate', () => {
    expect(decideSignature({ cerSha256: CI_PIN, pins, signature: valid })).toMatchObject({ ok: true });
  });

  it('rejects a CI certificate the updater does not pin, before looking at the signature', () => {
    const verdict = decideSignature({ cerSha256: CI_PIN, pins: [OLD_PIN], signature: null });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('not in SIGNING_CERT_SHA256_PINS');
  });

  it('rejects a signature that is not Valid, including an untrusted root', () => {
    const untrusted = { ...valid, status: 'UnknownError', statusMessage: 'A certificate chain processed, but terminated in a root certificate which is not trusted' };
    const verdict = decideSignature({ cerSha256: CI_PIN, pins, signature: untrusted });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('"UnknownError"');
  });

  it('rejects a Valid signature by a different certificate, even a pinned one', () => {
    const verdict = decideSignature({ cerSha256: CI_PIN, pins, signature: { ...valid, signerSha256: OLD_PIN } });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain(OLD_PIN);
  });

  it('rejects an unsigned installer', () => {
    const unsigned = { status: 'NotSigned', statusMessage: 'not digitally signed', signerSha256: '', hasTimestamp: false };
    expect(decideSignature({ cerSha256: CI_PIN, pins, signature: unsigned }).ok).toBe(false);
  });

  it('rejects a Valid status that carries no signer', () => {
    const noSigner = { status: 'Valid', statusMessage: '', signerSha256: '', hasTimestamp: true };
    const verdict = decideSignature({ cerSha256: CI_PIN, pins, signature: noSigner });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('none');
  });

  it('rejects a signature without a timestamp', () => {
    const verdict = decideSignature({ cerSha256: CI_PIN, pins, signature: { ...valid, hasTimestamp: false } });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('timestamp');
  });
});

describe('verifyBytes', () => {
  it('never reads the signature, or trusts the certificate, when the pin is missing', () => {
    const read = () => {
      throw new Error('PowerShell must not run');
    };
    const verdict = verifyBytes({ cerBytes: CI_BYTES, pinsText: SINGLE, installer: 'a.exe', rootCer: 'ci.cer' }, read);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('not in SIGNING_CERT_SHA256_PINS');
  });

  it('hands the installer and the root certificate to the reader and returns its verdict', () => {
    const calls = [];
    const read = (request) => {
      calls.push(request);
      return valid;
    };
    const verdict = verifyBytes({ cerBytes: CI_BYTES, pinsText: MULTI, installer: 'a.exe', rootCer: 'ci.cer' }, read);
    expect(verdict.ok).toBe(true);
    expect(calls).toEqual([{ installer: 'a.exe', rootCer: 'ci.cer' }]);
  });

  it('fails on a pin list it cannot parse', () => {
    expect(() => verifyBytes({ cerBytes: CI_BYTES, pinsText: 'fn main() {}', installer: 'a.exe', rootCer: null }, () => valid)).toThrow(
      /no SIGNING_CERT_SHA256_PINS/,
    );
  });
});

describe('parseArgs', () => {
  it('reads the three paths and the optional root import', () => {
    expect(parseArgs(['--installer', 'a.exe', '--cer', 'c.cer', '--pins', 's.rs', '--import-root'])).toEqual({
      installer: 'a.exe',
      cer: 'c.cer',
      pins: 's.rs',
      importRoot: true,
    });
    expect(parseArgs(['--installer', 'a b.exe', '--cer', 'c.cer', '--pins', 's.rs']).importRoot).toBe(false);
  });

  it('rejects a missing path, a flag without a value and an unknown flag', () => {
    expect(() => parseArgs(['--installer', 'a.exe', '--cer', 'c.cer'])).toThrow(/missing --pins/);
    expect(() => parseArgs(['--installer', '--cer', 'c.cer', '--pins', 's.rs'])).toThrow(/--installer needs a value/);
    expect(() => parseArgs(['--installer', 'a.exe', '--cer', 'c.cer', '--pins', 's.rs', '--force'])).toThrow(/unknown argument --force/);
  });

  it('rejects a repeated flag instead of letting the last one win', () => {
    const base = ['--installer', 'a.exe', '--cer', 'c.cer', '--pins', 's.rs'];
    expect(() => parseArgs([...base, '--pins', 'other.rs'])).toThrow(/--pins given twice/);
    expect(() => parseArgs([...base, '--import-root', '--import-root'])).toThrow(/--import-root given twice/);
  });

  it('rejects an empty value', () => {
    expect(() => parseArgs(['--installer', 'a.exe', '--cer', 'c.cer', '--pins', ''])).toThrow(/--pins needs a value/);
  });
});

describe('command line', () => {
  let dir;
  let cer;
  let pins;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'release-verify-signature-'));
    cer = path.join(dir, 'ci.cer');
    pins = path.join(dir, 'signature.rs');
    writeFileSync(cer, CI_BYTES);
    writeFileSync(pins, SINGLE);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // Each case cold-starts a node child; under load that can exceed vitest's 5 s default.
  const run = (extra, runnerEnvironment) => {
    const { RUNNER_ENVIRONMENT: _drop, ...env } = process.env;
    if (runnerEnvironment) env.RUNNER_ENVIRONMENT = runnerEnvironment;
    return spawnSync(process.execPath, [HELPER, '--installer', 'a.exe', '--cer', cer, '--pins', pins, ...extra], { env, encoding: 'utf8' });
  };

  it('exits 1 with a prefixed reason for a certificate the updater does not pin', () => {
    const result = run([]);
    expect(result.status).toBe(1);
    expect(result.stderr.split(/\r?\n/)[0]).toMatch(/^release-verify-signature: .*not in SIGNING_CERT_SHA256_PINS/);
  }, 30_000);

  it('refuses --import-root outside a GitHub-hosted runner', () => {
    for (const runner of [undefined, 'self-hosted']) {
      const result = run(['--import-root'], runner);
      expect(result.status).toBe(1);
      expect(result.stderr.split(/\r?\n/)[0]).toMatch(/^release-verify-signature: --import-root .*GitHub-hosted/);
    }
  }, 30_000);

  it('lets --import-root through on a GitHub-hosted runner', () => {
    const result = run(['--import-root'], 'github-hosted');
    expect(result.stderr).toContain('not in SIGNING_CERT_SHA256_PINS');
  }, 30_000);
});

// The signed path is covered by the release dry run; an unsigned file needs no certificate.
describe.runIf(process.platform === 'win32')('readAuthenticode', () => {
  // The blocking spawn's exit is the only completion signal; a cold Windows PowerShell start took 39 s under load
  // (3-11 s idle), so the budget covers that with margin.
  it('reports an unsigned file as NotSigned with no signer and no timestamp', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'release-verify-signature-'));
    try {
      const file = path.join(dir, 'plain.ps1');
      writeFileSync(file, "Write-Output 'unsigned'");
      expect(readAuthenticode({ installer: file, rootCer: null })).toMatchObject({ status: 'NotSigned', signerSha256: '', hasTimestamp: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

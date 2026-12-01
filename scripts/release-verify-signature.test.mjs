import { describe, expect, it } from 'vitest';
import { decideSignature, parseArgs, parsePins, sha256Hex, verifyBytes } from './release-verify-signature.mjs';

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

  it('rejects an unsigned installer, which has no signer', () => {
    const unsigned = { status: 'NotSigned', statusMessage: 'not digitally signed', signerSha256: '', hasTimestamp: false };
    expect(decideSignature({ cerSha256: CI_PIN, pins, signature: unsigned }).ok).toBe(false);
    expect(decideSignature({ cerSha256: CI_PIN, pins, signature: { ...unsigned, status: 'Valid' } }).reason).toContain('none');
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
});

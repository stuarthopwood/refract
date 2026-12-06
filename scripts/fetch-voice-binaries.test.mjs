import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ARCHIVE, DLLS, verifySha256 } from './fetch-voice-binaries.mjs';

const BODY = Buffer.from('a pretend archive, long enough to flip a byte in the middle');
const PINNED = { bytes: BODY.length, sha256: createHash('sha256').update(BODY).digest('hex') };

let dir;
let file;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'verify-sha256-'));
  file = path.join(dir, 'download.bin');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('verifySha256', () => {
  it('keeps_a_file_with_the_pinned_size_and_hash', () => {
    writeFileSync(file, BODY);

    verifySha256(file, PINNED);

    expect(readFileSync(file).equals(BODY)).toBe(true);
  });

  it('deletes_the_file_when_one_byte_differs', () => {
    const flipped = Buffer.from(BODY);
    flipped[20] ^= 0x01;
    writeFileSync(file, flipped);

    expect(() => verifySha256(file, PINNED)).toThrow(/different SHA-256/);

    expect(existsSync(file)).toBe(false);
  });

  it('deletes_the_file_when_the_size_is_wrong_even_if_the_hash_would_match', () => {
    writeFileSync(file, BODY);

    expect(() => verifySha256(file, { ...PINNED, bytes: BODY.length + 1 })).toThrow(/expected/);

    expect(existsSync(file)).toBe(false);
  });
});

describe('the pinned downloads', () => {
  it('are_lowercase_sha256_digests_of_the_pinned_v2_0_3_release', () => {
    expect(ARCHIVE.url).toContain('/releases/download/v2.0.3/');
    for (const { sha256 } of [ARCHIVE, ...DLLS]) {
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('name_only_the_two_libraries_the_sidecar_loads', () => {
    expect(DLLS.map((dll) => dll.name)).toEqual(['sherpa-onnx-c-api.dll', 'onnxruntime.dll']);
  });
});

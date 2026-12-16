import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isEventSentDirectlyFromLaneFile, isRustTestSourcePath, matchModAfterAttr, stripCfgTestModules } from './check-parity-helpers.mjs';

// Expected leading match text per input, or null when no `mod x {` block follows.
const CASES = {
  'mod directly': ['mod tests {', 'mod tests {'],
  'blank lines then mod': ['\n\n  mod tests {\n}', '\n\n  mod tests {'],
  'line comment then mod': ['\n// note\nmod tests {', '\n// note\nmod tests {'],
  'two comments then mod': ['\n// a\n// b\n  mod tests {', '\n// a\n// b\n  mod tests {'],
  'mod with no space before brace': ['mod tests{', 'mod tests{'],
  'declaration without body': ['mod tests;', null],
  'comment only': ['\n// just a comment', null],
  // A comment runs to end of line, so a same-line `mod` is part of the comment.
  'comment, no newline, mod on same line': ['// c mod tests {', null],
  'fn after attribute': ['\nfn helper() {}\nmod later {}', null],
  'empty': ['', null],
};

describe('matchModAfterAttr', () => {
  for (const [name, [text, expected]] of Object.entries(CASES)) {
    it(`${expected === null ? 'rejects' : 'matches'}: ${name}`, () => {
      const match = matchModAfterAttr(text);
      if (expected === null) expect(match).toBeNull();
      else expect(match[0]).toBe(expected);
    });
  }

  it('matches a mod block after comments and blank lines', () => {
    expect(matchModAfterAttr('\n// c\n\nmod tests {')?.[0].endsWith('{')).toBe(true);
  });

  it('rejects a bare declaration', () => {
    expect(matchModAfterAttr('mod tests;')).toBeNull();
  });

  // Repeated `// ` with no newline must not backtrack; a 100 ms bound catches exponential behaviour without flaking.
  it('finishes quickly on backtracking-prone input', () => {
    const input = '// '.repeat(18);
    const start = performance.now();
    expect(matchModAfterAttr(input)).toBeNull();
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe('test-only Rust is not shipped emit code', () => {
  const PAIR = /\(\s*VOICE_LIVE_STATE\s*,\s*payload\b/;

  it('treats sibling test files and tests/ directories as test sources', () => {
    expect(isRustTestSourcePath('C:\\r\\src-tauri\\src\\ipc\\voice_live_gemini.test.rs')).toBe(true);
    expect(isRustTestSourcePath('/r/src-tauri/src/tests/emit.rs')).toBe(true);
    expect(isRustTestSourcePath('/r/src-tauri/src/ipc/voice_live_gemini.rs')).toBe(false);
  });

  it('blanks a cfg(test) module so its (CONST, payload) tuple does not count', () => {
    const source = 'fn real() {}\n#[cfg(test)]\nmod tests {\n    let pair = (VOICE_LIVE_STATE, payload);\n}\n';
    expect(PAIR.test(source)).toBe(true);
    expect(PAIR.test(stripCfgTestModules(source))).toBe(false);
  });

  it('keeps a (CONST, payload) tuple outside the test module', () => {
    const source = 'let pair = (VOICE_LIVE_STATE, payload);\n#[cfg(test)]\nmod tests {}\n';
    expect(PAIR.test(stripCfgTestModules(source))).toBe(true);
  });
});

describe('the lane emit scan the report runs', () => {
  const scratchRoot = path.join(os.tmpdir(), 'scratch', '2504', 'AlexBuilder');
  const made = [];
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function fixture(files) {
    mkdirSync(scratchRoot, { recursive: true });
    const dir = mkdtempSync(path.join(scratchRoot, 'src-'));
    made.push(dir);
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
    return dir;
  }

  const PAIR = 'let pair = (VOICE_LIVE_STATE, payload);\n';

  it('does not count a (CONST, payload) tuple that only a *.test.rs file builds', () => {
    const dir = fixture({ 'lane.test.rs': PAIR, 'lane.rs': 'fn real() {}\n' });
    expect(isEventSentDirectlyFromLaneFile(dir, 'VOICE_LIVE_STATE', 'voice:liveState')).toBe(false);
  });

  it('counts the same tuple in a shipped file', () => {
    const dir = fixture({ 'lane.test.rs': PAIR, 'lane.rs': PAIR });
    expect(isEventSentDirectlyFromLaneFile(dir, 'VOICE_LIVE_STATE', 'voice:liveState')).toBe(true);
  });
});

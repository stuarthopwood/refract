import { describe, expect, it } from 'vitest';
import { ALLOWED, findCalls, scan } from './check-scratch-folder.mjs';

const allowed = [{ file: 'github/cli.rs', count: 1, reason: 'neutral cwd' }];

describe('scan', () => {
  it('passes a file with no temp_dir call', () => {
    expect(scan({ 'a.rs': 'fn main() {}\n' }, [])).toEqual([]);
  });

  it('names the file and line of a seeded scratch folder in the temp folder', () => {
    const source = 'fn make() {\n    let p = std::env::temp_dir().join("refract-x");\n}\n';
    expect(scan({ 'b.rs': source }, [])).toEqual([
      'b.rs:2 calls temp_dir(); route scratch through scratch::ScratchDir or add an allowlist row with a reason',
    ]);
  });

  it('accepts an allowlisted file at its recorded count', () => {
    const files = { 'github/cli.rs': 'fn cwd() -> P { std::env::temp_dir() }\n' };
    expect(scan(files, allowed)).toEqual([]);
  });

  it('fails a stale allowlist row whose count no longer matches', () => {
    const files = { 'github/cli.rs': 'fn a() { temp_dir(); }\nfn b() { temp_dir(); }\n' };
    expect(scan(files, allowed)).toEqual(['github/cli.rs has 2 temp_dir() calls but the allowlist says 1']);
  });

  it('fails an allowlist row for a file that no longer calls temp_dir', () => {
    expect(scan({ 'github/cli.rs': 'fn a() {}\n' }, allowed)).toEqual([
      'github/cli.rs is allowlisted for 1 temp_dir() calls but has none',
    ]);
  });
});

describe('the real allowlist', () => {
  const sweep = 'fn sweep() { sweep_in(&std::env::temp_dir()); }\n';

  it('accepts the legacy temp sweep at its one call', () => {
    expect(scan({ 'scratch/legacy_sweep.rs': sweep, 'scratch.rs': 'fn root() { temp_dir(); }\n' }, ALLOWED.filter((r) => r.file.startsWith('scratch')))).toEqual([]);
  });

  it('fails when the legacy temp sweep grows a second call', () => {
    const files = { 'scratch/legacy_sweep.rs': `${sweep}fn again() { temp_dir(); }\n` };
    expect(scan(files, ALLOWED)).toContain('scratch/legacy_sweep.rs has 2 temp_dir() calls but the allowlist says 1');
  });
});

describe('findCalls', () => {
  it('ignores a call after the test module and a comment or function definition', () => {
    const source = [
      '// uses temp_dir() in prose',
      'fn temp_dir() -> u8 { 1 }',
      '#[cfg(test)]',
      'mod tests { fn t() { std::env::temp_dir(); } }',
    ].join('\n');
    expect(findCalls(source)).toEqual([]);
  });

  it('still sees production code after a test-only item that is not a module', () => {
    const source = [
      '#[cfg(test)]',
      'fn helper() {}',
      'fn make() { std::env::temp_dir(); }',
      '#[cfg(test)]',
      '#[path = "make.test.rs"]',
      'mod tests;',
      'fn after() { std::env::temp_dir(); }',
    ].join('\n');
    expect(findCalls(source)).toEqual([3]);
  });

  it('cuts at a test module whose attribute is combined or whose module is pub(crate)', () => {
    const source = ['fn a() { temp_dir(); }', '#[cfg(all(test, windows))]', 'pub(crate) mod t {', '  fn b() { temp_dir(); }', '}'].join(
      '\n',
    );
    expect(findCalls(source)).toEqual([1]);
  });

  it('sees temp_dir passed as a function value', () => {
    expect(findCalls('let dir = home.map(std::env::temp_dir);\n')).toEqual([1]);
    expect(findCalls('use std::env::temp_dir;\n')).toEqual([1]);
  });

  it('does not match a longer identifier that merely contains the name', () => {
    expect(findCalls('let a = my_temp_dir(); let b = temp_directory;\n')).toEqual([]);
  });
});

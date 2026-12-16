import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSourceFiles, sourceFiles } from './source-files.mjs';

describe('source-files', () => {
  let root;
  const at = (...parts) => path.join(root, ...parts);

  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'source-files-'));
    for (const dir of ['ui', 'assets/bot-1', 'node_modules/pkg']) mkdirSync(at(dir), { recursive: true });
    const files = {
      'a.ts': 'export const a = 1',
      'ui/b.tsx': 'export const b = <div />',
      'ui/b.test.ts': 'test file',
      'ui/c.css': 'not source',
      'assets/bot-1/d.ts': 'asset dir',
      'node_modules/pkg/e.ts': 'dependency'
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(at(name), text);
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('lists sorted non-test .ts and .tsx files and skips assets and node_modules directories', () => {
    expect(sourceFiles(root).map((file) => path.relative(root, file).replaceAll('\\', '/'))).toEqual(['a.ts', 'ui/b.tsx']);
  });

  it('honours extensions, skipDirs and includeTests', () => {
    const rel = (files) => files.map((file) => path.relative(root, file).replaceAll('\\', '/'));
    expect(rel(sourceFiles(root, { extensions: ['.css'] }))).toEqual(['ui/c.css']);
    expect(rel(sourceFiles(root, { skipDirs: ['node_modules'] }))).toEqual(['a.ts', 'assets/bot-1/d.ts', 'ui/b.tsx']);
    expect(rel(sourceFiles(root, { includeTests: true }))).toEqual(['a.ts', 'ui/b.test.ts', 'ui/b.tsx']);
  });

  it('returns the same cached list for the same options and a fresh one for different options', () => {
    expect(sourceFiles(root)).toBe(sourceFiles(root));
    expect(sourceFiles(root, { extensions: ['.css'] })).not.toBe(sourceFiles(root));
  });

  it('reads each file once into [path, text] pairs and caches the pending read', async () => {
    const pending = readSourceFiles(root);
    expect(readSourceFiles(root)).toBe(pending);
    const pairs = await pending;
    expect(pairs.map(([file, text]) => [path.relative(root, file).replaceAll('\\', '/'), text])).toEqual([
      ['a.ts', 'export const a = 1'],
      ['ui/b.tsx', 'export const b = <div />']
    ]);
  });
});

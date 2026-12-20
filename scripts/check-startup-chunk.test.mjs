import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AVATAR_FRAME_KEYS } from '../src/renderer/features/character/types.ts';
import { checkBuild, findMarkers, FRAME_REFERENCE, frameKeysFrom, htmlEntries, MARKERS, referencesFrame, runCheck, startupGraph, staticImports } from './check-startup-chunk.mjs';

const at = (name) => path.resolve('/out/assets', name);

describe('staticImports', () => {
  it('reads minified from-imports and bare imports', () => {
    expect(staticImports('import{a as b}from"./vendor-1.js";import"./side.js";')).toEqual(['./vendor-1.js', './side.js']);
  });

  it('reads spaced, single-quoted and parent-relative imports', () => {
    expect(staticImports("import { a } from '../shared.js'")).toEqual(['../shared.js']);
  });

  it('ignores a dynamic import, which is how the editor chunk is meant to load', () => {
    expect(staticImports('const m=()=>import("./editor-9.js");x(()=>import("./other.js"))')).toEqual([]);
  });

  it('ignores a bare package specifier', () => {
    expect(staticImports('import{a}from"react";')).toEqual([]);
  });
});

describe('htmlEntries', () => {
  it('lists module scripts and modulepreload links in any attribute order', () => {
    const html = `<script type="module" crossorigin src="/assets/index-1.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/vendor-2.js">
      <link href="/assets/index-3.css" rel="stylesheet">
      <script src="/classic.js"></script>`;
    expect(htmlEntries(html)).toEqual(['/assets/index-1.js', '/assets/vendor-2.js']);
  });
});

describe('findMarkers', () => {
  it('reports the editor markers a source carries', () => {
    expect(findMarkers('x.className="\u037c1 cm-editor"')).toEqual(['\u037c', 'cm-editor']);
  });

  it('reports nothing for chat-only code', () => {
    expect(findMarkers('function Markdown(){return "heading"}')).toEqual([]);
  });

  it('keeps a stable marker list for the check to detect', () => {
    expect(MARKERS.length).toBeGreaterThan(3);
  });
});

describe('FRAME_REFERENCE', () => {
  it('matches a built and a source path for every frame the app declares', () => {
    for (const key of AVATAR_FRAME_KEYS) {
      expect(FRAME_REFERENCE.test(`assets/${key}-Ab12_c.png`)).toBe(true);
      expect(FRAME_REFERENCE.test(`assets/bot-1/${key}.png`)).toBe(true);
    }
  });

  it('does not match an unrelated asset', () => {
    expect(FRAME_REFERENCE.test('assets/logo-1.png')).toBe(false);
  });

  it('reads the frame names from the declaring source, so a new frame needs no second edit', () => {
    const source = "export const AVATAR_FRAME_KEYS: readonly AvatarFrameKey[] = ['idle', 'dancing']\nconst other = ['x']";
    expect(frameKeysFrom(source)).toEqual(['idle', 'dancing']);
  });

  it('refuses a source that does not declare the keys, so the pattern cannot silently go empty', () => {
    expect(() => frameKeysFrom('export const NOPE = []')).toThrow(/AVATAR_FRAME_KEYS/);
  });
});

describe('startupGraph', () => {
  const files = new Map([
    [at('index.js'), 'import{a}from"./vendor.js";const load=()=>import("./editor.js");'],
    [at('vendor.js'), 'import"./deep.js";'],
    [at('deep.js'), 'export const d=1;'],
    [at('editor.js'), 'export const cm="cm-editor";']
  ]);
  const read = (file) => files.get(file) ?? null;

  it('follows static edges transitively and stops at the dynamic one', () => {
    const graph = startupGraph([at('index.js')], read);
    expect([...graph].sort()).toEqual([at('deep.js'), at('index.js'), at('vendor.js')].sort());
    expect(graph.has(at('editor.js'))).toBe(false);
  });

  it('includes the editor chunk once a startup file imports it statically', () => {
    files.set(at('vendor.js'), 'import"./deep.js";import"./editor.js";');
    expect(startupGraph([at('index.js')], read).has(at('editor.js'))).toBe(true);
  });

  it('survives an import cycle and a missing file', () => {
    const cyclic = new Map([
      [at('a.js'), 'import"./b.js";import"./gone.js";'],
      [at('b.js'), 'import"./a.js";']
    ]);
    expect(startupGraph([at('a.js')], (file) => cyclic.get(file) ?? null).size).toBe(3);
  });
});

describe('referencesFrame (SC-012)', () => {
  it('reports a built frame URL and a source frame path', () => {
    expect(referencesFrame('const e="/assets/idle-D1Qr9Edi.png";export{e as default}')).toBe(true);
    expect(referencesFrame('new URL("./assets/bot-2/working.png",import.meta.url)')).toBe(true);
  });

  it('ignores code and other assets that are not a character frame', () => {
    expect(referencesFrame('const logo="/assets/logo-Ab12Cd34.png";function idle(){return working}')).toBe(false);
    expect(referencesFrame('const e="/assets/idle-D1Qr9Edi.js"')).toBe(false);
  });

  it('ignores an unrelated inlined PNG, which Vite emits for any asset under its 4 KB limit', () => {
    expect(referencesFrame('img.src="data:image/png;base64,iVBORw0KGgo="')).toBe(false);
  });

  it('flags a planted frame in a startup-graph file and clears it behind a dynamic import', () => {
    const files = new Map([
      [at('index.js'), 'import"./vendor.js";const load=()=>import("./idle-D.js");'],
      [at('vendor.js'), 'const bad="/assets/thinking-Zx9.png";'],
      [at('idle-D.js'), 'const e="/assets/idle-D1Qr9Edi.png";export{e as default};']
    ]);
    const graph = startupGraph([at('index.js')], (file) => files.get(file) ?? null);
    const leaking = [...graph].filter((file) => referencesFrame(files.get(file) ?? ''));
    expect(leaking).toEqual([at('vendor.js')]);
    expect(graph.has(at('idle-D.js'))).toBe(false);
  });
});

describe('a built tree', () => {
  const dirs = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const INDEX_HTML = '<script type="module" src="/assets/index-1.js"></script>';
  const EDITOR_CHUNK = 'export const cm="cm-editor";';

  /** Writes `files` (name -> source) under a scratch `assets/` dir next to an index.html and returns the out dir. */
  function build(files) {
    const outDir = mkdtempSync(path.join(os.tmpdir(), 'startup-chunk-'));
    dirs.push(outDir);
    mkdirSync(path.join(outDir, 'assets'));
    writeFileSync(path.join(outDir, 'index.html'), INDEX_HTML);
    for (const [name, source] of Object.entries(files)) writeFileSync(path.join(outDir, 'assets', name), source);
    return outDir;
  }

  const run = (outDir) => runCheck(outDir);

  const PNG_URI = 'const icon="data:image/png;base64,iVBORw0KGgo=";';

  it('passes when only an unrelated PNG is inlined in the startup graph', () => {
    const outDir = build({
      'index-1.js': `${PNG_URI}const load=()=>import("./editor-2.js");const f=()=>import("./idle-3.js");`,
      'editor-2.js': EDITOR_CHUNK,
      'idle-3.js': 'export default "/assets/idle-D1Qr9Edi.png";'
    });
    const { frameLeaks, frameChunks } = checkBuild(outDir, INDEX_HTML);
    expect(frameLeaks).toEqual([]);
    expect(frameChunks).toHaveLength(1);
    expect(run(outDir).status).toBe(0);
  });

  it('fails on a frame URL in the startup graph', () => {
    const outDir = build({
      'index-1.js': 'const bad="/assets/thinking-Zx9.png";const load=()=>import("./editor-2.js");',
      'editor-2.js': EDITOR_CHUNK,
      'idle-3.js': 'export default "/assets/idle-D1Qr9Edi.png";'
    });
    const result = run(outDir);
    expect(result.status).toBe(1);
    expect(result.lines.join('\n')).toContain('references a character frame');
  });

  it('exits 1 when no lazy chunk references a frame, so a stale FRAME_REFERENCE cannot pass forever', () => {
    const outDir = build({
      'index-1.js': 'const load=()=>import("./editor-2.js");',
      'editor-2.js': EDITOR_CHUNK,
      'other-3.js': PNG_URI
    });
    expect(checkBuild(outDir, INDEX_HTML).frameChunks).toEqual([]);
    const result = run(outDir);
    expect(result.status).toBe(1);
    expect(result.lines.join('\n')).toContain('no chunk references a character frame');
  });

  it('exits 2 when the directory holds no index.html', () => {
    const outDir = build({});
    rmSync(path.join(outDir, 'index.html'));
    expect(run(outDir).status).toBe(2);
  });
});

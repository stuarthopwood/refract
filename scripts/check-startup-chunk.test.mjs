import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findMarkers, htmlEntries, MARKERS, referencesFrame, startupGraph, staticImports } from './check-startup-chunk.mjs';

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
  it('reports a built frame URL, a source frame path and a PNG data URI', () => {
    expect(referencesFrame('const e="/assets/idle-D1Qr9Edi.png";export{e as default}')).toBe(true);
    expect(referencesFrame('new URL("./assets/bot-2/working.png",import.meta.url)')).toBe(true);
    expect(referencesFrame('img.src="data:image/png;base64,iVBORw0KGgo="')).toBe(true);
  });

  it('ignores code and other assets that are not a character frame', () => {
    expect(referencesFrame('const logo="/assets/logo-Ab12Cd34.png";function idle(){return working}')).toBe(false);
    expect(referencesFrame('const e="/assets/idle-D1Qr9Edi.js"')).toBe(false);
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

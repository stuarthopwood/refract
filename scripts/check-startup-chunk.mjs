// Fails when CodeMirror or Lezer code, or a Personal Agent character frame, reaches the startup chunk graph of the built
// renderer (FR-046, SC-008, SC-012): the editor must stay behind the dynamic `import()` in `markdown-editor/loadEditor.ts`
// and each frame behind its own lazy chunk in `character/characterAssets.ts`. Exit 1 on a leak or a stale marker list, 2 if
// no build was found. Run after `vite build`; defaults to out/tauri-web.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Strings that survive minification: CodeMirror's style-mod class prefix and base class names, one CodeMirror property name,
// and token names Lezer's Markdown grammar declares. The chat's remark/micromark stack uses none of them.
export const MARKERS = ['\u037c', 'cm-editor', 'cm-content', 'cm-scroller', 'tabFocusMode', 'ATXHeading1', 'FencedCode'];

// A built frame is `assets/<frame>-<hash>.png` (a source path keeps `assets/<id>/<frame>.png`). There is no data-URI branch:
// every frame is over 90 KB and tauri.vite.config.ts leaves Vite's 4 KB assetsInlineLimit alone, so a frame is never
// inlined, and a PNG data URI is just as likely some unrelated icon.
const FRAME_KEYS_SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/renderer/features/character/types.ts');

/** The frame names in `AVATAR_FRAME_KEYS`, read from the TypeScript source because this script runs in plain Node. */
export function frameKeysFrom(typesSource) {
  const list = /AVATAR_FRAME_KEYS[^=]*=\s*\[([^\]]*)\]/.exec(typesSource)?.[1];
  const keys = [...(list ?? '').matchAll(/'([\w-]+)'/g)].map((match) => match[1]);
  if (keys.length === 0) throw new Error('check-startup-chunk: AVATAR_FRAME_KEYS not found in features/character/types.ts');
  return keys;
}

export const FRAME_REFERENCE = new RegExp(`assets/(?:[\\w-]+/)?(?:${frameKeysFrom(readFileSync(FRAME_KEYS_SOURCE, 'utf8')).join('|')})(?:-[\\w-]+)?\\.png`);

// `from"./x.js"` and a bare `import"./x.js"` are static edges; `import("./x.js")` has a paren, so it is the dynamic edge.
const STATIC_IMPORT = /(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+\.js)["']/g;
const TAG = /<(script|link)\b([^>]*)>/gi;

export function staticImports(source) {
  return [...source.matchAll(STATIC_IMPORT)].map((match) => match[1]);
}

/** The module scripts and modulepreload links of an HTML entry: the files the page loads before any user action. */
export function htmlEntries(html) {
  const entries = [];
  for (const [, tag, attrs] of html.matchAll(TAG)) {
    const src = /\b(?:src|href)="([^"]+)"/.exec(attrs)?.[1];
    if (!src) continue;
    const isModule = tag.toLowerCase() === 'script' ? /\btype="module"/.test(attrs) : /\brel="modulepreload"/.test(attrs);
    if (isModule) entries.push(src);
  }
  return entries;
}

export function findMarkers(source) {
  return MARKERS.filter((marker) => source.includes(marker));
}

export function referencesFrame(source) {
  return FRAME_REFERENCE.test(source);
}

/** Every file reachable from the entries by static imports. `readSource` returns a file's text or null if it is missing. */
export function startupGraph(entryPaths, readSource) {
  const seen = new Set();
  const queue = [...entryPaths];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readSource(file);
    if (source === null) continue;
    for (const spec of staticImports(source)) queue.push(path.resolve(path.dirname(file), spec));
  }
  return seen;
}

function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

function readOrNull(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Pure verdict for a built tree: the startup-graph files carrying editor code or a frame, and the chunks outside it that do. */
export function checkBuild(outDir, html) {
  const entries = htmlEntries(html).map((src) => (src.startsWith('/') ? path.join(outDir, src) : path.resolve(outDir, src)));
  const graph = startupGraph(entries, readOrNull);
  const leaks = [];
  const editorChunks = [];
  const frameLeaks = [];
  const frameChunks = [];
  for (const file of walk(outDir)) {
    if (!file.endsWith('.js')) continue;
    const source = readFileSync(file, 'utf8');
    const found = findMarkers(source);
    if (found.length > 0) (graph.has(file) ? leaks : editorChunks).push({ file, found });
    if (referencesFrame(source)) (graph.has(file) ? frameLeaks : frameChunks).push({ file });
  }
  return { graphSize: graph.size, leaks, editorChunks, frameLeaks, frameChunks };
}

/** The verdict for the build under `outDir`: the process exit code and the lines to print (so tests need no child process). */
export function runCheck(outDir) {
  const indexHtml = [...walk(outDir)].find((file) => path.basename(file) === 'index.html');
  if (!indexHtml) return { status: 2, lines: [`no built index.html under ${outDir} -- did you run the build first?`] };
  const { graphSize, leaks, editorChunks, frameLeaks, frameChunks } = checkBuild(outDir, readFileSync(indexHtml, 'utf8'));
  const rel = (file) => path.relative(outDir, file);
  if (leaks.length > 0 || frameLeaks.length > 0) {
    return {
      status: 1,
      lines: [
        ...leaks.map(({ file, found }) => `${rel(file)} is in the startup chunk graph and carries editor code (${found.join(', ')})`),
        ...frameLeaks.map(({ file }) => `${rel(file)} is in the startup chunk graph and references a character frame`),
        'CodeMirror and Lezer must load through loadEditor.ts only; character frames through characterAssets.ts only.'
      ]
    };
  }
  // Without this, a renamed marker would pass forever: the editor chunk must be found carrying them.
  if (editorChunks.length === 0) {
    return { status: 1, lines: ['no chunk carries any editor marker, so the marker list is stale or the editor was bundled away; update MARKERS.'] };
  }
  // The same guard for the frame pattern: lazy frame chunks must exist outside the startup graph.
  if (frameChunks.length === 0) {
    return { status: 1, lines: ['no chunk references a character frame, so FRAME_REFERENCE is stale or the frames were bundled away; update it.'] };
  }
  return {
    status: 0,
    lines: [`startup graph of ${graphSize} file(s) is free of editor code and character frames; editor markers found only in ${editorChunks.map(({ file }) => rel(file)).join(', ')}; ${frameChunks.length} lazy frame chunk(s)`]
  };
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { status, lines } = runCheck(path.resolve(process.cwd(), process.argv[2] ?? path.join(repoRoot, 'out', 'tauri-web')));
  for (const line of lines) console.log(line);
  if (status !== 0) process.exit(status);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

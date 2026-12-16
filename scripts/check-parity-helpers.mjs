import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

// Kept apart from `check-parity.mjs` so tests can import it without running the report.

// Text after `#[cfg(test)]` that opens a Rust module: optional line comments, then `mod name {`.
// Comment lines consume their own newline so no `\s*` pair overlaps (no quadratic backtracking).
const MOD_AFTER_ATTR = /^\s*(?:\/\/[^\n]*\n\s*)*mod\s+\w+\s*\{/;

export function matchModAfterAttr(text) {
  return MOD_AFTER_ATTR.exec(text);
}

// Blanks (not slices) `#[cfg(test)] mod` spans to keep offsets stable. Only gates a module when `mod \w+ {` follows
// the attribute, so an attribute on `fn`/`use` never blanks a later real module.
export function stripCfgTestModules(content) {
  const attrRe = /#\[cfg\(test\)\]/g;
  let result = content;
  let m;
  while ((m = attrRe.exec(result))) {
    const afterAttr = m.index + m[0].length;
    const modMatch = matchModAfterAttr(result.slice(afterAttr));
    if (!modMatch) {
      attrRe.lastIndex = afterAttr;
      continue;
    }
    const braceStart = afterAttr + modMatch[0].length - 1;
    let depth = 1;
    let i = braceStart + 1;
    while (i < result.length && depth > 0) {
      if (result[i] === '{') depth += 1;
      else if (result[i] === '}') depth -= 1;
      i += 1;
    }
    const span = result.slice(m.index, i);
    result = result.slice(0, m.index) + span.replace(/[^\n]/g, ' ') + result.slice(i);
    attrRe.lastIndex = i;
  }
  return result;
}

// Sibling `*.test.rs` files and `tests/` directories only compile under `cfg(test)`, so they never ship an emit.
export function isRustTestSourcePath(file) {
  const normalised = file.replace(/\\/g, '/');
  return normalised.endsWith('.test.rs') || /(^|\/)tests\//.test(normalised);
}

export function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

// A naive split on the first `//` suffices: no `.register("...")` argument contains `//`.
export function stripLineComments(content) {
  return content
    .split('\n')
    .map((line) => {
      const idx = line.indexOf('//');
      return idx === -1 ? line : line.slice(0, idx);
    })
    .join('\n');
}

// Lanes may call `.send`/`.emit` directly with the constant (optionally path-qualified) or its literal; the free
// `events::emit(&app, NAME, ...)` form takes the constant as its second argument. A lane may also build the
// `(NAME, payload)` pair and hand it to its own emitter closure (`ipc::voice_live_gemini::event_payload`).
export function isEventSentDirectlyFromLaneFile(srcDir, constName, value) {
  const escapedValue = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const methodCallRe = new RegExp(`\\.(?:send|emit)\\(\\s*(?:(?:[\\w:]+::)?${constName}\\b|"${escapedValue}")`);
  const freeEmitRe = new RegExp(`\\bemit\\(\\s*[^,]+,\\s*(?:[\\w:]+::)?${constName}\\b`);
  const payloadPairRe = new RegExp(`\\(\\s*(?:[\\w:]+::)?${constName}\\s*,\\s*(?:json!|payload\\b)`);
  for (const file of walk(srcDir)) {
    if (!file.endsWith('.rs') || path.basename(file) === 'events.rs' || isRustTestSourcePath(file)) continue;
    const content = stripCfgTestModules(stripLineComments(readFileSync(file, 'utf-8')));
    if (methodCallRe.test(content) || freeEmitRe.test(content) || payloadPairRe.test(content)) return true;
  }
  return false;
}

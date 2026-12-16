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

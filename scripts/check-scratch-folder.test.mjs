import assert from "node:assert/strict";
import { test } from "node:test";
import { findCalls, scan } from "./check-scratch-folder.mjs";

const allowed = [{ file: "github/cli.rs", count: 1, reason: "neutral cwd" }];

test("scan passes a file with no temp_dir call", () => {
  assert.deepEqual(scan({ "a.rs": "fn main() {}\n" }, []), []);
});

test("scan names the file and line of a seeded scratch folder in the temp folder", () => {
  const source = 'fn make() {\n    let p = std::env::temp_dir().join("refract-x");\n}\n';
  assert.deepEqual(scan({ "b.rs": source }, []), [
    "b.rs:2 calls temp_dir(); route scratch through scratch::ScratchDir or add an allowlist row with a reason",
  ]);
});

test("findCalls ignores a call after the first cfg(test) and a comment or function definition", () => {
  const source = [
    "// uses temp_dir() in prose",
    "fn temp_dir() -> u8 { 1 }",
    "#[cfg(test)]",
    "mod tests { fn t() { std::env::temp_dir(); } }",
  ].join("\n");
  assert.deepEqual(findCalls(source), []);
});

test("scan accepts an allowlisted file at its recorded count", () => {
  const files = { "github/cli.rs": "fn cwd() -> P { std::env::temp_dir() }\n" };
  assert.deepEqual(scan(files, allowed), []);
});

test("scan fails a stale allowlist row whose count no longer matches", () => {
  const files = { "github/cli.rs": "fn a() { temp_dir(); }\nfn b() { temp_dir(); }\n" };
  assert.deepEqual(scan(files, allowed), ["github/cli.rs has 2 temp_dir() calls but the allowlist says 1"]);
});

test("scan fails an allowlist row for a file that no longer calls temp_dir", () => {
  assert.deepEqual(scan({ "github/cli.rs": "fn a() {}\n" }, allowed), [
    "github/cli.rs is allowlisted for 1 temp_dir() calls but has none",
  ]);
});

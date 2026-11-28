# The Markdown editor is CodeMirror 6, one document, two views

Status: Accepted. Date: 2026-11-28. Decider: Stuart (#878 grill of 2026-10-15), engine choice decided by Skippy in away mode after a spike.

#878 makes a Markdown file tab editable in place and demands that a save changes only what you edited, down to CRLF, LF and mixed line endings. The engine is hard to reverse: every later feature (find, #470 code editing, the toolbar commands) builds on it. A spike compared two engines on five real files (README, CONTEXT, an ADR, and two specs, the largest 518 KB), each as native CRLF, LF and mixed endings.

**Decision:**

- Use CodeMirror 6 with one `EditorState` per Markdown file tab. The Rendered view is a live-preview decoration layer over the source text. The Source view is the same `EditorView` without that layer, in a `Compartment`. Caret, undo history and unsaved edits survive the toggle.
- Lezer (`@lezer/markdown` with GFM) is the only parser in the editor path. Remark and `react-markdown` keep rendering chat, but never decorate, edit or save a file in the editor. Lezer and remark disagreed on 2 of 232 block starts in the largest spec, so mixing them would put two block maps over one document.
- Byte fidelity comes from one `serializeDoc(state)` helper that returns `state.sliceDoc(0)` under an `EditorState.lineSeparator` facet set from the file's majority line ending at load. No other code reads the document for a write. `doc.toString()` is banned on the save path: CodeMirror's default save converted CRLF and mixed files to LF on every CRLF run (5 of 20 runs passed, the five LF ones). With the facet set, 20 of 20 round-tripped byte for byte.
- CodeMirror, `@lezer/markdown` and the extensions load through a dynamic `import()` on the first Markdown tab, so they stay out of the startup chunk. Code-fence languages load on demand.
- The write itself stays in Rust (`fileExplorer.writeFile` with a content-hash conflict check, atomic rename, worktree containment), so the renderer gains no filesystem capability.
- Spec 137 (FR-035 to FR-048) carries the requirements; this ADR carries the engine choice.

**Considered options:**

- Remark with block-position splicing and a contentEditable Rendered view. Rejected: it also passed 20 of 20, but only with a splice-only save path. A DOM editor emits LF text, and that variant failed 7 of 20 (every CRLF file whose edited paragraph spans lines) and 1 more after a line-ending fix, because a block with both endings has no single rule. Re-serialising with `remark-stringify` drifted on 27 of 232 blocks. It would still need CodeMirror for the Source view's line numbers, highlighting and find, so it pays for both engines.
- CodeMirror with the default `doc.toString()` save. Rejected: silent line-ending normalisation of the whole file.
- A separate Source editor and a separate rendered editor with synced text. Rejected: two documents mean two undo histories and a sync path that can drift.

**Consequences:**

- A single mistake, a `doc.toString()` call or a missing facet, silently rewrites every line ending. Mitigation: the single `serializeDoc` helper and a fixture test on CRLF and mixed copies that fails when the helper is bypassed (SC-006).
- The engine costs about 186 KB gzipped. The lazy `import()` keeps it off startup; `@codemirror/lang-markdown` pulls HTML, JavaScript and CSS parsers, which the editor trims by loading code languages lazily.
- Tables, Mermaid and front matter widgets are the largest build cost, and the Rendered view will differ visually from chat's `react-markdown` output (admonitions in `markdownExtras.tsx`) unless re-implemented.
- A live-preview layer leaves lines as flat `div.cm-line` elements, so heading and list semantics reach assistive technology only through line attributes [INFERENCE: not tested]. CodeMirror's DOM is virtualised, so the browser's find sees only the viewport; the editor's own search covers the file. The WCAG 2.2 AA gate and an NVDA pass are required before merge.
- Tab indents, so the editor adds a keyboard escape (Escape then Tab, or Ctrl+M) and documents it in `docs/design/accessibility.md`.
- #470 (editing other file kinds) reuses this engine, the write path and the conflict model.

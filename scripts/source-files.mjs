// Shared, cached source-tree reader for tests that assert something about every source file (one spinner, focus-ring width).
// Reading the ~1,200 renderer files is the cost, not walking them, so the contents load in parallel and are kept per process.

import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_SKIP_DIRS = ['node_modules', 'assets', 'out', 'dist', 'target', '.git'];
const lists = new Map();
const contents = new Map();

const normalise = (root, { extensions = ['.ts', '.tsx'], skipDirs = DEFAULT_SKIP_DIRS, includeTests = false } = {}) => {
  const resolved = path.resolve(root);
  return { root: resolved, extensions, skipDirs, includeTests, key: JSON.stringify([resolved, extensions, skipDirs, includeTests]) };
};

function walk(dir, options, found) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!options.skipDirs.includes(entry.name)) walk(full, options, found);
    } else if (options.extensions.includes(path.extname(entry.name)) && (options.includeTests || !/\.(test|spec)\.[^.]+$/.test(entry.name))) {
      found.push(full);
    }
  }
}

/**
 * Sorted absolute paths of the files under `root` with one of `extensions`, skipping `skipDirs` and (by default) test files.
 * The list is cached per process; callers must not mutate it.
 */
export function sourceFiles(root, options) {
  const resolved = normalise(root, options);
  let files = lists.get(resolved.key);
  if (!files) {
    files = [];
    walk(resolved.root, resolved, files);
    files.sort();
    lists.set(resolved.key, files);
  }
  return files;
}

/** The same files as `sourceFiles`, read in parallel as `[absolutePath, text]` pairs; the promise is cached per process. */
export function readSourceFiles(root, options) {
  const { key } = normalise(root, options);
  let pending = contents.get(key);
  if (!pending) {
    pending = Promise.all(sourceFiles(root, options).map(async (file) => [file, await readFile(file, 'utf8')]));
    contents.set(key, pending);
  }
  return pending;
}

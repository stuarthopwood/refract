# Data model: build owner marker and lock (#2977)

Both files live in the shared target directory (`CARGO_TARGET_DIR`), beside cargo's own `.cargo-lock`. Neither is checked in.

## Build owner marker

Path: `<targetDir>/.refract-build-owner.json`. Written atomically: the helper writes `<targetDir>/.refract-build-owner.json.<pid>.tmp`, then renames it over the marker.

```json
{ "worktree": "c:/repos/personal/pinion-worktrees/pinion/noble-beaver", "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904" }
```

| Field | Type | Constraint | Source |
| --- | --- | --- | --- |
| `worktree` | string | non-empty; resolved path, forward slashes, lower-cased on win32 | `git rev-parse --show-toplevel`, normalized |
| `tree` | string | non-empty; trimmed object id | `git rev-parse HEAD:src-tauri` |

Rules:

- `parseMarker(text)` returns `{ worktree, tree }` only when `text` is valid JSON, an object, and both fields are non-empty strings. Extra fields are ignored. Anything else returns `null` (treated as corrupt).
- A file that does not exist is "missing", a file that exists but parses to `null` is "unreadable"; the log line differs (FR-011), the action is the same (clean).
- Equality is exact string equality on both fields, after both sides are normalized the same way.
- The marker is written only after every `cargo clean -p` succeeded. A failed run leaves the previous marker (or none) untouched.

### State transitions

```text
missing ──clean ok──▶ owned(A, T1)
owned(A, T1) ──same A, same T1──▶ owned(A, T1)         (no clean, no log, no write)
owned(A, T1) ──B, any──▶ clean ──ok──▶ owned(B, T2)
owned(A, T1) ──A, T2──▶ clean ──ok──▶ owned(A, T2)
any ──clean fails──▶ unchanged (script exits non-zero)
corrupt ──clean ok──▶ owned(...)
```

## Build owner lock

Path: `<targetDir>/.refract-build-owner.lock`. Created with exclusive-create (`wx`); the content is JSON for a human reading a stuck lock:

```json
{ "pid": 12345, "worktree": "c:/repos/.../noble-beaver", "acquiredAt": 1765900000000 }
```

| Field | Type | Meaning |
| --- | --- | --- |
| `pid` | number | process that holds the lock (information only; never used to decide staleness) |
| `worktree` | string | normalized worktree of the holder |
| `acquiredAt` | number | `now()` in milliseconds when it was created |

Rules:

- Age is `now() - acquiredAt`; if the content cannot be parsed, the file's modification time is used instead.
- Age over 15 minutes: replaced (remove, then exclusive-create again), and one log line says so, naming the old holder's worktree when known.
- A held, fresh lock: poll once per second for up to 10 minutes, then throw an error naming the path and the age.
- The lock is removed in a `finally`; removal failure is ignored when the file is already gone and reported otherwise.

## Identity (in memory)

`{ worktree, tree }`, the same shape as the marker, returned by `currentIdentity`. `members` is `string[]` of workspace package names from `workspaceMembers`. `plan` is `{ clean: boolean, crates: string[], reason: string }` from `planClean`.

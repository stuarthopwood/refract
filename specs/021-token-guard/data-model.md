# Data model: Token guard

## TokenGuardValues (persisted, `token-guard.json`)
| Field | Type | Default |
|---|---|---|
| `version` | number | 2 (was 1; the bump resets stored token thresholds) |
| `compaction.modelThresholds` | record model -> `"N%"` string (1-99) | empty (no built-ins) |
| `compaction.thresholdPercent` | number 1-99 | 70 (overlay also writes `compaction.thresholdTokens: -1`) |
| `compaction.idleEnabled` | boolean | true |
| `compaction.idleThresholdTokens` | number | 80000 |
| `compaction.idleTimeoutSeconds` | number | 240 |
| `compaction.methodOrder` | string list | snapcompact, shake, handoff, soft |
| `snapcompact.toolResults` | boolean | true |
| `snapcompact.systemPrompt` | string | none |
| `task.softRequestBudget` | number | 80 |
| `task.maxConcurrency` | number | 6 |
| `autolearn.autoContinue` | boolean | false |
| `advisor.reviewMode` | string | unset (no Refract default; written as agent-end with a chosen advisor; spec 001 FR-848, issue #2631) |
| `modelRoles.advisor` | string | unset (no Refract default; spec 001 FR-848, issue #2631) |
| `grep.contextBefore` / `grep.contextAfter` | number | 0 / 1 |
| `read.defaultLimit` | number | 200 |
| `tools.artifactSpillThreshold` | number | 30 |
| `tools.commands` (omp 18.x: `tools.xdev`, chosen from the installed version per FR-046) | boolean | true |

Validation: numbers are non-negative integers; strings non-empty; the model threshold record keys are non-empty. Per-model threshold values match `^(\d{1,2})%$` and 1-99. `TokenGuardKeyInfo` gains optional `impact?: { costlierWhen(value, default): boolean; text: string }` (not persisted). Invalid stored values fall back to the default for that key. Reset to default restores one key.

## Overlay file (`token-guard-overlay.yml`)
Generated, never edited by hand. Nested YAML of the values above with a leading comment `# refract-overlay-version: 2`. Written atomically (temp + rename) on every launch.

## ConversationCallCount (in memory, per Session and Conversation)
`{ sessionId, conversationId, calls, bannerDismissedAtCalls | null, announced300, announced500 }`. Reset on a new Conversation; re-derived from history on open or resume. Thresholds: 300 (readout), 500 (banner), re-show after dismissal at +100; shake above 60000 context tokens.

## Shake attempt (in memory, per Session)
`{ inFlight: boolean, lastAttemptSettleId }`: at most one per settle; the next prompt awaits `inFlight` (bounded timeout).

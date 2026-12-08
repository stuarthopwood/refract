/** Token guard (#1212, #1767): the keys Settings > Advanced writes to OMP's global config
 * (`~/.omp/agent/config.yml`), their grilled defaults (mirrored by `src-tauri/src/omp/token_guard/values.rs`),
 * and the IPC payloads. */

/** A `modelThresholds` entry is a number (`120000` tokens; 1-99 reads as a percent) or a string (`"f200000"`, `"80%"`). */
export type TokenGuardValue = number | boolean | string | string[] | Record<string, string | number>;

export type TokenGuardValues = Record<string, TokenGuardValue>;

/** The one-time move of the old `token-guard.json` into the global config. `backupPath` is present
 * until the notice is dismissed; `error` while `failed` (retried every launch). `skipped` is a debug
 * launch with a scratch `REFRACT_DATA_DIR` but no `PI_CODING_AGENT_DIR`: the real global config is
 * never touched, `error` says why, and the old values stay in effect. */
export interface TokenGuardMigration {
  status: 'pending' | 'done' | 'failed' | 'skipped';
  error?: string;
  backupPath?: string;
}

/** Where compaction fires for one model, resolved by the backend. */
export interface TokenGuardTrigger {
  model: string;
  contextWindow: number;
  thresholdPercent: number;
  modelThreshold?: string | number;
  triggerTokens: number;
}

export interface TokenGuardSnapshot {
  values: TokenGuardValues;
  defaults: TokenGuardValues;
  migration: TokenGuardMigration;
  /** The default model plus the models of open Sessions. */
  effectiveTriggers: TokenGuardTrigger[];
  /** Dotted keys the open Project's `.omp/config.yml` sets; empty without a Project. */
  projectOverrides: string[];
  /** Best-effort steps that failed after a write succeeded; always empty on a read. */
  warnings: string[];
}

export interface TokenGuardLaunchWarning {
  sessionId?: string;
  reason: string;
}

/** `token-guard:calls`: model calls in a Session's current Conversation. */
export interface TokenGuardCalls {
  sessionId: string;
  conversationId: string;
  calls: number;
}

/** `token-guard:auto-handoff` (#2670): the automatic handoff's progress; `reason` rides `failed`. */
export interface TokenGuardAutoHandoff {
  sessionId: string;
  conversationId: string;
  phase: 'notified' | 'started' | 'done' | 'failed';
  forced: boolean;
  reason?: string;
}

export type TokenGuardHandoffResult = { ok: true } | { ok: false; reason: string };

/** Calls at which the Status line offers a Hand off, and the pane banner repeats it. */
export const LONG_CONVERSATION_CALLS = 300;
export const LONG_CONVERSATION_BANNER_CALLS = 500;
/** A dismissed banner returns after this many more calls. */
export const LONG_CONVERSATION_BANNER_REPEAT = 100;

/** A USD amount as the rows and the cost-cap banner show it, always with cents. */
export const formatUsd = (amount: number): string => `$${amount.toFixed(2)}`;

/** The same ceiling the backend enforces on a spend limit, so a typo is caught before the write. */
export const MAX_USD = 1_000_000;
export const MIN_USD = 0.01;

/** `null` for an empty draft (unset), the amount for a valid one, `undefined` when it cannot be saved. */
export function parseUsd(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return undefined;
  const amount = Number(trimmed);
  return amount >= MIN_USD && amount <= MAX_USD ? amount : undefined;
}

/** `count`: whole number with a unit; `enum`: one of `options`; `order`: the compaction methods in
 * trial order; `record`: per-model thresholds (percent, tokens or fixed tokens); `usd`: a positive
 * dollar amount, absent from the values while unset (#2523). */
export type TokenGuardKind = 'count' | 'toggle' | 'enum' | 'order' | 'record' | 'usd';

export type TokenGuardGroup =
  | 'Context compaction'
  | 'Idle compaction'
  | 'Image compression'
  | 'Prompt cache'
  | 'Subagents'
  | 'Advisor'
  | 'Tool output'
  | 'Session start'
  | 'Learning'
  | 'Spend limits';

export interface TokenGuardOption {
  value: string;
  label: string;
  /** Plain-language hint shown under the option name where the control has room for one. */
  description?: string;
}

/** Shown under a row when its value costs more than the default. `costlierWhen` gets the row's value
 * and default; a `record` row evaluates it per entry, with the entry's `"N%"` and the global
 * threshold as `"N%"`. */
export interface TokenGuardImpact {
  costlierWhen: (value: TokenGuardValue | undefined, defaultValue: TokenGuardValue | undefined) => boolean;
  text: string;
}

const above = (value: TokenGuardValue | undefined, defaultValue: TokenGuardValue | undefined): boolean =>
  typeof value === 'number' && typeof defaultValue === 'number' && value > defaultValue

const below = (value: TokenGuardValue | undefined, defaultValue: TokenGuardValue | undefined): boolean =>
  typeof value === 'number' && typeof defaultValue === 'number' && value < defaultValue

const setTo =
  (...targets: TokenGuardValue[]) =>
  (value: TokenGuardValue | undefined, defaultValue: TokenGuardValue | undefined): boolean =>
    value !== defaultValue && targets.includes(value as TokenGuardValue)

const COMPACTS_LATER_IMPACT = 'The conversation grows longer before it is shortened, so every call resends more tokens.'

/** Reads the leading whole number of a stored `"N%"` entry (a bare number works too); 0 when it is missing or not numeric. */
export const parsePercent = (entry: unknown): number => Number.parseInt(String(entry ?? ''), 10) || 0

export type ThresholdMode = 'percent' | 'tokens' | 'fixed'

export interface ThresholdEntry {
  mode: ThresholdMode
  amount: number
}

/** Reads a stored entry the way OMP does: `"f<n>"` fixed, `"<n>%"` or a bare number up to 99 a percent, any larger number tokens. */
export function parseThreshold(entry: unknown): ThresholdEntry {
  if (typeof entry === 'number') return entry <= 99 ? { mode: 'percent', amount: entry } : { mode: 'tokens', amount: entry }
  const text = String(entry ?? '')
  if (text.startsWith('f')) return { mode: 'fixed', amount: Number.parseInt(text.slice(1), 10) || 0 }
  return { mode: 'percent', amount: parsePercent(text) }
}

export const formatThreshold = ({ mode, amount }: ThresholdEntry): string | number =>
  mode === 'percent' ? `${amount}%` : mode === 'fixed' ? `f${amount}` : amount

/** The entry as a percent of `window`; 0 when it is tokens or fixed and the window is unknown. */
export function thresholdAsPercent(entry: unknown, window: number | null): number {
  const { mode, amount } = parseThreshold(entry)
  if (mode === 'percent') return amount
  return window ? (amount * 100) / window : 0
}

/** Largest per-model token trigger the backend accepts. */
export const MODEL_THRESHOLD_MAX_TOKENS = 100_000_000

/** Parses what the user typed in a per-model threshold field: `80%`, `120000` or `f200000`. Undefined when invalid. */
export function parseThresholdInput(text: string): string | number | undefined {
  const t = text.trim().toLowerCase()
  const percent = /^(\d{1,3})\s*%$/.exec(t)
  if (percent) {
    const n = Number(percent[1])
    return n >= 1 && n <= 99 ? `${n}%` : undefined
  }
  const fixed = /^f(\d+)$/.exec(t)
  if (fixed) {
    const n = Number(fixed[1])
    return n >= 1 && n <= MODEL_THRESHOLD_MAX_TOKENS ? `f${n}` : undefined
  }
  if (/^\d+$/.test(t)) {
    const n = Number(t)
    return n >= 1 && n <= MODEL_THRESHOLD_MAX_TOKENS ? n : undefined
  }
  return undefined
}

export interface TokenGuardKeyInfo {
  key: string;
  label: string;
  /** True when OMP reloads the key into a running Session. Absent means it applies to new Sessions only. */
  live?: boolean
  kind: TokenGuardKind;
  group: TokenGuardGroup;
  /** Hand-written plain English; never OMP's own description text. */
  description: string;
  /** Count unit: shown after the field and in its accessible name. */
  unit?: string;
  /** Edited as a percent of the Default role model's window, stored as tokens (#1553). */
  percentOfWindow?: boolean;
  options?: readonly TokenGuardOption[];
  /** Key of the toggle that must be on for this row to apply. */
  dependsOn?: string;
  impact?: TokenGuardImpact;
}

export const TOKEN_GUARD_GROUPS: readonly TokenGuardGroup[] = [
  'Context compaction',
  'Idle compaction',
  'Image compression',
  'Prompt cache',
  'Subagents',
  'Advisor',
  'Tool output',
  'Session start',
  'Learning',
  'Spend limits'
]

/** The compaction methods OMP knows, in display order for methods not yet in the saved order. */
export const COMPACTION_METHODS: readonly TokenGuardOption[] = [
  {
    value: 'remote',
    label: 'Remote',
    description: 'The model provider shortens the conversation on its own servers, when the provider supports it.'
  },
  {
    value: 'snapcompact',
    label: 'Snapcompact',
    description:
      'Saves old history as compact images the model reads back. Works only with models that can read images. No model call.'
  },
  { value: 'handoff', label: 'Handoff', description: 'Writes a handoff note and carries on from it as the summary.' },
  { value: 'soft', label: 'Soft', description: 'A model summarises the conversation in place.' },
  {
    value: 'shake',
    label: 'Shake',
    description:
      'Removes bulky content the agent can fetch again, such as old tool output and images. No model call.'
  }
];

/** Display order, group and plain-language text for the Settings > Advanced rows. The advisor model
 * (`modelRoles.advisor`) is edited under Models > Advisor, not here. */
export const TOKEN_GUARD_KEYS: readonly TokenGuardKeyInfo[] = [
  {
    key: 'compaction.thresholdPercent',
    label: 'Compaction threshold',
    kind: 'count',
    live: true,
    unit: '%',
    group: 'Context compaction',
    impact: { costlierWhen: above, text: COMPACTS_LATER_IMPACT },
    description:
      "Shorten the conversation when it fills this much of the model's context window, for models with no entry below."
  },
  {
    key: 'compaction.modelThresholds',
    label: 'Compaction threshold per model',
    kind: 'record',
    live: true,
    group: 'Context compaction',
    impact: {
      costlierWhen: (value, globalPercent) => {
        const entry = parseThreshold(value)
        return entry.mode === 'percent' && entry.amount > parsePercent(globalPercent)
      },
      text: COMPACTS_LATER_IMPACT
    },
    description: "Per-model override of the threshold above: a percent of that model's context window, a token count, or a fixed token trigger."
  },
  {
    key: 'compaction.methodOrder',
    label: 'Compaction method order',
    kind: 'order',
    live: true,
    group: 'Context compaction',
    description:
      "How the agent shortens a long conversation. It tries the ticked methods from top to bottom and moves to the next one if a method can't run."
  },
  {
    key: 'compaction.idleEnabled',
    label: 'Compact when idle',
    kind: 'toggle',
    group: 'Idle compaction',
    description: 'No effect in a Refract Session: omp only runs idle compaction in its own terminal app, so this does not shorten a Session you start here.'
  },
  {
    key: 'compaction.idleThresholdTokens',
    label: 'Idle compaction threshold',
    kind: 'count',
    unit: 'tokens',
    percentOfWindow: true,
    group: 'Idle compaction',
    dependsOn: 'compaction.idleEnabled',
    description: 'No effect in a Refract Session. Meant to apply only when the conversation is at least this long.'
  },
  {
    key: 'compaction.idleTimeoutSeconds',
    label: 'Idle compaction delay',
    kind: 'count',
    unit: 'seconds',
    group: 'Idle compaction',
    dependsOn: 'compaction.idleEnabled',
    description: 'No effect in a Refract Session. Meant to be how long to wait with no activity before shortening the conversation.'
  },
  {
    key: 'snapcompact.toolResults',
    label: 'Compress tool results to images',
    kind: 'toggle',
    live: true,
    group: 'Image compression',
    impact: {
      costlierWhen: setTo(false),
      text: 'Old tool results stay as text, which uses more tokens than the compressed images.'
    },
    description:
      'Turn long tool output into a compact image to use fewer tokens. Works only with models that can read images.'
  },
  {
    key: 'snapcompact.systemPrompt',
    label: 'Compress the system prompt to images',
    live: true,
    kind: 'enum',
    group: 'Image compression',
    options: [
      { value: 'none', label: 'None' },
      { value: 'agents-md', label: 'AGENTS.md only' },
      { value: 'all', label: 'All' }
    ],
    description:
      "Send the agent's instructions as a compact image to use fewer tokens. Works only with models that can read images. Text sent as an image can't be cached, so repeat requests may cost more."
  },
  {
    key: 'providers.cacheWarming',
    label: 'Keep the prompt cache warm',
    kind: 'enum',
    group: 'Prompt cache',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'streaming', label: 'During tool runs' },
      { value: 'idle', label: 'Also while idle' }
    ],
    description:
      'Sends a tiny request shortly before the saved prompt cache expires, so the next call is billed at the cheap cached rate instead of the full one. Off never refreshes it, so an expired cache is paid for in full. During tool runs refreshes it only while a long tool call runs. Also while idle refreshes it between runs too, while the saving stays above the cost of the refresh.'
  },
  {
    key: 'providers.cacheWarmingStrategy',
    label: 'Long tool call strategy',
    kind: 'enum',
    group: 'Prompt cache',
    options: [
      { value: 'auto', label: 'Auto' },
      { value: 'keepalive', label: 'Keep alive' },
      { value: 'compact', label: 'Compact' }
    ],
    impact: {
      costlierWhen: setTo('compact'),
      text: 'Compacts even when letting the cache expire would cost less, which adds a summarising model call.'
    },
    description:
      'What to do when a tool call runs so long that refreshing the cache stops paying. Auto compacts a large prompt only when that is cheaper than letting the cache expire, and otherwise lets it expire. Keep alive never compacts. Compact always shortens the conversation first once the prompt is over the two limits below.'
  },
  {
    key: 'providers.cacheWarmingCompactPercent',
    label: 'Compact a long tool call from this share of the window',
    kind: 'count',
    unit: '%',
    group: 'Prompt cache',
    description:
      "A long tool call is only bridged with compaction when the prompt has reached this share of the model's context window. The lower of this and the token limit below applies."
  },
  {
    key: 'providers.cacheWarmingCompactTokens',
    label: 'Compact a long tool call from this many tokens',
    kind: 'count',
    unit: 'tokens',
    group: 'Prompt cache',
    description:
      'A long tool call is only bridged with compaction when the prompt has at least this many tokens. The lower of this and the percent above applies.'
  },
  {
    key: 'task.softRequestBudget',
    label: 'Subagent request budget',
    kind: 'count',
    live: true,
    unit: 'requests',
    group: 'Subagents',
    impact: {
      costlierWhen: (value, defaultValue) => above(value, defaultValue) || value === 0,
      text: 'Subagents may make more model calls before they are told to wrap up. With 0 there is no limit.'
    },
    description:
      'Limits how much each subagent can do. When it reaches this many model calls, it is asked to finish. At one and a half times this number, it is stopped. 0 means no limit.'
  },
  {
    key: 'task.maxConcurrency',
    label: 'Maximum parallel subagents',
    live: true,
    kind: 'count',
    unit: 'subagents',
    group: 'Subagents',
    description: 'How many subagents can run at once.'
  },
  {
    key: 'advisor.reviewMode',
    label: 'Advisor review mode',
    live: true,
    kind: 'enum',
    group: 'Advisor',
    options: [
      { value: 'turn', label: 'Every step' },
      { value: 'agent-end', label: 'Agent end' }
    ],
    impact: {
      costlierWhen: setTo('turn'),
      text: 'The advisor makes a model call on every step instead of once at the end.'
    },
    description: "How often the Advisor checks the agent's work: after every step, or once when the agent finishes."
  },
  {
    key: 'grep.contextBefore',
    label: 'Search context lines before',
    kind: 'count',
    live: true,
    unit: 'lines',
    group: 'Tool output',
    impact: {
      costlierWhen: above,
      text: 'Every search result gets longer, so each search adds more tokens to the conversation.'
    },
    description: 'Lines of surrounding text shown above each search match.'
  },
  {
    key: 'grep.contextAfter',
    label: 'Search context lines after',
    live: true,
    kind: 'count',
    unit: 'lines',
    group: 'Tool output',
    impact: {
      costlierWhen: above,
      text: 'Every search result gets longer, so each search adds more tokens to the conversation.'
    },
    description: 'Lines of surrounding text shown below each search match.'
  },
  {
    key: 'read.defaultLimit',
    label: 'File read line limit',
    live: true,
    kind: 'count',
    unit: 'lines',
    group: 'Tool output',
    impact: {
      costlierWhen: below,
      text: 'Reading a large file takes more calls at a lower limit, and each call costs AI credits.'
    },
    description: 'How many lines the agent sees when it opens a file without asking for a specific part.'
  },
  {
    key: 'read.summarize.enabled',
    label: 'Summarise files on read',
    live: true,
    kind: 'toggle',
    group: 'Tool output',
    description:
      'Return a structural outline instead of the file body when the agent reads a file without a range. Off means the agent sees the code in one read, which saves follow-up model calls.'
  },
  {
    key: 'todo.eager',
    label: 'Automatic todo lists',
    kind: 'enum',
    group: 'Tool output',
    options: [
      { value: 'default', label: 'Default' },
      { value: 'preferred', label: 'Preferred' },
      { value: 'always', label: 'Always' }
    ],
    impact: {
      costlierWhen: setTo('preferred', 'always'),
      text: 'The agent makes extra tool calls to keep a todo list.'
    },
    description:
      'How hard the agent is pushed to write a todo list after your first message. Stronger settings add model calls for creating and ticking off the list.'
  },
  {
    key: 'tools.artifactSpillThreshold',
    label: 'Tool output spill threshold',
    live: true,
    kind: 'count',
    unit: 'KB',
    group: 'Tool output',
    impact: {
      costlierWhen: above,
      text: 'More tool output stays in the conversation and is resent on every later call.'
    },
    description:
      "When a tool's output is bigger than this, the full output is saved to a file and the conversation keeps only the end of it."
  },
  {
    key: 'tools.commands',
    label: 'Load rare tools on demand',
    kind: 'toggle',
    live: true,
    group: 'Tool output',
    impact: {
      costlierWhen: setTo(false),
      text: 'Every rare tool is loaded into the prompt, so each call sends more tokens.'
    },
    description: "Send rarely used tools only when they're needed, not with every request. Saves tokens."
  },
  {
    key: 'prewalk.enabled',
    label: 'Start Sessions with prewalk',
    live: true,
    kind: 'toggle',
    group: 'Session start',
    description:
      'Switch to a cheaper model at the first file edit. When off, prewalk also stops judging each new task. You can still arm it for one Session from its menu.'
  },
  {
    key: 'plan.defaultOnStartup',
    label: 'Start in plan mode',
    kind: 'toggle',
    group: 'Session start',
    description: 'New Sessions begin in plan mode: the agent plans and asks before it changes files.'
  },
  {
    key: 'autolearn.autoContinue',
    label: 'Extra turn to record lessons',
    live: true,
    kind: 'toggle',
    group: 'Learning',
    impact: { costlierWhen: setTo(true), text: 'Adds a model call after the agent records a lesson.' },
    description:
      'When a turn ends, the agent takes one extra hidden turn to save what it learned. This uses extra tokens.'
  },
  {
    key: 'session.maxCost',
    label: 'Spend cap',
    live: true,
    kind: 'usd',
    unit: 'USD',
    group: 'Spend limits',
    description:
      'Stops sending requests once a Session has spent this much, in US dollars. A running Session picks up a change on its next request. Leave it unset for no cap. Memory extraction is neither counted nor refused.'
  },
  {
    key: 'session.warnCost',
    label: 'Spend warning',
    live: true,
    kind: 'usd',
    unit: 'USD',
    group: 'Spend limits',
    description:
      'Warns once when a Session has spent this much, in US dollars, and carries on. Leave it unset for no warning. Memory extraction is neither counted nor refused.'
  }
];

/** True when a saved change to `key` reaches only Sessions started afterwards; `live` keys (most of them) reload into a running one. */
export const appliesToNewSessionsOnly = (key: string): boolean =>
  TOKEN_GUARD_KEYS.find((info) => info.key === key)?.live !== true

/** OMP's `prewalk.auto` (#2563): edited under Models > Auto-prewalk, so it is not a row in `TOKEN_GUARD_KEYS`, but a reset restores it. `escalate` is OMP's own value; the row shows it and never offers it. */
export const PREWALK_AUTO_KEY = 'prewalk.auto'
export const PREWALK_AUTO_VALUES = ['off', 'suggest', 'on', 'escalate'] as const
export type PrewalkAutoValue = (typeof PREWALK_AUTO_VALUES)[number]
export const PREWALK_AUTO_DEFAULT: PrewalkAutoValue = 'on'

/** The stored value as a known choice; anything else reads as the default, as OMP does. */
export const toPrewalkAuto = (value: TokenGuardValue | undefined): PrewalkAutoValue =>
  PREWALK_AUTO_VALUES.find((known) => known === value) ?? PREWALK_AUTO_DEFAULT

/** The three choices the row offers, with the per-choice line shown under the row. */
export const PREWALK_AUTO_CHOICES: readonly { value: Exclude<PrewalkAutoValue, 'escalate'>; label: string; description: string }[] = [
  { value: 'off', label: 'Off', description: 'Never checks.' },
  { value: 'suggest', label: 'Suggest', description: 'Shows what it would do, never plans.' },
  { value: 'on', label: 'On', description: 'Plans first when worthwhile.' }
]

/** Label for any stored value, the offered choices and `escalate`. */
export const describePrewalkAuto = (value: PrewalkAutoValue): string =>
  value === 'escalate' ? 'Escalate' : (PREWALK_AUTO_CHOICES.find((choice) => choice.value === value)?.label ?? value)


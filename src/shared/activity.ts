// Issue #687 (spec 004 FR-035 to FR-040): the one pure derive behind the current-work banner's
// line and the Session row's Activity line (#526); neither re-derives priorities. Every
// string that came from the agent (tool `intent`, todo task text, a target path) is untrusted:
// it is reduced to plain text here, control characters stripped, and capped at
// `ACTIVITY_TEXT_MAX_CHARS`, so no consumer can render a raw one.
import { toolIntentLabel } from './toolIntentLabel'

/** The Rust-only readout fields SessionReadout extends; all optional so older fixtures still type. All clear at the turn boundary. */
export interface ActivityReadoutFields {
  latestIntent?: string | null
  latestTool?: { name: string; target: string | null } | null
  retry?: { attempt: number; maxAttempts: number } | null
  compacting?: boolean
  /** True after a prompt was refused with `cost_cap`, until the next agent start; drives the spend-cap banner (#2523). */
  costCap?: boolean
  /** Cost-cap refusals since the last agent start; grows on every refusal, so a repeat after a raise is visible. */
  costCapCount?: number
}

export const ACTIVITY_TEXT_MAX_CHARS = 160

export type ActivityKind = 'needs-you' | 'retrying' | 'compacting' | 'todo' | 'intent' | 'tool' | 'working'

/** #526 (spec 004 FR-041): the first pending request, reduced to what the needs-you line shows. */
export type ActivityPending =
  | { kind: 'question'; text: string }
  | { kind: 'approval'; tool: string; target: string | null }

/** #526 (FR-111): the app-wide "Activity text" setting; absent reads `'plain'`. */
export type ActivityText = 'plain' | 'playful'

export interface ActivityInput {
  needsYou: boolean
  /** #526: the Session's first pending request, if known; only read when `needsYou`. */
  pending?: ActivityPending | null
  /** The current todo task ("n of m" is derived by the caller's todo derive); `null` when there is
   * none or the todo panel is pinned (the pinned panel already shows it, issue #687 decision 2). */
  todo: { number: number; total: number; content: string } | null
  latestIntent?: ActivityReadoutFields['latestIntent']
  latestTool?: ActivityReadoutFields['latestTool']
  retry?: ActivityReadoutFields['retry']
  compacting?: boolean
}

/** #526 (FR-109): the per-Session payload Rust pushes on `session:activity` and carries on
 * `SessionSummary.activity` -- `ActivityInput` minus the renderer-side `needsYou`/`pending`. */
export interface SessionActivity {
  runningSubagents: number
  todo: { number: number; total: number; content: string } | null
  latestIntent: string | null
  latestTool: { name: string; target: string | null } | null
  retry: { attempt: number; maxAttempts: number } | null
  compacting: boolean
}

export interface Activity {
  kind: ActivityKind
  text: string
}

/** #526 (FR-111): the Playful set, replacing only the `working` kind's "Working…". */
export const PLAYFUL_PHRASES: readonly string[] = [
  'On it…',
  'Connecting the dots…',
  'Chewing on it…',
  'Piecing it together…',
  'Turning it over…',
  'Mulling it over…',
  'Following the thread…',
  'Doing the thing…',
  'Gathering thoughts…',
  'Working the problem…',
  'Lining things up…',
  'Having a good think…'
]

/** Pure: one phrase per Session (a stable hash of its id), advanced by `slot` (the 10 s tick). */
export function playfulPhrase(sessionId: string, slot: number): string {
  let hash = 0
  for (let i = 0; i < sessionId.length; i++) hash = (hash * 31 + sessionId.charCodeAt(i)) >>> 0
  const n = PLAYFUL_PHRASES.length
  const index = (((hash + Math.trunc(slot)) % n) + n) % n
  return PLAYFUL_PHRASES[index] ?? 'Working…'
}

// C0/C1 controls, bidi embedding/override/isolate marks, line and paragraph separators.
const UNSAFE_CHARS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g

/** Plain text only: controls stripped, whitespace collapsed, capped with an ellipsis. */
export function sanitizeActivityText(raw: string, max = ACTIVITY_TEXT_MAX_CHARS): string {
  const clean = raw.replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim()
  const chars = Array.from(clean)
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : clean
}

function baseName(target: string): string {
  const parts = target.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? target
}

const FILE_TOOLS: ReadonlySet<string> = new Set(['read', 'edit', 'write', 'ast_edit', 'notebook'])

// A plain verb for a tool call that carried no `intent`; never the raw tool name.
const TOOL_VERBS: Record<string, [withTarget: string, without: string]> = {
  read: ['Reading', 'Reading a file'],
  edit: ['Editing', 'Editing a file'],
  write: ['Writing', 'Writing a file'],
  ast_edit: ['Editing', 'Editing code'],
  notebook: ['Editing', 'Editing a notebook']
}
const TOOL_PHRASES: Record<string, string> = {
  bash: 'Running a command',
  eval: 'Running code',
  grep: 'Searching files',
  search: 'Searching files',
  ast_grep: 'Searching code',
  find: 'Finding files',
  glob: 'Finding files',
  lsp: 'Checking code',
  task: 'Running subagents',
  todo: 'Updating the task list',
  web_search: 'Searching the web',
  fetch: 'Reading a web page',
  browser: 'Using the browser',
  ask: 'Asking a question'
}

function toolPhrase(tool: NonNullable<ActivityReadoutFields['latestTool']>): string | null {
  const verb = TOOL_VERBS[tool.name]
  if (verb) return tool.target ? `${verb[0]} ${baseName(tool.target)}` : verb[1]
  return TOOL_PHRASES[tool.name] ?? null
}

/** Priority: needs you, retrying, compacting, current todo task, the brief
 * label of the latest intent, a plain verb for the latest tool call, then "Working…". */
export function deriveActivity(input: ActivityInput): Activity {
  const text = (kind: ActivityKind, line: string): Activity => ({ kind, text: sanitizeActivityText(line) })
  if (input.needsYou) {
    const pending = input.pending
    if (pending?.kind === 'question' && sanitizeActivityText(pending.text)) {
      return text('needs-you', `Needs your input: ${sanitizeActivityText(pending.text)}`)
    }
    if (pending?.kind === 'approval') {
      const full = pending.target ? sanitizeActivityText(pending.target) : ''
      // Only file tools reduce to a base name; a shell command keeps its risky part visible.
      const target = full ? ` ${FILE_TOOLS.has(pending.tool) ? baseName(full) : full}` : ''
      return text('needs-you', `Waiting for approval: ${sanitizeActivityText(pending.tool)}${target}`)
    }
    return text('needs-you', 'Waiting for your answer')
  }
  if (input.retry) return text('retrying', `Retrying · attempt ${input.retry.attempt} of ${input.retry.maxAttempts}`)
  if (input.compacting) return text('compacting', 'Compacting context…')
  if (input.todo) return text('todo', `Task ${input.todo.number} of ${input.todo.total} · ${input.todo.content}`)
  // FR-140: the line shows the intent's brief label with trailing full stops trimmed, as OMP's working
  // message does (`normalizeIntent` after `toolIntentLabel`); the full intent is on the tool row.
  const intent = input.latestIntent ? sanitizeActivityText(toolIntentLabel(sanitizeActivityText(input.latestIntent, Infinity)).replace(/\s*\.+$/, '')) : ''
  if (intent) return { kind: 'intent', text: intent }
  const phrase = input.latestTool ? toolPhrase(input.latestTool) : null
  if (phrase) return text('tool', phrase)
  return text('working', 'Working…')
}

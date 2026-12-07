
import type { SlashCommandDescriptor } from './frames';
import type { PreinstalledCommand } from './ipc-preinstalled';

// Free-form args stay refused until a fresh probe verifies them (`/add-dir <path>` would widen file-system access).
/** Allowlist of OMP slash commands verified by probe; the bare name is always allowed, an empty list means bare only. */
export const SUPPORTED_OMP_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  fast: ['on', 'ultra', 'off', 'status'],
  slow: ['on', 'off', 'status'],
  'extended-context': ['on', 'off', 'status'],
  advisor: ['on', 'off', 'status'],
  prewalk: ['restart', 'off'],
  effort: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'],
  dump: ['all'],
  todo: ['expand', 'collapse', 'append', 'start', 'done', 'rm'],
  session: ['info'],
  jobs: ['full'],
  usage: ['show'],
  changelog: ['full', 'last'],
  tools: [],
  context: [],
  fresh: [],
  shake: ['elide', 'images', 'thinking'],
  retry: [],
  rename: [],
  'add-dir': [],
  dirs: [],
  force: [],
  autoresearch: [],
  annotate: [],
  'forget-approvals': [],
};

/** Command names Refract handles natively; refused locally even if OMP later offers the same name. `/fork` is typed-refused: Fork is a Conversation-tree action on an entry (`conversations.fork`, #696), not a slash command. */
export const NATIVE_RESERVED_COMMANDS: Readonly<Record<string, true>> = {
  new: true,
  resume: true,
  plan: true,
  fork: true,
  settings: true,
  pause: true,
  'plan-review': true,
  btw: true,
  model: true,
  models: true,
  role: true,
  goal: true,
  director: true,
  // Remote access (#1639): TUI-only in omp, so over RPC they would reach the model as plain text.
  collab: true,
  join: true,
  leave: true,
};

/** Listed here, not just handled in `chat.send`, so the menu shows both. */
export const NATIVE_BUILT_COMMANDS: readonly SlashCommandDescriptor[] = [
  {
    name: 'new',
    description: 'Start a new Conversation in this Session; a message after /new is sent first',
    source: 'native',
  },
  { name: 'btw', description: 'Ask the agent a side question', source: 'native' },
  { name: 'goal', description: 'Start a goal the agent works toward across turns', source: 'native' },
  { name: 'director', description: 'Switch to a read-only Director that delegates to Staff', source: 'native' },
];

// OMP reports `source` as 'builtin', 'file', 'skill', 'extension' or 'custom'; the last four are non-builtin (#760, #2088).
function isBuiltinSource(source: string | undefined): boolean {
  return source !== 'file' && source !== 'skill' && source !== 'extension' && source !== 'custom';
}

// Drops unverified subcommands (e.g. `/todo copy`) so neither the menu nor `chat.send` can see them (#129).
function pruneSubcommands(command: SlashCommandDescriptor): SlashCommandDescriptor {
  if (!command.subcommands) return command;
  const allowed = SUPPORTED_OMP_COMMANDS[command.name] ?? [];
  return { ...command, subcommands: command.subcommands.filter((sub) => allowed.includes(sub.name)) };
}

/**
 * Keeps verified builtin commands; non-builtin (`file`, `skill`, `extension`, `custom`) commands pass through unpruned (#760, #2088).
 * Offered pre-installed commands (`macros`) are appended with `source: 'preinstalled'` unless a builtin holds the name; a
 * non-builtin command of the same name is dropped in their favour (#2046). Mirrors `filter_supported_commands` in Rust.
 */
export function filterSupportedCommands(
  commands: readonly SlashCommandDescriptor[],
  macros: readonly PreinstalledCommand[] = []
): SlashCommandDescriptor[] {
  // `switch` is seeded so a macro cannot take the name of the command `/model` is rewritten to.
  const builtinClaimed = new Set<string>([...Object.keys(NATIVE_RESERVED_COMMANDS), 'switch']);
  for (const command of commands) {
    if (!isBuiltinSource(command.source)) continue;
    builtinClaimed.add(command.name);
    for (const alias of command.aliases ?? []) builtinClaimed.add(alias);
  }
  const offered = macros.filter((macro) => macro.enabled && macro.hiddenReason === null && !builtinClaimed.has(macro.name));
  const offeredNames = new Set(offered.map((macro) => macro.name));
  return [
    ...NATIVE_BUILT_COMMANDS,
    ...commands.flatMap((command) => {
      if (!isBuiltinSource(command.source)) {
        const shadowsABuiltin =
          builtinClaimed.has(command.name) || (command.aliases ?? []).some((alias) => builtinClaimed.has(alias));
        return shadowsABuiltin || offeredNames.has(command.name) ? [] : [command];
      }
      return Object.prototype.hasOwnProperty.call(SUPPORTED_OMP_COMMANDS, command.name)
        ? [pruneSubcommands(command)]
        : [];
    }),
    ...offered.map((macro): SlashCommandDescriptor => ({ name: macro.name, description: macro.description, source: 'preinstalled' })),
  ];
}

/** The leading `/name` and its trimmed remainder. */
export interface ParsedSlashCommand {
  name: string;
  rest: string;
}

export function parseSlashCommand(text: string): ParsedSlashCommand | undefined {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('/')) return undefined;
  const body = trimmed.slice(1);
  const spaceIdx = body.search(/\s/);
  const name = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
  if (name === '') return undefined;
  const rest = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1).trim();
  return { name, rest };
}

/** Refract-native commands `chat.send` handles itself, so they need no running agent (#1812). `/new <prompt>` starts its own Conversation (#1827); `/pause` takes no text. */
export function isLocalNativeCommand({ name, rest }: ParsedSlashCommand): boolean {
  return name === 'new' || (name === 'pause' && rest === '');
}

export type SlashInvocationClassification = 'supported' | 'unknown-command' | 'unsupported-arguments';

function matchesName(descriptor: SlashCommandDescriptor, name: string): boolean {
  return descriptor.name === name || (descriptor.aliases ?? []).includes(name);
}

function classifyAgainstBuiltin(descriptor: SlashCommandDescriptor, rest: string): SlashInvocationClassification {
  const spaceIdx = rest.indexOf(' ');
  const subName = spaceIdx === -1 ? rest : rest.slice(0, spaceIdx);
  const extra = spaceIdx === -1 ? '' : rest.slice(spaceIdx + 1).trim();
  if (extra !== '') return 'unsupported-arguments';
  return (descriptor.subcommands ?? []).some((sub) => sub.name === subName) ? 'supported' : 'unsupported-arguments';
}

export function classifySlashInvocation(
  parsed: ParsedSlashCommand,
  commands: readonly SlashCommandDescriptor[]
): SlashInvocationClassification {
  const descriptor = commands.find((c) => matchesName(c, parsed.name));
  if (!descriptor) return 'unknown-command';
  if (parsed.rest === '') return 'supported';
  // Scan the whole list: a file/skill command must never inherit free-form args from a same-name or alias builtin (#760).
  const shadowedBuiltin = commands.find((c) => matchesName(c, parsed.name) && isBuiltinSource(c.source));
  if (shadowedBuiltin) return classifyAgainstBuiltin(shadowedBuiltin, parsed.rest);
  if (!isBuiltinSource(descriptor.source)) return 'supported';
  return classifyAgainstBuiltin(descriptor, parsed.rest);
}

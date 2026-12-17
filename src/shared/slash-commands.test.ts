// #1812: Refract-native commands run without starting the agent; anything else must start it.
import { describe, it, expect } from 'vitest';
import type { SlashCommandDescriptor } from './frames';
import type { PreinstalledCommand } from './ipc-preinstalled';
import {
  NATIVE_RESERVED_COMMANDS,
  SUPPORTED_OMP_COMMANDS,
  classifySlashInvocation,
  filterSupportedCommands,
  isLocalNativeCommand,
  parseSlashCommand
} from './slash-commands';

function local(text: string): boolean {
  const parsed = parseSlashCommand(text);
  return parsed !== undefined && isLocalNativeCommand(parsed);
}

describe('isLocalNativeCommand', () => {
  it('runs bare /new and /pause without the agent', () => {
    expect(local('/new')).toBe(true);
    expect(local('/pause')).toBe(true);
    expect(local('  /pause  ')).toBe(true);
  });

  it('runs /new <prompt> without the agent, since it starts its own Conversation (#1827)', () => {
    expect(local('/new fresh start')).toBe(true);
  });

  it('starts the agent when /pause carries arguments', () => {
    expect(local('/pause now')).toBe(false);
  });

  it('starts the agent for /role, bare or with a role', () => {
    expect(local('/role planner')).toBe(false);
    expect(local('/role   planner')).toBe(false);
    expect(local('/role')).toBe(false);
  });

  it('starts the agent for every other command', () => {
    expect(local('/compact')).toBe(false);
    expect(local('/btw what is this')).toBe(false);
  });

  it('is false for text that is not a slash command', () => {
    expect(local('new')).toBe(false);
    expect(local('/')).toBe(false);
  });
});

// #2088: OMP's `extension` and `custom` sources are non-builtin, like `file` and `skill`; unknown sources stay builtin.
describe('non-builtin slash command sources', () => {
  it.each(['file', 'skill', 'extension', 'custom'])('passes a %s command through unpruned', (source) => {
    const command: SlashCommandDescriptor = { name: 'skippy-banter', description: 'Trade insults', source };
    expect(filterSupportedCommands([command])).toContainEqual(command);
  });

  it('drops an unknown-source command that is not a verified builtin', () => {
    const command: SlashCommandDescriptor = { name: 'skippy-banter', description: 'x', source: 'mystery' };
    expect(filterSupportedCommands([command])).not.toContainEqual(command);
  });

  it('accepts free-form arguments on an extension command', () => {
    const commands: SlashCommandDescriptor[] = [{ name: 'skippy-banter', description: 'x', source: 'extension' }];
    const parsed = parseSlashCommand('/skippy-banter status');
    expect(parsed && classifySlashInvocation(parsed, commands)).toBe('supported');
  });

  it('refuses free-form arguments on an unknown-source command', () => {
    const commands: SlashCommandDescriptor[] = [{ name: 'mystery', description: 'x', source: 'mystery' }];
    const parsed = parseSlashCommand('/mystery anything');
    expect(parsed && classifySlashInvocation(parsed, commands)).toBe('unsupported-arguments');
  });
});

// The OMP todo tool is off in Refract Sessions; the Checklist is the plan, so `/todo` is not offered.
describe('the retired /todo command', () => {
  it('is dropped from the slash list even when OMP reports it as a builtin', () => {
    const todo: SlashCommandDescriptor = { name: 'todo', description: 'Show todos', source: 'builtin' };
    expect(filterSupportedCommands([todo]).map((command) => command.name)).not.toContain('todo');
  });
});

// #2046: pre-installed commands join the slash list; the same four cases as the Rust `filter_supported_commands` tests.
describe('pre-installed commands in the slash list', () => {
  const macro = (over: Partial<PreinstalledCommand> = {}): PreinstalledCommand => ({
    name: 'readme',
    description: 'Read the latest handoff and continue',
    prompt: 'Read the handoff.',
    enabled: true,
    edited: false,
    origin: 'default',
    hiddenReason: null,
    ...over
  });

  it('appends an offered command with the preinstalled source', () => {
    expect(filterSupportedCommands([], [macro()])).toContainEqual({
      name: 'readme',
      description: 'Read the latest handoff and continue',
      source: 'preinstalled'
    });
  });

  it('omits a disabled command and one a builtin hides', () => {
    const out = filterSupportedCommands([], [macro({ enabled: false }), macro({ name: 'other', hiddenReason: 'a builtin holds it' })]);
    expect(out.some((c) => c.source === 'preinstalled')).toBe(false);
  });

  it('omits a command named like a reserved or reported builtin command', () => {
    const raw: SlashCommandDescriptor[] = [{ name: 'usage', description: 'x', source: 'builtin' }];
    const macros = ['new', 'model', 'models', 'role', 'switch', 'usage'].map((name) => macro({ name }));
    expect(filterSupportedCommands(raw, macros).some((c) => c.source === 'preinstalled')).toBe(false);
  });

  it('drops a file command of the same name in favour of the pre-installed one', () => {
    const raw: SlashCommandDescriptor[] = [{ name: 'readme', description: 'from a file', source: 'file' }];
    const out = filterSupportedCommands(raw, [macro()]);
    expect(out.filter((c) => c.name === 'readme').map((c) => c.source)).toEqual(['preinstalled']);
  });

  it('omits a command named like an alias of a reported builtin', () => {
    const raw: SlashCommandDescriptor[] = [{ name: 'usage', description: 'x', source: 'builtin', aliases: ['readme'] }];
    expect(filterSupportedCommands(raw, [macro()]).some((c) => c.source === 'preinstalled')).toBe(false);
  });

  it('leaves a same-named file command alone when the pre-installed one is disabled', () => {
    const raw: SlashCommandDescriptor[] = [{ name: 'readme', description: 'from a file', source: 'file' }];
    const out = filterSupportedCommands(raw, [macro({ enabled: false })]);
    expect(out.filter((c) => c.name === 'readme').map((c) => c.source)).toEqual(['file']);
  });

  it('lists the pre-installed commands after the native and reported ones', () => {
    const raw: SlashCommandDescriptor[] = [{ name: 'other', description: 'from a file', source: 'file' }];
    const out = filterSupportedCommands(raw, [macro()]);
    expect(out.map((c) => c.name).slice(-2)).toEqual(['other', 'readme']);
    expect(out.findIndex((c) => c.name === 'readme')).toBeGreaterThan(out.findIndex((c) => c.source === 'native'));
  });
});

// #1865: `/goal <objective>` is Refract-native (routed to `goal.create` by `chat.send`); `/prewalk` keeps OMP's own path.
describe('goal and prewalk slash commands', () => {
  it('lists /goal as a native command and keeps it out of the OMP-reported allowlist', () => {
    expect(filterSupportedCommands([]).find((c) => c.name === 'goal')?.source).toBe('native');
    expect(Object.keys(SUPPORTED_OMP_COMMANDS)).not.toContain('goal');
  });

  it('reserves the goal name so a pre-installed command cannot take it', () => {
    expect(NATIVE_RESERVED_COMMANDS['goal']).toBe(true);
    const macro: PreinstalledCommand = {
      name: 'goal',
      description: 'x',
      prompt: 'x',
      enabled: true,
      edited: false,
      origin: 'default',
      hiddenReason: null
    };
    expect(filterSupportedCommands([], [macro]).filter((c) => c.name === 'goal').map((c) => c.source)).toEqual(['native']);
  });

  it('needs a running agent for /goal, since goal.create goes through the Session process', () => {
    expect(local('/goal ship it')).toBe(false);
  });

  it('leaves /prewalk on OMP with its existing subcommands', () => {
    const commands: SlashCommandDescriptor[] = [{ name: 'prewalk', description: 'x', source: 'builtin', subcommands: [{ name: 'off', description: 'x' }] }];
    const listed = filterSupportedCommands(commands);
    expect(listed.find((c) => c.name === 'prewalk')?.source).toBe('builtin');
    const parsed = parseSlashCommand('/prewalk off');
    expect(parsed && classifySlashInvocation(parsed, listed)).toBe('supported');
  });

  it('offers no Vibe or Loop command (FR-014)', () => {
    const names = filterSupportedCommands([]).map((c) => c.name.toLowerCase());
    expect(names).not.toContain('vibe');
    expect(names).not.toContain('loop');
  });
});

// `/director` is Refract-native; `chat.send` handles it and it is never forwarded to OMP.
describe('director slash command', () => {
  it('lists /director as a native command and keeps it out of the OMP allowlist', () => {
    expect(filterSupportedCommands([]).find((c) => c.name === 'director')?.source).toBe('native');
    expect(Object.keys(SUPPORTED_OMP_COMMANDS)).not.toContain('director');
  });

  it('describes the command as the spec words it', () => {
    expect(filterSupportedCommands([]).find((c) => c.name === 'director')?.description).toBe('Switch to a read-only Director that delegates to Staff');
  });

  it('reserves the name against a file command, and accepts the bare, off and free-text forms', () => {
    expect(NATIVE_RESERVED_COMMANDS['director']).toBe(true);
    const raw: SlashCommandDescriptor[] = [{ name: 'director', description: 'x', source: 'file' }];
    expect(filterSupportedCommands(raw).filter((c) => c.name === 'director').map((c) => c.source)).toEqual(['native']);
    const listed = filterSupportedCommands([]);
    for (const text of ['/director', '/director off', '/director map the auth flow']) {
      const parsed = parseSlashCommand(text);
      expect(parsed && classifySlashInvocation(parsed, listed)).not.toBe('unknown-command');
    }
  });
});

// #1639 (FR-340): omp's TUI-only Remote access commands are never offered, whether or not omp advertises them.
describe('collab, join and leave slash commands', () => {
  const NAMES = ['collab', 'join', 'leave'];

  it.each(NAMES)('filters /%s even when the descriptor list advertises it', (name) => {
    const raw: SlashCommandDescriptor[] = [
      { name, description: 'x', source: 'builtin' },
      { name: `${name}-file`, description: 'x', source: 'file' },
    ];
    const names = filterSupportedCommands(raw).map((c) => c.name);
    expect(names).not.toContain(name);
    expect(names).toContain(`${name}-file`);
    expect(NATIVE_RESERVED_COMMANDS[name]).toBe(true);
    expect(Object.keys(SUPPORTED_OMP_COMMANDS)).not.toContain(name);
  });

  it.each(NAMES)('drops a file command and a pre-installed command named /%s', (name) => {
    const raw: SlashCommandDescriptor[] = [{ name, description: 'x', source: 'file' }];
    const taken: PreinstalledCommand = { name, description: 'x', prompt: 'x', enabled: true, edited: false, origin: 'default', hiddenReason: null };
    expect(filterSupportedCommands(raw, [taken]).some((c) => c.name === name)).toBe(false);
  });
});

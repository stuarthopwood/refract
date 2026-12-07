// Source grouping for the slash menu (#760): which heading a command sits under and the order
// of rows inside it. Pure so the menu, its keyboard walk and its tests share one answer.

import type { SlashCommandDescriptor } from './frames';

export type SlashGroupId = 'builtin' | 'commands' | 'extensions' | 'skills';

export interface SlashGroup {
  id: SlashGroupId;
  label: string;
}

// `commands` is one group, not Project then User (#760 grill point 2): OMP reports both as
// `source: 'file'` with no path or level on the descriptor, so the two cannot be told apart.
const SLASH_GROUPS: Readonly<Record<SlashGroupId, SlashGroup>> = {
  builtin: { id: 'builtin', label: 'Built-in' },
  commands: { id: 'commands', label: 'Project and user' },
  extensions: { id: 'extensions', label: 'Extensions' },
  skills: { id: 'skills', label: 'Skills' },
};

const SLASH_GROUP_ORDER: readonly SlashGroupId[] = ['builtin', 'commands', 'extensions', 'skills'];

// One collator for every sort: `localeCompare` with locale options builds a fresh one per comparison.
const NAME_COLLATOR = new Intl.Collator('en', { sensitivity: 'base' });

/** An absent or unknown source is built-in, the same fail-closed default the Rust policy uses. */
export function slashGroupFor(source: SlashCommandDescriptor['source']): SlashGroup {
  switch (source) {
    case 'file':
      return SLASH_GROUPS.commands;
    case 'extension':
    case 'custom':
      return SLASH_GROUPS.extensions;
    case 'skill':
      return SLASH_GROUPS.skills;
    default:
      return SLASH_GROUPS.builtin;
  }
}

export interface SlashGroupSection<M> {
  group: SlashGroup;
  rows: M[];
}

/**
 * Splits already-ranked matches into one section per non-empty group.
 * With no query the groups follow the fixed order and rows sort alphabetically. With a query the
 * rows keep their relevance order and the groups follow the first row each one holds, so the best
 * match stays the first row and Enter or Tab still completes it.
 */
export function groupSlashMatches<M extends { command: SlashCommandDescriptor }>(
  matches: readonly M[],
  hasQuery: boolean,
): SlashGroupSection<M>[] {
  const rowsByGroup = new Map<SlashGroupId, M[]>();
  for (const match of matches) {
    const id = slashGroupFor(match.command.source).id;
    const rows = rowsByGroup.get(id);
    if (rows) rows.push(match);
    else rowsByGroup.set(id, [match]);
  }
  const order = hasQuery ? [...rowsByGroup.keys()] : SLASH_GROUP_ORDER;
  const sections: SlashGroupSection<M>[] = [];
  for (const id of order) {
    const rows = rowsByGroup.get(id);
    if (!rows) continue;
    if (!hasQuery) rows.sort((a, b) => NAME_COLLATOR.compare(a.command.name, b.command.name));
    sections.push({ group: SLASH_GROUPS[id], rows });
  }
  return sections;
}

/** Cuts a flat row list into runs of the same group, keeping each row's index in the flat list. */
export function sectionRowsByGroup<R extends { group?: SlashGroup }>(
  rows: readonly R[],
): Array<{ group: SlashGroup | undefined; rows: Array<{ row: R; index: number }> }> {
  const sections: Array<{ group: SlashGroup | undefined; rows: Array<{ row: R; index: number }> }> = [];
  rows.forEach((row, index) => {
    const last = sections[sections.length - 1];
    if (last && last.group?.id === row.group?.id) last.rows.push({ row, index });
    else sections.push({ group: row.group, rows: [{ row, index }] });
  });
  return sections;
}

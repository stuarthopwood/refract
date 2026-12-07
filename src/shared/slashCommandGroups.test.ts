import { describe, expect, test } from 'vitest';
import type { SlashCommandDescriptor } from './frames';
import { groupSlashMatches, sectionRowsByGroup, slashGroupFor, type SlashGroup } from './slashCommandGroups';

function match(name: string, source?: SlashCommandDescriptor['source']) {
  return { command: { name, description: '', source } satisfies SlashCommandDescriptor };
}

const names = (rows: Array<{ command: { name: string } }>) => rows.map((row) => row.command.name);

describe('slashGroupFor (#760)', () => {
  test.each([
    ['builtin', 'builtin'],
    ['native', 'builtin'],
    ['preinstalled', 'builtin'],
    ['file', 'commands'],
    ['extension', 'extensions'],
    ['custom', 'extensions'],
    ['skill', 'skills'],
  ] as const)('Given source %s, Then it sits in the %s group', (source, group) => {
    expect(slashGroupFor(source).id).toBe(group);
  });

  test.each([undefined, 'mcp_prompt', 'some-future-source'])(
    'Given a missing or unknown source (%s), Then it falls back to Built-in like the Rust policy',
    (source) => {
      expect(slashGroupFor(source).id).toBe('builtin');
    },
  );
});

describe('groupSlashMatches (#760)', () => {
  const all = [
    match('skill:zeta', 'skill'),
    match('review', 'custom'),
    match('check-build', 'file'),
    match('todo', 'builtin'),
    match('new', 'native'),
    match('skill:alpha', 'skill'),
    match('Deploy', 'file'),
  ];

  test('Given no query, Then groups follow Built-in, Project and user, Extensions, Skills with alphabetical rows', () => {
    const sections = groupSlashMatches(all, false);
    expect(sections.map((section) => section.group.label)).toEqual(['Built-in', 'Project and user', 'Extensions', 'Skills']);
    expect(sections.map((section) => names(section.rows))).toEqual([
      ['new', 'todo'],
      ['check-build', 'Deploy'],
      ['review'],
      ['skill:alpha', 'skill:zeta'],
    ]);
  });

  test('Given no query and no skills, Then the Skills heading is not produced', () => {
    const sections = groupSlashMatches([match('todo', 'builtin'), match('check-build', 'file')], false);
    expect(sections.map((section) => section.group.id)).toEqual(['builtin', 'commands']);
  });

  test('Given a query, Then rows keep relevance order and the group holding the best match comes first', () => {
    const ranked = [match('skill:build', 'skill'), match('check-build', 'file'), match('skill:builder', 'skill'), match('todo', 'builtin')];
    const sections = groupSlashMatches(ranked, true);
    expect(sections.map((section) => section.group.id)).toEqual(['skills', 'commands', 'builtin']);
    expect(names(sections[0]!.rows)).toEqual(['skill:build', 'skill:builder']);
  });

  test('Given a query whose relevance order is not alphabetical inside one group, Then that order is kept and the first row is the best match', () => {
    const ranked = [match('skill:zeta', 'skill'), match('skill:alpha', 'skill')];
    const sections = groupSlashMatches(ranked, true);
    expect(names(sections[0]!.rows)).toEqual(['skill:zeta', 'skill:alpha']);
    expect(names(groupSlashMatches(ranked, false)[0]!.rows)).toEqual(['skill:alpha', 'skill:zeta']);
  });

  test('Given a query matching one group only, Then the other headings are hidden', () => {
    expect(groupSlashMatches([match('skill:build', 'skill')], true).map((section) => section.group.id)).toEqual(['skills']);
  });

  test('Given no matches, Then there are no sections', () => {
    expect(groupSlashMatches([], true)).toEqual([]);
    expect(groupSlashMatches([], false)).toEqual([]);
  });
});

describe('sectionRowsByGroup (#760)', () => {
  const builtin: SlashGroup = { id: 'builtin', label: 'Built-in' };
  const skills: SlashGroup = { id: 'skills', label: 'Skills' };

  test('Given grouped rows, Then each section keeps the flat index arrow keys walk', () => {
    const sections = sectionRowsByGroup([{ group: builtin }, { group: builtin }, { group: skills }]);
    expect(sections.map((section) => section.rows.map(({ index }) => index))).toEqual([[0, 1], [2]]);
  });

  test('Given rows with no group, Then they stay one unlabelled section', () => {
    const sections = sectionRowsByGroup([{}, {}]);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.group).toBeUndefined();
  });
});

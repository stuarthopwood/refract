import { describe, expect, test } from 'vitest'
import { hasClassToken } from '@/components/ui/classToken'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SlashCommand } from '../../../shared/ipc'
import {
  COMPOSER_MENU_LIST_CLASS,
  COMPOSER_MENU_NOTICE_CLASS,
  rankSlashMenuCommands,
  SlashMenu,
  slashOptionId,
  slashRowKey,
  type SlashMenuRow
} from './SlashMenu'

describe('composer menus (#2229)', () => {
  test.each([COMPOSER_MENU_LIST_CLASS, COMPOSER_MENU_NOTICE_CLASS])('Given a slash or # panel, Then it paints the menu surface and never the popover fill', (panel) => {
    expect(hasClassToken(panel, 'bg-menu-surface')).toBe(true)
    expect(hasClassToken(panel, 'bg-popover')).toBe(false)
  })

  test('Given the list, Then it is 24rem wide capped at the composer, tall enough for about five two-line rows', () => {
    expect(hasClassToken(COMPOSER_MENU_LIST_CLASS, 'w-96')).toBe(true)
    expect(hasClassToken(COMPOSER_MENU_LIST_CLASS, 'max-w-full')).toBe(true)
    expect(hasClassToken(COMPOSER_MENU_LIST_CLASS, 'max-h-80')).toBe(true)
  })

  test('Given rows, Then the name is never truncated and the description is a two-line clamp that is the row title', () => {
    const commands: SlashCommand[] = [{ name: 'goal', description: 'Start a goal the agent works toward', source: 'builtin', subcommands: [{ name: 'x', description: 'X' }] }]
    const rows = rankSlashMenuCommands({ step: 'command', query: '' }, commands)
    const html = renderToStaticMarkup(createElement(SlashMenu, { id: 'm', commands: rows, activeIndex: 0, onSelect: () => undefined, onActiveIndexChange: () => undefined }))
    expect(html).not.toContain('truncate')
    expect(html).toContain('title="Start a goal the agent works toward"')
    expect(html).toContain('line-clamp-2')
    const bare = rankSlashMenuCommands({ step: 'subcommand', parent: commands[0]!, query: '' }, commands)
    const bareHtml = renderToStaticMarkup(createElement(SlashMenu, { id: 'm', commands: bare, activeIndex: 0, onSelect: () => undefined, onActiveIndexChange: () => undefined }))
    expect(bareHtml).toContain('Run /goal')
    expect(bareHtml).toContain('title="Run /goal now, without choosing a subcommand"')
  })
})

describe('slash menu source grouping (#760)', () => {
  const commands: SlashCommand[] = [
    { name: 'skill:review-pr', description: 'Review a PR', source: 'skill' },
    { name: 'check-build', description: 'Run the build check', source: 'file' },
    { name: 'todo', description: 'Show todos', source: 'builtin', subcommands: [{ name: 'done', description: 'Mark done' }] },
    { name: 'new', description: 'New conversation', source: 'native' }
  ]
  // Adds a second skill that matches "build" and two skills whose relevance order for "ze" is not alphabetical.
  const queryCommands: SlashCommand[] = [
    ...commands,
    { name: 'skill:build-it', description: 'Build it', source: 'skill' },
    { name: 'skill:alpha-zeta', description: 'Alpha', source: 'skill' },
    { name: 'skill:zeta', description: 'Zeta', source: 'skill' }
  ]

  function renderMenu(rows: SlashMenuRow[], activeIndex: number): string {
    return renderToStaticMarkup(createElement(SlashMenu, { id: 'm', commands: rows, activeIndex, onSelect: () => undefined, onActiveIndexChange: () => undefined }))
  }

  function parseOptions(html: string) {
    return [...html.matchAll(/<div id="([^"]+)" role="option" aria-selected="(true|false)" data-active="(true|false)"/g)].map((found) => ({
      id: found[1],
      selected: found[2] === 'true',
      active: found[3] === 'true'
    }))
  }

  test('Given a bare slash, Then rows come grouped Built-in, Project and user, Skills and sorted inside each', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: '' }, commands)
    expect(rows.map((row) => row.command.name)).toEqual(['new', 'todo', 'check-build', 'skill:review-pr'])
  })

  test('Given a query hitting two groups, Then arrow keys walk one flat list across groups and the best match leads', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: 'build' }, queryCommands)
    expect(rows.map((row) => [row.group?.id, row.command.name])).toEqual([
      ['skills', 'skill:build-it'],
      ['commands', 'check-build']
    ])
  })

  test('Given a query whose relevance order is not alphabetical inside one group, Then the order is kept and the first row is the best match', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: 'ze' }, queryCommands)
    expect(rows.map((row) => row.command.name)).toEqual(['skill:zeta', 'skill:alpha-zeta'])
    expect(rows[0]!.command.name).toBe('skill:zeta')
  })

  test('Given a subcommand step, Then rows are not grouped', () => {
    const rows = rankSlashMenuCommands({ step: 'subcommand', parent: commands[2]!, query: '' }, commands)
    expect(rows.every((row) => row.group === undefined)).toBe(true)
  })

  test('Given the bare list, Then only the groups that hold commands render a heading, each labelling its options', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: '' }, commands)
    const html = renderToStaticMarkup(
      createElement(SlashMenu, { id: 'm', commands: rows, activeIndex: 0, onSelect: () => undefined, onActiveIndexChange: () => undefined })
    )
    const headings = [...html.matchAll(/role="presentation"[^>]*>([^<]+)</g)].map((found) => found[1])
    expect(headings).toEqual(['Built-in', 'Project and user', 'Skills'])
    expect(html).not.toContain('Extensions')
    expect(html.match(/role="group" aria-labelledby="m-group-skills"/)).not.toBeNull()
    expect(html.match(/role="option"/g)).toHaveLength(4)
  })

  test('Given a query hitting two groups, Then the rendered headings and options follow the relevance order', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: 'build' }, queryCommands)
    const html = renderMenu(rows, 0)
    expect([...html.matchAll(/role="presentation"[^>]*>([^<]+)</g)].map((found) => found[1])).toEqual(['Skills', 'Project and user'])
    expect(parseOptions(html).map((option) => option.id)).toEqual(rows.map((row) => slashOptionId('m', slashRowKey(row))))
  })

  test('Given the active index on the first row of a later group, Then only that option is selected and the markup follows the ranked order', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: '' }, commands)
    const html = renderMenu(rows, 2)
    const options = parseOptions(html)
    expect(options.map((option) => option.id)).toEqual(rows.map((row) => slashOptionId('m', slashRowKey(row))))
    expect(options.filter((option) => option.selected && option.active).map((option) => option.id)).toEqual([slashOptionId('m', 'check-build')])
    expect(options.filter((option) => option.selected || option.active)).toHaveLength(1)
  })
})

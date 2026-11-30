import { describe, expect, test } from 'vitest'
import { hasClassToken } from '@/components/ui/classToken'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SlashCommand } from '../../../shared/ipc'
import { COMPOSER_MENU_LIST_CLASS, COMPOSER_MENU_NOTICE_CLASS, composerMenuRowClass, rankSlashMenuCommands, SlashMenu } from './SlashMenu'

describe('composer menus (#2229)', () => {
  test.each([COMPOSER_MENU_LIST_CLASS, COMPOSER_MENU_NOTICE_CLASS])('Given a slash or # panel, Then it paints the menu surface and never the popover fill', (panel) => {
    expect(hasClassToken(panel, 'bg-menu-surface')).toBe(true)
    expect(hasClassToken(panel, 'bg-popover')).toBe(false)
  })

  test('Given the active row, Then it uses the hover wash with foreground text and keeps the indicator border', () => {
    const active = composerMenuRowClass(true)
    expect(hasClassToken(active, 'bg-menu-hover')).toBe(true)
    expect(hasClassToken(active, 'text-foreground')).toBe(true)
    expect(hasClassToken(active, 'border-l-active-indicator')).toBe(true)
    expect(hasClassToken(active, 'bg-accent')).toBe(false)
    expect(hasClassToken(active, 'text-accent-foreground')).toBe(false)
  })

  test('Given an inactive row, Then it carries no fill', () => {
    expect(hasClassToken(composerMenuRowClass(false), 'bg-menu-hover')).toBe(false)
  })
})

describe('slash menu source grouping (#760)', () => {
  const commands: SlashCommand[] = [
    { name: 'skill:review-pr', description: 'Review a PR', source: 'skill' },
    { name: 'check-build', description: 'Run the build check', source: 'file' },
    { name: 'todo', description: 'Show todos', source: 'builtin', subcommands: [{ name: 'done', description: 'Mark done' }] },
    { name: 'new', description: 'New conversation', source: 'native' }
  ]

  test('Given a bare slash, Then rows come grouped Built-in, Project and user, Skills and sorted inside each', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: '' }, commands)
    expect(rows.map((row) => row.command.name)).toEqual(['new', 'todo', 'check-build', 'skill:review-pr'])
  })

  test('Given a query, Then arrow keys walk one flat list across groups and the best match leads', () => {
    const rows = rankSlashMenuCommands({ step: 'command', query: 'review' }, commands)
    expect(rows.map((row) => row.command.name)).toEqual(['skill:review-pr'])
    expect(rows[0]!.group?.id).toBe('skills')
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
})

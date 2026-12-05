import { useEffect, useMemo, useRef } from 'react'
import { cn } from '@/lib/utils'
import type { SlashCommand } from '../../../shared/ipc'
import { rankSlashCommands, type SlashCommandMatch, type SlashMatchRange } from '../../../shared/slashCommandSearch'
import { groupSlashMatches, sectionRowsByGroup, type SlashGroup } from '../../../shared/slashCommandGroups'
import { ListboxGroupHeading } from '@/components/ListboxGroupHeading'
import { ListboxOption } from '@/components/ui/listbox-option'

export type { SlashCommandMatch } from '../../../shared/slashCommandSearch'

/** Step 1: */
export type SlashMenuState =
  | { step: 'command'; query: string }
  | { step: 'subcommand'; parent: SlashCommand; query: string }

export function parseSlashMenuState(text: string, commands: readonly SlashCommand[]): SlashMenuState | null {
  if (!text.startsWith('/')) return null
  const rest = text.slice(1)
  const spaceIndex = rest.search(/\s/)
  if (spaceIndex === -1) return { step: 'command', query: rest }
  const name = rest.slice(0, spaceIndex)
  const afterSpace = rest.slice(spaceIndex + 1)
  if (/\s/.test(afterSpace)) return null // a second space: this invocation is already complete
  const parent = commands.find((command) => command.name === name || (command.aliases ?? []).includes(name))
  if (!parent || !parent.subcommands || parent.subcommands.length === 0) return null
  return { step: 'subcommand', parent, query: afterSpace }
}

function orderSubcommandsForEmptyQuery(subcommands: readonly SlashCommand[]): readonly SlashCommand[] {
  const statusIndex = subcommands.findIndex((sub) => sub.name === 'status')
  if (statusIndex <= 0) return subcommands
  const reordered = subcommands.slice()
  const [status] = reordered.splice(statusIndex, 1)
  reordered.unshift(status!)
  return reordered
}

/** A row the slash menu shows; `isRunBare` marks the synthetic "Run /<cmd>" row every */
export interface SlashMenuRow extends SlashCommandMatch {
  isRunBare?: boolean
  group?: SlashGroup
}

/** A stable per-row key, shared between this module's own rendering and the composer's */
export function slashRowKey(row: SlashMenuRow): string {
  return row.isRunBare ? ':run-bare' : row.command.name
}

/** The ranked, filtered list the menu shows for a given parsed `state` (issue #947: */
export function rankSlashMenuCommands(state: SlashMenuState, commands: readonly SlashCommand[]): SlashMenuRow[] {
  if (state.step === 'command') {
    const ranked = rankSlashCommands(state.query, commands)
    return groupSlashMatches(ranked, state.query !== '').flatMap(({ group, rows }) => rows.map((row): SlashMenuRow => ({ ...row, group })))
  }
  const subcommands = state.query === '' ? orderSubcommandsForEmptyQuery(state.parent.subcommands!) : state.parent.subcommands!
  const ranked = rankSlashCommands(state.query, subcommands)
  if (state.query !== '') return ranked
  const runBare: SlashMenuRow = { command: state.parent, nameMatchRanges: [], isRunBare: true }
  return [runBare, ...ranked]
}

export const COMPOSER_MENU_NOTICE_CLASS =
  'absolute bottom-full left-0 z-10 mb-1 w-96 max-w-full rounded-lg bg-menu-surface p-2 text-sm text-muted-foreground shadow-md ring-1 ring-elevated-edge'
// Two-line rows are taller, so the list keeps room for about five before it scrolls.
export const COMPOSER_MENU_LIST_CLASS =
  'absolute bottom-full left-0 z-10 mb-1 max-h-80 w-96 max-w-full overflow-y-auto overflow-x-hidden rounded-lg bg-menu-surface p-1 text-sm text-popover-foreground shadow-md ring-1 ring-elevated-edge'
const STUCK_HEADING_COVERS_LIST_PADDING_CLASS = 'sticky -top-1 z-10 bg-menu-surface pt-2'

export interface SlashMenuProps {
  id: string
  commands: SlashMenuRow[]
  activeIndex: number
  labelPrefix?: string
  ariaLabel?: string
  noMatchesText?: string
  onSelect(command: SlashCommand, isRunBare?: boolean): void
  onActiveIndexChange(index: number): void
}

/** Stable id for a given row, keyed on `slashRowKey` (not position, gate round 1 Low above), */
export function slashOptionId(menuId: string, rowKey: string): string {
  return `${menuId}-option-${encodeURIComponent(rowKey)}`
}

function renderMatchedName(name: string, ranges: readonly SlashMatchRange[]) {
  if (ranges.length === 0) return name
  const parts: Array<string | { bold: string }> = []
  let cursor = 0
  for (const [rawStart, rawEnd] of ranges) {
    const start = Math.max(0, Math.min(rawStart, name.length))
    const end = Math.max(start, Math.min(rawEnd, name.length))
    if (start > cursor) parts.push(name.slice(cursor, start))
    if (end > start) parts.push({ bold: name.slice(start, end) })
    cursor = Math.max(cursor, end)
  }
  if (cursor < name.length) parts.push(name.slice(cursor))
  return parts.map((part, index) => (typeof part === 'string' ? <span key={index}>{part}</span> : <b key={index}>{part.bold}</b>))
}

export function SlashMenu({
  id,
  commands,
  activeIndex,
  labelPrefix = '/',
  ariaLabel = 'Slash commands',
  noMatchesText = 'No matching commands',
  onSelect,
  onActiveIndexChange
}: SlashMenuProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const sections = useMemo(() => sectionRowsByGroup(commands), [commands])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, commands])

  if (commands.length === 0) {
    return (
      <div aria-hidden="true" className={COMPOSER_MENU_NOTICE_CLASS}>
        {noMatchesText}
      </div>
    )
  }

  return (
    <div
      ref={listRef}
      id={id}
      role="listbox"
      aria-label={ariaLabel}
      className={COMPOSER_MENU_LIST_CLASS}
    >
      {sections.map(({ group, rows }, sectionIndex) => {
        const headingId = group ? `${id}-group-${group.id}` : undefined
        return (
          <div key={group?.id ?? 'ungrouped'} role={group ? 'group' : 'presentation'} aria-labelledby={headingId}>
            {group && headingId && (
              <ListboxGroupHeading
                id={headingId}
                className={cn(STUCK_HEADING_COVERS_LIST_PADDING_CLASS, sectionIndex === 0 && '-mt-1')}
              >
                {group.label}
              </ListboxGroupHeading>
            )}
            {rows.map(({ row: match, index }) => (
              <ListboxOption
                key={slashRowKey(match)}
                id={slashOptionId(id, slashRowKey(match))}
                active={index === activeIndex}
                selected={index === activeIndex}
                onActivate={() => onActiveIndexChange(index)}
                onSelect={() => onSelect(match.command, match.isRunBare)}
                className="scroll-mt-6"
                description={match.isRunBare ? 'Send now' : match.command.description}
                // The bare row's own name does not say what activating it does.
                descriptionTitle={match.isRunBare ? `Run /${match.command.name} now, without choosing a subcommand` : undefined}
              >
                {match.isRunBare ? (
                  `Run /${match.command.name}`
                ) : (
                  <>
                    {labelPrefix}
                    {renderMatchedName(match.command.name, match.nameMatchRanges)}
                  </>
                )}
              </ListboxOption>
            ))}
          </div>
        )
      })}
    </div>
  )
}

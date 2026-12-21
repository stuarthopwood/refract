// No jsdom: the footer is a pure function of its props, rendered to a string for markup and called directly
// to reach the Button's props.
import { createElement, isValidElement } from 'react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button'
import { CHARACTER_PACKS_DOCS_URL, CharacterPickerFooter, rejectedPackText } from './CharacterPickerFooter'
import type { CharacterPickerFooterProps } from './CharacterPickerFooter'

const props = (overrides: Partial<CharacterPickerFooterProps> = {}): CharacterPickerFooterProps => ({ rejected: [], onShowFolder: vi.fn(), ...overrides })
const html = (overrides: Partial<CharacterPickerFooterProps> = {}) => renderToStaticMarkup(createElement(CharacterPickerFooter, props(overrides)))
// Text nodes only: a character scan drops every <...> span, so no tag fragment can survive a pass.
const textOf = (fragment: string) => {
  let out = ''
  let inTag = false
  for (const ch of fragment) {
    if (ch === '<') inTag = true
    else if (ch === '>') inTag = false
    else if (!inTag) out += ch
  }
  return out
}
const innerOf = (markup: string, open: RegExp, close: string) =>
  [...markup.matchAll(open)].map((m) => textOf(markup.slice(m.index + m[0].length, markup.indexOf(close, m.index + m[0].length))))
const alerts = (markup: string) => innerOf(markup, /<p[^>]*role="alert"[^>]*>/g, '</p>')

function findButton(node: ReactNode): ReactElement<ComponentProps<typeof Button>> | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === Button) return node as ReactElement<ComponentProps<typeof Button>>
  const { children } = node.props as { children?: ReactNode }
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findButton(child)
    if (found) return found
  }
  return undefined
}

describe('rejectedPackText', () => {
  it('Given a file-level reason, When formatted, Then it is folder, file and reason', () => {
    expect(rejectedPackText({ folder: 'rivet-9', file: 'idle.png', reason: 'larger than 2 MiB' })).toBe('rivet-9: idle.png: larger than 2 MiB')
    expect(rejectedPackText({ folder: 'rivet-9', file: 'concerned.png', reason: 'missing' })).toBe('rivet-9: concerned.png: missing')
  })

  it('Given a reason for the whole pack with no file, When formatted, Then it is the folder and the reason', () => {
    expect(rejectedPackText({ folder: 'rivet-9', file: null, reason: 'the id is already used by a bundled character' })).toBe('rivet-9: the id is already used by a bundled character')
  })

  it('Given the overflow row with an empty folder, When formatted, Then only the reason shows', () => {
    expect(rejectedPackText({ folder: '', file: null, reason: '3 more character folders were not read; the limit is 50' })).toBe('3 more character folders were not read; the limit is 50')
  })
})

const pack = (n: number): CharacterPickerFooterProps['rejected'][number] => ({ folder: `pack-${n}`, file: 'idle.png', reason: 'missing' })
const listItems = (markup: string) => innerOf(markup, /<li(?:\s[^>]*)?>/g, '</li>')

describe('CharacterPickerFooter', () => {
  it('Given two rejected packs, When rendered, Then one alert gives the count and a plain list gives each row in order', () => {
    const markup = html({
      rejected: [
        { folder: 'a-pack', file: 'idle.png', reason: 'not a PNG image' },
        { folder: 'b-pack', file: 'manifest.json', reason: 'the id must equal the folder name' }
      ]
    })
    expect(alerts(markup)).toEqual(['Error: 2 character packs could not load'])
    expect(listItems(markup)).toEqual(['a-pack: idle.png: not a PNG image', 'b-pack: manifest.json: the id must equal the folder name'])
  })

  it('Given one rejected pack, When rendered, Then the summary is singular', () => {
    expect(alerts(html({ rejected: [pack(1)] }))).toEqual(['Error: 1 character pack could not load'])
  })

  it('Given fifty rejected packs, When rendered, Then there is one alert, five rows and "and 45 more"', () => {
    const markup = html({ rejected: Array.from({ length: 50 }, (_, i) => pack(i)) })
    expect(alerts(markup)).toEqual(['Error: 50 character packs could not load'])
    expect(listItems(markup)).toEqual([...Array.from({ length: 5 }, (_, i) => `pack-${i}: idle.png: missing`), 'and 45 more'])
  })

  it('Given exactly five rejected packs, When rendered, Then all are listed with no "and more" line', () => {
    const markup = html({ rejected: Array.from({ length: 5 }, (_, i) => pack(i)) })
    expect(listItems(markup)).toHaveLength(5)
    expect(markup).not.toContain('and ')
  })

  it('Given more than five rejected packs and the overflow row, When rendered, Then the overflow reason stays listed after "and more"', () => {
    const overflow = { folder: '', file: null, reason: '2 more character folders were not read; the limit is 50' }
    const markup = html({ rejected: [...Array.from({ length: 8 }, (_, i) => pack(i)), overflow] })
    expect(alerts(markup)).toEqual(['Error: 8 character packs could not load'])
    expect(listItems(markup).slice(-2)).toEqual(['and 3 more', '2 more character folders were not read; the limit is 50'])
  })

  it('Given only the overflow row, When rendered, Then the single alert is its reason', () => {
    const markup = html({ rejected: [{ folder: '', file: null, reason: '1 more character folder was not read; the limit is 50' }] })
    expect(alerts(markup)).toEqual(['Error: 1 more character folder was not read; the limit is 50'])
    expect(listItems(markup)).toEqual([])
  })

  it('Given rejected packs, When rendered, Then no row has a dismiss button', () => {
    const markup = html({ rejected: [pack(1), pack(2)], folderError: 'nope', missingId: 'gone' })
    expect(markup.match(/<button/g)).toHaveLength(1)
  })

  it('Given nothing rejected and no missing pack, When rendered, Then there is no status row at all', () => {
    const markup = html()
    expect(markup).not.toContain('data-slot="inline-status"')
    expect(markup).not.toContain('<ul')
    expect(markup).toContain('Show characters folder')
  })

  it('Given a stored pack that has vanished, When rendered, Then one polite note names it and carries the given id', () => {
    const markup = html({ missingId: 'rivet-9', missingNoteId: 'note-id' })
    expect(markup).toMatch(/<p[^>]*data-tone="notice"[^>]*role="status"[^>]*id="note-id"[^>]*>Your character pack rivet-9 is missing, so the default is shown\.<\/p>/)
    expect(html()).not.toContain('is missing')
  })

  it('Given the folder could not be opened, When rendered, Then an error row carries the backend message', () => {
    expect(alerts(html({ folderError: 'could not open the folder' }))).toEqual(['Error: Could not open the characters folder: could not open the folder'])
    expect(alerts(html())).toEqual([])
  })

  it('Given rejected packs, a missing pack and a folder error, When rendered, Then the button and link come first and the status rows follow', () => {
    const markup = html({ rejected: [pack(1)], missingId: 'gone', folderError: 'nope' })
    const at = (text: string) => markup.indexOf(text)
    expect(at('Show characters folder')).toBeLessThan(at('How to make a character pack'))
    expect(at('How to make a character pack')).toBeLessThan(at('1 character pack could not load'))
    expect(at('1 character pack could not load')).toBeLessThan(at('Your character pack gone'))
    expect(at('Your character pack gone')).toBeLessThan(at('Could not open the characters folder'))
  })

  it('Given the footer, When the folder button is pressed, Then it is a ghost button that asks to show the folder', () => {
    const onShowFolder = vi.fn()
    const button = findButton(CharacterPickerFooter(props({ onShowFolder })))!
    expect(button.props).toMatchObject({ variant: 'ghost', type: 'button', children: 'Show characters folder' })
    button.props.onClick!({} as never)
    expect(onShowFolder).toHaveBeenCalledOnce()
  })

  it('Given the folder is opening, When rendered, Then the button is busy', () => {
    expect(findButton(CharacterPickerFooter(props({ showingFolder: true })))!.props.loading).toBe(true)
    expect(findButton(CharacterPickerFooter(props()))!.props.loading).toBeFalsy()
  })

  it('Given the catalogue is loading, When rendered, Then the button is disabled, the link stays and the status rows wait', () => {
    const markup = html({ loading: true, rejected: [pack(1)], missingId: 'gone', folderError: 'nope' })
    expect(findButton(CharacterPickerFooter(props({ loading: true })))!.props.disabled).toBe(true)
    expect(findButton(CharacterPickerFooter(props()))!.props.disabled).toBeFalsy()
    expect(markup).toContain('How to make a character pack')
    expect(markup).not.toContain('data-slot="inline-status"')
  })

  it('Given the footer, When rendered, Then the help is one external link to the character packs guide sized and padded like the button', () => {
    const markup = html()
    expect(CHARACTER_PACKS_DOCS_URL).toMatch(/^https:\/\/github\.com\/stuarthopwood\/refract\/blob\/main\/docs\/design\/character-packs\.md$/)
    expect(markup.match(/<a /g)).toHaveLength(1)
    expect(markup).toContain(`href="${CHARACTER_PACKS_DOCS_URL}"`)
    expect(markup).toContain('rel="noreferrer noopener"')
    expect(markup).toContain('Opens in your browser')
    expect(markup).toMatch(/<a [^>]*class="[^"]*\bmin-h-6\b[^"]*\btext-compact\b/)
  })

  it('Given long folder names, When rendered, Then the rows wrap instead of overflowing', () => {
    expect(html({ rejected: [{ folder: 'x'.repeat(60), file: null, reason: 'bad' }] })).toContain('[overflow-wrap:anywhere]')
  })
})

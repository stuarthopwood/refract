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
const alerts = (markup: string) => [...markup.matchAll(/<p[^>]*role="alert"[^>]*>(.*?)<\/p>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ''))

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

describe('rejectedPackText (FR-067)', () => {
  it('Given a reason that names its file, When formatted, Then it is the folder and the reason', () => {
    expect(rejectedPackText({ folder: 'rivet-9', file: 'idle.png', reason: 'idle.png is larger than 2 MiB' })).toBe('rivet-9: idle.png is larger than 2 MiB')
  })

  it('Given a reason that does not name its file, When formatted, Then the file is added', () => {
    expect(rejectedPackText({ folder: 'rivet-9', file: 'manifest.json', reason: 'unknown field' })).toBe('rivet-9: unknown field (manifest.json)')
  })

  it('Given a pack rejected as a whole with no file, When formatted, Then it is the folder and the reason', () => {
    expect(rejectedPackText({ folder: 'rivet-9', file: null, reason: 'is a symbolic link' })).toBe('rivet-9: is a symbolic link')
  })
})

describe('CharacterPickerFooter', () => {
  it('Given two rejected packs, When rendered, Then each is its own error row in folder order', () => {
    const markup = html({
      rejected: [
        { folder: 'a-pack', file: 'idle.png', reason: 'idle.png is not a PNG' },
        { folder: 'b-pack', file: null, reason: 'id does not match the folder' }
      ]
    })
    expect(alerts(markup)).toEqual(['Error: a-pack: idle.png is not a PNG', 'Error: b-pack: id does not match the folder'])
    expect(markup.match(/data-tone="error"/g)).toHaveLength(2)
  })

  it('Given nothing rejected and no missing pack, When rendered, Then there is no status row at all', () => {
    const markup = html()
    expect(markup).not.toContain('data-slot="inline-status"')
    expect(markup).toContain('Show characters folder')
  })

  it('Given a stored pack that has vanished, When rendered, Then one polite note names it', () => {
    const markup = html({ missingId: 'rivet-9' })
    expect(markup).toMatch(/<p[^>]*data-tone="notice"[^>]*role="status"[^>]*>Your character pack rivet-9 is missing, so the default is shown\.<\/p>/)
    expect(html()).not.toContain('is missing')
  })

  it('Given the folder could not be opened, When rendered, Then an error row carries the backend message', () => {
    expect(alerts(html({ folderError: 'could not open the folder' }))).toEqual(['Error: Could not open the characters folder: could not open the folder'])
    expect(alerts(html())).toEqual([])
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

  it('Given the footer, When rendered, Then the help is one external link to the character packs guide', () => {
    const markup = html()
    expect(CHARACTER_PACKS_DOCS_URL).toMatch(/^https:\/\/github\.com\/stuarthopwood\/refract\/blob\/main\/docs\/design\/character-packs\.md$/)
    expect(markup.match(/<a /g)).toHaveLength(1)
    expect(markup).toContain(`href="${CHARACTER_PACKS_DOCS_URL}"`)
    expect(markup).toContain('rel="noreferrer noopener"')
    expect(markup).toContain('Opens in your browser')
  })

  it('Given long folder names, When rendered, Then the rows wrap instead of overflowing', () => {
    expect(html({ rejected: [{ folder: 'x'.repeat(60), file: null, reason: 'bad' }] })).toContain('[overflow-wrap:anywhere]')
  })
})

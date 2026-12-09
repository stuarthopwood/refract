// The repo has no DOM, so the line renders to a string.
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { DialogError } from './DialogError'

const render = (props: Parameters<typeof DialogError>[0]): string => renderToStaticMarkup(createElement(DialogError, props))
const classes = (html: string): string[] => (html.match(/class="([^"]*)"/)?.[1] ?? '').split(' ')

describe('DialogError', () => {
  it('Given no density, When it renders, Then the type stays the default size for every other caller', () => {
    const list = classes(render({ message: 'Boom' }))
    expect(list).toContain('text-sm')
    expect(list).not.toContain('text-xs')
  })

  it('Given compact density, When it renders, Then the text is small but the icon and destructive colour stay and padding is still dropped', () => {
    const html = render({ message: 'Boom', density: 'compact' })
    expect(classes(html)).toContain('text-xs')
    expect(classes(html)).toContain('text-destructive')
    expect(classes(html)).toContain('p-0')
    expect(classes(html)).not.toContain('px-2')
    expect(html).toContain('<svg')
  })

  it('Given a class and a title, When it renders, Then both reach the line so a container can bound the text and show it whole', () => {
    const html = render({ message: 'Boom', className: 'line-clamp-3', title: 'Full text' })
    expect(classes(html)).toContain('line-clamp-3')
    expect(html).toContain('title="Full text"')
  })

  it('Given no message, When it renders, Then the alert stays mounted but screen-reader-only', () => {
    expect(classes(render({ message: null, density: 'compact' }))).toContain('sr-only')
  })
})

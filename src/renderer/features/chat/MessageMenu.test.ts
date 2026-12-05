// The repo has no jsdom, so each Copy button's accessible name is read from server-rendered markup. The armed
// state (hover controls mounted) is a useState(false) that only a pointer or focus event flips, so the test
// starts that state at true for the armed cases; the menu shell and CopyButton are stubbed to expose their label.
import type * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { MessageActionState } from './MessageActions'

const forced = vi.hoisted(() => ({ armed: false }))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof React>()
  const useState = ((initial: unknown) => actual.useState(forced.armed && initial === false ? true : initial)) as typeof actual.useState
  return { ...actual, default: { ...actual, useState }, useState }
})

// vi.mock factories run before this file's own imports bind, so they load react dynamically.
vi.mock('./linkClipboard', () => ({ copyLinkText: vi.fn() }))

vi.mock('./TranscriptMenu', async () => {
  const { createElement: h } = await import('react')
  return {
    TranscriptMenu: ({ children }: { children: React.ReactNode }) => h('div', null, children),
    TranscriptKebab: () => null
  }
})

vi.mock('@/components/ui/copy-button', async () => {
  const { createElement: h } = await import('react')
  return { CopyButton: ({ label }: { label: string }) => h('button', { type: 'button', 'aria-label': label }) }
})

const idle: MessageActionState = { reason: null, busy: false, error: null, rewindToHere: vi.fn(), editAndResend: vi.fn(), fork: vi.fn() }
vi.mock('./MessageActions', () => ({ useMessageActions: () => ({ actions: idle, arm: () => undefined }) }))

import { MessageMenu } from './MessageMenu'

const render = (text: string, armed: boolean, entryActions?: 'full' | 'fork') => {
  forced.armed = armed
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MessageMenu, { id: 'm1', text, entryActions, children: 'body' })))
}

const labels = (html: string) => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1] ?? '')

afterEach(() => {
  forced.armed = false
})

describe('message menu Copy accessible name', () => {
  it.each([
    ['unarmed placeholder', false],
    ['armed CopyButton', true]
  ])('%s is named by the opening words of the message', (_, armed) => {
    expect(labels(render('  Fix the\n  login   bug ', armed))).toEqual(['Copy message: Fix the login bug'])
  })

  // Entry actions mount only in the armed branch, so this label proves the armed render was taken.
  it('the armed render mounts the entry actions the placeholder lacks', () => {
    expect(labels(render('Fix the login bug', true, 'full'))).toContain('Edit and resend: Fix the login bug')
    expect(labels(render('Fix the login bug', false, 'full'))).not.toContain('Edit and resend: Fix the login bug')
  })

  it.each(['', '   ', '\n\t \n'])('offers no Copy button for the empty message %j, armed or not', (text) => {
    expect(labels(render(text, false))).toEqual([])
    expect(labels(render(text, true))).toEqual([])
  })

  it('a long message is cut to the same snippet on Copy, Edit and resend, Rewind and Fork', () => {
    const all = labels(render(`${'word '.repeat(60)}end`, true, 'full'))
    const copy = all.find((l) => l.startsWith('Copy message: ')) ?? ''
    const snippet = copy.slice('Copy message: '.length)
    expect(snippet.endsWith('…')).toBe(true)
    expect(all).toEqual(expect.arrayContaining([`Edit and resend: ${snippet}`, `Rewind to here: ${snippet}`, `Fork from here: ${snippet}`]))
  })
})

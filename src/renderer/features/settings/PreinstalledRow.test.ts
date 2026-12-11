// No jsdom: `rowState` is pure, and the row is rendered to a string (the McpPolicySection.test.ts pattern), so
// every state text, accessible name and missing control is asserted from fixtures.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PreinstalledRow } from './PreinstalledRow'
import { APPLIES_NEXT_SESSION_TEXT, fromCommand, fromItem, hasLiveSession, itemTitle, rowDomId, rowKey, rowState, spokenName } from './preinstalledRows'
import type { PreinstalledRowItem } from './preinstalledRows'

const item = (over: Partial<PreinstalledRowItem> = {}): PreinstalledRowItem => ({
  kind: 'hook',
  name: 'refract-safe-delete',
  description: 'Blocks a destructive delete.',
  origin: 'default',
  enabled: true,
  edited: false,
  clash: null,
  path: 'C:/agent/hooks/refract-safe-delete.js',
  ...over
})

function render(row: PreinstalledRowItem, liveSession = false): string {
  return renderToStaticMarkup(createElement(PreinstalledRow, { item: row, liveSession, editRef: null, onEdit: () => {}, onToggle: () => {}, onReset: () => {}, onDelete: () => {} }))
}

describe('rowState', () => {
  it('says Default and Enabled for an untouched bundled item, with a Disable button', () => {
    const state = rowState(item(), false)
    expect([state.originText, state.enabledText, state.editedText]).toEqual(['Default', 'Enabled', null])
    expect([state.toggleText, state.spokenName]).toEqual(['Disable', 'refract-safe-delete hook'])
  })

  it('says Disabled with an Enable button once switched off', () => {
    const state = rowState(item({ enabled: false }), false)
    expect([state.enabledText, state.toggleText]).toEqual(['Disabled', 'Enable'])
  })

  it('says Edited, and offers Reset, only for a default that differs from the bundle', () => {
    const edited = rowState(item({ edited: true }), false)
    expect([edited.editedText, edited.canReset]).toEqual(['Edited', true])
    const own = rowState(item({ origin: 'user', enabled: undefined, edited: true }), false)
    expect([own.editedText, own.canReset]).toEqual([null, false])
    expect(rowState(item(), false).canReset).toBe(false)
  })

  it('gives a developer-authored skill its path and no switch', () => {
    const state = rowState(item({ kind: 'skill', name: 'mine', origin: 'user', enabled: undefined, path: 'C:/agent/skills/mine/SKILL.md' }), false)
    expect(state.originText).toBe('Added by you')
    expect([state.enabledText, state.toggleText]).toEqual([null, null])
    expect([state.path, state.spokenName]).toEqual(['C:/agent/skills/mine/SKILL.md', 'mine skill'])
  })

  it('offers Delete only for a command the developer added', () => {
    expect(rowState(item({ kind: 'command', name: 'standup', origin: 'user', path: undefined }), false).canDelete).toBe(true)
    expect(rowState(item({ kind: 'command', origin: 'default' }), false).canDelete).toBe(false)
    expect(rowState(item({ kind: 'hook', origin: 'user', enabled: undefined }), false).canDelete).toBe(false)
  })

  it('shows a clash as text', () => {
    expect(rowState(item({ clash: 'A built-in command of the same name wins' }), false).clashText).toBe('A built-in command of the same name wins')
  })

  it('shows the apply text for a default skill or hook only while a Session runs', () => {
    expect(rowState(item(), true).applyText).toBe(APPLIES_NEXT_SESSION_TEXT)
    expect(rowState(item(), false).applyText).toBeNull()
    expect(rowState(item({ kind: 'skill' }), true).applyText).toBe(APPLIES_NEXT_SESSION_TEXT)
  })

  it('never shows the apply text for a command, which applies to the next send', () => {
    expect(rowState(item({ kind: 'command' }), true).applyText).toBeNull()
  })
})

describe('hasLiveSession', () => {
  it('is true when any Session has a live agent and false when every one is stopped or none exist', () => {
    expect(hasLiveSession([{ status: 'stopped' }, { status: 'idle' }])).toBe(true)
    expect(hasLiveSession([{ status: 'working' }])).toBe(true)
    expect(hasLiveSession([{ status: 'stopped' }])).toBe(false)
    expect(hasLiveSession([])).toBe(false)
  })
})

describe('row identity', () => {
  it('keys a row by kind, origin and name, so a developer skill and a bundled skill of one name differ', () => {
    expect(rowKey({ kind: 'skill', origin: 'default', name: 'a' })).not.toBe(rowKey({ kind: 'skill', origin: 'user', name: 'a' }))
  })

  it('keeps names that differ only in punctuation apart in the DOM id', () => {
    const id = (name: string) => rowDomId({ kind: 'skill', origin: 'user', name })
    expect(new Set([id('a b'), id('a-b'), id('a_b'), id('a.b')]).size).toBe(4)
    expect(id('a b')).toMatch(/^[a-z0-9_-]+$/i)
  })

  it('titles a command with a slash and speaks the kind after it', () => {
    expect([itemTitle({ kind: 'command', name: 'readme' }), spokenName({ kind: 'command', name: 'readme' })]).toEqual(['/readme', '/readme command'])
    expect(spokenName({ kind: 'hook', name: 'guard' })).toBe('guard hook')
  })
})

describe('row mapping', () => {
  it('carries a command prompt and its hidden reason, and an item path', () => {
    const command = fromCommand({ name: 'standup', description: 'd', prompt: 'p', enabled: true, edited: false, origin: 'default', hiddenReason: 'shadowed' })
    expect([command.kind, command.prompt, command.clash, command.path]).toEqual(['command', 'p', 'shadowed', undefined])
    const hook = fromItem({ kind: 'hook', name: 'h', description: '', origin: 'user', edited: false, clash: null, path: 'C:/h.js' })
    expect([hook.enabled, hook.path]).toEqual([undefined, 'C:/h.js'])
    const bundled = fromItem({ kind: 'hook', name: 'h', description: '', origin: 'default', enabled: false, edited: false, clash: null, path: 'C:/h.js' })
    expect(bundled.enabled).toBe(false)
  })
})

describe('PreinstalledRow markup', () => {
  it('prints every state as text and ends each button name with the item, so the name contains the visible text', () => {
    const html = render(item({ edited: true }))
    for (const state of ['Default', 'Edited', 'Enabled']) expect(html).toContain(`>${state}<`)
    expect(html).toContain('Blocks a destructive delete.')
    for (const button of ['Edit', 'Disable', 'Reset to default']) {
      expect(html).toContain(`${button}<span class="sr-only"> refract-safe-delete hook</span>`)
    }
    expect(html).not.toContain('aria-label=')
    expect(html).not.toContain('Delete<span')
  })

  it('renders no switch or reset control for a developer-authored hook, only its path and Edit', () => {
    const html = render(item({ name: 'mine', origin: 'user', enabled: undefined, edited: true }))
    expect(html).toContain('>Added by you<')
    expect(html).toContain('C:/agent/hooks/refract-safe-delete.js')
    expect(html).toContain('Edit<span class="sr-only"> mine hook</span>')
    expect(html).not.toMatch(/(Enable|Disable|Reset to default)</)
    expect(html).not.toContain('Enabled')
    expect(html).not.toContain('Disabled')
  })

  it('offers Delete, named for the command, on a command the developer added', () => {
    const html = render(item({ kind: 'command', name: 'standup', origin: 'user', path: undefined }))
    expect(html).toContain('Delete<span class="sr-only"> /standup command</span>')
  })

  it('shows Applies the next time a Session starts only while a Session is running', () => {
    expect(APPLIES_NEXT_SESSION_TEXT).toBe('Applies the next time a Session starts')
    expect(render(item(), true)).toContain('Applies the next time a Session starts')
    expect(render(item(), false)).not.toContain('Applies the next time a Session starts')
  })

  it('prints a long listed description whole, ellipsis included, for the wrapping layout to contain', () => {
    const long = `${'https://example.test/a/'.repeat(46).slice(0, 1024)}\u2026`
    const html = render(item({ kind: 'skill', name: 'mine', origin: 'user', enabled: undefined, description: long }))
    expect(html).toContain(`>${long}</span>`)
  })

  it('prefixes a command with a slash and a hook without one', () => {
    expect(render(item({ kind: 'command', name: 'standup' }))).toContain('>/standup</span>')
    expect(render(item())).toContain('>refract-safe-delete</span>')
  })

  it('gives same-named rows of different origin different DOM ids', () => {
    const bundled = render(item({ kind: 'skill', name: 'handoff' }))
    const own = render(item({ kind: 'skill', name: 'handoff', origin: 'user', enabled: undefined }))
    expect(bundled).toContain('id="preinstalled-skill-default-handoff-label"')
    expect(own).toContain('id="preinstalled-skill-user-handoff-label"')
  })
})

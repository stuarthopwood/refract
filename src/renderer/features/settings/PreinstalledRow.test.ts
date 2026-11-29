// No jsdom: `rowState` is pure, and the row is rendered to a string (the McpPolicySection.test.ts pattern), so
// every state text, accessible name and missing control is asserted from fixtures.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PreinstalledRow } from './PreinstalledRow'
import { APPLIES_NEXT_SESSION_TEXT, fromCommand, fromItem, hasLiveSession, rowState } from './preinstalledRows'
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
    expect([state.toggleText, state.toggleLabel]).toEqual(['Disable', 'Disable refract-safe-delete hook'])
  })

  it('says Disabled with an Enable button once switched off', () => {
    const state = rowState(item({ enabled: false }), false)
    expect([state.enabledText, state.toggleText, state.toggleLabel]).toEqual(['Disabled', 'Enable', 'Enable refract-safe-delete hook'])
  })

  it('says Edited, and offers Reset, only for a default that differs from the bundle', () => {
    const edited = rowState(item({ edited: true }), false)
    expect([edited.editedText, edited.resetLabel]).toEqual(['Edited', 'Reset refract-safe-delete hook to default'])
    const own = rowState(item({ origin: 'user', enabled: undefined, edited: true }), false)
    expect([own.editedText, own.resetLabel]).toEqual([null, null])
  })

  it('gives a developer-authored skill its path, an Edit name and no switch', () => {
    const state = rowState(item({ kind: 'skill', name: 'mine', origin: 'user', enabled: undefined, path: 'C:/agent/skills/mine/SKILL.md' }), false)
    expect(state.originText).toBe('Added by you')
    expect([state.enabledText, state.toggleText, state.toggleLabel]).toEqual([null, null, null])
    expect([state.path, state.editLabel]).toEqual(['C:/agent/skills/mine/SKILL.md', 'Edit mine skill'])
  })

  it('offers Delete only for a command the developer added', () => {
    const added = rowState(item({ kind: 'command', name: 'standup', origin: 'user', path: undefined }), false)
    expect(added.deleteLabel).toBe('Delete standup command')
    expect(rowState(item({ kind: 'command', origin: 'default' }), false).deleteLabel).toBeNull()
    expect(rowState(item({ kind: 'hook', origin: 'user', enabled: undefined }), false).deleteLabel).toBeNull()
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

describe('row mapping', () => {
  it('carries a command prompt and its hidden reason, and an item path', () => {
    const command = fromCommand({ name: 'standup', description: 'd', prompt: 'p', enabled: true, edited: false, origin: 'default', hiddenReason: 'shadowed' } as never)
    expect([command.kind, command.prompt, command.clash, command.path]).toEqual(['command', 'p', 'shadowed', undefined])
    const hook = fromItem({ kind: 'hook', name: 'h', description: '', origin: 'user', edited: false, clash: null, path: 'C:/h.js' })
    expect([hook.enabled, hook.path]).toEqual([undefined, 'C:/h.js'])
  })
})

describe('PreinstalledRow markup', () => {
  it('prints every state as text and names each button for the item', () => {
    const html = render(item({ edited: true }))
    expect(html).toContain('Default · Enabled · Edited')
    expect(html).toContain('Blocks a destructive delete.')
    for (const name of ['Edit refract-safe-delete hook', 'Disable refract-safe-delete hook', 'Reset refract-safe-delete hook to default']) {
      expect(html).toContain(`aria-label="${name}"`)
    }
    expect(html).not.toContain('Delete refract-safe-delete')
  })

  it('renders no switch or reset control for a developer-authored hook, only its path and Edit', () => {
    const html = render(item({ name: 'mine', origin: 'user', enabled: undefined, edited: true }))
    expect(html).toContain('Added by you')
    expect(html).toContain('C:/agent/hooks/refract-safe-delete.js')
    expect(html).toContain('aria-label="Edit mine hook"')
    expect(html).not.toMatch(/aria-label="(Enable|Disable|Reset)/)
    expect(html).not.toContain('Enabled')
    expect(html).not.toContain('Disabled')
  })

  it('shows Applies the next time a Session starts only while a Session is running', () => {
    expect(render(item(), true)).toContain(APPLIES_NEXT_SESSION_TEXT)
    expect(render(item(), false)).not.toContain(APPLIES_NEXT_SESSION_TEXT)
  })

  it('prefixes a command with a slash and a hook without one', () => {
    expect(render(item({ kind: 'command', name: 'standup' }))).toContain('>/standup</span>')
    expect(render(item())).toContain('>refract-safe-delete</span>')
  })
})

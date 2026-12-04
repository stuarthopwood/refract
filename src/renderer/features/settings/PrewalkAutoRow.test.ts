// The repo has no jsdom, so the row's markup renders to a string and the write path runs through its pure helper.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { commitPrewalkAuto, PrewalkAutoControl } from './PrewalkAutoRow'

// The real `@/state` wires stores to `window` at import time, which this node-environment suite lacks.
vi.mock('@/state/token-guard-store', () => ({ useTokenGuardStore: vi.fn() }))

type Value = 'off' | 'suggest' | 'on' | 'escalate'
const render = (value: Value, saveError?: string) =>
  renderToStaticMarkup(createElement(PrewalkAutoControl, { value, disabled: false, saveState: saveError ? 'error' : 'idle', saveError, onPick: () => {} }))

describe('PrewalkAutoControl', () => {
  it('shows On selected with its per-choice line', () => {
    const html = render('on')
    expect(/<button[^>]*>On<\/button>/.exec(html)?.[0]).toContain('aria-checked="true"')
    expect(html).toContain('Plans first when worthwhile.')
  })

  it('shows a stored escalate as a disabled, selected segment', () => {
    const html = render('escalate')
    expect(html).toContain('Escalate (set outside Refract)')
    expect(html).toContain('Set outside Refract; pick another choice')
  })

  it('shows the error when a write failed', () => {
    expect(render('on', 'Could not save')).toContain('Could not save')
  })
})

describe('commitPrewalkAuto', () => {
  it('writes the chosen value under prewalk.auto and announces it', async () => {
    const set = vi.fn().mockResolvedValue(true)
    const announce = vi.fn()
    await commitPrewalkAuto(set, () => ({ state: 'saved' }) as never, announce, 'suggest')
    expect(set).toHaveBeenCalledWith('prewalk.auto', 'suggest')
    expect(announce).toHaveBeenCalledWith(expect.stringContaining('Suggest'))
  })

  it('announces nothing when the write is rejected', async () => {
    const announce = vi.fn()
    await commitPrewalkAuto(vi.fn().mockRejectedValue(new Error('x')), () => undefined, announce, 'off')
    expect(announce).not.toHaveBeenCalled()
  })
})

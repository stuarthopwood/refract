// The repo has no jsdom: the slot is rendered to a static string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
// CollapsedLine (imported by toolRowParts) pulls in the renderer state barrel, which needs a browser `window`; the reference renderer reads the Session's Project.
const SESSION = { id: 's1', repositoryId: 'repo-1' }
const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } }
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select({ settings: {} }),
  useSessionsStore: (select: (s: unknown) => unknown) => select({ sessions: [SESSION] }),
  useRepositoriesStore: (select: (s: unknown) => unknown) => select({ repositories: [REPOSITORY] }),
  usePinnedPanelsStore: { getState: () => ({}) }
}))
import { RowTrailing, toolLabelNode, toolRowMeta, toolTargetChip } from './toolRowParts'

const render = (node: React.ReactNode): string => renderToStaticMarkup(createElement('div', null, node))

describe('RowTrailing (#2189)', () => {
  describe('given rows with and without a duration', () => {
    it('keeps the duration column in the markup so the icon stays in one x', () => {
      const withDuration = render(toolRowMeta('done', undefined, '39.8s'))
      const withoutDuration = render(toolRowMeta('running', undefined, undefined))
      expect(withDuration).toContain('data-slot="row-duration"')
      expect(withoutDuration).toContain('data-slot="row-duration"')
      expect(withDuration).toContain('39.8s')
      expect(withoutDuration).not.toContain('sr-only">, </span>')
    })
  })

  describe('given lead text', () => {
    it('places the icon first so a wide lead never moves it, then the duration, then the lead column', () => {
      const html = render(createElement(RowTrailing, { icon: createElement('i', { id: 'icon' }), lead: createElement('b', { id: 'lead' }), duration: '1s' }))
      expect(html.indexOf('id="icon"')).toBeLessThan(html.indexOf('data-slot="row-duration"'))
      expect(html.indexOf('data-slot="row-duration"')).toBeLessThan(html.indexOf('data-slot="row-lead"'))
      expect(html.indexOf('data-slot="row-lead"')).toBeLessThan(html.indexOf('id="lead"'))
    })

    it('keeps the lead column in the markup when there is no lead', () => {
      expect(render(toolRowMeta('done', undefined, undefined))).toContain('data-slot="row-lead"')
    })

    it('separates the lead from the preceding text for screen readers', () => {
      const html = render(createElement(RowTrailing, { icon: null, lead: createElement('b', null, 'lead'), duration: undefined }))
      expect(html).toContain('<span class="sr-only">, </span><b>lead</b>')
    })

    it('adds no separator when there is no lead', () => {
      expect(render(createElement(RowTrailing, { icon: null, duration: undefined }))).not.toContain('sr-only')
    })
  })
})

describe('tool row references (#1864, FR-253, FR-256)', () => {
  describe('given a prose label (the intent)', () => {
    it('links a reference, as a non-focusable span because the row trigger is a button', () => {
      // Mutation: render the label as a string, or without `nested` (a button inside the trigger button).
      const html = render(toolLabelNode('Fix #12 in the parser', 's1'))
      expect(html).toContain('<span class="sr-only">#</span>12')
      expect(html).not.toMatch(/<button|<a[ >]|tabindex/i)
    })

    it('keeps a label with no reference a plain string', () => {
      expect(toolLabelNode('Read the file', 's1')).toBe('Read the file')
    })

    it('keeps a bare #123 plain when the row has no Session', () => {
      // Mutation: resolve against a guessed repository.
      expect(render(toolLabelNode('Fix #12', null))).toBe('<div>Fix #12</div>')
    })
  })

  describe('given a monospace target (a command, path or pattern)', () => {
    it('stays plain even when it contains a reference', () => {
      // Mutation: drop the RefTextPlain boundary in ToolTarget.
      const html = render(toolTargetChip('git revert #12 && cat me/app#7'))
      expect(html).toContain('git revert #12 &amp;&amp; cat me/app#7')
      expect(html).not.toMatch(/<button|<a[ >]/i)
      expect(html).toContain('data-slot="tool-target"')
    })
  })
})

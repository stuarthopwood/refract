import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { MergeMethod } from '../../../shared/github'
import { MergeCardActions, type MergeCardActionsProps } from './MergeCardActions'
import { dialogMethodForEntry, mergeActionModel } from './merge-card-actions'
import { initialMergeMethod } from './merge-method'

const ALL: MergeMethod[] = ['merge', 'squash', 'rebase']

function model(allowed: MergeMethod[], viewerDefault: MergeMethod | null, stacked = false) {
  return mergeActionModel({ allowedMergeMethods: allowed, viewerDefaultMergeMethod: viewerDefault, stacked })
}

function render(overrides: Partial<MergeCardActionsProps>): string {
  return renderToStaticMarkup(
    createElement(MergeCardActions, {
      behindBase: false,
      allowedMergeMethods: ALL,
      viewerDefaultMergeMethod: 'squash',
      stacked: false,
      mergeDisabled: false,
      updateBusy: false,
      onUpdateBranch: () => undefined,
      onMerge: () => undefined,
      ...overrides
    })
  )
}

describe('mergeActionModel menu', () => {
  it('should list all three methods in GitHub order when all are allowed', () => {
    expect(model(ALL, null).entries.map((entry) => entry.label)).toEqual([
      'Squash and merge',
      'Create a merge commit',
      'Rebase and merge'
    ])
  })

  it('should list only the allowed methods', () => {
    expect(model(['rebase', 'merge'], null).entries.map((entry) => entry.id)).toEqual(['merge', 'rebase'])
  })

  it('should offer no entry and no primary when no method is allowed', () => {
    expect(model([], 'squash')).toEqual({ primary: null, entries: [] })
  })
})

describe('mergeActionModel default', () => {
  it.each<[string, MergeMethod[], MergeMethod | null]>([
    ['the viewer default when allowed', ALL, 'squash'],
    ['the first allowed method when the default is not allowed', ['merge', 'rebase'], 'squash'],
    ['the first allowed method when there is no default', ['squash', 'rebase'], null],
    ['the rebase default when only rebase is allowed', ['rebase'], 'merge']
  ])('should preselect %s like initialMergeMethod', (_name, allowed, viewerDefault) => {
    expect(model(allowed, viewerDefault).primary?.id).toBe(initialMergeMethod(allowed, viewerDefault))
  })
})

describe('mergeActionModel stacked', () => {
  it('should show one entry, the stack merge, whatever methods are allowed', () => {
    const stacked = model(ALL, 'squash', true)
    expect(stacked.entries).toEqual([{ id: 'stack', label: 'Merge stack' }])
    expect(stacked.primary).toEqual(stacked.entries[0])
  })
})

describe('dialogMethodForEntry', () => {
  it('should open the dialog with no method for the stack merge', () => {
    expect(dialogMethodForEntry('stack')).toBeNull()
  })

  it.each<MergeMethod>(['merge', 'squash', 'rebase'])('should pass %s through as the dialog\'s initial method', (method) => {
    expect(dialogMethodForEntry(method)).toBe(method)
  })
})

describe('MergeCardActions', () => {
  it('should hide Update branch when the pull request is not behind its base', () => {
    expect(render({ behindBase: false })).not.toContain('Update branch')
  })

  it('should show Update branch with a menu when behind the base', () => {
    const html = render({ behindBase: true })
    expect(html).toContain('Update branch')
    expect(html).toContain('aria-label="More update branch options"')
  })

  it('should mark Update branch busy, not disabled, so keyboard focus stays on it while updating', () => {
    const html = render({ behindBase: true, updateBusy: true })
    expect(html).toContain('Updating branch')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toContain('disabled=""')
  })

  it('should label the primary Merge button with the default method', () => {
    expect(render({ viewerDefaultMergeMethod: 'rebase' })).toContain('Rebase and merge')
  })

  it('should show a plain Merge button without a menu when a single method is allowed', () => {
    const html = render({ allowedMergeMethods: ['squash'] })
    expect(html).toContain('Squash and merge')
    expect(html).not.toContain('More merge options')
  })

  it('should show a stacked pull request one Merge stack entry and no menu', () => {
    const html = render({ stacked: true })
    expect(html).toContain('Merge stack')
    expect(html).not.toContain('More merge options')
  })

  it('should mark a blocked Merge aria-disabled and described by the reason, without a real disabled', () => {
    const html = render({ mergeDisabled: true, allowedMergeMethods: ['squash'], reasonId: 'why' })
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('aria-describedby="why"')
    expect(html).not.toContain('disabled=""')
  })

  it('should not mark Merge aria-disabled when it is allowed', () => {
    expect(render({ allowedMergeMethods: ['squash'], reasonId: 'why' })).not.toContain('aria-disabled="true"')
  })

  it('should group each split button under a label', () => {
    const html = render({ behindBase: true })
    expect(html).toContain('role="group" aria-label="Update branch"')
    expect(html).toContain('role="group" aria-label="Merge"')
  })
})

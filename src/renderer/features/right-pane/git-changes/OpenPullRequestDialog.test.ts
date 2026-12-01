// Renders to a string (no jsdom). Radix portals render nothing on the server, so the dialog shell is a stand-in that prints its children.
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/components/ui/dialog', () => {
  const shell = ({ children }: { children?: ReactNode }) => createElement('div', null, children)
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) => (open ? createElement('div', null, children) : null),
    DialogContent: shell,
    DialogDescription: shell,
    DialogFooter: shell,
    DialogHeader: shell,
    DialogTitle: shell
  }
})

import { OpenPullRequestDialog } from './OpenPullRequestDialog'
import { EMPTY_FORM } from './pull-request-form'
import type { PullRequestForm } from './pull-request-form'

function render(over: { form?: PullRequestForm; busy?: boolean; open?: boolean; error?: string | null; base?: string | null } = {}): string {
  return renderToStaticMarkup(
    createElement(OpenPullRequestDialog, {
      open: true,
      busy: false,
      base: 'main',
      form: EMPTY_FORM,
      error: null,
      onChange: () => undefined,
      onSubmit: () => undefined,
      onCancel: () => undefined,
      onCloseAutoFocus: () => undefined,
      ...over
    })
  )
}

const submitButton = (html: string): string => /<button[^>]*type="submit"[^>]*>/.exec(html)?.[0] ?? ''
const draftSwitch = (html: string): string => /<button[^>]*role="switch"[^>]*>/.exec(html)?.[0] ?? ''

describe('OpenPullRequestDialog', () => {
  it('Given a new form, When rendered, Then the Draft switch is on', () => {
    expect(draftSwitch(render())).toContain('aria-checked="true"')
  })

  it('Given the developer turned Draft off, When rendered, Then the switch is off', () => {
    expect(draftSwitch(render({ form: { ...EMPTY_FORM, draft: false } }))).toContain('aria-checked="false"')
  })

  it('Given a form prefilled from HEAD, When rendered, Then the title and description show it', () => {
    const html = render({ form: { title: 'Add git controls', body: 'Commit, push and open a PR.', draft: true } })
    expect(html).toContain('value="Add git controls"')
    expect(html).toContain('Commit, push and open a PR.</textarea>')
  })

  it('Given a blank title, When rendered, Then Open PR is aria-disabled and says why', () => {
    const html = render()
    expect(submitButton(html)).toContain('aria-disabled="true"')
    expect(submitButton(html)).toContain('title="Write a title"')
    expect(html).toContain('<span id=')
    expect(html).toContain('Write a title</span>')
  })

  it('Given a whitespace-only title, When rendered, Then Open PR is still aria-disabled', () => {
    expect(submitButton(render({ form: { ...EMPTY_FORM, title: '   ' } }))).toContain('aria-disabled="true"')
  })

  it('Given a written title, When rendered, Then Open PR is live and no reason is shown', () => {
    const html = render({ form: { ...EMPTY_FORM, title: 'Add git controls' } })
    expect(submitButton(html)).toContain('aria-disabled="false"')
    expect(html).not.toContain('title="Write a title"')
  })

  it('Given a request running, When rendered, Then the fields are read-only, the switch is disabled and Opening is announced', () => {
    const html = render({ busy: true, form: { ...EMPTY_FORM, title: 'Add git controls' } })
    expect(html).toContain('readOnly=""')
    expect(draftSwitch(html)).toContain('disabled=""')
    expect(submitButton(html)).toContain('aria-disabled="true"')
    expect(html).toContain('Opening pull request…')
  })

  it('Given a request running, When rendered, Then the busy text sits inside a status live region', () => {
    expect(render({ busy: true })).toMatch(/<span[^>]*role="status"[^>]*>Opening pull request…<\/span>/)
  })

  it('Given no request running, When rendered, Then the status live region is present but empty', () => {
    expect(render()).toMatch(/<span[^>]*role="status"[^>]*><\/span>/)
  })

  it('Given a base branch, When rendered, Then the description names it', () => {
    expect(render({ base: 'develop' })).toContain('Pushes this branch, then opens a pull request to develop.')
  })

  it('Given the dialog is closed, When rendered, Then nothing shows', () => {
    expect(render({ open: false })).toBe('')
  })
})

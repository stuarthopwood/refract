import { describe, expect, it } from 'vitest'
import { canSubmitPullRequest, EMPTY_FORM, isTitleBlank, pullRequestLink, shouldFocusLink, withHeadCommit } from './pull-request-form'
import type { PullRequestForm } from './pull-request-form'

const head = { subject: 'Add git controls', body: 'Commit, push and open a PR.' }

describe('EMPTY_FORM', () => {
  it('Given a new pull request form, When it opens, Then Draft is on and the text fields are empty', () => {
    expect(EMPTY_FORM).toEqual({ title: '', body: '', draft: true })
  })
})

describe('withHeadCommit', () => {
  it("Given the untouched form, When HEAD's message arrives, Then the title and description are prefilled and Draft stays on", () => {
    expect(withHeadCommit(EMPTY_FORM, head)).toEqual({ title: 'Add git controls', body: 'Commit, push and open a PR.', draft: true })
  })

  it("Given the developer typed a title while HEAD was loading, When HEAD's message arrives, Then the typed form is kept", () => {
    const typed: PullRequestForm = { ...EMPTY_FORM, title: 'My own title' }
    expect(withHeadCommit(typed, head)).toBe(typed)
  })

  it("Given the developer only turned Draft off while HEAD was loading, When HEAD's message arrives, Then the form is kept", () => {
    const toggled: PullRequestForm = { ...EMPTY_FORM, draft: false }
    expect(withHeadCommit(toggled, head)).toBe(toggled)
  })

  it('Given a one-line HEAD message, When it arrives, Then the description stays empty', () => {
    expect(withHeadCommit(EMPTY_FORM, { subject: 'Fix it', body: '' })).toEqual({ title: 'Fix it', body: '', draft: true })
  })

  it('Given an empty initial form, When HEAD fills a copy, Then the shared initial form is not mutated', () => {
    withHeadCommit(EMPTY_FORM, head)
    expect(EMPTY_FORM.title).toBe('')
  })
})

describe('isTitleBlank and canSubmitPullRequest', () => {
  it('Given an empty title, When deciding, Then it is blank and submit is blocked', () => {
    expect(isTitleBlank(EMPTY_FORM)).toBe(true)
    expect(canSubmitPullRequest(EMPTY_FORM, false)).toBe(false)
  })

  it('Given a whitespace-only title, When deciding, Then it is blank and submit is blocked', () => {
    const form = { ...EMPTY_FORM, title: ' \t\n ' }
    expect(isTitleBlank(form)).toBe(true)
    expect(canSubmitPullRequest(form, false)).toBe(false)
  })

  it('Given a title with a body that is empty, When deciding, Then submit is allowed', () => {
    expect(canSubmitPullRequest({ ...EMPTY_FORM, title: 'Add it' }, false)).toBe(true)
  })

  it('Given a title but a request already running, When deciding, Then submit is blocked', () => {
    expect(canSubmitPullRequest({ ...EMPTY_FORM, title: 'Add it' }, true)).toBe(false)
  })

  it('Given a unicode title, When deciding, Then it counts as written', () => {
    expect(isTitleBlank({ ...EMPTY_FORM, title: '修正' })).toBe(false)
  })
})

describe('pullRequestLink', () => {
  const readout = { number: 7, url: 'https://github.com/o/r/pull/7' }
  const created = { sessionId: 's1', number: 9, url: 'https://github.com/o/r/pull/9' }

  it('Given neither a readout pull request nor a created one, When resolving, Then there is no link', () => {
    expect(pullRequestLink(null, null, 's1')).toBeNull()
  })

  it('Given the readout has a pull request, When resolving, Then its link is used', () => {
    expect(pullRequestLink(readout, null, 's1')).toBe(readout)
  })

  it('Given a pull request just created for this Session, When resolving, Then its link is used', () => {
    expect(pullRequestLink(null, created, 's1')).toBe(created)
  })

  it('Given a pull request created for another Session, When resolving, Then it is ignored', () => {
    expect(pullRequestLink(null, created, 's2')).toBeNull()
  })

  it('Given both a readout pull request and a created one, When resolving, Then the readout wins', () => {
    expect(pullRequestLink(readout, created, 's1')).toBe(readout)
  })
})

describe('shouldFocusLink', () => {
  const body = { tag: 'body' } as unknown as Element
  const field = { tag: 'input' } as unknown as Element

  it('Given the link appeared after mount for the pull request just made here, When focus is on a field, Then the link takes focus', () => {
    expect(shouldFocusLink(false, true, true, field, body)).toBe(true)
  })

  it('Given the link appeared after mount, When focus moved to another field and the pull request was not made here, Then focus is left alone', () => {
    expect(shouldFocusLink(false, true, false, field, body)).toBe(false)
  })

  it('Given the link was already there at mount, When the effect runs, Then focus is left alone even from the body', () => {
    expect(shouldFocusLink(true, true, true, body, body)).toBe(false)
    expect(shouldFocusLink(true, true, false, null, body)).toBe(false)
  })

  it("Given another Session's pull request is the only one and focus is on the body, When the effect runs, Then no link exists to focus", () => {
    const link = pullRequestLink(null, { sessionId: 's1', number: 9, url: 'https://github.com/o/r/pull/9' }, 's2')

    expect(shouldFocusLink(false, link !== null, false, body, body)).toBe(false)
  })

  it('Given a link that appeared from the readout while focus fell to the page body, Then the link takes focus', () => {
    expect(shouldFocusLink(false, true, false, body, body)).toBe(true)
  })

  it('Given nothing holds focus, When a link appears, Then it takes focus', () => {
    expect(shouldFocusLink(false, true, false, null, body)).toBe(true)
  })

  it('Given there is no link, When the effect runs, Then nothing is focused', () => {
    expect(shouldFocusLink(false, false, false, body, body)).toBe(false)
    expect(shouldFocusLink(true, false, true, null, body)).toBe(false)
  })
})

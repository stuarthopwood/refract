import { describe, expect, it } from 'vitest'
import { pushAnnouncement, pushAriaLabel, pushDescription, pushLabel } from './push-text'

const base = { branch: 'feat/x', hasUpstream: true, ahead: 2, forceOffered: false, busy: false }

describe('pushLabel', () => {
  it('Given nothing special, When labelled, Then it reads Push', () => {
    expect(pushLabel({ forceOffered: false, busy: false })).toBe('Push')
  })

  it('Given a leased force push on offer, When labelled, Then it reads Force push', () => {
    expect(pushLabel({ forceOffered: true, busy: false })).toBe('Force push')
  })

  it('Given a push running, When labelled, Then it reads Pushing… even when a force push is on offer', () => {
    expect(pushLabel({ forceOffered: false, busy: true })).toBe('Pushing…')
    expect(pushLabel({ forceOffered: true, busy: true })).toBe('Pushing…')
  })
})

describe('pushAriaLabel', () => {
  it('Given a plain push, When named, Then the accessible name carries the branch', () => {
    expect(pushAriaLabel({ branch: 'feat/x', forceOffered: false })).toBe('Push feat/x')
  })

  it('Given a force push on offer, When named, Then the accessible name says Force push and the branch', () => {
    expect(pushAriaLabel({ branch: 'feat/x', forceOffered: true })).toBe('Force push feat/x')
  })

  it('Given a branch with unicode and a slash, When named, Then it is kept verbatim', () => {
    expect(pushAriaLabel({ branch: 'feat/café-é', forceOffered: false })).toBe('Push feat/café-é')
  })
})

describe('pushDescription', () => {
  it('Given a push or pull request running, When described, Then it says one is already running', () => {
    expect(pushDescription({ ...base, busy: true })).toBe('A push or pull request is already running for this Session')
  })

  it('Given a push running and a force push on offer, When described, Then busy wins over the force wording', () => {
    expect(pushDescription({ ...base, busy: true, forceOffered: true })).toBe('A push or pull request is already running for this Session')
  })

  it('Given a force push on offer, When described, Then it says a plain push would be rejected and that force push asks first', () => {
    const text = pushDescription({ ...base, forceOffered: true })
    expect(text).toContain('A plain push of feat/x would be rejected.')
    expect(text).toContain('Force push asks first')
  })

  it('Given a force push on offer and no upstream, When described, Then the force wording still wins', () => {
    expect(pushDescription({ ...base, forceOffered: true, hasUpstream: false })).toContain('would be rejected')
  })

  it('Given no upstream, When described, Then it says the push sets origin as the upstream, whatever the ahead count', () => {
    expect(pushDescription({ ...base, hasUpstream: false, ahead: 0 })).toBe('Push feat/x and set origin as its upstream')
    expect(pushDescription({ ...base, hasUpstream: false, ahead: 4 })).toBe('Push feat/x and set origin as its upstream')
  })

  it('Given one commit ahead, When described, Then the count is singular', () => {
    expect(pushDescription({ ...base, ahead: 1 })).toBe('Push 1 commit on feat/x to its upstream')
  })

  it('Given several commits ahead, When described, Then the count is plural', () => {
    expect(pushDescription({ ...base, ahead: 3 })).toBe('Push 3 commits on feat/x to its upstream')
  })

  it('Given a branch level with its upstream, When described, Then it says why a press does nothing', () => {
    expect(pushDescription({ ...base, ahead: 0 })).toBe('Nothing to push: this branch is level with its upstream')
  })
})

describe('pushAnnouncement', () => {
  it('Given a plain push landed, When announced, Then it names the branch', () => {
    expect(pushAnnouncement('feat/x', false)).toBe('Pushed feat/x')
  })

  it('Given a force push landed, When announced, Then it says Force pushed so the replacement is not missed', () => {
    expect(pushAnnouncement('feat/x', true)).toBe('Force pushed feat/x')
  })
})

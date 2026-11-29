// Issue #1950: the `owner/repo` a chat reference lives in, which becomes the GitHub URL of a browser open.
import { describe, expect, it } from 'vitest'
import type { Repository } from '../../shared/model'
import { ownerRepoOf, resolveItemRef } from './itemRefs'

const withRemote = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as unknown as Repository
const noRemote = { id: 'repo-1', remote: { kind: 'none' } } as unknown as Repository

describe('ownerRepoOf', () => {
  it('uses the reference own owner/repo before the Project remote', () => {
    expect(ownerRepoOf({ owner: 'other', repo: 'lib' }, withRemote)).toBe('other/lib')
  })

  it('falls back to the Project GitHub remote for a bare reference', () => {
    expect(ownerRepoOf({ owner: null, repo: null }, withRemote)).toBe('me/app')
  })

  it('is null when a bare reference has no GitHub remote or no Project', () => {
    expect(ownerRepoOf({ owner: null, repo: null }, noRemote)).toBeNull()
    expect(ownerRepoOf({ owner: null, repo: null }, undefined)).toBeNull()
  })
})

describe('resolveItemRef', () => {
  it('resolves a bare reference against the Project and one qualified to another repository as outside it', () => {
    expect(resolveItemRef('#5', withRemote)).toEqual({ repositoryId: 'repo-1', owner: null, repo: null, number: 5, inProject: true })
    expect(resolveItemRef('other/lib#7', withRemote)).toEqual({ repositoryId: 'repo-1', owner: 'other', repo: 'lib', number: 7, inProject: false })
  })

  it('leaves a bare reference as text without a GitHub remote or a Project', () => {
    expect(resolveItemRef('#5', noRemote)).toBeNull()
    expect(resolveItemRef('#5', undefined)).toBeNull()
  })

  it('resolves only the qualified form with no Project, with no repository id to look it up in', () => {
    expect(resolveItemRef('other/lib#7', undefined)).toEqual({ repositoryId: '', owner: 'other', repo: 'lib', number: 7, inProject: false })
  })
})

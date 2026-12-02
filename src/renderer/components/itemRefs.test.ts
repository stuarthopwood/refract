// Issue #1950: the `owner/repo` a chat reference lives in, which becomes the GitHub URL of a browser open.
import { describe, expect, it } from 'vitest'
import type { Repository } from '../../shared/model'
import { type HastNode, ITEM_REF_TAG, ownerRepoOf, rehypeItemRefs, resolveItemRef, splitItemRefs } from './itemRefs'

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

  it('should resolve only the qualified form with no Project, with a null repository id (nothing to look it up in)', () => {
    expect(resolveItemRef('other/lib#7', undefined)).toEqual({ repositoryId: null, owner: 'other', repo: 'lib', number: 7, inProject: false })
  })

  it('should reject a repo segment of ".." and a path-free owner the backend would refuse', () => {
    expect(resolveItemRef('a/..#5', undefined)).toBeNull()
    expect(resolveItemRef('a/..#5', withRemote)).toBeNull()
    expect(resolveItemRef('-a/b#5', undefined)).toBeNull()
    expect(resolveItemRef('./b#5', undefined)).toBeNull()
  })

  it('should treat a path-like src/main#1 as the qualified reference it is shaped like', () => {
    expect(resolveItemRef('src/main#1', undefined)).toEqual({ repositoryId: null, owner: 'src', repo: 'main', number: 1, inProject: false })
  })
})

describe('splitItemRefs', () => {
  const refsOf = (text: string) => splitItemRefs(text)?.filter((part) => part.ref).map((part) => part.text)

  it('should find several references in one string and keep the text between them', () => {
    expect(splitItemRefs('fix #1, then other/lib#22 and #333.')).toEqual([
      { text: 'fix ', ref: false },
      { text: '#1', ref: true },
      { text: ', then ', ref: false },
      { text: 'other/lib#22', ref: true },
      { text: ' and ', ref: false },
      { text: '#333', ref: true },
      { text: '.', ref: false }
    ])
  })

  it('should leave abc#1, &#123; and #1abc as text', () => {
    expect(splitItemRefs('abc#1')).toBeNull()
    expect(splitItemRefs('&#123;')).toBeNull()
    expect(splitItemRefs('#1abc')).toBeNull()
  })

  it('should not link a segment with a "..", or a leading "-" or "." owner', () => {
    expect(refsOf('a/..#5')).toBeUndefined()
    expect(refsOf('-a/b#5')).toBeUndefined()
    expect(refsOf('.a/b#5')).toBeUndefined()
  })
})

describe('rehypeItemRefs', () => {
  const text = (value: string): HastNode => ({ type: 'text', value })
  const run = (children: HastNode[]) => {
    const tree: HastNode = { type: 'root', children }
    rehypeItemRefs()(tree)
    return tree.children
  }
  const element = (tagName: string, ...children: HastNode[]): HastNode => ({ type: 'element', tagName, properties: {}, children })
  const itemRef = (value: string) => element(ITEM_REF_TAG, text(value))

  it('should wrap each of several references in a paragraph in its own item-ref element', () => {
    expect(run([element('p', text('see #1 and #2'))])).toEqual([element('p', text('see '), itemRef('#1'), text(' and '), itemRef('#2'))])
  })

  it('should leave abc#1, &#123; and #1abc as text', () => {
    const children = [element('p', text('abc#1 &#123; #1abc'))]
    expect(run(children)).toEqual([element('p', text('abc#1 &#123; #1abc'))])
  })

  it.each(['code', 'pre', 'a'])('should not link a reference inside %s', (tag) => {
    expect(run([element(tag, text('fix #1'))])).toEqual([element(tag, text('fix #1'))])
  })
})

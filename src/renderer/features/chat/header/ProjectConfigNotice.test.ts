// The chat header says when a Session did not load Project config (FR-609) and offers Trust this
// Project, except on a fork branch, which trust cannot lift. The repo has no jsdom, so it renders to a string.
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repository, Session } from '../../../../shared/model'

const mocks = vi.hoisted(() => {
  const state = { repositories: [] as { id: string; name: string; trusted?: boolean }[], setTrusted: vi.fn() }
  const store = Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state })
  return { state, store, notifyPersistentError: vi.fn() }
})

vi.mock('@/state', () => ({ useRepositoriesStore: mocks.store, notifyPersistentError: mocks.notifyPersistentError }))

import { ProjectConfigNotice } from './ProjectConfigNotice'

const session = (extra: Partial<Session> = {}): Session => ({ kind: 'project', repositoryId: 'r1', ...extra }) as Session
const html = (s: Session): string => renderToStaticMarkup(createElement(ProjectConfigNotice, { session: s }))

function findClickable(node: ReactNode): ReactElement<{ onClick: () => void }> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ onClick?: () => void; children?: ReactNode }>(child)) continue
    if (child.props.onClick) return child as ReactElement<{ onClick: () => void }>
    const nested = findClickable(child.props.children)
    if (nested) return nested
  }
  return undefined
}

beforeEach(() => {
  mocks.state.repositories = [{ id: 'r1', name: 'App', trusted: false } as Repository]
  mocks.state.setTrusted.mockReset()
  mocks.state.setTrusted.mockResolvedValue(null)
  mocks.notifyPersistentError.mockReset()
})

describe('ProjectConfigNotice', () => {
  it('Given an untrusted Project, When the header renders, Then it says config is not loaded and offers Trust this Project', () => {
    const markup = html(session())
    expect(markup).toContain("Project config isn&#x27;t loaded")
    expect(markup).toContain('Trust this Project')
  })

  it('Given a trusted Project, When the header renders, Then nothing is shown', () => {
    mocks.state.repositories = [{ id: 'r1', name: 'App', trusted: true }]
    expect(html(session())).toBe('')
  })

  it('Given a trusted Project but a fork branch Session, When the header renders, Then the notice shows with no Trust control', () => {
    mocks.state.repositories = [{ id: 'r1', name: 'App', trusted: true }]
    const markup = html(session({ branchUntrusted: true }))
    expect(markup).toContain("Project config isn&#x27;t loaded")
    expect(markup).not.toContain('Trust this Project')
    expect(markup).not.toContain('<button')
  })

  it('Given a fork branch Session, When the header renders, Then the notice explains why trust cannot lift it', () => {
    expect(html(session({ branchUntrusted: true }))).toContain('fork')
  })

  it('Given a fork branch Session, When the header renders, Then the reason is visible text, not only a tooltip', () => {
    const markup = html(session({ branchUntrusted: true }))
    expect(markup).toContain('Fork branch: Project config stays off')
    expect(markup).toMatch(/<span[^>]*>[^<]*Fork branch: Project config stays off/)
  })

  it('Given an untrusted Project, When the header renders, Then the notice wraps and Trust meets the 32px target', () => {
    const markup = html(session())
    expect(markup).not.toContain('truncate')
    expect(markup).toMatch(/<button[^>]*class="[^"]*\bmin-h-8\b/)
  })

  it('Given an untrusted Project on a normal branch, When the header renders, Then no fork reason is shown', () => {
    expect(html(session())).not.toContain('Fork branch')
  })

  it('Given the Personal Agent, When the header renders, Then nothing is shown', () => {
    expect(html({ kind: 'personal' } as Session)).toBe('')
  })

  it('Given a Session whose Project is not in the list, When the header renders, Then nothing is shown', () => {
    mocks.state.repositories = []
    expect(html(session())).toBe('')
  })

  it('Given an untrusted Project, When the header renders, Then Trust is a focusable, enabled button', () => {
    const markup = html(session())
    expect(markup).toMatch(/<button[^>]*type="button"[^>]*>Trust this Project<\/button>/)
    // Tailwind's `disabled:` class lives in `class`, so only the attributes count.
    const openTag = /<button[^>]*>/.exec(markup)?.[0] ?? ''
    expect(openTag).not.toMatch(/ tabindex="-1"| disabled(=|>| )/)
  })
})

describe('ProjectConfigNotice Trust this Project', () => {
  const click = async (): Promise<void> => {
    const button = findClickable(ProjectConfigNotice({ session: session() }))
    expect(button).toBeDefined()
    button?.props.onClick()
    await Promise.resolve()
  }

  it('Given Trust is chosen, When clicked, Then that Project is trusted', async () => {
    await click()
    expect(mocks.state.setTrusted).toHaveBeenCalledExactlyOnceWith('r1', true)
    expect(mocks.notifyPersistentError).not.toHaveBeenCalled()
  })

  it('Given the save fails, When clicked, Then the failure is shown with the Project name', async () => {
    mocks.state.setTrusted.mockResolvedValue('disk full')
    await click()
    await vi.waitFor(() => expect(mocks.notifyPersistentError).toHaveBeenCalledWith("Couldn't trust App: disk full"))
  })
})

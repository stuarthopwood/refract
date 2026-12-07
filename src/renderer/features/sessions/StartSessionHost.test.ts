// The first start in an untrusted Project asks for trust before anything runs (FR-605, T1622). The repo has no
// jsdom and Radix portals render nothing on the server, so the Radix parts become plain elements while the
// real `ConfirmAlertDialog` and the real request store run; each rendered tree is walked for its buttons.
import type * as StartSessionRequestModule from './startSessionRequest'
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import type * as ConfirmAlertDialogModule from '@/components/ConfirmAlertDialog'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AlertDialogAction, AlertDialogCancel, AlertDialogContent } from '@/components/ui/alert-dialog'

const mocks = vi.hoisted(() => ({
  repositories: [] as { id: string; trusted?: boolean }[],
  setTrusted: vi.fn(),
  notifyPersistentError: vi.fn(),
  createSessionFromItem: vi.fn(),
  findExistingSession: vi.fn(),
  tree: null as unknown
}))

vi.mock('@/state', () => ({
  useRepositoriesStore: { getState: () => ({ repositories: mocks.repositories, setTrusted: mocks.setTrusted }) },
  useSplitStore: { getState: () => ({ replaceFocused: vi.fn() }) },
  useViewStore: { getState: () => ({ openChat: vi.fn() }) },
  notifyPersistentError: mocks.notifyPersistentError
}))
vi.mock('./startSessionFromItem', () => ({
  createSessionFromItem: mocks.createSessionFromItem,
  findExistingSession: mocks.findExistingSession
}))
vi.mock('@/lib/focus', () => ({ focusSessionPane: vi.fn() }))
vi.mock('@/components/ui/alert-dialog', () => {
  const passthrough = (tag: string) => ({ children }: { children?: ReactNode }) => createElement(tag, null, children)
  return {
    AlertDialog: passthrough('div'),
    AlertDialogContent: passthrough('div'),
    AlertDialogHeader: passthrough('div'),
    AlertDialogFooter: passthrough('div'),
    AlertDialogTitle: passthrough('h2'),
    AlertDialogDescription: passthrough('p'),
    AlertDialogCancel: passthrough('button'),
    AlertDialogAction: passthrough('button')
  }
})
// The real dialog (it holds no hooks) with its returned tree kept, so the test can press its buttons.
vi.mock('@/components/ConfirmAlertDialog', async (importOriginal) => {
  const actual = await importOriginal<typeof ConfirmAlertDialogModule>()
  return {
    ConfirmAlertDialog: (props: Parameters<typeof actual.ConfirmAlertDialog>[0]) => {
      mocks.tree = actual.ConfirmAlertDialog(props)
      return mocks.tree as ReactElement
    }
  }
})
// Server rendering gives a zustand hook its initial snapshot, so the host would never see a request; read the live state instead.
vi.mock('./startSessionRequest', async (importOriginal) => {
  const actual = await importOriginal<typeof StartSessionRequestModule>()
  const live = (selector: (state: unknown) => unknown) => selector(actual.useStartSessionRequestStore.getState())
  return { ...actual, useStartSessionRequestStore: Object.assign(live, actual.useStartSessionRequestStore) }
})

import { StartSessionHost } from './StartSessionHost'
import { requestProjectSessionStart, useStartSessionRequestStore } from './startSessionRequest'

type Node = ReactElement<Record<string, unknown>>

function find(node: ReactNode, type: unknown, found: Node[] = []): Node[] {
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return
    if (child.type === type) found.push(child)
    find(child.props.children as ReactNode, type, found)
  })
  return found
}

const press = (button: Node): void => (button.props.onClick as (event: { preventDefault(): void }) => void)({ preventDefault: () => undefined })

function render(): { buttons: string[]; tree: Node } {
  const markup = renderToStaticMarkup(createElement(StartSessionHost))
  return { buttons: [...markup.matchAll(/<button>([^<]*)<\/button>/g)].map((match) => match[1] ?? ''), tree: mocks.tree as Node }
}

// The asked-set is module state that lives for the app run, so each test gets its own Project id.
let nextId = 0
function untrustedProject(start: () => void | Promise<void>): string {
  const id = `repo-${++nextId}`
  mocks.repositories.push({ id, trusted: false })
  requestProjectSessionStart(id, start)
  return id
}
const pending = () => useStartSessionRequestStore.getState().pending

beforeEach(() => {
  mocks.repositories.length = 0
  for (const mock of [mocks.setTrusted, mocks.notifyPersistentError, mocks.createSessionFromItem, mocks.findExistingSession]) mock.mockReset()
  mocks.setTrusted.mockResolvedValue(null)
  mocks.createSessionFromItem.mockResolvedValue(null)
  mocks.tree = null
  useStartSessionRequestStore.setState({ pending: null })
})

describe('StartSessionHost trust prompt', () => {
  it('Given an untrusted Project, When a start is requested, Then Cancel, Start without trusting and Trust are offered as buttons in that order', () => {
    untrustedProject(vi.fn())
    const { buttons } = render()
    expect(buttons).toEqual(['Cancel', 'Start without trusting', 'Trust this Project and start Session'])
  })

  it('Given the prompt, When Trust is chosen, Then trust is saved before the Session starts and the prompt closes', async () => {
    const order: string[] = []
    mocks.setTrusted.mockImplementation(async () => {
      order.push('trust')
      return null
    })
    const start = vi.fn(() => void order.push('start'))
    const id = untrustedProject(start)
    const { tree } = render()
    press(find(tree, AlertDialogAction)[1] as Node)
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(mocks.setTrusted).toHaveBeenCalledExactlyOnceWith(id, true)
    expect(order).toEqual(['trust', 'start'])
    expect(pending()).toBeNull()
  })

  it('Given the prompt, When Start without trusting is chosen, Then the Session starts and the Project stays untrusted', async () => {
    const start = vi.fn()
    untrustedProject(start)
    const { tree } = render()
    press(find(tree, AlertDialogAction)[0] as Node)
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(mocks.setTrusted).not.toHaveBeenCalled()
    expect(pending()).toBeNull()
  })

  it('Given the prompt, When Cancel is pressed, Then nothing starts and trust is not saved', () => {
    const start = vi.fn()
    untrustedProject(start)
    const { tree } = render()
    press(find(tree, AlertDialogCancel)[0] as Node)
    expect(start).not.toHaveBeenCalled()
    expect(mocks.setTrusted).not.toHaveBeenCalled()
    expect(pending()).toBeNull()
  })

  it('Given the prompt, When Escape closes it, Then it cancels as Cancel does and Escape is not blocked', () => {
    const start = vi.fn()
    untrustedProject(start)
    const { tree } = render()
    let prevented = false
    const [content] = find(tree, AlertDialogContent) as [Node]
    ;(content.props.onEscapeKeyDown as (event: { preventDefault(): void }) => void)({ preventDefault: () => (prevented = true) })
    ;(tree.props.onOpenChange as (next: boolean) => void)(false)
    expect(prevented).toBe(false)
    expect(start).not.toHaveBeenCalled()
    expect(mocks.setTrusted).not.toHaveBeenCalled()
    expect(pending()).toBeNull()
  })

  it('Given the prompt was cancelled, When the same Project starts again, Then it asks again', () => {
    const id = untrustedProject(vi.fn())
    press(find(render().tree, AlertDialogCancel)[0] as Node)
    requestProjectSessionStart(id, vi.fn())
    expect(pending()).toMatchObject({ kind: 'untrusted-project', repositoryId: id })
  })

  it('Given saving trust fails, When Trust is chosen, Then the Session does not start', async () => {
    mocks.setTrusted.mockResolvedValue('registry is read-only')
    const start = vi.fn()
    untrustedProject(start)
    press(find(render().tree, AlertDialogAction)[1] as Node)
    await vi.waitFor(() => expect(mocks.notifyPersistentError).toHaveBeenCalledWith("Couldn't trust the Project: registry is read-only"))
    expect(start).not.toHaveBeenCalled()
  })
})

describe('StartSessionHost fork warning', () => {
  it('Given a fork pull request, When confirmed, Then the Session starts with no trust offered', async () => {
    const ref = { kind: 'pull-request' as const, repositoryId: 'repo-fork', number: 7 }
    useStartSessionRequestStore.setState({ pending: { kind: 'fork', ref, owner: 'mallory' } })
    const { buttons, tree } = render()
    expect(buttons).toEqual(['Cancel', 'Start Session without Project config'])
    press(find(tree, AlertDialogAction)[0] as Node)
    await vi.waitFor(() => expect(mocks.createSessionFromItem).toHaveBeenCalledExactlyOnceWith(ref))
    expect(mocks.setTrusted).not.toHaveBeenCalled()
  })
})

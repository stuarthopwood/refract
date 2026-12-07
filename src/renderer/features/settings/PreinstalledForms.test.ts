// No jsdom: the components are called as plain functions with `useState`, `useRef`, `useEffect` and `useId`
// replaced by a slot store (the useMcpPolicy.test.ts pattern), and the element tree they return is walked for
// props. The row buttons are reached through the real list and row, so accessible names and wiring are covered.
// The pure handlers have their own tests in preinstalledForm.test.ts and the row texts in PreinstalledRow.test.ts.
import type * as ReactModule from 'react'
import { isValidElement } from 'react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { PROMPT_LIMIT } from './preinstalledForm'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  interface Instance {
    slots: unknown[]
    cursor: number
    pending: (() => void)[]
  }
  const ctx = { current: null as Instance | null }
  const same = (a: Deps | undefined, b: Deps) => a !== undefined && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
  const slot = <T>(init: () => T): T => {
    const inst = ctx.current!
    const index = inst.cursor++
    if (!(index in inst.slots)) inst.slots[index] = init()
    return inst.slots[index] as T
  }
  return {
    ctx,
    useId: () => 'f',
    useState: <T>(initial: T) => {
      const cell = slot(() => ({ value: initial }))
      return [cell.value, (next: T | ((prev: T) => T)) => void (cell.value = typeof next === 'function' ? (next as (prev: T) => T)(cell.value) : next)] as const
    },
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const inst = ctx.current!
      const memo = slot((): { deps?: Deps } => ({}))
      if (same(memo.deps, deps)) return
      inst.pending.push(() => {
        memo.deps = deps
        effect()
      })
    }
  }
})
const mocks = vi.hoisted(() => ({ controller: null as unknown, sessions: [] as { status: string }[] }))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactModule>()),
  useId: stand.useId,
  useState: stand.useState,
  useRef: stand.useRef,
  useEffect: stand.useEffect
}))
vi.mock('@/state', () => ({ useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }) }))
vi.mock('@/components/ConfirmAlertDialog', () => ({ ConfirmAlertDialog: () => null }))
vi.mock('./usePreinstalled', () => ({ usePreinstalled: () => mocks.controller }))

import { PreinstalledCommandForm } from './PreinstalledCommandForm'
import { PreinstalledList } from './PreinstalledList'
import { PreinstalledRow } from './PreinstalledRow'
import { PreinstalledSection } from './PreinstalledSection'
import { rowKey } from './preinstalledRows'
import type { PreinstalledRowItem } from './preinstalledRows'
import type { PreinstalledController } from './usePreinstalled'

type Props = Record<string, unknown>
type El = ReactElement<Props>
type ListProps = Parameters<typeof PreinstalledList>[0]
type RowProps = Parameters<typeof PreinstalledRow>[0]
type FormProps = Parameters<typeof PreinstalledCommandForm>[0]

/** Every element under `node`, parents first, following any prop that holds elements (children, form, footer). */
function* walk(node: unknown): Generator<El> {
  if (Array.isArray(node)) {
    for (const child of node) yield* walk(child)
    return
  }
  if (!isValidElement<Props>(node)) return
  yield node
  for (const [key, value] of Object.entries(node.props)) if (key !== 'ref') yield* walk(value)
}
const find = (tree: unknown, type: unknown): El[] => [...walk(tree)].filter((element) => element.type === type)
const call = (element: El, prop: string, ...args: unknown[]): unknown => (element.props[prop] as (...rest: unknown[]) => unknown)(...args)
// The walk sees props as a bag; each caller names the component whose props it is reading.
const propsOf = <T>(element: El): T => element.props as unknown as T
const texts = (tree: unknown): string[] => [...walk(tree)].flatMap((element) => (typeof element.props.children === 'string' ? [element.props.children] : []))
const textOf = (node: unknown): string => (Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' ? node : isValidElement<Props>(node) ? textOf(node.props.children) : '')

/** One mounted component: its hook slots persist between renders, and `commit` runs the effects a render queued. */
class Host<P> {
  private readonly instance = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[] }
  constructor(private readonly component: (props: P) => unknown) {}
  render(props: P): unknown {
    stand.ctx.current = this.instance
    this.instance.cursor = 0
    try {
      return this.component(props)
    } finally {
      stand.ctx.current = null
    }
  }
  commit(): void {
    for (const run of this.instance.pending.splice(0)) run()
  }
}

// Every wait here is a promise chain, so draining the microtask queue is enough; no real time passes.
async function flush(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
}

// The web tsconfig's lib predates Promise.withResolvers, so the executor form is the only one that type-checks.
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

class FakeInput {}
class FakeTextarea {}
beforeEach(() => {
  vi.stubGlobal('HTMLInputElement', FakeInput)
  vi.stubGlobal('HTMLTextAreaElement', FakeTextarea)
})
afterEach(() => vi.unstubAllGlobals())

const item = (over: Partial<PreinstalledRowItem> = {}): PreinstalledRowItem => ({
  kind: 'command',
  name: 'readme',
  description: 'Summarise the repo',
  origin: 'default',
  enabled: true,
  edited: true,
  clash: null,
  prompt: 'Read README.md and summarise it',
  ...over
})

describe('PreinstalledCommandForm (#2049, FR-315, FR-316)', () => {
  const editProps = (over: Partial<FormProps> = {}): FormProps => ({
    mode: 'edit',
    initial: { name: 'readme', description: 'Summarise the repo', prompt: 'Read README.md' },
    onSave: vi.fn<FormProps['onSave']>().mockResolvedValue(null),
    onCancel: vi.fn(),
    ...over
  })
  const addProps = (over: Partial<FormProps> = {}): FormProps => editProps({ mode: 'add', initial: { name: '', description: '', prompt: '' }, ...over })

  function mount(props: FormProps) {
    const host = new Host(PreinstalledCommandForm)
    const show = () => host.render(props) as El
    const type = (component: unknown, id: string, value: string): void => {
      const field = find(show(), component).find((element) => element.props.id === `f-${id}`)
      call(field!, 'onChange', { target: { value } })
    }
    const press = (key: string, target: 'input' | 'textarea', modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; isComposing?: boolean } = {}) => {
      const { isComposing = false, ...keys } = modifiers
      const event = { key, ctrlKey: false, metaKey: false, shiftKey: false, ...keys, nativeEvent: { isComposing }, target: target === 'input' ? new FakeInput() : new FakeTextarea(), preventDefault: vi.fn(), stopPropagation: vi.fn() }
      call(show(), 'onKeyDown', event)
      return event
    }
    const submit = (): void => void call(show(), 'onSubmit', { preventDefault: vi.fn() })
    return { host, show, type, press, submit }
  }

  /** The focusable controls in document order, which is Tab order: the form sets no tabIndex. */
  const tabOrder = (tree: El): string[] =>
    [...walk(tree)].flatMap((element) => {
      expect(element.props.tabIndex, 'no positive tabIndex').toBeUndefined()
      if (element.type === Input || element.type === Textarea) return [String(element.props.id).replace('f-', '')]
      return element.type === Button ? [String(element.props.children)] : []
    })

  it('moves_focus_into_the_description_when_editing_and_into_the_name_when_adding', () => {
    for (const [props, first] of [[editProps(), 'f-description'] as const, [addProps(), 'f-name'] as const]) {
      const { host, show } = mount(props)
      const field = find(show(), Input).find((element) => element.props.id === first)!
      const focus = vi.fn()
      ;(field.props.ref as { current: unknown }).current = { focus }
      host.commit()
      expect(focus).toHaveBeenCalledOnce()
    }
  })

  it('keeps_a_fixed_name_when_editing_and_asks_for_one_when_adding', () => {
    expect(find(mount(editProps()).show(), Input).map((element) => element.props.id)).toEqual(['f-description'])
    expect(find(mount(addProps()).show(), Input).map((element) => element.props.id)).toEqual(['f-name', 'f-description'])
    expect(mount(editProps()).show().props['aria-label']).toBe('Edit readme command')
    expect(mount(addProps()).show().props['aria-label']).toBe('Add command')
  })

  it('tabs_through_the_fields_then_Save_then_Cancel_with_no_positive_tabindex', () => {
    expect(tabOrder(mount(editProps()).show())).toEqual(['description', 'prompt', 'Save', 'Cancel'])
    expect(tabOrder(mount(addProps()).show())).toEqual(['name', 'description', 'prompt', 'Add command', 'Cancel'])
  })

  it('labels_the_description_optional_in_both_modes', () => {
    expect(texts(mount(addProps()).show())).toContain('Description (optional)')
    expect(texts(mount(editProps()).show())).toContain('Description (optional)')
  })

  it('counts_the_prompt_as_it_is_typed_and_flags_the_one_character_over_the_limit', () => {
    const { show, type } = mount(editProps())
    expect(texts(show())).toContain(`14 of ${PROMPT_LIMIT} characters`)
    type(Textarea, 'prompt', 'x'.repeat(PROMPT_LIMIT))
    expect(texts(show())).toContain(`${PROMPT_LIMIT} of ${PROMPT_LIMIT} characters`)
    expect(find(show(), Textarea)[0]!.props['aria-invalid']).toBeUndefined()
    type(Textarea, 'prompt', 'x'.repeat(PROMPT_LIMIT + 1))
    expect(texts(show())).toContain(`${PROMPT_LIMIT + 1} of ${PROMPT_LIMIT} characters, 1 too many`)
    expect(find(show(), Textarea)[0]!.props['aria-invalid']).toBe(true)
  })

  it('shows_the_backends_refusal_under_the_fields_and_stays_open_for_another_try', async () => {
    const refusal = `The prompt is longer than ${PROMPT_LIMIT} characters.`
    const props = editProps({ onSave: vi.fn<FormProps['onSave']>().mockResolvedValueOnce(refusal).mockResolvedValueOnce(null) })
    const { show, type, submit } = mount(props)
    type(Textarea, 'prompt', 'x'.repeat(PROMPT_LIMIT + 1))
    submit()
    await flush()
    expect(props.onSave).toHaveBeenCalledExactlyOnceWith({ name: 'readme', description: 'Summarise the repo', prompt: 'x'.repeat(PROMPT_LIMIT + 1) })
    expect(texts(show())).toContain(refusal)
    expect(find(show(), Textarea)[0]!.props['aria-describedby']).toBe('f-counter f-error')
    expect(props.onCancel).not.toHaveBeenCalled()
    expect(find(show(), Button).find((button) => button.props.type === 'submit')!.props.loading).toBe(false)

    submit()
    await flush()
    expect(props.onSave).toHaveBeenCalledTimes(2)
    expect(texts(show())).not.toContain(refusal)
  })

  it('ignores_a_second_submit_while_the_first_save_is_pending', async () => {
    const pending = deferred<string | null>()
    const props = editProps({ onSave: vi.fn<FormProps['onSave']>().mockReturnValue(pending.promise) })
    const { show, submit } = mount(props)
    submit()
    submit()
    expect(props.onSave).toHaveBeenCalledOnce()
    expect(find(show(), Button).find((button) => button.props.type === 'submit')!.props.loading).toBe(true)
    pending.resolve(null)
    await flush()
  })

  it('does_not_save_an_add_with_no_name_or_no_prompt_and_marks_the_button_aria_disabled', () => {
    const props = addProps()
    const { show, type, submit } = mount(props)
    expect(find(show(), Button).find((button) => button.props.type === 'submit')!.props['aria-disabled']).toBe(true)
    submit()
    type(Input, 'name', 'standup')
    submit()
    expect(props.onSave).not.toHaveBeenCalled()
    type(Textarea, 'prompt', 'Write my standup')
    expect(find(show(), Button).find((button) => button.props.type === 'submit')!.props['aria-disabled']).toBeUndefined()
  })

  it('saves_an_add_once_with_the_trimmed_name_and_an_empty_description', async () => {
    const props = addProps()
    const { type, submit } = mount(props)
    type(Input, 'name', ' standup ')
    type(Textarea, 'prompt', 'Write my standup')
    submit()
    await flush()
    expect(props.onSave).toHaveBeenCalledExactlyOnceWith({ name: 'standup', description: '', prompt: 'Write my standup' })
  })

  it('cancels_on_escape_from_any_field_without_letting_it_reach_the_page', () => {
    const props = editProps()
    const { press } = mount(props)
    const fromInput = press('Escape', 'input')
    const fromPrompt = press('Escape', 'textarea')
    expect(props.onCancel).toHaveBeenCalledTimes(2)
    expect([fromInput.preventDefault, fromInput.stopPropagation, fromPrompt.stopPropagation].every((spy) => spy.mock.calls.length === 1)).toBe(true)
    expect(props.onSave).not.toHaveBeenCalled()
  })

  it('saves_on_enter_in_a_single_line_field_but_keeps_enter_in_the_prompt_as_a_newline', async () => {
    const props = editProps()
    const { press } = mount(props)
    const newline = press('Enter', 'textarea')
    expect(newline.preventDefault).not.toHaveBeenCalled()
    expect(props.onSave).not.toHaveBeenCalled()
    press('Enter', 'input')
    await flush()
    expect(props.onSave).toHaveBeenCalledOnce()
  })

  it('saves_on_ctrl_or_cmd_enter_in_the_prompt_and_ignores_shift_enter_and_other_keys', async () => {
    const props = editProps()
    const { press } = mount(props)
    press('Enter', 'input', { shiftKey: true })
    press('a', 'input')
    expect(props.onSave).not.toHaveBeenCalled()
    press('Enter', 'textarea', { ctrlKey: true })
    await flush()
    expect(props.onSave).toHaveBeenCalledOnce()
    // A saved form stays "saving" until its owner unmounts it, so the Cmd chord needs a fresh form.
    const mac = editProps()
    mount(mac).press('Enter', 'textarea', { metaKey: true })
    await flush()
    expect(mac.onSave).toHaveBeenCalledOnce()
  })

  it('ignores_Enter_from_a_button_so_Enter_on_Cancel_does_not_save_but_cancels_on_Escape_from_it', () => {
    const props = editProps()
    const { show } = mount(props)
    const fromButton = (key: string) => call(show(), 'onKeyDown', { key, ctrlKey: false, metaKey: false, shiftKey: false, target: {}, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() })
    fromButton('Enter')
    expect(props.onSave).not.toHaveBeenCalled()
    expect(props.onCancel).not.toHaveBeenCalled()
    fromButton('Escape')
    expect(props.onCancel).toHaveBeenCalledOnce()
  })

  it('leaves_Enter_and_Escape_to_an_input_method_composition', () => {
    const props = editProps()
    const { press } = mount(props)
    press('Enter', 'input', { isComposing: true })
    press('Escape', 'input', { isComposing: true })
    expect(props.onSave).not.toHaveBeenCalled()
    expect(props.onCancel).not.toHaveBeenCalled()
  })

  it('names_the_empty_field_under_a_blocked_Save_and_clears_it_on_the_next_edit', () => {
    const props = addProps()
    const { show, type, submit } = mount(props)
    submit()
    expect(texts(show())).toContain('Enter a name and a prompt first.')
    type(Input, 'name', 'standup')
    expect(texts(show())).not.toContain('Enter a name and a prompt first.')
    expect(props.onSave).not.toHaveBeenCalled()
  })

  it('cancels_from_the_Cancel_button', () => {
    const props = editProps()
    const { show } = mount(props)
    call(find(show(), Button).find((button) => button.props.children === 'Cancel')!, 'onClick')
    expect(props.onCancel).toHaveBeenCalledOnce()
  })
})

describe('PreinstalledSection edit flows (#2049, FR-315, FR-316)', () => {
  const readme = item()
  const standup = item({ name: 'standup', origin: 'user', edited: false, prompt: 'Write my standup', enabled: true })
  const review = item({ name: 'review', edited: false, prompt: 'Review the diff' })
  const handoff = item({ kind: 'skill', name: 'refract-handoff', origin: 'default', edited: true, prompt: undefined, path: 'C:/agent/skills/refract-handoff/SKILL.md' })
  const guard = item({ kind: 'hook', name: 'refract-safe-delete', origin: 'default', edited: true, prompt: undefined, path: 'C:/agent/hooks/refract-safe-delete.js' })
  const mine = item({ kind: 'skill', name: 'mine', origin: 'user', enabled: undefined, edited: false, prompt: undefined, path: 'C:/agent/skills/mine/SKILL.md' })

  let controller: { [K in keyof PreinstalledController]: Mock }

  /** The page, rendered anew after each action; `focused` holds a fake focus spy per Edit button and one for Add command. */
  function open() {
    const host = new Host(() => PreinstalledSection())
    const focused = new Map<string, Mock>()
    let installed = false
    const view = () => {
      const tree = host.render(undefined)
      const lists = find(tree, PreinstalledList)
      if (!installed) {
        installed = true
        // The mounted buttons would register themselves; here each row's Edit button is a focus spy instead.
        for (const list of lists) {
          for (const row of propsOf<ListProps>(list).items) {
            const spy = vi.fn()
            focused.set(rowKey(row), spy)
            propsOf<ListProps>(list).editButtons.current.set(rowKey(row), { focus: spy } as unknown as HTMLButtonElement)
          }
        }
        const add = find(tree, Button).find((button) => button.props.children === 'Add command')!
        const addSpy = vi.fn()
        focused.set('add', addSpy)
        ;(add.props.ref as { current: unknown }).current = { focus: addSpy }
      }
      host.commit()
      const list = (title: string): El => lists.find((candidate) => candidate.props.title === title)!
      return {
        tree,
        list,
        dialog: find(tree, ConfirmAlertDialog)[0]!,
        form: find(tree, PreinstalledCommandForm)[0] ?? null,
        add: find(tree, Button).find((button) => button.props.children === 'Add command') ?? null
      }
    }
    return { view, focused }
  }

  /** The row buttons of a list, produced by the real list and row. */
  const rowButtons = (list: El): El[] => find(PreinstalledList(propsOf<ListProps>(list)), PreinstalledRow).flatMap((row) => find(PreinstalledRow(propsOf<RowProps>(row)), Button))
  // A button's name is its visible text plus the hidden suffix that names the item, e.g. "Edit /readme command".
  const nameOf = (button: El): string => textOf(button.props.children)
  const labels = (list: El): string[] => rowButtons(list).map(nameOf)
  const click = (list: El, label: string): void => {
    const button = rowButtons(list).find((candidate) => nameOf(candidate) === label)
    expect(button, `a button named "${label}"`).toBeDefined()
    call(button!, 'onClick')
  }

  beforeEach(() => {
    mocks.sessions = []
    controller = {
      load: vi.fn(),
      retrying: vi.fn(),
      retry: vi.fn(),
      saveCommand: vi.fn().mockResolvedValue(null),
      setEnabled: vi.fn().mockResolvedValue(true),
      reset: vi.fn().mockResolvedValue(true),
      remove: vi.fn().mockResolvedValue(true),
      openFile: vi.fn().mockResolvedValue(undefined)
    }
    Object.assign(controller, { load: { status: 'ready', commands: [readme, review, standup], items: [handoff, guard, mine] }, retrying: false })
    mocks.controller = controller
  })

  it('opens_the_inline_form_for_a_command_with_its_description_and_prompt_and_calls_nothing', () => {
    const page = open()
    click(page.view().list('Commands'), 'Edit /readme command')
    const next = page.view()
    expect(next.list('Commands').props.editingKey).toBe('command:default:readme')
    expect(next.form!.props).toMatchObject({ mode: 'edit', initial: { name: 'readme', description: 'Summarise the repo', prompt: 'Read README.md and summarise it' } })
    expect(controller.openFile).not.toHaveBeenCalled()
  })

  it.each([
    ['skill', 'Skills', 'Edit refract-handoff skill', handoff],
    ['hook', 'Hooks', 'Edit refract-safe-delete hook', guard],
    ["developer's own skill", 'Skills', 'Edit mine skill', mine]
  ])('opens_the_file_of_a_%s_through_the_open_action_and_shows_no_form', (_kind, title, label, row) => {
    const page = open()
    click(page.view().list(title), label)
    expect(controller.openFile).toHaveBeenCalledExactlyOnceWith(row)
    const next = page.view()
    expect(next.form).toBeNull()
    expect(next.list(title).props.editingKey).toBeNull()
  })

  it('opens_the_row_that_was_clicked_when_a_developers_skill_shares_a_name_with_a_bundled_one', () => {
    const bundled = item({ kind: 'skill', name: 'handoff', prompt: undefined, path: 'C:/agent/skills/handoff/SKILL.md' })
    const own = item({ kind: 'skill', name: 'handoff', origin: 'user', enabled: undefined, edited: false, prompt: undefined, path: 'C:/own/skills/handoff/SKILL.md' })
    Object.assign(controller, { load: { status: 'ready', commands: [], items: [bundled, own] } })
    const skills = open().view().list('Skills')
    expect(labels(skills).filter((label) => label === 'Edit handoff skill')).toHaveLength(2)
    const edits = rowButtons(skills).filter((button) => nameOf(button) === 'Edit handoff skill')
    call(edits[1]!, 'onClick')
    expect(controller.openFile).toHaveBeenCalledExactlyOnceWith(own)
  })

  it('returns_focus_to_the_Edit_button_when_a_saved_form_closes', async () => {
    const page = open()
    click(page.view().list('Commands'), 'Edit /readme command')
    const input = { name: 'readme', description: 'Summarise the repo', prompt: 'New prompt' }
    await expect(call(page.view().form!, 'onSave', input)).resolves.toBeNull()
    expect(controller.saveCommand).toHaveBeenCalledExactlyOnceWith(input)
    const next = page.view()
    expect(next.form).toBeNull()
    expect(page.focused.get('command:default:readme')).toHaveBeenCalledOnce()
    expect(page.focused.get('add')).not.toHaveBeenCalled()
  })

  it('returns_focus_to_the_Edit_button_when_Escape_cancels_and_saves_nothing', () => {
    const page = open()
    click(page.view().list('Commands'), 'Edit /standup command')
    call(page.view().form!, 'onCancel')
    const next = page.view()
    expect(next.form).toBeNull()
    expect(page.focused.get('command:user:standup')).toHaveBeenCalledOnce()
    expect(controller.saveCommand).not.toHaveBeenCalled()
  })

  it('keeps_the_form_open_and_moves_no_focus_when_the_backend_refuses_the_save', async () => {
    controller.saveCommand.mockResolvedValue('The prompt is longer than 4000 characters.')
    const page = open()
    click(page.view().list('Commands'), 'Edit /readme command')
    await expect(call(page.view().form!, 'onSave', { name: 'readme', description: '', prompt: 'x' })).resolves.toBe('The prompt is longer than 4000 characters.')
    expect(page.view().form).not.toBeNull()
    expect(page.focused.get('command:default:readme')).not.toHaveBeenCalled()
  })

  it('asks_first_naming_the_item_and_resets_a_default_only_after_confirming', async () => {
    const page = open()
    click(page.view().list('Skills'), 'Reset to default refract-handoff skill')
    const asking = page.view()
    expect(asking.dialog.props).toMatchObject({ open: true, title: 'Reset refract-handoff skill to default?', confirmLabel: 'Reset to default', busyLabel: 'Resetting…', tone: 'default' })
    expect(controller.reset).not.toHaveBeenCalled()

    call(asking.dialog, 'onConfirm')
    await flush()
    expect(controller.reset).toHaveBeenCalledExactlyOnceWith(handoff)
    const done = page.view()
    expect(done.dialog.props.open).toBe(false)
    call(done.dialog, 'onCloseAutoFocus')
    expect(page.focused.get('skill:default:refract-handoff')).toHaveBeenCalledOnce()
  })

  it('names_an_edited_default_command_with_its_slash_in_the_reset_question', () => {
    const page = open()
    click(page.view().list('Commands'), 'Reset to default /readme command')
    expect(page.view().dialog.props.title).toBe('Reset /readme command to default?')
  })

  it('does_not_reset_when_the_question_is_cancelled', () => {
    const page = open()
    click(page.view().list('Hooks'), 'Reset to default refract-safe-delete hook')
    call(page.view().dialog, 'onCancel')
    expect(page.view().dialog.props.open).toBe(false)
    expect(controller.reset).not.toHaveBeenCalled()
  })

  it('keeps_the_question_open_when_the_reset_is_refused', async () => {
    controller.reset.mockResolvedValue(false)
    const page = open()
    click(page.view().list('Hooks'), 'Reset to default refract-safe-delete hook')
    call(page.view().dialog, 'onConfirm')
    await flush()
    expect(controller.reset).toHaveBeenCalledOnce()
    expect(page.view().dialog.props.open).toBe(true)
  })

  it('keeps_the_last_question_text_while_the_dialog_closes', async () => {
    const page = open()
    click(page.view().list('Hooks'), 'Reset to default refract-safe-delete hook')
    call(page.view().dialog, 'onConfirm')
    await flush()
    const closing = page.view().dialog.props
    expect(closing.open).toBe(false)
    expect(closing.title).toBe('Reset refract-safe-delete hook to default?')
  })

  it('shows_the_next_start_text_in_a_skill_or_hook_reset_question_only_while_a_Session_runs', () => {
    const nextStart = 'applies the next time a Session starts'
    const ask = () => {
      const page = open()
      click(page.view().list('Skills'), 'Reset to default refract-handoff skill')
      return String(page.view().dialog.props.description)
    }
    expect(ask()).not.toContain(nextStart)
    mocks.sessions = [{ status: 'idle' }]
    expect(ask()).toContain(nextStart)
    const page = open()
    click(page.view().list('Commands'), 'Reset to default /readme command')
    expect(String(page.view().dialog.props.description)).not.toContain(nextStart)
  })

  it('offers_Delete_only_on_the_developers_own_command', () => {
    const { list } = open().view()
    expect(labels(list('Commands')).filter((label) => String(label).startsWith('Delete'))).toEqual(['Delete /standup command'])
    expect(labels(list('Skills')).filter((label) => String(label).startsWith('Delete'))).toEqual([])
    expect(labels(list('Hooks')).filter((label) => String(label).startsWith('Delete'))).toEqual([])
  })

  it('asks_before_deleting_and_removes_the_command_only_after_confirming', async () => {
    const page = open()
    click(page.view().list('Commands'), 'Delete /standup command')
    const asking = page.view()
    expect(asking.dialog.props).toMatchObject({ open: true, title: 'Delete /standup command?', confirmLabel: 'Delete', busyLabel: 'Deleting…', tone: 'destructive' })
    expect(controller.remove).not.toHaveBeenCalled()
    call(asking.dialog, 'onConfirm')
    await flush()
    expect(controller.remove).toHaveBeenCalledExactlyOnceWith(standup)
    expect(controller.reset).not.toHaveBeenCalled()
  })

  it('sends_focus_to_Add_command_when_the_deleted_row_has_no_Edit_button_left', async () => {
    const page = open()
    const first = page.view()
    click(first.list('Commands'), 'Delete /standup command')
    call(page.view().dialog, 'onConfirm')
    await flush()
    // A deleted row unmounts, which removes its Edit button from the list's registry.
    propsOf<ListProps>(first.list('Commands')).editButtons.current.delete('command:user:standup')
    call(page.view().dialog, 'onCloseAutoFocus')
    expect(page.focused.get('add')).toHaveBeenCalledOnce()
    expect(page.focused.get('command:user:standup')).not.toHaveBeenCalled()
  })

  it('opens_an_add_form_with_no_name_and_saves_through_save_once_then_returns_focus_to_Add_command', async () => {
    const page = open()
    call(page.view().add!, 'onClick')
    const adding = page.view()
    expect(adding.form!.props).toMatchObject({ mode: 'add', initial: { name: '', description: '', prompt: '' } })
    expect(adding.add).toBeNull()
    const input = { name: 'standup2', description: '', prompt: 'Write it' }
    await expect(call(adding.form!, 'onSave', input)).resolves.toBeNull()
    expect(controller.saveCommand).toHaveBeenCalledExactlyOnceWith(input)
    expect(page.view().form).toBeNull()
    expect(page.focused.get('add')).toHaveBeenCalledOnce()
  })

  it('cancels_an_add_without_saving_and_returns_focus_to_Add_command', () => {
    const page = open()
    call(page.view().add!, 'onClick')
    call(page.view().form!, 'onCancel')
    expect(page.view().add).not.toBeNull()
    expect(controller.saveCommand).not.toHaveBeenCalled()
    expect(page.focused.get('add')).toHaveBeenCalledOnce()
  })

  describe('toggle announcement', () => {
    const status = (tree: unknown): string => textOf([...walk(tree)].find((element) => element.props.role === 'status')!.props.children)

    it('stays_silent_when_the_switch_is_refused', async () => {
      controller.setEnabled.mockResolvedValue(false)
      const page = open()
      click(page.view().list('Commands'), 'Disable /readme command')
      await flush()
      expect(controller.setEnabled).toHaveBeenCalledExactlyOnceWith(readme, false)
      expect(status(page.view().tree)).toBe('')
    })

    it('announces_Disabled_with_the_item_name_once_the_switch_is_saved', async () => {
      const page = open()
      click(page.view().list('Commands'), 'Disable /readme command')
      await flush()
      expect(controller.setEnabled).toHaveBeenCalledExactlyOnceWith(readme, false)
      expect(status(page.view().tree)).toBe('Disabled /readme command')
    })
  })
})

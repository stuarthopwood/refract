// No jsdom and no renderer: `useReducer`, `useRef` and `useEffect` are replaced by a small slot store so the field runs
// as a plain function. `render` is one settled pass (read the slots in call order, then run the effects whose
// dependencies changed, then render again while a dispatch dirtied the state), and the input's own handlers are driven.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Input } from '@/components/ui/input'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[], dirty: false }
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useReducer: <S, A>(reducer: (current: S, action: A) => S, initial: S) => {
      const cell = slot(() => ({ value: initial }))
      return [
        cell.value,
        (action: A) => {
          cell.value = reducer(cell.value, action)
          state.dirty = true
        }
      ] as const
    },
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useEffect: (effect: () => void, deps: Deps) => {
      const memo = slot((): { deps?: Deps } => ({}))
      if (memo.deps !== undefined && memo.deps.length === deps.length && memo.deps.every((dep, i) => Object.is(dep, deps[i]))) return
      memo.deps = deps
      state.pending.push(effect)
    }
  }
})

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useReducer: stand.useReducer,
  useRef: stand.useRef,
  useEffect: stand.useEffect
}))

import { FieldMessages, ValidatedTextField, type ValidatedTextFieldProps } from './ValidatedTextField'
import type { Validation } from './validated-draft'

interface InputProps {
  value: string
  'aria-describedby'?: string
  'aria-invalid': boolean
  onChange(event: { target: { value: string } }): void
  onKeyDown(event: { key: string }): void
  onBlur(): void
}
interface MessageProps {
  error: string | null
  errorId: string
}
interface View {
  input: InputProps
  messages: MessageProps
}

const SAVE_FAILED = 'Could not save this value. Try again.'

const nonEmpty = (draft: string): Validation<string> => {
  const value = draft.trim()
  return value ? { ok: true, value } : { ok: false, message: 'Enter a name.' }
}

function read(tree: ReactElement<{ children: ReactNode }>): View {
  const children = Children.toArray(tree.props.children).filter(isValidElement)
  const input = children.find((child) => child.type === Input)
  const messages = children.find((child) => child.type === FieldMessages)
  return { input: input?.props as InputProps, messages: messages?.props as MessageProps }
}

/** One pass of the field against the persisted slots, repeated until its own effects stop dirtying state. */
function render(props: ValidatedTextFieldProps): View {
  for (let pass = 0; pass < 5; pass++) {
    stand.state.cursor = 0
    stand.state.dirty = false
    const view = read(ValidatedTextField(props) as ReactElement<{ children: ReactNode }>)
    for (const run of stand.state.pending.splice(0)) run()
    if (!stand.state.dirty) return view
  }
  throw new Error('the field did not settle')
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

function mount(commit: (value: string) => Promise<boolean> = () => Promise.resolve(true)) {
  const onCommit = vi.fn(commit)
  let props: ValidatedTextFieldProps = { id: 'name', value: 'My Agent', label: 'Name', validate: nonEmpty, onCommit }
  let view = render(props)
  return {
    onCommit,
    get view() {
      return view
    },
    rerender(value: string) {
      props = { ...props, value }
      view = render(props)
    },
    type(text: string) {
      view.input.onChange({ target: { value: text } })
      view = render(props)
    },
    press(key: string) {
      view.input.onKeyDown({ key })
      view = render(props)
    },
    blur() {
      view.input.onBlur()
      view = render(props)
    },
    async settle() {
      await flush()
      view = render(props)
    }
  }
}

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.pending.length = 0
})

describe('ValidatedTextField commit and revert', () => {
  it('Given a valid edit, When Enter is pressed, Then the trimmed value is committed', () => {
    const field = mount()
    field.type('  Skippy  ')
    expect(field.view.input.value).toBe('  Skippy  ')
    field.press('Enter')
    expect(field.onCommit).toHaveBeenCalledExactlyOnceWith('Skippy')
  })

  it('Given a valid edit, When the field loses focus, Then the value is committed', () => {
    const field = mount()
    field.type('Skippy')
    field.blur()
    expect(field.onCommit).toHaveBeenCalledExactlyOnceWith('Skippy')
  })

  it('Given an edit, When Escape is pressed, Then the draft returns to the stored value and nothing is committed', () => {
    const field = mount()
    field.type('Pip')
    field.press('Escape')
    expect(field.view.input.value).toBe('My Agent')
    field.blur()
    expect(field.onCommit).not.toHaveBeenCalled()
  })

  it('Given an invalid draft, When Enter is pressed, Then nothing is committed and the message shows', () => {
    const field = mount()
    field.type('   ')
    field.press('Enter')
    expect(field.onCommit).not.toHaveBeenCalled()
    expect(field.view.messages.error).toBe('Enter a name.')
    expect(field.view.input['aria-invalid']).toBe(true)
    expect(field.view.input['aria-describedby']).toBe('name-error')
  })

  it('Given a draft that trims to the stored value, When it commits, Then it snaps back to the stored text without saving', () => {
    const field = mount()
    field.type('  My Agent ')
    field.blur()
    expect(field.onCommit).not.toHaveBeenCalled()
    expect(field.view.input.value).toBe('My Agent')
  })

  it('Given a save still in flight, When the field commits again, Then the second commit is ignored', async () => {
    const field = mount(() => new Promise<boolean>(() => undefined))
    field.type('Skippy')
    field.press('Enter')
    field.blur()
    await flush()
    expect(field.onCommit).toHaveBeenCalledOnce()
  })
})

describe('ValidatedTextField following the stored value', () => {
  it('Given an untouched field, When the stored value changes elsewhere, Then the draft follows it', () => {
    const field = mount()
    field.rerender('Skippy')
    expect(field.view.input.value).toBe('Skippy')
  })

  it('Given an unsaved edit, When the stored value changes elsewhere, Then the draft is replaced by the new value', () => {
    const field = mount()
    field.type('Pip')
    field.rerender('Skippy')
    expect(field.view.input.value).toBe('Skippy')
  })
})

describe('ValidatedTextField save failure', () => {
  it.each([
    ['refuses the value', () => Promise.resolve(false)],
    ['rejects', () => Promise.reject(new Error('ipc down'))]
  ])('Given a save that %s, Then the draft is kept and the save error is announced', async (_label, commit) => {
    const field = mount(commit)
    field.type('Skippy')
    field.press('Enter')
    await field.settle()
    expect(field.view.input.value).toBe('Skippy')
    expect(field.view.messages.error).toBe(SAVE_FAILED)
    expect(field.view.input['aria-describedby']).toBe('name-error')
  })

  it('Given a failed save, When the user edits again, Then the save error clears and a retry commits', async () => {
    const field = mount(() => Promise.resolve(false))
    field.type('Skippy')
    field.press('Enter')
    await field.settle()
    field.type('Skippy2')
    expect(field.view.messages.error).toBeNull()
    expect(field.view.input['aria-describedby']).toBeUndefined()
    field.press('Enter')
    expect(field.onCommit).toHaveBeenLastCalledWith('Skippy2')
  })
})

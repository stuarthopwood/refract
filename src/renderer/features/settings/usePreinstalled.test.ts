// No jsdom and no renderer: `useState`, `useCallback` and `useEffect` are replaced by a small slot store (the
// useMcpPolicy.test.ts pattern), so the hook runs as a plain function. `render` is one pass: it reads the slots in
// call order and runs the effects whose dependencies changed, as React does after a commit.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreinstalledCommand, PreinstalledItem } from '../../../shared/ipc-preinstalled'
import type { PreinstalledRowItem } from './preinstalledRows'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[] }
  const same = (a: Deps | undefined, b: Deps) => a !== undefined && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useState: <T>(initial: T) => {
      const cell = slot(() => ({ value: initial }))
      return [cell.value, (next: T | ((prev: T) => T)) => void (cell.value = typeof next === 'function' ? (next as (prev: T) => T)(cell.value) : next)] as const
    },
    useCallback: <T>(fn: T, deps: Deps): T => {
      const memo = slot(() => ({ fn, deps }))
      if (!same(memo.deps, deps)) Object.assign(memo, { fn, deps })
      return memo.fn
    },
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const memo = slot((): { deps?: Deps } => ({}))
      if (same(memo.deps, deps)) return
      state.pending.push(() => {
        memo.deps = deps
        effect()
      })
    }
  }
})

vi.mock('react', () => ({ useState: stand.useState, useCallback: stand.useCallback, useEffect: stand.useEffect }))
const notify = vi.hoisted(() => vi.fn())
vi.mock('@/state', () => ({ notify }))

import { usePreinstalled } from './usePreinstalled'
import type { PreinstalledController } from './usePreinstalled'

const command = (over: Partial<PreinstalledCommand> = {}): PreinstalledCommand => ({ name: 'readme', description: 'd', prompt: 'p', enabled: true, edited: false, origin: 'default', hiddenReason: null, ...over })
const skill = (over: Partial<PreinstalledItem> = {}): PreinstalledItem => ({ kind: 'skill', name: 'handoff', description: 'd', path: 'C:/s/SKILL.md', edited: false, clash: null, origin: 'default', enabled: true, ...over }) as PreinstalledItem
const refused = { ok: false, error: { message: 'locked' } } as const

const commands = { list: vi.fn(), save: vi.fn(), setEnabled: vi.fn(), reset: vi.fn(), remove: vi.fn() }
const items = { list: vi.fn(), setEnabled: vi.fn(), reset: vi.fn(), open: vi.fn() }

function render(): PreinstalledController {
  stand.state.cursor = 0
  const controller = usePreinstalled()
  for (const run of stand.state.pending.splice(0)) run()
  return controller
}

// Every wait here is a promise chain, so draining the microtask queue is enough; no real time passes.
async function flush(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
}

async function loaded() {
  render()
  await flush()
  return render()
}

const readyLists = (controller: PreinstalledController) => {
  if (controller.load.status !== 'ready') throw new Error(`not ready: ${controller.load.status}`)
  return controller.load
}
const rowOf = (name: string, kind: PreinstalledRowItem['kind'] = 'command'): PreinstalledRowItem => ({ kind, name, description: '', origin: 'default', edited: false, clash: null })

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.pending.length = 0
  vi.stubGlobal('window', { refract: { preinstalled: { commands, items } } })
  for (const fn of [...Object.values(commands), ...Object.values(items)]) fn.mockReset()
  notify.mockClear()
  commands.list.mockResolvedValue({ ok: true, value: [command()] })
  items.list.mockResolvedValue({ ok: true, value: [skill()] })
})

describe('usePreinstalled (#2049)', () => {
  it('starts_loading_then_holds_both_lists_as_rows', async () => {
    expect(render().load.status).toBe('loading')
    await flush()
    const ready = readyLists(render())
    expect(ready.commands.map((row) => [row.kind, row.name])).toEqual([['command', 'readme']])
    expect(ready.items.map((row) => [row.kind, row.name, row.enabled])).toEqual([['skill', 'handoff', true]])
  })

  it('shows_the_error_with_its_text_when_either_list_is_refused', async () => {
    items.list.mockResolvedValue(refused)
    expect((await loaded()).load).toEqual({ status: 'error', message: 'locked' })
  })

  it('keeps_the_error_on_screen_while_a_Retry_is_in_flight_then_loads', async () => {
    commands.list.mockResolvedValueOnce(refused)
    const failed = await loaded()
    commands.list.mockResolvedValue({ ok: true, value: [command()] })
    failed.retry()
    const retrying = render()
    expect([retrying.retrying, retrying.load.status]).toEqual([true, 'error'])
    await flush()
    const done = render()
    expect([done.retrying, done.load.status]).toEqual([false, 'ready'])
  })

  it('routes_a_command_switch_to_the_commands_channel_and_replaces_only_that_list', async () => {
    commands.setEnabled.mockResolvedValue({ ok: true, value: [command({ enabled: false })] })
    const controller = await loaded()
    await expect(controller.setEnabled(rowOf('readme'), false)).resolves.toBe(true)
    expect(commands.setEnabled).toHaveBeenCalledExactlyOnceWith('readme', false)
    expect(items.setEnabled).not.toHaveBeenCalled()
    const ready = readyLists(render())
    expect(ready.commands[0]!.enabled).toBe(false)
    expect(ready.items[0]!.enabled).toBe(true)
  })

  it('routes_a_skill_or_hook_switch_by_kind_to_the_items_channel', async () => {
    items.setEnabled.mockResolvedValue({ ok: true, value: [skill({ enabled: false })] })
    const controller = await loaded()
    await expect(controller.setEnabled(rowOf('handoff', 'skill'), false)).resolves.toBe(true)
    expect(items.setEnabled).toHaveBeenCalledExactlyOnceWith('skill', 'handoff', false)
    expect(commands.setEnabled).not.toHaveBeenCalled()
    expect(readyLists(render()).items[0]!.enabled).toBe(false)
  })

  it('routes_a_reset_by_kind_and_a_command_reset_to_commands', async () => {
    commands.reset.mockResolvedValue({ ok: true, value: [command()] })
    items.reset.mockResolvedValue({ ok: true, value: [skill()] })
    const controller = await loaded()
    await expect(controller.reset(rowOf('readme'))).resolves.toBe(true)
    await expect(controller.reset(rowOf('guard', 'hook'))).resolves.toBe(true)
    expect(commands.reset).toHaveBeenCalledExactlyOnceWith('readme')
    expect(items.reset).toHaveBeenCalledExactlyOnceWith('hook', 'guard')
  })

  it('removes_a_command_and_replaces_the_list_with_the_reply', async () => {
    commands.remove.mockResolvedValue({ ok: true, value: [] })
    const controller = await loaded()
    await expect(controller.remove(rowOf('readme'))).resolves.toBe(true)
    expect(commands.remove).toHaveBeenCalledExactlyOnceWith('readme')
    expect(readyLists(render()).commands).toEqual([])
  })

  it('leaves_the_list_alone_announces_the_refusal_and_resolves_false_when_a_change_is_refused', async () => {
    commands.setEnabled.mockResolvedValue(refused)
    items.reset.mockResolvedValue(refused)
    const controller = await loaded()
    await expect(controller.setEnabled(rowOf('readme'), false)).resolves.toBe(false)
    await expect(controller.reset(rowOf('handoff', 'skill'))).resolves.toBe(false)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledWith(refused.error)
    const ready = readyLists(render())
    expect([ready.commands[0]!.enabled, ready.items[0]!.edited]).toEqual([true, false])
  })

  it('returns_null_after_a_save_and_the_refusal_text_without_a_notification_when_refused', async () => {
    commands.save.mockResolvedValueOnce({ ok: true, value: [command({ prompt: 'new' })] }).mockResolvedValueOnce(refused)
    const controller = await loaded()
    const input = { name: 'readme', description: 'd', prompt: 'new' }
    await expect(controller.saveCommand(input)).resolves.toBeNull()
    expect(readyLists(render()).commands[0]!.prompt).toBe('new')
    await expect(controller.saveCommand(input)).resolves.toBe('locked')
    expect(notify).not.toHaveBeenCalled()
  })

  it('opens_a_file_by_kind_origin_and_name_and_announces_a_refusal', async () => {
    items.open.mockResolvedValueOnce({ ok: true, value: undefined }).mockResolvedValueOnce(refused)
    const controller = await loaded()
    const own: PreinstalledRowItem = { ...rowOf('handoff', 'skill'), origin: 'user' }
    await controller.openFile(own)
    expect(items.open).toHaveBeenCalledExactlyOnceWith('skill', 'user', 'handoff')
    expect(notify).not.toHaveBeenCalled()
    await controller.openFile(rowOf('handoff', 'skill'))
    expect(items.open).toHaveBeenLastCalledWith('skill', 'default', 'handoff')
    expect(notify).toHaveBeenCalledExactlyOnceWith(refused.error)
  })

  it('never_opens_a_file_for_a_command', async () => {
    const controller = await loaded()
    await controller.openFile(rowOf('readme'))
    expect(items.open).not.toHaveBeenCalled()
  })
})

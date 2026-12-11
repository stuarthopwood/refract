// No jsdom: the pill's behaviour lives in pure helpers (the model) and is rendered to a string through the view.
import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { choosableItem } from '@/components/ModePill'
import { GOAL_PLAN_REFUSAL, type GoalView } from '../../../shared/ipc-goal'
import type { SessionSummary } from '../../../shared/ipc'
import { buildSessionRowActions, type SessionRowActionHandlers } from '../sessions/sessionActions'
import { usePrewalkStore } from '@/state/prewalk-store'
import { notify } from '@/state'
import { GoalPrewalkMenuView } from './GoalPrewalkMenu'
import {
  applyChoice,
  createGoal,
  currentChoice,
  goalButtonLabel,
  goalButtons,
  goalPrewalkAnnouncement,
  goalPrewalkItems,
  goalPrewalkTriggerLabel,
  goalFormState,
  GOAL_STOPPED_REASON,
  parseTokenBudget,
  runGoalOp,
  type GoalPrewalkContext
} from './GoalPrewalkMenu.model'

vi.mock('@/state', () => ({ notify: vi.fn() }))

const GOAL: GoalView = { status: 'active', objective: 'Ship the picker', tokensUsed: 10, tokenBudget: null }
const IDLE: GoalPrewalkContext = { goal: null, prewalk: 'off', plan: false, stopped: false }

const goalApi = { create: vi.fn(), pause: vi.fn(), resume: vi.fn(), drop: vi.fn() }
const chatSend = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  for (const fn of Object.values(goalApi)) fn.mockResolvedValue({ ok: true, value: null })
  chatSend.mockResolvedValue({ ok: true, value: null })
  vi.stubGlobal('window', { refract: { goal: goalApi, chat: { send: chatSend } } })
})

function render(ctx: GoalPrewalkContext, goalEnded = false): string {
  const props = { sessionId: 's1', ctx, goalEnded, triggerRef: createRef<HTMLButtonElement>(), onChoose: () => undefined }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(GoalPrewalkMenuView, props)))
}

describe('the pill state comes from OMP only', () => {
  it('reads None with no goal and no armed prewalk', () => {
    expect(currentChoice(IDLE)).toBe('none')
    expect(goalPrewalkTriggerLabel(IDLE)).toBeUndefined()
  })

  it('reads Prewalk when OMP says it is armed, and nothing for unknown', () => {
    expect(currentChoice({ ...IDLE, prewalk: 'armed' })).toBe('prewalk')
    expect(goalPrewalkTriggerLabel({ ...IDLE, prewalk: 'armed' })).toBe('Prewalk armed')
    expect(currentChoice({ ...IDLE, prewalk: 'unknown' })).toBe('none')
  })

  it('shows the goal objective and marks a paused goal', () => {
    expect(goalPrewalkTriggerLabel({ ...IDLE, goal: GOAL })).toBe('Goal: Ship the picker')
    expect(goalPrewalkTriggerLabel({ ...IDLE, goal: { ...GOAL, status: 'paused' } })).toBe('Goal (paused): Ship the picker')
  })

  it('shows Goal over an armed Prewalk', () => {
    expect(currentChoice({ ...IDLE, goal: GOAL, prewalk: 'armed' })).toBe('goal')
  })

  it('does not change on a choice: applying Goal only asks for the objective', () => {
    const ask = vi.fn()
    applyChoice('s1', 'goal', IDLE, ask)
    expect(ask).toHaveBeenCalledOnce()
    expect(goalApi.create).not.toHaveBeenCalled()
    expect(currentChoice(IDLE)).toBe('none')
  })
})

describe('Plan mode', () => {
  it('disables Goal with the refusal text and leaves the others open', () => {
    const items = goalPrewalkItems({ ...IDLE, plan: true })
    const goal = items.find((item) => item.value === 'goal')
    expect(goal?.disabled).toBe(true)
    expect(goal?.disabledReason).toBe(GOAL_PLAN_REFUSAL)
    expect(items.find((item) => item.value === 'none')?.disabled).toBeFalsy()
  })

  it('cannot be chosen from the keyboard or pointer, which share one selection path', () => {
    expect(choosableItem(goalPrewalkItems({ ...IDLE, plan: true }), 'goal')).toBeUndefined()
  })

  it('leaves Goal enabled outside Plan mode', () => {
    expect(choosableItem(goalPrewalkItems(IDLE), 'goal')?.label).toBe('Goal')
  })

  it('keeps a paused goal from resuming in Plan mode, with the reason as its name', () => {
    const [toggle] = goalButtons({ ...IDLE, plan: true, goal: { ...GOAL, status: 'paused' } })
    expect(toggle?.op).toBe('resume')
    expect(goalButtonLabel(toggle!)).toBe(`Resume goal. ${GOAL_PLAN_REFUSAL}`)
  })
})

describe('picker items (FR-014)', () => {
  it('offers only None, Goal and Prewalk, and no Vibe or Loop item', () => {
    const values = goalPrewalkItems(IDLE).map((item) => item.value)
    expect(values).toEqual(['none', 'goal', 'prewalk'])
    const labels = goalPrewalkItems(IDLE).map((item) => item.label.toLowerCase())
    expect(labels).not.toContain('vibe')
    expect(labels).not.toContain('loop')
  })
})

describe('Prewalk and exit', () => {
  it('arms Prewalk by sending /prewalk and does nothing when it is already armed', () => {
    applyChoice('s1', 'prewalk', IDLE, vi.fn())
    expect(chatSend).toHaveBeenCalledWith('s1', '/prewalk')
    chatSend.mockClear()
    applyChoice('s1', 'prewalk', { ...IDLE, prewalk: 'armed' }, vi.fn())
    expect(chatSend).not.toHaveBeenCalled()
  })

  it('exits a goal and disarms Prewalk when None is chosen', () => {
    applyChoice('s1', 'none', { ...IDLE, goal: GOAL, prewalk: 'armed' }, vi.fn())
    expect(goalApi.drop).toHaveBeenCalledWith('s1')
    expect(chatSend).toHaveBeenCalledWith('s1', '/prewalk off')
  })

  it('disables Prewalk while a goal exists', () => {
    expect(goalPrewalkItems({ ...IDLE, goal: GOAL }).find((item) => item.value === 'prewalk')?.disabled).toBe(true)
  })

  it('offers no goal buttons without a goal', () => {
    expect(goalButtons(IDLE)).toEqual([])
  })

  it('offers pause then exit for an active goal and resume for a paused one', () => {
    expect(goalButtons({ ...IDLE, goal: GOAL }).map((button) => button.op)).toEqual(['pause', 'drop'])
    expect(goalButtons({ ...IDLE, goal: { ...GOAL, status: 'paused' } }).map((button) => button.op)).toEqual(['resume', 'drop'])
  })

  it.each(['pause', 'resume', 'drop'] as const)('calls goal.%s', async (op) => {
    await runGoalOp('s1', op)
    expect(goalApi[op]).toHaveBeenCalledWith('s1')
    expect(notify).not.toHaveBeenCalled()
  })

  it('sends a failed op to notify', async () => {
    const error = { code: 'goal-failed', message: 'OMP said no' }
    goalApi.pause.mockResolvedValue({ ok: false, error })
    await runGoalOp('s1', 'pause')
    expect(notify).toHaveBeenCalledWith(error)
  })

  it('creates a goal with the objective and budget, and reports a refusal through notify', async () => {
    expect(await createGoal('s1', 'Ship it', 500)).toBe(true)
    expect(goalApi.create).toHaveBeenCalledWith('s1', 'Ship it', 500)
    const error = { code: 'goal-failed', message: GOAL_PLAN_REFUSAL }
    goalApi.create.mockResolvedValue({ ok: false, error })
    expect(await createGoal('s1', 'Ship it')).toBe(false)
    expect(notify).toHaveBeenCalledWith(error)
  })

  it('parses the optional token budget', () => {
    expect(parseTokenBudget('')).toEqual({ ok: true, value: undefined })
    expect(parseTokenBudget(' 1200 ')).toEqual({ ok: true, value: 1200 })
    for (const bad of ['0', '-5', '1.5', 'abc', '1e3']) expect(parseTokenBudget(bad)).toEqual({ ok: false })
  })

  it('reports whether a goal op was accepted, so the caller can move focus off a button that unmounts', async () => {
    expect(await runGoalOp('s1', 'drop')).toBe(true)
    goalApi.drop.mockResolvedValue({ ok: false, error: { code: 'goal-failed', message: 'no' } })
    expect(await runGoalOp('s1', 'drop')).toBe(false)
  })
})

describe('the objective dialog submit rule', () => {
  it('trims the objective and builds the goal.create arguments, with no budget when blank', () => {
    expect(goalFormState('  Ship it \n', '')).toEqual({ budgetValid: true, create: { objective: 'Ship it', tokenBudget: undefined } })
  })

  it('carries a valid budget into the arguments', () => {
    expect(goalFormState('Ship it', ' 500 ').create).toEqual({ objective: 'Ship it', tokenBudget: 500 })
  })

  it('cannot submit an empty or whitespace-only objective', () => {
    expect(goalFormState('', '').create).toBeNull()
    expect(goalFormState(' \n\t ', '500').create).toBeNull()
  })

  it('cannot submit an invalid budget, and says so', () => {
    for (const bad of ['0', '-5', '1.5', 'abc']) expect(goalFormState('Ship it', bad)).toEqual({ budgetValid: false, create: null })
  })
})

describe('accessibility', () => {
  it('names every button from its action and keeps them outside the pill trigger', () => {
    const html = render({ ...IDLE, goal: GOAL })
    const trigger = /<button[^>]*aria-haspopup[\s\S]*?<\/button>/.exec(html)?.[0] ?? ''
    expect(trigger).not.toBe('')
    expect(trigger.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Pause goal"')
    expect(html).toContain('aria-label="Exit goal"')
    expect(html.match(/<button/g)).toHaveLength(3)
  })

  it('keeps a blocked button focusable, marked aria-disabled, with the reason in its name', () => {
    const html = render({ ...IDLE, goal: GOAL, stopped: true })
    expect(html).toContain(`aria-label="Pause goal. ${GOAL_STOPPED_REASON}"`)
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toMatch(/<button[^>]*aria-label="Exit goal[^"]*"[^>]*disabled=""/)
  })

  it('announces the goal state through role="status"', () => {
    expect(goalPrewalkAnnouncement({ ...IDLE, goal: { ...GOAL, status: 'paused' } })).toBe('Goal (paused): Ship the picker')
    expect(render({ ...IDLE, goal: GOAL })).toContain('role="status" class="sr-only">Goal: Ship the picker</span>')
    expect(render(IDLE)).toContain('role="status" class="sr-only"></span>')
  })

  it('says "Goal ended" while the goal has just gone, and nothing once that is stale', () => {
    expect(goalPrewalkAnnouncement(IDLE, true)).toBe('Goal ended')
    expect(render(IDLE, true)).toContain('role="status" class="sr-only">Goal ended</span>')
    expect(goalPrewalkAnnouncement(IDLE, false)).toBe('')
  })

  it('lets a live goal or armed Prewalk outrank "Goal ended"', () => {
    expect(goalPrewalkAnnouncement({ ...IDLE, prewalk: 'armed' }, true)).toBe('Prewalk armed')
    expect(goalPrewalkAnnouncement({ ...IDLE, goal: GOAL }, true)).toBe('Goal: Ship the picker')
  })

  it('names the control and shows the full state on the trigger', () => {
    expect(render({ ...IDLE, goal: GOAL })).toContain('aria-label="Goal: Ship the picker, goal and prewalk"')
    expect(render(IDLE)).toContain('aria-label="None, goal and prewalk"')
  })
})

describe('Prewalk parity with the Session menu (SC-007)', () => {
  const NOOP = (): void => undefined
  const HANDLERS: SessionRowActionHandlers = {
    newConversation: { blockedReason: null, onSelect: NOOP },
    onRename: NOOP, onOpenInSplit: NOOP, onCopyPath: NOOP, onReveal: NOOP, onArchive: NOOP, onRestore: NOOP, onHide: NOOP,
    onUnhide: NOOP, onStopAgent: NOOP, onStartAgent: NOOP, onTogglePause: NOOP, onDelete: NOOP
  }
  const SESSION = { id: 's1', kind: 'project', status: 'idle', archivedAt: null, hiddenAt: null } as SessionSummary

  // Both surfaces read the store the way useSessionRowActions does: `bySession[id] ?? 'unknown'`.
  function menuLabel(): string | undefined {
    const state = usePrewalkStore.getState().bySession['s1'] ?? 'unknown'
    const actions = buildSessionRowActions(SESSION, { ...HANDLERS, prewalk: { state, onToggle: NOOP } })
    return actions.flatMap((action) => (action.kind === 'item' && action.key === 'prewalk' ? [action.label] : []))[0]
  }
  function pillChoice() {
    return currentChoice({ ...IDLE, prewalk: usePrewalkStore.getState().bySession['s1'] ?? 'unknown' })
  }

  beforeEach(() => usePrewalkStore.setState({ bySession: {} }))

  it.each([
    ['armed', 'Cancel prewalk (armed)', 'prewalk'],
    ['off', 'Arm prewalk', 'none'],
    ['unknown', 'Arm prewalk', 'none']
  ] as const)('shows %s the same way in the pill and the menu', (state, label, choice) => {
    usePrewalkStore.getState().apply('s1', state)
    expect(menuLabel()).toBe(label)
    expect(pillChoice()).toBe(choice)
  })

  it('shows a Session OMP has not spoken for as unarmed in both', () => {
    expect(menuLabel()).toBe('Arm prewalk')
    expect(pillChoice()).toBe('none')
  })

  it('follows one store update in both at once', () => {
    usePrewalkStore.getState().apply('s1', 'off')
    usePrewalkStore.getState().apply('s1', 'armed')
    expect([menuLabel(), pillChoice()]).toEqual(['Cancel prewalk (armed)', 'prewalk'])
  })
})

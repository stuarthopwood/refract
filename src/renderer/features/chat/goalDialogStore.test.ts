import { beforeEach, describe, expect, it, vi } from 'vitest'
import { askForGoalObjective, useGoalDialogStore } from './goalDialogStore'

beforeEach(() => {
  useGoalDialogStore.setState({ askingSessionId: null, returnFocus: null })
})

describe('the goal dialog store', () => {
  it('opens for a Session and remembers where focus goes back to', () => {
    const back = vi.fn()
    askForGoalObjective('s1', back)
    expect(useGoalDialogStore.getState()).toMatchObject({ askingSessionId: 's1', returnFocus: back })
  })

  it('leaves the return target unset when the caller gives none, so focus falls to the composer', () => {
    askForGoalObjective('s1', vi.fn())
    askForGoalObjective('s2')
    expect(useGoalDialogStore.getState()).toMatchObject({ askingSessionId: 's2', returnFocus: null })
  })

  it('closing hides the dialog but keeps the return target for the close-autofocus that follows', () => {
    const back = vi.fn()
    askForGoalObjective('s1', back)
    useGoalDialogStore.getState().close()
    expect(useGoalDialogStore.getState()).toMatchObject({ askingSessionId: null, returnFocus: back })
  })
})

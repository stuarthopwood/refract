import { describe, expect, it } from 'vitest'
import { amendNeedsConfirmation } from './amend-confirmation'

describe('amendNeedsConfirmation', () => {
  it('Given an amend of a commit the remote already has, When deciding, Then the developer is asked first', () => {
    expect(amendNeedsConfirmation(true, { pushed: true })).toBe(true)
  })

  it('Given an amend of a commit that is only local, When deciding, Then no dialog is shown', () => {
    expect(amendNeedsConfirmation(true, { pushed: false })).toBe(false)
  })

  it('Given a plain commit while HEAD is pushed, When deciding, Then no dialog is shown', () => {
    expect(amendNeedsConfirmation(false, { pushed: true })).toBe(false)
  })

  it('Given HEAD has not been read yet, When amending, Then no dialog is shown', () => {
    expect(amendNeedsConfirmation(true, undefined)).toBe(false)
  })
})

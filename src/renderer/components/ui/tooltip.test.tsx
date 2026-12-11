import { describe, expect, it, vi } from 'vitest'
import { TooltipTrigger } from './tooltip'

type FocusProps = { onFocus?: (event: { preventDefault(): void }) => void }
const focusHandler = (pointerOnly: boolean, onFocus?: FocusProps['onFocus']) =>
  (TooltipTrigger({ pointerOnly, onFocus } as never) as unknown as { props: FocusProps }).props.onFocus

describe('TooltipTrigger pointerOnly', () => {
  it('Given pointerOnly, When the trigger gains keyboard focus, Then the default is prevented so Radix does not open the tooltip, and the caller handler still runs', () => {
    const own = vi.fn()
    const event = { preventDefault: vi.fn() }
    focusHandler(true, own)?.(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(own).toHaveBeenCalledWith(event)
  })

  it('Given a normal trigger, When it gains focus, Then focus is left to Radix and nothing is prevented', () => {
    const own = vi.fn()
    expect(focusHandler(false, own)).toBe(own)
  })
})

import { describe, expect, it } from "vitest"
import { hasClassToken } from "./classToken"
import { ARIA_DISABLED_DIM_CLASS } from "./disabled-classes"

describe("ARIA_DISABLED_DIM_CLASS", () => {
  it("dims an aria-disabled control", () => {
    expect(hasClassToken(ARIA_DISABLED_DIM_CLASS, "aria-disabled:opacity-50")).toBe(true)
  })

  it("keeps a keyboard-focused aria-disabled control at full opacity so its focus ring is not dimmed", () => {
    expect(hasClassToken(ARIA_DISABLED_DIM_CLASS, "aria-disabled:focus-visible:opacity-100")).toBe(true)
  })
})

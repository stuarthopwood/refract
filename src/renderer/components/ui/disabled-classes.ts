// The shared button dims only a native `disabled`; a control that stays focusable (a tooltip to read, focus to keep) is
// `aria-disabled` instead and takes this class to look the same. A focused one returns to full opacity so its focus ring is never dimmed.
export const ARIA_DISABLED_DIM_CLASS = 'aria-disabled:opacity-50 aria-disabled:focus-visible:opacity-100'

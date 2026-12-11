/** The small corner dot on a toolbar icon button that says a non-default setting is applied; the button's own label must say so too, since the dot is hidden from assistive tech. */
export function ActiveDot() {
  return <span aria-hidden className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" />
}

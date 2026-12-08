import * as React from "react"
import { type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

import { INSET_FOCUS_RING_CLASS } from "@/components/ui/focus-classes"
import { toggleVariants } from "@/components/ui/toggle"

// The Tabs look (TAB_LOOK_CLASS in tabs.tsx) keyed off the toggle's own state. The Toggle base
// fills pressed/checked/on items with `primary`, so every state variant is cleared here.
const OPTION_LOOK_CLASS =
  "relative shrink-0 rounded-none border border-transparent bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-transparent aria-checked:bg-transparent aria-checked:text-foreground aria-checked:hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:hover:bg-transparent data-[state=on]:after:absolute data-[state=on]:after:inset-x-2 data-[state=on]:after:bottom-0 data-[state=on]:after:h-0.5 data-[state=on]:after:rounded-sm data-[state=on]:after:bg-accent-text forced-colors:data-[state=on]:border-[Highlight] forced-colors:data-[state=on]:after:hidden"

// One joined, wrapping row of segments for a single-choice setting; Radix supplies radiogroup/radio roles,
// roving focus, wrapping and Home/End, while the group adds select-on-focus and never-empty selection.
// A label is never split: a narrow group moves whole segments to a second line. Each segment paints its end and
// bottom divider as an outer shadow, which the group's overflow clip trims at its edges, so dividers survive a wrap.
const SEGMENTED_GROUP_CLASS =
  "flex w-full min-w-0 flex-row flex-wrap items-stretch overflow-hidden rounded-md border border-input"

const SEGMENT_CLASS = cn(
  "block min-h-6 shrink-0 grow basis-auto whitespace-nowrap px-2 py-1 text-center text-compact font-medium text-muted-foreground shadow-[1px_0_0_0_var(--color-input),0_1px_0_0_var(--color-input)] transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-checked:bg-primary aria-checked:text-primary-foreground aria-checked:hover:bg-primary-hover-bg forced-colors:aria-checked:bg-[Highlight] forced-colors:aria-checked:text-[HighlightText]",
  INSET_FOCUS_RING_CLASS
)

type ToggleGroupVariant = VariantProps<typeof toggleVariants>["variant"] | "segmented"

type ToggleGroupContextValue = {
  variant?: ToggleGroupVariant
  size?: VariantProps<typeof toggleVariants>["size"]
  spacing?: number
  orientation?: "horizontal" | "vertical"
  /** Segmented groups only: the checked value and the handler a focused segment calls to select itself. */
  value?: string
  select?: (value: string) => void
}

const ToggleGroupContext = React.createContext<ToggleGroupContextValue>({
  size: "default",
  variant: "default",
  spacing: 1,
  orientation: "horizontal",
})

/** The value a segmented group moves to, or null when the change is ignored (an empty value is a deselect). */
export function nextSegmentedValue(current: string | undefined, next: string): string | null {
  return next === "" || next === current ? null : next
}

type SegmentedGroupProps = Extract<
  React.ComponentProps<typeof ToggleGroupPrimitive.Root>,
  { type: "single" }
>

function SegmentedToggleGroup({
  className,
  children,
  value: valueProp,
  defaultValue,
  onValueChange,
  ...props
}: SegmentedGroupProps) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue)
  const value = valueProp ?? uncontrolled
  const select = React.useCallback(
    (next: string) => {
      if (nextSegmentedValue(value, next) === null) return
      setUncontrolled(next)
      onValueChange?.(next)
    },
    [value, onValueChange]
  )

  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant="segmented"
      className={cn(SEGMENTED_GROUP_CLASS, className)}
      {...props}
      value={value ?? ""}
      onValueChange={select}
    >
      <ToggleGroupContext.Provider value={{ variant: "segmented", value, select }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroup({
  className,
  variant,
  size,
  spacing = 1,
  orientation = "horizontal",
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> & {
  variant?: ToggleGroupVariant
  size?: VariantProps<typeof toggleVariants>["size"]
  spacing?: number
  orientation?: "horizontal" | "vertical"
}) {
  if (variant === "segmented") {
    return (
      <SegmentedToggleGroup className={className} {...(props as SegmentedGroupProps)}>
        {children}
      </SegmentedToggleGroup>
    )
  }
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      data-orientation={orientation}
      style={{ "--gap": spacing } as React.CSSProperties}
      className={cn(
        "group/toggle-group flex w-fit flex-row items-center gap-[--spacing(var(--gap))] rounded-lg data-[size=sm]:rounded-md data-vertical:flex-col data-vertical:items-stretch",
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider
        value={{ variant, size, spacing, orientation }}
      >
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)

  if (context.variant === "segmented") {
    return (
      <ToggleGroupPrimitive.Item
        data-slot="toggle-group-item"
        data-variant="segmented"
        className={cn(SEGMENT_CLASS, className)}
        {...props}
        // Only the checked segment is a tab stop; arrow keys then move focus and, through onFocus, the selection.
        tabIndex={context.value === props.value ? 0 : -1}
        onFocus={(event) => {
          props.onFocus?.(event)
          context.select?.(props.value)
        }}
      >
        {children}
      </ToggleGroupPrimitive.Item>
    )
  }
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      data-spacing={context.spacing}
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        OPTION_LOOK_CLASS,
        className
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

export { ToggleGroup, ToggleGroupItem }

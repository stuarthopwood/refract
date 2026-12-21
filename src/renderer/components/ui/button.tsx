import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Spinner } from "@/components/ui/spinner"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring forced-colors:focus-visible:outline-solid forced-colors:focus-visible:outline-(length:--focus-ring-width) forced-colors:focus-visible:outline-offset-2 active:not-aria-[haspopup]:not-aria-disabled:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-not-allowed forced-colors:aria-disabled:text-[GrayText] aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-invalid-ring dark:aria-invalid:border-invalid-edge [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      // Each variant ends with an `aria-disabled:hover:` neutraliser: it outranks a caller's plain `hover:` override, so a busy button never looks clickable.
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover-bg aria-disabled:opacity-80 aria-disabled:hover:bg-primary",
        // Solid neutral, never red: stopping a turn keeps the work. Hover mixes 15% background
        // (no token exists for this mix).
        invert: "bg-foreground text-background hover:bg-[color-mix(in_oklch,var(--foreground),var(--background)_15%)] aria-disabled:hover:bg-foreground",
        outline:
          "border-button-outline-border bg-button-outline-bg text-button-outline-fg hover:bg-button-outline-hover-bg aria-expanded:bg-button-outline-hover-bg aria-disabled:hover:bg-button-outline-bg",
        secondary:
          "bg-button-secondary-bg text-button-secondary-fg hover:bg-button-secondary-hover-bg aria-expanded:bg-button-secondary-bg aria-expanded:text-button-secondary-fg aria-disabled:hover:bg-button-secondary-bg",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-(--ghost-hover-bg,var(--row-hover-bg)) aria-disabled:opacity-80 aria-disabled:hover:bg-transparent dark:aria-disabled:hover:bg-transparent aria-[current=true]:aria-disabled:hover:bg-muted dark:aria-[current=true]:aria-disabled:hover:bg-muted font-normal",
        destructive:
          "bg-button-destructive-bg text-button-destructive-fg hover:bg-button-destructive-hover-bg focus-visible:border-invalid-ring focus-visible:ring-destructive-hover-bg aria-disabled:hover:bg-button-destructive-bg",
        // Borderless, red label: a destructive action that must not compete with the surface's one filled button (#1387).
        "ghost-destructive":
          "text-destructive hover:bg-muted hover:text-destructive aria-expanded:bg-muted dark:hover:bg-(--ghost-hover-bg,var(--row-hover-bg)) aria-disabled:hover:bg-transparent dark:aria-disabled:hover:bg-transparent font-normal",
        // Muted icon that reddens only on hover or keyboard focus: a destructive icon in a dense row that must not shout at rest. The disabled neutralisers keep an in-flight action muted.
        "ghost-destructive-muted":
          "text-muted-foreground hover:bg-menu-hover hover:text-destructive focus-visible:text-destructive aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground aria-disabled:focus-visible:text-muted-foreground font-normal",
        // Muted label that brightens on hover, keyboard focus and an open drawer: a secondary row control that must not compete with the row's primary action. `opacity-80` keeps a disabled one readable (`opacity-50` fails contrast).
        "ghost-muted":
          "text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-(--ghost-hover-bg,var(--row-hover-bg)) disabled:opacity-80 aria-disabled:opacity-80 aria-disabled:hover:bg-transparent dark:aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground aria-disabled:focus-visible:text-muted-foreground font-normal",
        // `ghost` for rows on a menu or popover panel (`--menu-surface`), where `bg-muted` is invisible: the hover wash and the Current row's fill are `--menu-hover`, the token the contrast gate checks.
        "ghost-menu":
          "hover:bg-menu-hover hover:text-foreground aria-disabled:hover:bg-transparent aria-[current=true]:bg-menu-hover aria-[current=true]:aria-disabled:hover:bg-menu-hover font-normal",
        link: "text-primary underline underline-offset-4 font-normal",
        // Non-primary action beside a `ghost` primary (#746); underlines on hover and focus, with a ring since it has no border.
        text: "min-h-6 rounded-md text-foreground hover:underline focus-visible:underline focus-visible:ring-(length:--focus-ring-width) underline-offset-2 aria-disabled:hover:no-underline",
        // Same shape as `text`, red label, for actions that open a confirm dialog.
        "text-destructive":
          "min-h-6 rounded-md text-destructive hover:underline focus-visible:underline focus-visible:ring-(length:--focus-ring-width) underline-offset-2 aria-disabled:opacity-80 aria-disabled:hover:no-underline",
      },
      size: {
        default:
          "h-8 gap-2 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "min-h-6 gap-1 rounded-md px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-4",
        // `xs` with 4px inline padding and a 12px default icon (matching its text-xs label), for text buttons packed into a dense rail; the icon-slot padding tokens are dropped because they would put 8px back.
        "xs-compact": "min-h-6 gap-1 rounded-md px-1 text-xs in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        // A full-width list row with a 2px left marker edge: the History popover's actions and Conversation rows share this one geometry so every line starts on the same edge.
        row: "h-7 justify-start gap-2 rounded-none border-0 border-l-2 border-transparent px-2 text-xs",
        sm: "min-h-6 gap-1 rounded-md px-2 text-compact in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-4",
        lg: "h-9 gap-2 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-md in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-4",
        "icon-sm":
          "size-6 rounded-md in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
        "icon-xl": "size-10 rounded-lg [&_svg:not([class*='size-'])]:size-6",
        // A picture-over-label grid tile with the footprint of a `RadioGroupItem` `tile` (24px top padding clears its radio mark) and a dashed edge, for an action that sits among the choices (the character picker's Add avatar).
        tile: "h-auto w-full min-w-0 flex-col items-center justify-start gap-1 rounded-lg border-dashed border-border p-2 pt-6 text-center text-xs whitespace-normal",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  loading = false,
  spinnerPlacement = "inline",
  children,
  disabled,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Shows a spinner before the label, sets aria-busy and aria-disabled (not `disabled`, so focus stays) and blocks clicks. Ignored with `asChild`. */
    loading?: boolean
    /** Where the busy spinner sits: `inline` before the label, or `corner` pinned to the top-left so the button never grows (a `tile` takes the radio mark's corner). */
    spinnerPlacement?: "inline" | "corner"
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }), loading && !asChild && "opacity-50 focus-visible:opacity-100", loading && !asChild && spinnerPlacement === "corner" && "relative")}
      {...(loading && !asChild ? { "aria-busy": true, "aria-disabled": true, disabled } : { disabled })}
      {...props}
      onClick={loading && !asChild ? (e) => e.preventDefault() : props.onClick}
    >
      {loading && !asChild ? (
        <>
          <Spinner className={spinnerPlacement === "corner" ? "absolute top-1 left-1" : undefined} />
          {children}
        </>
      ) : (
        children
      )}
    </Comp>
  )
}

export { Button, buttonVariants }

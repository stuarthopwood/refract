import * as React from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ClampedContent } from '@/components/ClampedContent'
import { ShimmerText } from '@/components/ShimmerText'
import { isRowExpandable, useSummaryTruncation } from './useSummaryTruncation'

/** Left padding that aligns row content under the label column. */
export const LABEL_COLUMN_CONTENT_CLASS = 'pl-8'

/** The icon column box: one width per row so icons and text share a centre line across header, stage and agent rows. */
export const ICON_SLOT_CLASS = 'flex h-5 w-4 shrink-0 items-center justify-center'

/** Overlays the action on the first line box, right-aligned to the row padding. */
const ACTION_SLOT_CLASS = 'absolute right-2 top-1 flex h-5 items-center'

/** True while the summary flows inline as wrapping text; summary content (the tool chip) reads it to pick its look. */
export const SummaryWrapContext = React.createContext(false)

/** Props for {@link CollapsedLine}. */
export interface CollapsedLineProps {
  labelShimmer?: boolean
  /** Makes the label searchable by chat Find even inside the trigger button (Find skips other trigger text). */
  findLabel?: boolean
  /** Optional decoration rendered before the icon slot (an advisory row's `SourceTag`, #1041). */
  leading?: React.ReactNode
  icon: React.ReactNode
  iconTooltip?: string
  /** True when the accessible name already says the tooltip text; the trigger then skips the description so it is not announced twice. */
  iconTooltipInName?: boolean
  label?: React.ReactNode
  /** One-line summary that truncates with an ellipsis; omit for a line with nothing to summarise. */
  summary?: React.ReactNode
  /** Right-aligned status/duration slot. */
  meta?: React.ReactNode
  metaClassName?: string
  /** Overrides the summary's default `text-muted-foreground` (e.g. a notice tinted by level). */
  summaryClassName?: string
  summaryFixedWidth?: boolean
  labelClassName?: string
  summaryWrap?: boolean
  wrapWhenOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  defaultOpen?: boolean
  triggerAriaLabel?: string
  action?: React.ReactNode
  /** Full-width content between the header and the body, outside the trigger button so its own roles (a progressbar) stay exposed and it stays visible while collapsed. */
  belowHeader?: React.ReactNode
  detail?: React.ReactNode
  hideDetailWhenOpen?: boolean
  children?: React.ReactNode
  /** False when the body only repeats the summary (a one-line Note): the row then expands only while the summary is clipped. Default true. */
  bodyAddsContent?: boolean
  id?: string
  className?: string
  contentClassName?: string
  /** Extra classes for the header trigger button, e.g. to drop its hover fill inside a card. */
  triggerClassName?: string
  clampLines?: number
}

/** Single-line transcript row that expands to show its detail. */
export const CollapsedLine = React.forwardRef<HTMLElement, CollapsedLineProps>(function CollapsedLine(
  {
    leading,
    labelShimmer,
    findLabel,
    icon,
    iconTooltip,
    iconTooltipInName,
    label,
    summary,
    meta,
    metaClassName,
    summaryClassName,
    summaryFixedWidth,
    labelClassName,
    summaryWrap,
    wrapWhenOpen,
    open,
    onOpenChange,
    defaultOpen,
    triggerAriaLabel,
    action,
    belowHeader,
    detail,
    hideDetailWhenOpen,
    children,
    bodyAddsContent = true,
    className,
    contentClassName,
    triggerClassName,
    clampLines,
    id
  },
  ref
) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen ?? false)
  const isControlled = open !== undefined
  const actualOpen = isControlled ? open : uncontrolledOpen
  const setOpen = onOpenChange ?? setUncontrolledOpen
  const detailId = React.useId()
  const tooltipDescId = React.useId()
  const detailMounted = detail !== undefined
  const detailVisuallyHidden = hideDetailWhenOpen && actualOpen
  const showDetail = detailMounted && !detailVisuallyHidden
  const inlineWrap = summary !== undefined && !summaryFixedWidth && !!(summaryWrap || (wrapWhenOpen && actualOpen))
  // Only a row that says its body repeats the summary needs the overflow check (#1875).
  const { summaryRef, clipped: summaryClipped } = useSummaryTruncation(children !== undefined && !bodyAddsContent && !inlineWrap)
  const expandable = children !== undefined && isRowExpandable({ bodyAddsContent, summaryClipped, open: actualOpen })
  const [tooltipHovered, setTooltipHovered] = React.useState(false)
  const [rowFocusVisible, setRowFocusVisible] = React.useState(false)
  const [tooltipDismissed, setTooltipDismissed] = React.useState(false)
  const [tooltipArmed, setTooltipArmed] = React.useState(false)
  const tooltipOpen = iconTooltip !== undefined && !tooltipDismissed && (tooltipHovered || rowFocusVisible)
  const focusHandlers =
    iconTooltip === undefined
      ? undefined
      : {
          onFocus: (e: React.FocusEvent<HTMLElement>) => {
            if (e.target !== e.currentTarget) return
            setTooltipArmed(true)
            setTooltipDismissed(false)
            setRowFocusVisible(e.currentTarget.matches(':focus-visible'))
          },
          onBlur: (e: React.FocusEvent<HTMLElement>) => {
            if (e.target === e.currentTarget) setRowFocusVisible(false)
          }
        }

  const tooltipDescribes = iconTooltip !== undefined && !iconTooltipInName
  const describedBy = [showDetail ? detailId : null, tooltipDescribes ? tooltipDescId : null].filter(Boolean).join(' ') || undefined

  const row = (
    <>
      {leading !== undefined && <span className="flex h-5 shrink-0 items-center">{leading}</span>}
      {iconTooltip === undefined ? (
        <span className={ICON_SLOT_CLASS}>{icon}</span>
      ) : !tooltipArmed ? (
        <span
          aria-hidden="true"
          className={ICON_SLOT_CLASS}
          onPointerEnter={(event) => {
            if (event.pointerType === 'touch') return
            setTooltipArmed(true)
            setTooltipDismissed(false)
            setTooltipHovered(true)
          }}
        >
          {icon}
        </span>
      ) : (
        <Tooltip
          open={tooltipOpen}
          onOpenChange={(next) => {
            if (next) setTooltipDismissed(false)
            setTooltipHovered(next)
          }}
        >
          <TooltipTrigger asChild>
            <span aria-hidden="true" className={ICON_SLOT_CLASS}>
              {icon}
            </span>
          </TooltipTrigger>
          <TooltipContent
            onEscapeKeyDown={() => {
              setTooltipDismissed(true)
              setTooltipHovered(false)
            }}
          >
            {iconTooltip}
          </TooltipContent>
        </Tooltip>
      )}
      {/* One tree in both modes (so expanding never remounts the label): wrapping, the host is one flex
          item whose label and summary flow as a paragraph, so wrapped lines restart at the label's left
          edge; collapsed, the host is `contents` and they are the row's own flex items. */}
      <span
        data-summary-wrap={inlineWrap ? '' : undefined}
        className={inlineWrap ? 'min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere]' : 'contents'}
      >
        {label !== undefined && (
          <span
            data-slot="collapsed-line-label"
            data-find-text={findLabel ? '' : undefined}
            className={cn(inlineWrap ? 'mr-2 text-foreground' : 'min-w-0 max-w-full truncate text-foreground', labelClassName)}
            title={typeof label === 'string' ? label : undefined}
          >
            {labelShimmer ? <ShimmerText active>{label}</ShimmerText> : label}
          </span>
        )}
        {summary !== undefined ? (
          <>
            <span
              ref={summaryRef}
              className={cn(
                !inlineWrap && (summaryFixedWidth ? 'min-w-0 shrink max-w-[40%] truncate' : 'min-w-0 flex-1 truncate'),
                summaryClassName ?? 'text-muted-foreground'
              )}
              title={summaryFixedWidth && typeof summary === 'string' ? summary : undefined}
            >
              <SummaryWrapContext.Provider value={inlineWrap}>{summary}</SummaryWrapContext.Provider>
            </span>
            {summaryFixedWidth && <span className="min-w-0 flex-1" />}
          </>
        ) : (
          <span className="min-w-0 flex-1" />
        )}
      </span>
      {meta !== undefined && (
        <span data-slot="collapsed-line-meta" data-search-skip="" className={cn('flex h-5 shrink-0 items-center text-xs text-muted-foreground tabular-nums', metaClassName)}>
          <span className="sr-only">, </span>
          {meta}
        </span>
      )}
    </>
  )

  if (!expandable) {
    // A row with a body that cannot expand, or an action, keeps the chevron and action columns, so its summary width does not jump when it later can and its meta lines up with expandable siblings.
    const reserveColumns = children !== undefined || action !== undefined
    const line = (
      <div
        ref={ref as React.Ref<HTMLDivElement>}
        id={id}
        tabIndex={-1}
        role={triggerAriaLabel !== undefined ? 'group' : undefined}
        aria-label={triggerAriaLabel}
        aria-describedby={describedBy}
        {...focusHandlers}
        className={cn(
          'relative flex min-w-0 items-start gap-2 rounded-md px-2 py-1 text-sm focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-[-2px] focus-visible:outline-ring',
          !detailMounted && cn('-mx-2', className)
        )}
      >
        {row}
        {tooltipDescribes && (
          <span id={tooltipDescId} className="sr-only">
            {iconTooltip}
          </span>
        )}
        {reserveColumns && (
          <>
            <span aria-hidden="true" className="h-5 w-4 shrink-0" />
            <span aria-hidden="true" className="h-5 w-6 shrink-0" />
          </>
        )}
        {action !== undefined && <span data-slot="collapsed-line-action" className={ACTION_SLOT_CLASS}>{action}</span>}
      </div>
    )
    if (!detailMounted) return line
    return (
      <div className={cn('-mx-2', className)}>
        {line}
        <p id={detailId} dir="auto" data-search-skip="" className={cn(LABEL_COLUMN_CONTENT_CLASS, 'pr-2 line-clamp-2 text-left text-xs text-severity-error [overflow-wrap:anywhere]')}>
          {detail}
        </p>
      </div>
    )
  }

  return (
    <Collapsible open={actualOpen} onOpenChange={setOpen} className={cn('-mx-2', className)}>
      {/* The header wrapper owns the hover fill so it also holds over `action`, which cannot nest in the trigger button. */}
      <div className="group/line relative flex items-start [--ghost-hover-bg:var(--row-action-hover-bg)]">
        <CollapsibleTrigger
          ref={ref as React.Ref<HTMLButtonElement>}
          id={id}
          aria-label={triggerAriaLabel}
          aria-describedby={describedBy}
          {...focusHandlers}
          className={cn(
            'flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1 text-left text-sm group-hover/line:bg-muted focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-[-2px] focus-visible:outline-ring',
            triggerClassName
          )}
        >
          {row}
          <span className="flex h-5 shrink-0 items-center">
            <ChevronRightIcon className={cn('size-4 text-muted-foreground transition-transform motion-reduce:transition-none', actualOpen && 'rotate-90')} />
          </span>
          {/* Reserves the action's column in every expandable row so all chevrons share one x; the action is laid over it below. */}
          <span aria-hidden="true" className="h-5 w-6 shrink-0" />
        </CollapsibleTrigger>
        {tooltipDescribes && (
          <span id={tooltipDescId} className="sr-only">
            {iconTooltip}
          </span>
        )}
        {action !== undefined && <span data-slot="collapsed-line-action" className={ACTION_SLOT_CLASS}>{action}</span>}
      </div>
      {belowHeader}
      {detailMounted && (
        <p
          id={detailId}
          data-search-skip=""
          hidden={detailVisuallyHidden}
          className={cn(LABEL_COLUMN_CONTENT_CLASS, 'pr-2 line-clamp-2 text-left text-xs text-severity-error [overflow-wrap:anywhere]')}
        >
          {detail}
        </p>
      )}
      <CollapsibleContent className={cn('space-y-2 px-2 pb-2 pt-1', contentClassName)}>
        {clampLines !== undefined ? <ClampedContent maxHeight={`${clampLines}lh`} fade>{children}</ClampedContent> : children}
      </CollapsibleContent>
    </Collapsible>
  )
})

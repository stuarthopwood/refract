import { useLayoutEffect, useRef } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SCROLL_FADE_PX, useHorizontalScrollCues } from './useHorizontalScrollCues'

const FILTER_TAB_TRIGGER_CLASS = 'focus-visible:outline-offset-[-2px] focus-visible:ring-inset'

export interface FilterTabsProps<T extends string> {
  value: T
  onValueChange(value: T): void
  /** `ariaLabel` names a tab whose visible label is an abbreviation; it also shows as the hover tooltip. It must contain the visible label text (WCAG 2.5.3). */
  tabs: ReadonlyArray<{ value: T; label: string; ariaLabel?: string }>
  revealKey?: string
  ariaLabel?: string
}

export function FilterTabs<T extends string>({ value, onValueChange, tabs, revealKey, ariaLabel }: FilterTabsProps<T>) {
  const tabsWrapRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const wrap = tabsWrapRef.current
    if (!wrap) return
    const tab = wrap.querySelector<HTMLElement>('[data-state="active"]')
    if (!tab) return
    const tabLeft = tab.offsetLeft
    const tabRight = tab.offsetLeft + tab.offsetWidth
    if (tabLeft < wrap.scrollLeft + SCROLL_FADE_PX) wrap.scrollLeft = Math.max(0, tabLeft - SCROLL_FADE_PX)
    else if (tabRight > wrap.scrollLeft + wrap.clientWidth - SCROLL_FADE_PX) wrap.scrollLeft = tabRight - wrap.clientWidth + SCROLL_FADE_PX
  }, [value, revealKey])

  useHorizontalScrollCues(tabsWrapRef, `${value}|${revealKey ?? ''}`)

  return (
    <Tabs className="min-w-0 flex-1" value={value} onValueChange={(next) => onValueChange(next as T)} activationMode="manual">
      <div
        ref={tabsWrapRef}
        className="relative min-w-0 scroll-px-6 overflow-x-auto scroll-fade-x no-scrollbar"
      >
        <TabsList aria-label={ariaLabel} className="w-max shrink-0">
          {tabs.map((tab) => (
            // No TabsContent is rendered, so Radix's aria-controls would point at nothing.
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              aria-controls={undefined}
              aria-label={tab.ariaLabel}
              title={tab.ariaLabel}
              className={FILTER_TAB_TRIGGER_CLASS}
            >
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
    </Tabs>
  )
}

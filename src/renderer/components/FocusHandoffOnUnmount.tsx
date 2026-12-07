import * as React from 'react'

// Reports when it unmounts while focus was inside, so the parent can move focus somewhere real instead of <body>. The layout
// cleanup runs before the browser drops the node, which is the last point `document.activeElement` still points inside.
export function FocusHandoffOnUnmount({ onFocusLost, className, children }: { onFocusLost: () => void; className?: string; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const onFocusLostRef = React.useRef(onFocusLost)
  onFocusLostRef.current = onFocusLost
  React.useLayoutEffect(() => {
    return () => {
      if (ref.current?.contains(document.activeElement)) onFocusLostRef.current()
    }
  }, [])
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}

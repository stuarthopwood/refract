// The one renderer of `#123` / `owner/repo#123` in plain strings (#1864): text and `ItemRefLink`s from
// `splitItemRefs`, so no surface keeps a matcher of its own. Chat Markdown still goes through `rehypeItemRefs`.
import * as React from 'react'
import type { Repository } from '../../shared/model'
import { ItemRefLink } from './ItemRefLink'
import { splitItemRefs } from './itemRefs'

// A code block, inline code, a monospace tool target or an editable region wraps its subtree in
// `RefTextPlain`; a `RefText` inside it cannot see its DOM ancestors, so it reads this instead (FR-256).
const PlainContext = React.createContext(false)

export function RefTextPlain({ children }: { children: React.ReactNode }) {
  return <PlainContext.Provider value>{children}</PlainContext.Provider>
}

/** True under `RefTextPlain`: a wrapper that resolves the Project itself can skip its stores. */
export function useInsideRefTextPlain(): boolean {
  return React.useContext(PlainContext)
}

export interface RefTextProps {
  text: string
  /** The Project the text belongs to; undefined links only `owner/repo#123` (FR-256). */
  repository: Repository | undefined
  /** The Session the text belongs to; a click pins the item in that Session's right pane. */
  sessionId?: string | null
  /** The string, untouched: for monospace and editable text. */
  plain?: boolean
  /** The text sits inside a button or link (a whole-row Session, Pull request or Issue): no second tab stop (FR-258). */
  nested?: boolean
}

export function RefText({ text, repository, sessionId = null, plain = false, nested = false }: RefTextProps) {
  const insidePlain = useInsideRefTextPlain()
  const parts = plain || insidePlain ? null : splitItemRefs(text)
  if (!parts) return <>{text}</>
  return (
    <>
      {parts.map((part, index) =>
        part.ref ? (
          <ItemRefLink key={index} text={part.text} repository={repository} sessionId={sessionId} nested={nested} />
        ) : (
          <React.Fragment key={index}>{part.text}</React.Fragment>
        )
      )}
    </>
  )
}

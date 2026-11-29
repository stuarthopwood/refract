// `RefText` for a surface that knows its Session but not its Project: the Project is looked up the way
// Markdown's reference renderer does (the Session, then its repository), so `#123` resolves against it (#1864, FR-256).
import { RefText, useInsideRefTextPlain } from './RefText'
import { splitItemRefs } from './itemRefs'
import { useSessionRepository } from './useSessionRepository'

interface SessionRefTextProps {
  text: string
  /** The Session the text belongs to; null (no Session) keeps a bare `#123` plain. */
  sessionId: string | null
  /** The text sits inside a button or link (a whole-row action): no second tab stop (FR-258). */
  nested?: boolean
}

function ResolvedRefText({ text, sessionId, nested }: SessionRefTextProps) {
  const { repository } = useSessionRepository(sessionId)
  return <RefText text={text} repository={repository} sessionId={sessionId} nested={nested} />
}

/** Text with no reference, or under `RefTextPlain`, renders as itself and never subscribes to the stores, so a row without one stays as cheap as before. */
export function SessionRefText(props: SessionRefTextProps) {
  const insidePlain = useInsideRefTextPlain()
  if (insidePlain || !splitItemRefs(props.text)) return <>{props.text}</>
  return <ResolvedRefText {...props} />
}

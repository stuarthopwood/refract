// `RefText` for a surface that knows its Session but not its Project: the Project is looked up the way
// Markdown's reference renderer does (the Session, then its repository), so `#123` resolves against it (#1864, FR-256).
import * as React from 'react'
import { useRepositoriesStore, useSessionsStore } from '@/state'
import { RefText } from './RefText'
import { splitItemRefs } from './itemRefs'

interface SessionRefTextProps {
  text: string
  /** The Session the text belongs to; null (no Session) keeps a bare `#123` plain. */
  sessionId: string | null
  /** The text sits inside a button or link (a whole-row action): no second tab stop (FR-258). */
  nested?: boolean
}

function ResolvedRefText({ text, sessionId, nested }: SessionRefTextProps) {
  const repositoryId = useSessionsStore((state) => state.sessions.find((session) => session.id === sessionId)?.repositoryId)
  const repository = useRepositoriesStore((state) => state.repositories.find((candidate) => candidate.id === repositoryId))
  return <RefText text={text} repository={repository} sessionId={sessionId} nested={nested} />
}

/** Text with no reference renders as itself and never subscribes to the stores, so a row without one stays as cheap as before. */
export function SessionRefText(props: SessionRefTextProps) {
  if (!splitItemRefs(props.text)) return <>{props.text}</>
  return <ResolvedRefText {...props} />
}

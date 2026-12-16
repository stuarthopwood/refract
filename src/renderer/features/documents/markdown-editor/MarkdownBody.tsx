// A Markdown tab's body in the startup chunk: the read-only rendering with a "Loading editor" status until the editor chunk
// arrives (FR-046), then the editor. It imports no CodeMirror; `loadEditor` is the only door to the editor chunk.
import { useEffect, useState } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { Markdown } from '@/features/chat/Markdown'
import { loadEditor, type MarkdownEditorModule } from './loadEditor'

interface MarkdownBodyProps {
  sessionId: string
  tabId: string
  path: string
  text: string
  hash: string | null
  showSource: boolean
  onSourceChange: (source: boolean) => void
}

export function MarkdownBody({ sessionId, tabId, path, text, hash, showSource, onSourceChange }: MarkdownBodyProps) {
  const [editor, setEditor] = useState<MarkdownEditorModule | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    loadEditor().then(
      (module) => live && setEditor(module),
      () => live && setFailed(true)
    )
    return () => {
      live = false
    }
  }, [])

  if (editor) {
    return <editor.MarkdownEditorPane sessionId={sessionId} tabId={tabId} path={path} text={text} hash={hash} showSource={showSource} onSourceChange={onSourceChange} />
  }
  return (
    <div className="flex flex-col gap-2">
      {failed ? <InlineStatus tone="error">Couldn't load the editor, so this file is read-only. Switch tabs and back to retry.</InlineStatus> : <InlineStatus tone="loading">Loading editor</InlineStatus>}
      <Markdown text={text} id={path} framed />
    </div>
  )
}

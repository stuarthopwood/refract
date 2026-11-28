import { SaveIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DiffView } from '@/features/chat/DiffView'
import { useFileExplorerStore, useGitChangesStore } from '@/state'
import { useDocumentTabsStore } from '@/state/document-tabs-store'
import type { FilePreview } from '../../../shared/model'
import { FilePreviewPane } from '../right-pane/file-explorer/FilePreviewPane'
import { useGitChangesWatch } from '../right-pane/git-changes/useGitChangesWatch'
import { fileChangeSignature } from './file-reload'
import { DiskChangeBar } from './markdown-editor/DiskChangeBar'
import { diskChangeFor } from './markdown-editor/disk-change'
import { keepMine, readComparison, reloadFromDisk, saveAsNew, type DiskComparison } from './markdown-editor/disk-change-actions'
import { bufferKey, getBuffer, useConflictStore } from './markdown-editor/editor-buffers'
import { saveBuffer } from './markdown-editor/save-markdown'
import { focusAfterAnswer, SAVE_FOCUS_ATTRIBUTE } from './focus-after-answer'
import { useFileExplorerWatch } from './useFileExplorerWatch'
import { usePathActionHandlers } from './usePathActionHandlers'

interface FileTabViewProps {
  sessionId: string
  tabId: string
  path: string
}

/** A file tab: the shared preview, reloaded when the tab activates and whenever the Session's git snapshot says the file changed. */
export function FileTabView({ sessionId, tabId, path }: FileTabViewProps) {
  const entry = useFileExplorerStore((s) => s.previews[sessionId]?.[path])
  const view = useDocumentTabsStore((s) => s.bySession[sessionId]?.view[tabId])
  const dirty = useDocumentTabsStore((s) => s.bySession[sessionId]?.tabs.find((tab) => tab.id === tabId)?.dirty === true)
  const conflict = useConflictStore((s) => s.byKey[bufferKey(sessionId, tabId)])
  const signature = useGitChangesStore((s) => fileChangeSignature(s.bySession[sessionId]?.snapshot, path))
  const actions = usePathActionHandlers(sessionId)
  const [epoch, setEpoch] = useState(0)
  const [busy, setBusy] = useState(false)
  const [comparison, setComparison] = useState<DiskComparison | null>(null)
  const [answered, setAnswered] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)

  useFileExplorerWatch(sessionId)
  useGitChangesWatch(sessionId)
  useEffect(() => {
    void useGitChangesStore.getState().load(sessionId)
  }, [sessionId])
  // Mounting is activating: an inactive tab has no view, so it reloads here and again on each snapshot change.
  useEffect(() => {
    void useFileExplorerStore.getState().loadPreview(sessionId, path)
  }, [sessionId, path, signature])
  // The preview can predate this tab's own last save, so editing starts from a fresh read before any disk change is judged.
  useEffect(() => {
    if (dirty) void useFileExplorerStore.getState().loadPreview(sessionId, path)
  }, [dirty, sessionId, path])

  const setView = useDocumentTabsStore.getState().setViewState
  const preview = entry?.preview ?? null
  const buffer = dirty ? getBuffer(sessionId, tabId) : undefined
  // A refresh in flight has not yet said whether the disk differs; only a deleted file or a lost save is certain.
  const change = diskChangeFor({ preview: entry?.loading && !conflict ? null : preview, buffer, dirty, conflict })
  const showing: FilePreview | null = change?.kind === 'deleted' && buffer ? { path, kind: 'markdown', content: buffer.read() } : preview

  useEffect(() => {
    if (!change) setComparison(null)
  }, [change])

  // After the answer's own render, so a reloaded editor is already mounted.
  useEffect(() => {
    if (answered > 0) focusAfterAnswer(rootRef.current)
  }, [answered])

  // Comparing keeps the bar up, so only the answers that settle it send focus back to the document.
  const answer = async (run: () => Promise<unknown>, refocus = true): Promise<void> => {
    setBusy(true)
    try {
      await run()
    } finally {
      setBusy(false)
      if (refocus) setAnswered((count) => count + 1)
    }
  }

  const bar = change && (
    <>
      <DiskChangeBar
        change={change}
        busy={busy}
        comparing={comparison !== null}
        onReload={() =>
          void answer(async () => {
            await reloadFromDisk(sessionId, tabId, path)
            setEpoch((value) => value + 1)
          })
        }
        onKeepMine={() => void answer(() => keepMine(sessionId, tabId, path))}
        onCompare={() => (comparison ? setComparison(null) : void answer(async () => setComparison(await readComparison(sessionId, tabId, path)), false))}
        onSaveAs={() => void answer(() => saveAsNew(sessionId, tabId, path))}
      />
      {comparison && (
        <div className="shrink-0 border-b border-border p-2">
          <DiffView path={path} oldText={comparison.disk} newText={comparison.mine} capped />
        </div>
      )}
    </>
  )

  const saveButton = showing?.kind === 'markdown' && (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      {...{ [SAVE_FOCUS_ATTRIBUTE]: '' }}
      className="shrink-0 aria-disabled:opacity-50"
      aria-disabled={!dirty}
      onClick={() => dirty && void saveBuffer(sessionId, tabId, path)}
    >
      <SaveIcon aria-hidden className="size-4" />
      Save
    </Button>
  )

  return (
    <div ref={rootRef} className="contents">
      <FilePreviewPane
        key={epoch}
        sessionId={sessionId}
        tabId={tabId}
        path={path}
        preview={showing}
        previewLoading={entry?.loading ?? true}
        wrap={view?.wrap ?? false}
        showSource={view?.source ?? false}
        scrollTop={view?.scrollTop}
        onWrapChange={(wrap) => setView(sessionId, tabId, { wrap })}
        onSourceChange={(source) => setView(sessionId, tabId, { source })}
        onScrollTopChange={(scrollTop) => setView(sessionId, tabId, { scrollTop })}
        headerActions={saveButton}
        banner={bar}
        {...actions}
      />
    </div>
  )
}

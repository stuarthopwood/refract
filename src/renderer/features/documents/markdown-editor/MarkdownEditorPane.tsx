// The Markdown tab's editor: one CodeMirror `EditorState` per tab, shown as the Rendered or the Source view by swapping one
// `Compartment` (FR-036), so the caret, undo history and unsaved edits survive the toggle. This file is the editor chunk's
// root: nothing in the startup chunk imports it, `loadEditor` fetches it on the first Markdown tab (FR-046).
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { Compartment, type EditorState, type Extension } from '@codemirror/state'
import { drawSelection, EditorView, keymap } from '@codemirror/view'
import { useEffect, useId, useRef, useState } from 'react'
import { fileName } from '@/components/document-path'
import { ESCAPE_HINT, MarkdownEditorToolbar, type EditorAction } from '@/components/markdown-editor'
import { useAgentAnnouncementStore } from '@/state/agent-announcement-store'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { activeFormats, markdownShortcuts } from './commands'
import { getBuffer, isDirty, isTabDirty, putBuffer, type EditorBuffer } from './editor-buffers'
import { baseTheme, renderedTheme, sourceLayer } from './editorTheme'
import { contentAttributes, dirtyAnnouncement, stickyHeaderMargin } from './editorA11y'
import { codeLanguages } from './languages'
import { livePreview } from './livePreview'
import { editInSource } from './lockedBlocks'
import { saveBuffer } from './save-markdown'
import { createDocState, serializeDoc } from './serializeDoc'
import { TOOLBAR_COMMANDS } from './toolbarCommands'

export interface MarkdownEditorPaneProps {
  sessionId: string
  tabId: string
  path: string
  /** The file's text as last read from disk. */
  text: string
  /** Disk hash of `text`; the first save sends it as `expectedHash`. */
  hash: string | null
  showSource: boolean
  onSourceChange: (source: boolean) => void
}

type Pressed = Record<string, boolean>

interface Live {
  text: string
  hash: string | null
  showSource: boolean
  onSourceChange: (source: boolean) => void
}

interface Env {
  sessionId: string
  tabId: string
  path: string
  /** Id of the visually hidden Escape-then-Tab hint the editor is described by. */
  hintId: string
  /** Height of the sticky header, so a scrolled-to caret clears it. */
  headerHeight: () => number
  live: { current: Live }
  setPressed: (update: (previous: Pressed) => Pressed) => void
}

// `hostLayer` holds what needs this mount's React state (buffer sync, Edit in Source, Mod-s), so a state restored from a
// buffer never keeps a dead mount's closures; `viewLayer` is the Rendered/Source switch itself.
const hostLayer = new Compartment()
const viewLayer = new Compartment()

function createState(text: string): EditorState {
  return createDocState(text, [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    baseTheme,
    renderedTheme,
    markdown({ base: markdownLanguage, codeLanguages }),
    keymap.of([...markdownShortcuts, indentWithTab, ...defaultKeymap, ...historyKeymap]),
    hostLayer.of([]),
    viewLayer.of([])
  ])
}

function viewExtensions(showSource: boolean, env: Env): Extension {
  return [
    EditorView.contentAttributes.of(contentAttributes(env.path, showSource, env.hintId)),
    stickyHeaderMargin(env.headerHeight),
    showSource ? sourceLayer : livePreview()
  ]
}

function pressedFrom(state: EditorState): Pressed {
  const formats = activeFormats(state)
  return { bold: formats.bold, italic: formats.italic, 'bulleted-list': formats.bulletedList, 'numbered-list': formats.numberedList, 'task-list': formats.taskList }
}

/** The buffer reads the latest state; it stays one object across edits so a save in flight still updates its base. */
function retain(buffer: EditorBuffer, state: EditorState): EditorBuffer {
  buffer.state = state
  buffer.read = () => serializeDoc(state)
  return buffer
}

function syncBuffer(env: Env, state: EditorState): void {
  const { sessionId, tabId, live } = env
  const buffer = getBuffer(sessionId, tabId) ?? { state, read: () => '', baseText: live.current.text, hash: live.current.hash }
  putBuffer(sessionId, tabId, retain(buffer, state))
}

/** A screen-reader user has no dirty dot, so the clean-to-dirty change (and undoing back to clean) is spoken once, not per keystroke. */
function syncAndAnnounce(env: Env, state: EditorState): void {
  const wasDirty = isTabDirty(env.sessionId, env.tabId)
  syncBuffer(env, state)
  const message = dirtyAnnouncement(wasDirty, isTabDirty(env.sessionId, env.tabId), fileName(env.path))
  if (message) useAgentAnnouncementStore.getState().announce(message)
}

function hostExtensions(view: EditorView, env: Env): Extension {
  return [
    EditorView.updateListener.of((update) => {
      if (update.docChanged) syncAndAnnounce(env, update.state)
      else if (update.selectionSet && getBuffer(env.sessionId, env.tabId)) syncBuffer(env, update.state)
      if (update.docChanged || update.selectionSet || update.transactions.some((tr) => tr.reconfigured)) {
        const next = pressedFrom(update.state)
        env.setPressed((previous) => (Object.keys(next).every((key) => previous[key] === next[key]) ? previous : next))
      }
    }),
    editInSource.of((pos) => {
      env.live.current.onSourceChange(true)
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
      view.focus()
    }),
    keymap.of([
      {
        key: 'Mod-s',
        preventDefault: true,
        run: () => {
          const buffer = getBuffer(env.sessionId, env.tabId)
          if (buffer && isDirty(buffer)) void saveBuffer(env.sessionId, env.tabId, env.path)
          return true
        }
      }
    ])
  ]
}

function attach(view: EditorView, env: Env): void {
  view.dispatch({ effects: [hostLayer.reconfigure(hostExtensions(view, env)), viewLayer.reconfigure(viewExtensions(env.live.current.showSource, env))] })
}

export function MarkdownEditorPane({ sessionId, tabId, path, text, hash, showSource, onSourceChange }: MarkdownEditorPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const envRef = useRef<Env | null>(null)
  const live = useRef<Live>({ text, hash, showSource, onSourceChange })
  const [pressed, setPressed] = useState<Pressed>({})
  const headerRef = useRef<HTMLDivElement>(null)
  const hintId = useId()

  useEffect(() => {
    live.current = { text, hash, showSource, onSourceChange }
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    // A tab switched back to keeps its buffer's state: edits, undo history and caret (FR-041).
    const kept = getBuffer(sessionId, tabId)?.state as EditorState | undefined
    const view = new EditorView({ state: kept ?? createState(live.current.text), parent: host })
    const env: Env = { sessionId, tabId, path, hintId, headerHeight: () => headerRef.current?.offsetHeight ?? 0, live, setPressed }
    viewRef.current = view
    envRef.current = env
    attach(view, env)
    return () => {
      const buffer = getBuffer(sessionId, tabId)
      if (buffer) retain(buffer, view.state)
      view.destroy()
      viewRef.current = null
      envRef.current = null
    }
  }, [sessionId, tabId, path])

  // A clean tab follows the disk; a dirty one keeps its text until the disk-change bar's choice (FR-042, T035).
  useEffect(() => {
    const view = viewRef.current
    const env = envRef.current
    if (!view || !env) return
    const buffer = getBuffer(sessionId, tabId)
    if (buffer && isDirty(buffer)) return
    if (serializeDoc(view.state) !== text) {
      view.setState(createState(text))
      attach(view, env)
    }
    if (buffer) {
      buffer.baseText = text
      buffer.hash = hash
      putBuffer(sessionId, tabId, retain(buffer, view.state))
    }
  }, [sessionId, tabId, text, hash])

  useEffect(() => {
    const view = viewRef.current
    const env = envRef.current
    if (view && env) view.dispatch({ effects: viewLayer.reconfigure(viewExtensions(showSource, env)) })
  }, [showSource, path])

  const runAction = (action: EditorAction) => {
    const view = viewRef.current
    const command = TOOLBAR_COMMANDS[action.id]
    if (!view || !command) return
    command(view)
    view.focus()
  }

  return (
    <div className="flex flex-col gap-1">
      <div ref={headerRef} className="sticky top-0 z-10 -mx-2 -mt-2 flex flex-wrap items-center gap-2 bg-background px-2 py-1">
        {/* Radix emits '' when the selected option is pressed again; a view is always showing, so that is ignored. */}
        <ToggleGroup
          type="single"
          size="sm"
          aria-label="Markdown view"
          value={showSource ? 'source' : 'rendered'}
          onValueChange={(next) => {
            if (next === 'rendered' || next === 'source') onSourceChange(next === 'source')
          }}
        >
          <ToggleGroupItem value="rendered">Rendered</ToggleGroupItem>
          <ToggleGroupItem value="source">Source</ToggleGroupItem>
        </ToggleGroup>
        <MarkdownEditorToolbar onAction={runAction} pressed={pressed} />
      </div>
      <span id={hintId} className="sr-only">
        {ESCAPE_HINT}
      </span>
      <div ref={hostRef} />
    </div>
  )
}

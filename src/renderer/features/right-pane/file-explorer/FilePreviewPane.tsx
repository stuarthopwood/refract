// A file tab's preview: the shared header with Open in VS Code/Reveal/Copy path and a Wrap toggle for text files, then the content. Wrap and
// scroll are the tab's own state, owned by the document store; `FileTabView` wires them and the handlers. A Markdown tab has no Wrap or
// Source button here: its editor pane carries its own Rendered/Source toggle (FR-036).
import { FileIcon, FileWarningIcon, TriangleAlertIcon, WrapTextIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { DocumentHeader } from '@/components/DocumentHeader'
import { fileName } from '@/components/document-path'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { CodeBlock } from '@/features/chat/Markdown'
import { formatByteSize } from '@/features/chat/attachments'
import type { FilePreview } from '../../../../shared/model'
import { useScrollMemory } from '@/features/documents/useScrollMemory'
import { MarkdownBody } from '@/features/documents/markdown-editor/MarkdownBody'
import { DocumentPathActions, type PathActionCallbacks } from './path-actions'
import { INVALID_UTF8_NOTICE } from './preview-notices'

interface FilePreviewPaneProps extends PathActionCallbacks {
  /** The tab's own path, so the header and actions stay right while a first load has no preview yet. */
  path: string
  sessionId: string
  tabId: string
  preview: FilePreview | null
  previewLoading: boolean
  wrap: boolean
  showSource: boolean
  scrollTop: number | undefined
  onWrapChange: (wrap: boolean) => void
  onSourceChange: (source: boolean) => void
  onScrollTopChange: (scrollTop: number) => void
  /** Extra header actions, beside the path actions (a Markdown tab's Save button). */
  headerActions?: ReactNode
  /** A bar between the header and the content (the disk-change alert of a Markdown tab). */
  banner?: ReactNode
}

// Common source extensions only, matching Shiki's grammar ids; an unrecognised one maps to `null` (plain text).
const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  jsonc: 'jsonc',
  css: 'css',
  scss: 'scss',
  html: 'html',
  htm: 'html',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  xml: 'xml',
  sql: 'sql',
  graphql: 'graphql',
  lua: 'lua',
  swift: 'swift',
  kt: 'kotlin',
  kts: 'kotlin',
  vue: 'vue',
  svelte: 'svelte',
  md: 'markdown',
  mdx: 'mdx',
  dockerfile: 'dockerfile',
  ini: 'ini',
  diff: 'diff',
  patch: 'diff'
}

function guessLangFromPath(path: string): string | null {
  const name = fileName(path)
  if (name.toLowerCase() === 'dockerfile') return 'dockerfile'
  const dot = name.lastIndexOf('.')
  if (dot === -1) return null
  return EXTENSION_LANGUAGES[name.slice(dot + 1).toLowerCase()] ?? null
}

const PREVIEW_KIND_LABELS: Record<'binary' | 'too-large', string> = {
  binary: 'Binary file',
  'too-large': 'File too large'
}

export function FilePreviewPane({
  sessionId,
  tabId,
  path,
  preview,
  previewLoading,
  wrap,
  showSource,
  scrollTop,
  onWrapChange,
  onSourceChange,
  onScrollTopChange,
  onOpenInVSCode,
  onReveal,
  onCopyPath,
  headerActions,
  banner
}: FilePreviewPaneProps) {
  const scroll = useScrollMemory<HTMLDivElement>(preview !== null, scrollTop, onScrollTopChange)

  // A refresh keeps the last content on screen, so only a first load has nothing to show.
  const firstLoad = previewLoading && !preview
  // The header stays for every state but a deleted file, where there is nothing left to open.
  const showHeader = preview?.kind !== 'deleted'

  // The shell's tabpanel is the one landmark; the header sits outside the scroller as one fixed row (#756).
  return (
    <div className="flex h-full flex-col">
      {showHeader && (
        <DocumentHeader
          path={path}
          actions={
            <>
              <DocumentPathActions
                path={path}
                disabled={firstLoad}
                onOpenInVSCode={onOpenInVSCode}
                onReveal={onReveal}
                onCopyPath={onCopyPath}
              />
              {preview?.kind === 'text' && (
                <Button type="button" variant="ghost" size="sm" className="shrink-0" aria-pressed={wrap} aria-label="Wrap long lines" onClick={() => onWrapChange(!wrap)}>
                  <WrapTextIcon aria-hidden className="size-4" />
                  Wrap
                </Button>
              )}
              {headerActions}
            </>
          }
        />
      )}
      {banner}
      <div ref={scroll.ref} onScroll={scroll.onScroll} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
        {firstLoad ? (
          <InlineStatus tone="loading">Loading…</InlineStatus>
        ) : !preview ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle>Couldn't load this file</EmptyTitle>
              <EmptyDescription>Switch to another tab and back to try again.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : preview.kind === 'deleted' ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TriangleAlertIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle>This file no longer exists</EmptyTitle>
              <EmptyDescription role="alert">{fileName(preview.path)} was removed or renamed.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : preview.kind === 'binary' || preview.kind === 'too-large' ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileWarningIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle>Can't preview this file</EmptyTitle>
              <EmptyDescription>
                {PREVIEW_KIND_LABELS[preview.kind]}
                {preview.size !== undefined ? `, ${formatByteSize(preview.size)}` : ''}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : preview.kind === 'invalid-utf8' ? (
          // Never decoded (a lossy decode would replace bytes on save), so the file stays read-only (FR-035).
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileWarningIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle>{INVALID_UTF8_NOTICE.title}</EmptyTitle>
              <EmptyDescription>{INVALID_UTF8_NOTICE.description}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : preview.kind === 'read-error' ? (
          // Exists but unreadable (EACCES/EBUSY), unlike `'deleted'`: the file is still there.
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TriangleAlertIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle>Couldn't read this file</EmptyTitle>
              <EmptyDescription>It may be open in another program, or you may not have permission to read it.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : preview.kind === 'image' ? (
          <img
            src={`data:${preview.mimeType};base64,${preview.base64}`}
            alt={`Preview of ${fileName(preview.path)}`}
            className="max-h-full max-w-full self-start object-contain"
          />
        ) : preview.kind === 'markdown' ? (
          <MarkdownBody
            sessionId={sessionId}
            tabId={tabId}
            path={preview.path}
            text={preview.content ?? ''}
            hash={preview.hash ?? null}
            showSource={showSource}
            onSourceChange={onSourceChange}
          />
        ) : (
          // `kind: 'text'` (every other preview kind is handled above).
          <div className="flex flex-col gap-2">
            <CodeBlock code={preview.content ?? ''} lang={guessLangFromPath(preview.path)} wrap={wrap} hideWrap lineNumbers />
          </div>
        )}
      </div>
    </div>
  )
}

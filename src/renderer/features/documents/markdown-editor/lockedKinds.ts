// The kinds of locked block (FR-044) and their names, apart from the CodeMirror and React code that draws them.
export type LockedKind = 'mermaid' | 'front-matter' | 'html' | 'footnote'

export const LOCKED_TITLES: Record<LockedKind, string> = {
  mermaid: 'Mermaid diagram',
  'front-matter': 'Front matter',
  html: 'HTML block',
  footnote: 'Footnote'
}

/** The accessible name of a card (FR-044). */
export const lockedName = (kind: LockedKind): string => `${LOCKED_TITLES[kind]}, locked, Edit in Source`

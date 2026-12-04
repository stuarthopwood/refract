// The editor's look, from the app's theme variables so every theme preset recolours it (no literal colours).
// `renderedTheme` styles the classes `livePreview` emits; `sourceLayer` is the Source view's gutter, highlighting and search.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import type { Extension } from '@codemirror/state'
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view'
import { tags } from '@lezer/highlight'

const CODE_FONT = 'var(--font-code)'

export const baseTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'var(--foreground)', fontSize: '0.875rem' },
  '&.cm-focused': { outline: '2px solid var(--ring)', outlineOffset: '2px' },
  '.cm-content': { caretColor: 'var(--foreground)', padding: '0.5rem 0', fontFamily: 'var(--font-brand)', lineHeight: '1.6' },
  '.cm-scroller': { overflow: 'visible', fontFamily: 'inherit' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--editor-selection-bg)' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--muted-foreground)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--editor-active-line-bg)' },
  '.cm-panels': { backgroundColor: 'var(--card)', color: 'var(--foreground)', borderBottom: '1px solid var(--border)' }
})

const heading = (size: string) => ({ fontSize: size, fontWeight: '700', color: 'var(--md-heading)', lineHeight: '1.4' })

export const renderedTheme = EditorView.theme({
  '.cm-md-h1': heading('1.5em'),
  '.cm-md-h2': heading('1.25em'),
  '.cm-md-h3': heading('1.1em'),
  '.cm-md-h4, .cm-md-h5, .cm-md-h6': heading('1em'),
  '.cm-md-StrongEmphasis': { fontWeight: '700' },
  '.cm-md-Emphasis': { fontStyle: 'italic' },
  '.cm-md-Strikethrough': { textDecoration: 'line-through' },
  '.cm-md-InlineCode': { fontFamily: CODE_FONT, backgroundColor: 'var(--md-code-bg)', color: 'var(--md-code-fg)', borderRadius: '0.25rem', padding: '0 0.25em' },
  '.cm-md-link': { color: 'var(--accent-text)', textDecoration: 'underline' },
  '.cm-md-quote': { borderLeft: '3px solid var(--md-quote-bar)', paddingLeft: '0.75rem', color: 'var(--muted-foreground)' },
  '.cm-md-task': { color: 'var(--md-marker)', fontFamily: CODE_FONT },
  '.cm-md-bullet': { color: 'var(--md-marker)', display: 'inline-block', width: '1em', textAlign: 'center' },
  '.cm-md-rule': { display: 'inline-block', width: '100%', borderTop: '1px solid var(--border)', verticalAlign: 'middle' },
  '.cm-md-rule-line': { color: 'var(--muted-foreground)' },
  '.cm-md-codeblock': { fontFamily: CODE_FONT, backgroundColor: 'var(--code-block-bg)', color: 'var(--code-block-fg)', padding: '0 0.75rem' },
  '.cm-md-codeblock-top': { borderTopLeftRadius: '0.5rem', borderTopRightRadius: '0.5rem' },
  '.cm-md-codeblock-bottom': { borderBottomLeftRadius: '0.5rem', borderBottomRightRadius: '0.5rem' },
  '.cm-md-codelabel': { color: 'var(--md-code-label)', fontFamily: CODE_FONT, fontSize: '0.75em' },
  '.cm-md-table': { fontFamily: CODE_FONT },
  '.cm-md-image': { color: 'var(--muted-foreground)', border: '1px dashed var(--border)', borderRadius: '0.25rem', padding: '0 0.25em' },
  // Forced colours drop the card fill, so the outline is what still marks the block's edge.
  '@media (forced-colors: active)': {
    '.cm-md-codeblock': { borderLeft: '1px solid CanvasText', borderRight: '1px solid CanvasText' },
    '.cm-md-codeblock-top': { borderTop: '1px solid CanvasText' },
    '.cm-md-codeblock-bottom': { borderBottom: '1px solid CanvasText' }
  }
})

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--md-heading)', fontWeight: '700' },
  { tag: tags.processingInstruction, color: 'var(--md-marker)' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--accent-text)' },
  { tag: tags.monospace, color: 'var(--md-code-fg)' },
  { tag: tags.quote, color: 'var(--muted-foreground)' }
])

const syntaxColour = (name: string) => `var(--syntax-${name})`

/** Colours for the code inside a Rendered fenced block, from the same per-theme tokens the chat's code blocks use. */
export const codeHighlight = HighlightStyle.define([
  { tag: tags.comment, color: syntaxColour('comment') },
  { tag: [tags.keyword, tags.modifier, tags.self, tags.tagName], color: syntaxColour('keyword') },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: syntaxColour('function') },
  { tag: [tags.string, tags.regexp, tags.special(tags.string), tags.attributeValue], color: syntaxColour('string') },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.typeName, tags.className, tags.namespace], color: syntaxColour('constant') },
  { tag: [tags.propertyName, tags.attributeName], color: syntaxColour('parameter') },
  { tag: [tags.punctuation, tags.operator], color: syntaxColour('punctuation') }
])

/** Source view: monospace text, line numbers, Markdown highlighting and find and replace (FR-036). */
export const sourceLayer: Extension = [
  EditorView.theme({ '.cm-content': { fontFamily: CODE_FONT } }),
  lineNumbers(),
  highlightActiveLine(),
  syntaxHighlighting(markdownHighlight),
  search({ top: true }),
  highlightSelectionMatches(),
  keymap.of(searchKeymap)
]

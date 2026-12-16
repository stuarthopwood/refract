import { cn } from '@/lib/utils'

/**
 * Where a code, table or Mermaid block sits. `framed` is the outlined look of the issue, pull-request, document and
 * file-preview surfaces; `chat` is borderless on the chat card fill; `chat-embedded` keeps a card host's fill and
 * adds a divider hairline.
 */
export type BlockSurface = 'framed' | 'chat' | 'chat-embedded'

/** `framed` wins over `embedded`: a framed block draws its own outline wherever it sits. */
export function blockSurface(framed?: boolean, embedded?: boolean): BlockSurface {
  if (framed) return 'framed'
  return embedded ? 'chat-embedded' : 'chat'
}

/** The outer classes of a block; `framedFill` is the extra fill the outlined look gives this block kind. */
export function chatBlockFill(surface: BlockSurface, framedFill = ''): string {
  switch (surface) {
    case 'framed':
      return cn(framedFill, 'border border-border')
    case 'chat':
      return 'bg-chat-card-bg forced-colors:border'
    case 'chat-embedded':
      return 'border border-divider'
  }
}

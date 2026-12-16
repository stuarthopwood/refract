import { cn } from '@/lib/utils'

/**
 * Where a code, table or Mermaid block sits. `framed` is the default outlined look (issue, pull-request, document and
 * file-preview surfaces); `chat` is borderless on the chat card fill; `chat-embedded` keeps a card host's fill and
 * adds a divider hairline.
 */
export type BlockSurface = 'framed' | 'chat' | 'chat-embedded'

/** `embedded` implies a chat surface; without `chat` or `embedded` a block is framed. */
export function blockSurface(chat?: boolean, embedded?: boolean): BlockSurface {
  if (embedded) return 'chat-embedded'
  return chat ? 'chat' : 'framed'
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

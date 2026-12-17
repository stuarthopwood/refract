import { cn } from '@/lib/utils'

/**
 * Where a code, table or Mermaid block sits. `framed` is the default outlined look (issue, pull-request, document and
 * file-preview surfaces); `embedded` keeps the code fill with no outer border (a block inside a card that draws its own
 * outline); `chat` is borderless on the chat card fill; `chat-embedded` keeps a card host's fill and adds a divider hairline.
 */
export type BlockSurface = 'framed' | 'embedded' | 'chat' | 'chat-embedded'

/** `chat` selects the chat look and `embedded` nests it in a card; `embedded` alone is the earlier no-outer-border look. */
export function blockSurface(chat?: boolean, embedded?: boolean): BlockSurface {
  if (chat) return embedded ? 'chat-embedded' : 'chat'
  return embedded ? 'embedded' : 'framed'
}

/** True for the borderless-on-card surfaces, which drop the code-block fill and header rule. */
export function isChatSurface(surface: BlockSurface): boolean {
  return surface === 'chat' || surface === 'chat-embedded'
}

/** The outer classes of a block; `framedFill` is the extra fill the outlined and embedded looks give this block kind. */
export function chatBlockFill(surface: BlockSurface, framedFill = ''): string {
  switch (surface) {
    case 'framed':
      return cn(framedFill, 'border border-border')
    case 'embedded':
      return cn(framedFill, 'forced-colors:border')
    case 'chat':
      return 'bg-chat-card-bg forced-colors:border'
    case 'chat-embedded':
      return 'bg-transparent border border-divider forced-colors:border'
  }
}

/** The fill of a code, table or Mermaid block: the shared chat card fill, or inside a card (Ask, approval, tool dialog) the host's fill with a divider hairline. */
export function chatBlockFill(embedded?: boolean): string {
  return embedded ? 'border border-divider' : 'bg-chat-card-bg forced-colors:border'
}

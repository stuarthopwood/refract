export type RoleRowAction = 'previous' | 'next' | 'first' | 'last' | 'filter' | 'entry' | 'select' | 'close' | 'type'

/** What a key does on the role chip row; null leaves the key to the menu. ArrowUp returns to the menu item that led in; a printable key moves to the model filter and types there. */
export function roleRowKeyAction(key: string): RoleRowAction | null {
  switch (key) {
    case 'ArrowLeft':
      return 'previous'
    case 'ArrowRight':
      return 'next'
    case 'Home':
      return 'first'
    case 'End':
      return 'last'
    case 'ArrowUp':
      return 'entry'
    case 'ArrowDown':
    case 'Tab':
      return 'filter'
    case 'Enter':
    case ' ':
      return 'select'
    case 'Escape':
      return 'close'
    default:
      return key.length === 1 ? 'type' : null
  }
}

export type FilterAction = 'up' | 'down' | 'select' | 'close' | 'roles'

/** What a key does in the model filter field; null lets it edit the text. */
export function filterKeyAction(key: string): FilterAction | null {
  switch (key) {
    case 'ArrowUp':
      return 'up'
    case 'ArrowDown':
      return 'down'
    case 'Enter':
      return 'select'
    case 'Escape':
      return 'close'
    case 'Tab':
      return 'roles'
    default:
      return null
  }
}

/** Scrolls the active role chip and model into view only while focus is inside the picker; on mount it would scroll the whole menu past its Mode items. */
export function scrollActiveIntoView(body: Element | null, focused: Element | null): void {
  if (!body || !focused || !body.contains(focused)) return
  for (const el of body.querySelectorAll<HTMLElement>('[data-active="true"]')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

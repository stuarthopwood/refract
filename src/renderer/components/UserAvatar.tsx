import type { ReactNode } from 'react'
import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { initials } from '@/lib/initials'
import { cn } from '@/lib/utils'

interface UserAvatarProps {
  name: string
  /** A validated `data:image/png|jpeg` URL (spec 008); initials show when absent or when it fails to load. */
  src?: string
  size?: 'default' | 'xs' | 'sm'
  /** Replaces the initials, for a missing-CLI "?" or an error icon. */
  fallback?: ReactNode
  fallbackClassName?: string
  /** A small status dot on the avatar's corner: `accent` for something pending, `danger` for something failed. Decorative; the caller puts the meaning in the control's accessible name. */
  badge?: 'accent' | 'danger'
  className?: string
}

// Decorative (#505): the name always sits beside it, so the image has no alt text and the whole
// avatar is hidden from assistive technology.
export function UserAvatar({ name, src, size = 'default', fallback, fallbackClassName, badge, className }: UserAvatarProps) {
  // Drawn by CSS rather than as a text node: axe's label-content-name-mismatch counts aria-hidden text as visible text,
  // so an initial inside a labelled button would no longer prefix its accessible name.
  const glyph = fallback === undefined ? initials(name) : typeof fallback === 'string' ? fallback : undefined
  return (
    <Avatar aria-hidden size={size} className={className}>
      {src && <AvatarImage src={src} alt="" />}
      <AvatarFallback data-glyph={glyph} className={cn(glyph !== undefined && 'before:content-[attr(data-glyph)]', fallbackClassName)}>
        {glyph === undefined ? fallback : null}
      </AvatarFallback>
      {badge && <AvatarBadge data-badge={badge} className={badge === 'danger' ? 'bg-destructive' : undefined} />}
    </Avatar>
  )
}

// The profile menu's version row content: label, spoken hint and a copy glyph that turns into a check once copied. Kept apart from the menu item so it renders without a Radix menu or the app stores.
import { CheckIcon, CopyIcon, TagIcon } from 'lucide-react'

export function ProfileVersionRow({ version, copied }: { version: string; copied: boolean }) {
  return (
    <>
      <TagIcon aria-hidden />
      <span className="min-w-0 flex-1 truncate tabular-nums">
        Version {version}
        <span className="sr-only">, copy to clipboard</span>
      </span>
      {copied ? <CheckIcon aria-hidden data-testid="version-copied-icon" /> : <CopyIcon aria-hidden data-testid="version-copy-icon" className="text-muted-foreground" />}
    </>
  )
}
